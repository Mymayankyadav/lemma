import {useInfiniteQuery} from '@tanstack/react-query';
import {Bookmark, ChevronDown, Download, ExternalLink, FolderOpen, Globe, History, NotebookPen, Pin, Smartphone, Workflow} from 'lucide-react';
import {useSyncExternalStore, type ReactNode} from 'react';
import {Link, useSearchParams} from 'react-router';
import {useSurfaceBeta} from '../../app/surfaceBeta';
import {getMode} from '../../data/mode';
import {isFlagOn} from '../../flags';
import {recentSession, subscribeRecentSession} from '../../ui/v7/recentScope';
import {AppBar, Banner, ListRow, Skeleton, UniversalBarSlot} from '../../ui/v8';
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

function SyncedSectionRows({section}: {section: SyncedSection}) {
  const scope = useSyncExternalStore(subscribeRecentSession, recentSession, recentSession);
  const query = useInfiniteQuery({
    queryKey: [...sectionQueryKeys[section], scope],
    initialPageParam: 0,
    queryFn: ({pageParam, signal}) => loadBrowserPage(section, pageParam, signal),
    getNextPageParam: page => page.nextOffset,
  });
  const rows = query.data?.pages.flatMap(page => page.items) ?? [];
  const label = sections[section].label.toLowerCase();
  if (query.isPending) return <Skeleton rows={3} label={`Loading ${label}…`}/>;
  return <>
    {query.isError && <Banner kind="error" title={`${sections[section].label} could not be loaded`}
      onRetry={() => {void (query.isFetchNextPageError ? query.fetchNextPage() : query.refetch());}}/>}
    {rows.length ? <BrowserRows items={rows}/> : query.isSuccess && <p className="browser-hub-note">{sections[section].empty}</p>}
    {query.hasNextPage && !query.isFetchNextPageError && <button type="button" className="v8-control v8-action-button browser-hub-more"
      disabled={query.isFetching} onClick={() => {void query.fetchNextPage();}}>
      {query.isFetchingNextPage ? 'Loading…' : `Load more ${label}`}
    </button>}
  </>;
}

function SectionContent({section}: {section: Section}): ReactNode {
  if (!isSynced(section)) return <p className="browser-hub-note">{sections[section].phone}</p>;
  if (!isFlagOn('life')) return <div className="browser-hub-note">
    <p>Life is turned off on this device.</p>
    <Link className="v8-control v8-action-button" to="/settings?section=advanced">Open Beta settings</Link>
  </div>;
  if (getMode() === 'demo') return <p className="browser-hub-note">{sections[section].empty}</p>;
  return <SyncedSectionRows section={section}/>;
}

export default function BrowserHubPage() {
  useSurfaceBeta();
  const [params] = useSearchParams();
  const selected = params.get('section');
  const section = selected && Object.hasOwn(sections, selected) ? selected as Section : 'recent';
  return <main id="main-content" className="v7-page browser-hub">
    <AppBar title="Browser"/>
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
