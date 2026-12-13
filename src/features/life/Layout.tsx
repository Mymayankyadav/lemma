import type {ReactNode} from 'react';
import {v12On} from '../../ui/v12/flag';
import {Inbox, Search} from 'lucide-react';
import {Link, useNavigate} from 'react-router';
import {useSurfaceBeta} from '../../app/surfaceBeta';
import {HubHeader, openSearch} from '../../app/v7/PageHeaders';
import NotFoundV7 from '../../app/v7/NotFoundV7';
import {getMode} from '../../data/mode';
import {isFlagOn} from '../../flags';
import {AppBar, SnackbarProvider, type AppBarAction, type MenuAction} from '../../ui/v8';
import {researchEnabled, researchHref} from '../research/links';
import {useLifeMailFeed, useLifeReviewQueue, useLifeSnoozeWake, visibleLifeRows} from './LifeQueries';
import {LifePendingWrites} from './pendingWrites';
import './web/life.css';
import './life-v8.css';

export type LifePage = 'activity' | 'mail' | 'money' | 'web' | 'memory';
const tabs: readonly {id: LifePage; label: string; path: string}[] = [
  {id: 'activity', label: 'Activity', path: '/life'},
  {id: 'mail', label: 'Mail', path: '/life/mail'},
  {id: 'money', label: 'Money', path: '/life/money'},
  {id: 'web', label: 'Web', path: '/life/web'},
  {id: 'memory', label: 'Memory', path: '/life/memory'},
];

function LifeResearchLink() {
  return researchEnabled() ? <Link to={researchHref()}>Research</Link> : null;
}

type LifePanelProps = {
  page: LifePage;
  label: string;
  children: ReactNode;
  counts?: Partial<Record<LifePage, number>>;
  onBack?: () => void;
  actions?: readonly AppBarAction[];
  menu?: readonly MenuAction[];
  /** V12: a detail page's own title (default: the tab's label), its parent line (default "Life") and menu name. */
  title?: string;
  parent?: string;
  menuLabel?: string;
};

function LifePanelV8({page, label, children, counts, onBack, actions, menu, title, parent, menuLabel}: LifePanelProps) {
  const navigate = useNavigate();
  useLifeSnoozeWake(getMode() === 'demo');
  const active = tabs.find(tab => tab.id === page)!;
  return <main id="main-content" className="v7-page life-v8-page">
    {/* V12 (frames life-mail-seminar, life-web-collection): a detail page names its place under Life. */}
    <AppBar className="life-v8-bar" title={onBack ? (v12On() && title) || active.label : 'Life'} onBack={onBack}
      eyebrow={onBack && v12On() ? parent ?? 'Life' : undefined} menuLabel={v12On() ? menuLabel : undefined} actions={actions ?? [
      {label: 'Search', icon: <Search/>, onClick: openSearch},
      {label: 'Inbox', icon: <Inbox/>, onClick: () => void navigate('/proposals')},
    ]} menu={menu}/>
    <section className="life-data-panel life-v8-panel" aria-label={label}>
      {/* V12: the tab row sits right under the bar and the page title follows it. */}
      {!onBack && (v12On() ? <>
        <LifeTabsV8 page={page} counts={counts}/>
        <h2 className="life-v8-title">{active.label}</h2>
        {/* V12 (frame life): Activity's line under its title. */}
        {page === 'activity' && <p className="life-v12-intro">Updates that need your attention and what’s coming up.</p>}
      </> : <>
        <h2 className="life-v8-title">{active.label}</h2>
        <LifeTabsV8 page={page} counts={counts}/>
      </>)}
      <LifePendingWrites/>
      {children}
    </section>
  </main>;
}

function LifeTabsV8({page, counts}: {page: LifePage; counts?: LifePanelProps['counts']}) {
  const demo = getMode() === 'demo';
  const important = useLifeMailFeed(demo, 'Important');
  const proposals = useLifeReviewQueue(demo);
  const values: Partial<Record<LifePage, number>> = {
    mail: important.data ? visibleLifeRows(important.data).length : undefined,
    memory: proposals.data?.memoryCount,
    web: proposals.data?.collectionCount,
    ...counts,
  };
  return <nav className="life-v8-tabs" aria-label="Life pages">
    {tabs.map(tab => {
      const count = values[tab.id];
      return <Link key={tab.id} to={tab.path}
        aria-label={tab.label} aria-current={page === tab.id ? 'page' : undefined}
        aria-description={count != null ? `${count}${tab.id === 'mail' && important.hasNextPage ? ' or more' : ''} ${tab.id === 'mail' ? 'important messages' : 'items'}` : undefined}>
        {tab.label}{count != null && <span className="life-v8-count" aria-hidden="true">
          {count}{tab.id === 'mail' && important.hasNextPage ? '+' : ''}
        </span>}
      </Link>;
    })}
    <LifeResearchLink/>
  </nav>;
}

export function LifePanel(props: LifePanelProps) {
  if (isFlagOn('v8Look')) return <SnackbarProvider><LifePanelV8 {...props}/></SnackbarProvider>;
  const {page, label, children} = props;
  return <main id="main-content" className="v7-page">
    <HubHeader title={`Life · ${tabs.find(tab => tab.id === page)?.label}`}/>
    <section className="life-data-panel" aria-label={label}>
      <nav className="life-data-links" aria-label="Life pages">
        {tabs.map(tab => <Link key={tab.id} to={tab.id === 'money' && isFlagOn('money') ? '/money' : tab.path}
          aria-current={page === tab.id ? 'page' : undefined}>{tab.label}</Link>)}
        <LifeResearchLink/>
      </nav>
      {children}
    </section>
  </main>;
}

export function LifeGate({children}: {children: ReactNode}) {
  useSurfaceBeta();
  if (isFlagOn('life')) return isFlagOn('v8Look') ? <SnackbarProvider>{children}</SnackbarProvider> : children;
  if (!isFlagOn('osNav')) return <NotFoundV7/>;
  return <main id="main-content" className="v7-page">
    <HubHeader title="Life"/>
    <section className="life-data-panel" aria-label="Life availability">
      <p>Life is turned off on this device.</p>
      <Link to="/settings?section=advanced">Open Beta settings</Link>
    </section>
  </main>;
}
