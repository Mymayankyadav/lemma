import {useInfiniteQuery, useQueryClient} from '@tanstack/react-query';
import {Bookmark, ChevronDown, Download, ExternalLink, FolderOpen, Globe, History, NotebookPen, Pin, Smartphone, Workflow} from 'lucide-react';
import {useDeferredValue, useEffect, useRef, useState, useSyncExternalStore, type ReactNode} from 'react';
import {Link, useNavigate, useSearchParams} from 'react-router';
import {lineOn} from '../../ui/line/flag';
import {WebTasks} from './Tasks';
import {v12On} from '../../ui/v12/flag';
import {useSurfaceBeta} from '../../app/surfaceBeta';
import {getMode} from '../../data/mode';
import {isFlagOn} from '../../flags';
import {recentSession, subscribeRecentSession} from '../../ui/v7/recentScope';
import {useOnline} from '../../ui/v7/savedCopy';
import {AppBar, Banner, ListRow, Skeleton, UniversalBarSlot} from '../../ui/v8';
import {useLifeSnoozeWake} from '../life/LifeQueries';
import {loadBrowserPage, type BrowserItem, type SyncedSection} from './data';
import {openBeside} from './openBeside';
import './browser-hub.css';

const sections = {
  recent: {label: 'Recent web activity', icon: Globe, empty: 'No recent web activity.'},
  collections: {label: 'Collections', icon: FolderOpen, empty: 'No saved collections.'},
  pins: {label: 'Pinned answers', icon: Pin, phone: 'Pinned answers stay on your phone'},
  memories: {label: 'Memories', icon: NotebookPen, empty: 'No saved memories.'},
  drive: {label: 'Drive tasks', icon: Workflow, empty: 'No Drive tasks.'},
  tabs: {label: 'Tabs from your phone', icon: Smartphone, phone: 'Open your tabs in Lemma Browser on your phone'},
  bookmarks: {label: 'Bookmarks', icon: Bookmark, phone: 'Bookmarks and history stay on your phone'},
  history: {label: 'History', icon: History, phone: 'Bookmarks and history stay on your phone'},
  downloads: {label: 'Downloads', icon: Download, phone: 'Downloads stay on your phone'},
} as const;
type Section = keyof typeof sections;

const groups: readonly {label: string; items: readonly Section[]}[] = [
  {label: 'Library', items: ['recent', 'collections']},
  {label: 'Assistant', items: ['pins', 'memories', 'drive']},
  {label: 'On your phone', items: ['tabs', 'bookmarks', 'history', 'downloads']},
];
const emptyActions: Record<SyncedSection, {label: string; to: string}> = {
  recent: {label: 'Manage integrations', to: '/settings?section=integrations'},
  collections: {label: 'Open Web collections', to: '/life/web'},
  memories: {label: 'Open Memory', to: '/life/memory'},
  drive: {label: 'Open Browser safety', to: '/settings?section=security&view=browser-safety'},
};

// Life writes invalidate these prefixes. Browser keeps its own data shapes and owner scope.
const sectionQueryKeys = {
  recent: ['life-web-results', false, 'browser-hub'],
  collections: ['life-collections', false, 'browser-hub'],
  memories: ['life-memories', false, 'editable', 'browser-hub'],
  drive: ['browser-hub', 'drive'],
} as const;

function isSynced(section: Section): section is SyncedSection {
  return 'empty' in sections[section];
}

function BrowserRow({item}: {item: BrowserItem}) {
  if (item.entries) {
    return <details className="browser-hub-collection">
      <summary className="v8-control browser-hub-summary">
        <FolderOpen aria-hidden="true"/><span>{item.title}</span><ChevronDown aria-hidden="true"/>
      </summary>
      {item.entries.length ? <BrowserRows items={item.entries}/> : <p>No items in this collection.</p>}
    </details>;
  }
  const host = item.url ? new URL(item.url).hostname : undefined;
  const subtitle = [host, item.subtitle].filter(Boolean).join(' · ');
  const row = <ListRow title={item.title} subtitle={subtitle || undefined}
    value={item.url && <ExternalLink className="browser-hub-icon" aria-hidden="true"/>}/>;
  return <>
    {item.url ? <a className="browser-hub-external" {...openBeside(item.url)}>{row}</a> : row}
    {item.detail && <p className="browser-hub-detail">{item.detail}</p>}
  </>;
}

function BrowserRows({items}: {items: BrowserItem[]}) {
  return <ul className="browser-hub-rows">{items.map(item => <li key={item.id}><BrowserRow item={item}/></li>)}</ul>;
}

function SyncedSectionRows({section, snoozeObservedAt = 0}: {section: SyncedSection; snoozeObservedAt?: number}) {
  const client = useQueryClient();
  const scope = useSyncExternalStore(subscribeRecentSession, recentSession, recentSession);
  const firstWake = useRef({scope, observed: snoozeObservedAt > 0});
  useEffect(() => {
    if (section !== 'recent') return;
    if (firstWake.current.scope !== scope) {
      firstWake.current = {scope, observed: snoozeObservedAt > 0};
      return;
    }
    if (!snoozeObservedAt || firstWake.current.observed || scope !== recentSession()) return;
    firstWake.current.observed = true;
    // A feed request begun before the wake read can return a pre-expiry
    // snapshot afterward. Let it settle normally, then reconcile once.
    for (const query of client.getQueryCache().findAll({
      queryKey: [...sectionQueryKeys.recent, scope],
    })) {
      const refresh = () => {
        if (scope === recentSession()) {
          void client.invalidateQueries({queryKey: query.queryKey, exact: true});
        }
      };
      const pending = query.state.fetchStatus === 'fetching' ? query.promise : undefined;
      if (pending) {
        void pending.then(() => {
          if (query.state.fetchStatus === 'idle' && query.state.status === 'success') refresh();
        }, () => {});
      } else if (query.state.status === 'success' && query.state.dataUpdatedAt < snoozeObservedAt) {
        refresh();
      }
    }
  }, [client, scope, section, snoozeObservedAt]);
  const online = useOnline();
  const [search, setSearch] = useState('');
  const term = useDeferredValue(search.trim());
  const query = useInfiniteQuery({
    queryKey: [...sectionQueryKeys[section], scope, term],
    initialPageParam: 0,
    // The activity view filters snoozes on the server; the independent wake
    // observer refreshes the feed without delaying reads when its lookup stalls.
    queryFn: ({pageParam, signal}) => loadBrowserPage(section, pageParam, signal, term),
    getNextPageParam: page => page.nextOffset,
  });
  const rows = query.data?.pages.flatMap(page => page.items) ?? [];
  const label = sections[section].label.toLowerCase();
  return <>
    <input type="search" className="v7-field v8-list-search" placeholder={`Search ${label}`} aria-label={`Search ${label}`}
      maxLength={240} value={search} onChange={event => setSearch(event.currentTarget.value)}/>
    {query.isPending && online && <Skeleton rows={3} label={`Loading ${label}…`}/>}
    {!query.data && !online && <p className="browser-hub-note">Connect to load {label}.</p>}
    {query.isError && online && <Banner kind="error" title={`${sections[section].label} could not be loaded`}
      onRetry={() => {void (query.isFetchNextPageError ? query.fetchNextPage() : query.refetch());}}/>}
    {rows.length ? <BrowserRows items={rows}/> : query.isSuccess && (term ? <div className="browser-hub-note">
      <p>No matching {label}.</p><button type="button" className="v8-control v8-action-button" onClick={() => setSearch('')}>Clear search</button>
    </div> : <BrowserEmpty section={section}/>)}
    {query.hasNextPage && !query.isFetchNextPageError && <button type="button" className="v8-control v8-action-button browser-hub-more"
      disabled={query.isFetching} onClick={() => {void query.fetchNextPage();}}>
      {query.isFetchingNextPage ? 'Loading…' : `Load more ${label}`}
    </button>}
  </>;
}

function RecentSectionRows() {
  const {dataUpdatedAt: snoozeObservedAt} = useLifeSnoozeWake(false);
  return <SyncedSectionRows section="recent" snoozeObservedAt={snoozeObservedAt}/>;
}

function BrowserEmpty({section}: {section: SyncedSection}) {
  const {label, to} = emptyActions[section];
  return <div className="browser-hub-note"><p>{sections[section].empty}</p>
    <Link className="v8-control v8-action-button" to={to}>{label}</Link>
  </div>;
}

function SectionContent({section}: {section: Section}): ReactNode {
  if (!isSynced(section)) return <p className="browser-hub-note">{sections[section].phone}</p>;
  if (!isFlagOn('life')) return <div className="browser-hub-note">
    <p>Life is turned off on this device.</p>
    <Link className="v8-control v8-action-button" to="/settings?section=advanced">Open Beta settings</Link>
  </div>;
  if (getMode() === 'demo') return <BrowserEmpty section={section}/>;
  if (section === 'recent') return <RecentSectionRows/>;
  return <SyncedSectionRows key={section} section={section}/>;
}

export default function BrowserHubPage() {
  useSurfaceBeta();
  const [params] = useSearchParams();
  const navigate = useNavigate();
  const selected = params.get('section');
  const section = selected && Object.hasOwn(sections, selected) ? selected as Section : 'recent';
  if (section==='drive' && lineOn() && isFlagOn('life') && isFlagOn('driveTasks')) return <WebTasks/>;
  return <main id="main-content" className="v7-page browser-hub">
    <AppBar title="Browser" eyebrow={v12On()?'Life':undefined} onBack={v12On()?()=>{void navigate('/life');}:undefined}/>
    <UniversalBarSlot placeholder="Search Lemma or the web…"/>
    <div className="browser-hub-workspace">
      <nav className="browser-hub-nav" aria-label="Browser sections">
        {groups.map(group => <div className="browser-hub-nav-group" key={group.label}>
          <p>{group.label}</p>
          <ul aria-label={group.label}>{group.items.map(id => {
            const {icon: Icon, label} = sections[id];
            return <li key={id}><Link className="v8-control browser-hub-section-link" aria-current={id === section ? 'page' : undefined}
              to={id === 'recent' ? '/browser' : `/browser?section=${id}`} preventScrollReset>
              <Icon aria-hidden="true"/><span>{label}</span>
            </Link></li>;
          })}</ul>
        </div>)}
      </nav>
      <section className="browser-hub-panel" aria-labelledby="browser-hub-title">
        <h2 id="browser-hub-title">{sections[section].label}</h2>
        <SectionContent section={section}/>
      </section>
    </div>
  </main>;
}
