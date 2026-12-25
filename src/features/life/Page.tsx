import {lineOn} from '../../ui/line/flag';
import {useInfiniteQuery, useQuery, useQueryClient} from '@tanstack/react-query';
import {Activity, ArrowUpRight, CalendarClock, FileText, Globe, Mail, Package, RefreshCw, Sparkles, TriangleAlert} from 'lucide-react';
import {Link, Navigate, useLocation, useNavigate} from 'react-router';
import {CompanionPhoneData} from '../../app/v12/CompanionPhoneData';
import {hubLoadState} from '../../app/v12/hubLoadState';
import {lazy, Suspense, useRef, type ReactNode} from 'react';
import {useSurfaceBeta} from '../../app/surfaceBeta';
import {integrationQueryKey, integrations, readIntegrations} from '../../data/life/integrations';
import {getDemoProfile, getMode} from '../../data/mode';
import {useSettings} from '../../data/hooks';
import {formatDateTime, ownerZone} from '../../lib/format';
import {chatLink} from '../../lib/chat';
import {isFlagOn} from '../../flags';
import {v12On} from '../../ui/v12/flag';
import {V12Icon} from '../../ui/v12/icons';
import {exampleBrokenRecipes, LIFE_PAGE_SIZE, listActivity, type ActivityGroup, type ActivityItem} from '../../data/life/feed';
import {Button} from '../../ui/v7/components';
import {AppBar, Banner, Skeleton} from '../../ui/v8';
import {LifeActionSheets} from './LifeActionSheets';
import {useLifeActions} from './LifeActions';
import {LifeItemRow} from './LifeItem';
import {refreshLifeFeeds, useLifeActivityFeed, useLifeMailFeed, useLifeNeedsReview, useLifeReviewQueue, visibleLifeRows} from './LifeQueries';
import {LifeReconnect, LifeSourceStatus} from './LifeSources';
import {LifeEmpty, LifeStatus, useLifeOffline} from './LifeStates';
import {LifeGate, LifePanel} from './Layout';
import {SavedLifeCalendar} from './SavedCalendar';

const LifeMoney = lazy(() => import('./Money'));
const Workflows = lazy(() => import('../workflows/Page'));

function Group({title, children, empty}: {title: string; children: ReactNode; empty?: boolean}) {
  return <section className="life-feed-group">
    <h2>{title}</h2>
    {empty ? <p>Nothing here yet.</p> : <ul className="life-data-list">{children}</ul>}
  </section>;
}

function ActivityRow({row}: {row: ActivityItem}) {
  const Icon = row.kind === 'order' || row.kind === 'delivery' ? Package :
    row.kind === 'deadline' || row.kind === 'seminar' ? CalendarClock : Activity;
  return <li className="life-feed-row">
    <span className="life-feed-icon"><Icon size={18} aria-hidden="true"/></span>
    <div><h3>{row.title}</h3><p>{[row.source?.label, row.summary].filter(Boolean).join(' · ')}</p></div>
  </li>;
}

function useActivityFeed(group: ActivityGroup, demo: boolean, zone: string, enabled: boolean) {
  return useInfiniteQuery({queryKey: ['life-activity', demo, zone, group], initialPageParam: 0,
    enabled,
    queryFn: ({pageParam}) => listActivity(demo, group, pageParam, zone),
    getNextPageParam: (last, _pages, offset) => last.length > LIFE_PAGE_SIZE ? offset + LIFE_PAGE_SIZE : undefined});
}

function LifeActivity() {
  const demo = getMode() === 'demo';
  const settings = useSettings(), zone = ownerZone(settings.data);
  const deliveriesFeed = useActivityFeed('deliveries', demo, zone, demo || !!settings.data);
  const weekFeed = useActivityFeed('week', demo, zone, demo || !!settings.data);
  const feeds = [deliveriesFeed, weekFeed];
  const proposals = useLifeNeedsReview(demo);
  const sources = useQuery({queryKey: integrationQueryKey(demo), queryFn: () => readIntegrations(demo)});
  const needsConnection = (sources.data ?? []).filter(source => source.status === 'needs_auth' || source.status === 'error');
  const deliveries = deliveriesFeed.data?.pages.flatMap(page => page.slice(0, LIFE_PAGE_SIZE)) ?? [];
  const week = weekFeed.data?.pages.flatMap(page => page.slice(0, LIFE_PAGE_SIZE)) ?? [];
  const pending = proposals.data ?? [];
  const needsReview = pending.filter(row => row.kind !== 'collection');
  const collections = pending.filter(row => row.kind === 'collection');
  const brokenRecipes = demo ? exampleBrokenRecipes : [];

  const status = hubLoadState([settings, ...feeds, proposals, sources]);
  return <LifePanel page="activity" label="Activity">
    {isFlagOn('workflows') && <Link to="/life?section=workflows">Workflows</Link>}
    {status === 'loading' && <p role="status">Loading Life activity…</p>}
    {(status === 'error' || (status === 'ready' && [settings, ...feeds, proposals, sources].some(read => read.isError))) && <p role="alert">Some activity could not be loaded.{' '}
      <Button onClick={() => {
        for (const feed of feeds) {
          if (feed.isFetchNextPageError) void feed.fetchNextPage();
          else if (feed.isError) void feed.refetch();
        }
        if (proposals.isError) void proposals.refetch();
        if (sources.isError) void sources.refetch();
        if (settings.isError) void settings.refetch();
      }}>Retry</Button></p>}
    {status === 'ready' && <>
    <Group title="Needs you" empty={needsReview.length === 0 && needsConnection.length === 0 && brokenRecipes.length === 0}>
      {needsConnection.map(source => <li key={source.provider} className="life-feed-row">
        <span className="life-feed-icon"><ArrowUpRight size={18} aria-hidden="true"/></span>
        <div><h3>{source.status === 'needs_auth' ? 'Reconnect ' + integrations[source.provider].label :
          integrations[source.provider].label + ' sync failed'}</h3><Link to="/settings?section=integrations">Open Integrations</Link></div>
      </li>)}
      {brokenRecipes.map(recipe => <li key={recipe.id} className="life-feed-row">
        <span className="life-feed-icon"><TriangleAlert size={18} aria-hidden="true"/></span>
        <div><h3>{recipe.title}</h3><p>{recipe.summary}</p></div>
      </li>)}
      {needsReview.map(row => <li className="life-feed-row" key={row.id}>
        <span className="life-feed-icon"><Activity size={18} aria-hidden="true"/></span>
        <div><h3>{row.title}</h3><Link to={row.kind === 'memory' ? '/life/memory' : '/proposals'}>Review</Link></div>
      </li>)}
    </Group>
    <Group title="On the way" empty={!deliveries.length}>
      {deliveries.map(row => <ActivityRow key={row.id} row={row}/>)}
    </Group>
    <Group title="From Claude" empty={!collections.length}>
      {collections.map(row => <li className="life-feed-row" key={row.id}>
        <span className="life-feed-icon"><Sparkles size={18} aria-hidden="true"/></span>
        <div><h3>{row.title}</h3><Link to="/proposals">Review in Inbox</Link></div>
      </li>)}
    </Group>
    <Group title="This week" empty={!week.length}>
      {week.map(row => <ActivityRow key={row.id} row={row}/>)}
    </Group>
    {feeds.some(feed => feed.hasNextPage) && <Button variant="secondary" loading={feeds.some(feed => feed.isFetchingNextPage)}
      onClick={() => {for (const feed of feeds) if (feed.hasNextPage) void feed.fetchNextPage();}}>Load more activity</Button>}
    </>}
  </LifePanel>;
}

/** A real landing, not a second set of hub tabs. Counts use the existing feed/query sources. */
function LifeSections({mailCount, moreMail, memoryCount, collectionCount}: {
  mailCount?: number; moreMail: boolean; memoryCount?: number; collectionCount?: number;
}) {
  const pending = (count: number | undefined, fallback: string) => count === undefined ? fallback : count + ' waiting';
  const sections = [
    {to: '/life/mail', title: 'Mail', detail: mailCount === undefined ? 'Important message count unavailable' : mailCount + (moreMail ? '+' : '') + ' important messages', icon: Mail},
    {to: isFlagOn('money') ? '/money' : '/life/money', title: 'Money', detail: isFlagOn('money') ? 'Balances, spending and bills' : 'Turned off on this device', icon: Package},
    {to: '/life/web', title: 'Web', detail: pending(collectionCount, 'Saved collections'), icon: Globe},
    {to: '/life/memory', title: 'Memory', detail: pending(memoryCount, 'Saved memories'), icon: FileText},
    lineOn() ? {to: '/mindful', title: 'A quiet minute', detail: 'One minute, nothing is kept', icon: Sparkles} :
      {to: '/mindful', title: 'Mindful practice', detail: 'Coming soon', icon: Sparkles},
    {to: '/browser', title: 'Browser', detail: 'Tabs and saved pages', icon: Globe},
    ...(isFlagOn('workflows') ? [{to: '/life?section=workflows', title: 'Workflows',
      detail: 'Draft, preview and publish a routine', icon: CalendarClock}] : []),
    {to: '/life?section=companion', title: 'Companion', detail: 'Coming soon', icon: Sparkles},
  ];
  return <section className="life-v8-feed-group life-v8-workspace" aria-labelledby="life-workspace">
    <h3 id="life-workspace">Life sections</h3>
    <ul className="life-v8-feed-list" aria-label="Life sections">{sections.map(({to,title,detail,icon:Icon})=><li key={to}>
      <Link className="life-v8-inline-row life-v8-workspace-row" to={to} aria-label={title}>
        <span className="life-v8-inline-icon"><Icon size={18} aria-hidden="true"/></span>
        <span className="life-v8-inline-copy"><strong>{title}</strong><span className="life-v8-muted">{detail}</span></span>
        <V12Icon name="chevron-right" size={18}/>
      </Link>
    </li>)}</ul>
  </section>;
}

function ActivityListV8() {
  const demo = getMode() === 'demo';
  const offline = useLifeOffline();
  const client = useQueryClient();
  const settings = useSettings(), zone = ownerZone(settings.data);
  const deliveries = useLifeActivityFeed(demo, zone, 'deliveries', demo || !!settings.data);
  const week = useLifeActivityFeed(demo, zone, 'week', demo || !!settings.data);
  const sources = useQuery({queryKey: integrationQueryKey(demo), queryFn: () => readIntegrations(demo)});
  const proposals = useLifeReviewQueue(demo);
  const mail = useLifeMailFeed(demo, 'Important');
  const actions = useLifeActions(demo, zone);
  const touchStart = useRef<{x: number; y: number}>(null);
  const needsConnection = (sources.data ?? []).filter(source => source.status === 'needs_auth' || source.status === 'error');
  const needsReview = proposals.data?.items.filter(row => row.kind !== 'collection') ?? [];
  const readingLists = proposals.data?.items.filter(row => row.kind === 'collection') ?? [];
  const changedReadingList = demo && getDemoProfile() !== 'first-use';
  const visibleNeedsCount = needsConnection.length + needsReview.length + Number(changedReadingList);
  const needsCount = proposals.data?.memoryCount !== undefined && proposals.data.otherCount !== undefined
    ? needsConnection.length + proposals.data.memoryCount + proposals.data.otherCount + Number(changedReadingList) : undefined;
  const rows = [...visibleLifeRows(deliveries.data), ...visibleLifeRows(week.data)];
  const hasWeekItems = rows.length > 0 || readingLists.length > 0;
  const feeds = [deliveries, week];
  const reads = [settings, ...feeds, sources, proposals, mail];
  const status = hubLoadState(reads);
  const failed = status === 'error' || (status === 'ready' && reads.some(read => read.isError));
  const latestSync = (sources.data ?? []).reduce((latest, source) => {
    const synced = Date.parse(source.syncedAt ?? '');
    return Number.isFinite(synced) ? Math.max(latest, synced) : latest;
  }, 0);

  function refresh() {
    if (offline) return;
    void refreshLifeFeeds(client, demo);
    void sources.refetch();
    void proposals.refetch();
    if (settings.isError) void settings.refetch();
  }

  function retry() {
    for (const feed of feeds) {
      if (feed.isFetchNextPageError) void feed.fetchNextPage();
      else if (feed.isError) void feed.refetch();
    }
    if (sources.isError) void sources.refetch();
    if (proposals.isError) void proposals.refetch();
    if (mail.isError) void mail.refetch();
    if (settings.isError) void settings.refetch();
  }

  return <LifePanel page="activity" label="Activity" counts={{activity: needsCount || undefined}}
    menu={[{label: 'Refresh Life', icon: <RefreshCw/>, onClick: refresh, disabled: offline}]}>
    {!v12On() && isFlagOn('workflows') && <Link className="v8-control v8-action-button" to="/life?section=workflows">Workflows</Link>}
    <div className="life-v8-activity" onTouchStart={event => {
      const touch = event.touches[0];
      touchStart.current = window.scrollY <= 0 && event.touches.length === 1 ? {x: touch.clientX, y: touch.clientY} : null;
    }} onTouchCancel={() => {touchStart.current = null;}} onTouchEnd={event => {
      const start = touchStart.current;
      touchStart.current = null;
      const touch = event.changedTouches[0];
      if (!start || !touch || window.scrollY > 0) return;
      const down = touch.clientY - start.y;
      if (down > 64 && down > Math.abs(touch.clientX - start.x) * 1.3) refresh();
    }}>
      {offline && <Banner kind="offline" detail={status === 'ready'
        ? 'Showing activity already loaded on this device.' : 'Reconnect to load your activity.'}/>}
      {!offline && failed && <Banner kind="error" title="Some activity could not be loaded" onRetry={retry}/>}
      {status === 'loading' && !offline && <Skeleton label="Loading Life activity" rows={v12On() ? 9 : 5}/>}
      {v12On() && status !== 'ready' && (offline || status === 'error') && <LifeSections
        mailCount={mail.data ? visibleLifeRows(mail.data).length : undefined} moreMail={mail.hasNextPage}
        memoryCount={proposals.data?.memoryCount} collectionCount={proposals.data?.collectionCount}/>}
      {status === 'ready' && <>
      <section className="life-v8-feed-group" aria-labelledby="life-needs-you">
        <h3 id="life-needs-you">Needs you {!!needsCount && <span className="life-v8-count">{needsCount}</span>}</h3>
        {visibleNeedsCount > 0 && <ul className="life-v8-feed-list" role="list">
          {needsConnection.map(source => <li className="life-v8-inline-row" key={source.provider}>
            <span className="life-v8-inline-icon"><Mail size={18} aria-hidden="true"/></span>
            <div className="life-v8-inline-copy">
              <strong>{integrations[source.provider].label}</strong>
              <LifeSourceStatus status={source.status}/>
            </div>
            <LifeReconnect source={source} demo={demo} offline={offline}/>
          </li>)}
          {changedReadingList && <li className="life-v8-inline-row">
            <span className="life-v8-inline-icon"><Globe size={18} aria-hidden="true"/></span>
            <div className="life-v8-inline-copy">
              <strong>Reading list source changed</strong>
              <LifeStatus icon={TriangleAlert} tone="attention">Source changed</LifeStatus>
            </div>
            <Link className="v8-control v8-action-button life-v8-outline-action" to="/life/web">Review</Link>
          </li>}
          {needsReview.map(row => <li className="life-v8-inline-row" key={row.id}>
            <span className="life-v8-inline-icon"><FileText size={18} aria-hidden="true"/></span>
            <div className="life-v8-inline-copy">
              <strong>{row.title}</strong>
              <LifeStatus icon={FileText} tone="attention">{row.kind === 'memory' ? 'Memory suggestion' : 'Pending'}</LifeStatus>
            </div>
            <Link className="v8-control v8-action-button life-v8-outline-action"
              to={row.kind === 'memory' ? '/life/memory' : '/proposals'}>Review</Link>
          </li>)}
        </ul>}
        {needsCount !== undefined && needsCount > visibleNeedsCount &&
          <Link className="v8-control v8-action-button" to="/proposals">Review all pending items</Link>}
        {!visibleNeedsCount && <p className="life-v8-muted">You’re caught up.</p>}
      </section>
      {v12On() && <LifeSections mailCount={visibleLifeRows(mail.data).length} moreMail={mail.hasNextPage}
        memoryCount={proposals.data?.memoryCount} collectionCount={proposals.data?.collectionCount}/>}
      <section className="life-v8-feed-group" aria-labelledby="life-this-week">
        <h3 id="life-this-week">This week</h3>
        {hasWeekItems && <ul className="life-v8-feed-list" role="list">
          {readingLists.map(row => <li className="life-v8-inline-row" key={row.id}>
            <span className="life-v8-inline-icon"><Sparkles size={18} aria-hidden="true"/></span>
            <div className="life-v8-inline-copy">
              <strong>{row.title}</strong>
              <LifeStatus icon={Sparkles}>From Claude</LifeStatus>
            </div>
            <Link className="v8-control v8-action-button life-v8-outline-action" to="/proposals">Review</Link>
          </li>)}
          {rows.map(row => <LifeItemRow key={row.id} item={{kind: 'activity', row}} zone={zone} offline={offline}
            actions={actions} onOpen={() => actions.openActivity(row)}/>)}
        </ul>}
        {!offline && !hasWeekItems &&
          <LifeEmpty title="No activity this week" detail="New activity from your connected sources will appear here."
            action={{label: 'Open mail', to: '/life/mail'}}/>}
        {feeds.some(feed => feed.hasNextPage) && <button type="button" className="v8-control v8-action-button"
          disabled={offline || feeds.some(feed => feed.isFetchingNextPage)}
          onClick={() => {for (const feed of feeds) if (feed.hasNextPage) void feed.fetchNextPage();}}>Load more activity</button>}
        {hasWeekItems && <div className="life-v8-week-actions">
          <a className="v8-control v8-action-button" target="_blank" rel="noopener noreferrer"
            href={chatLink('claude', 'Help me plan my week. Ask what is coming up and help me choose priorities.')}>
            <Sparkles size={18} aria-hidden="true"/>Ask Claude about my week
          </a>
          <Link className="v8-control v8-action-button" to="/life/weekly">Weekly brief</Link>
        </div>}
      </section>
      {!!latestSync && <p className="life-v8-muted">Last synced {formatDateTime(new Date(latestSync), {zone})}</p>}
      <SavedLifeCalendar demo={demo} zone={zone} offline={offline}/>
      </>}
    </div>
    <LifeActionSheets actions={actions} zone={zone} offline={offline}/>
  </LifePanel>;
}

function LifeHub() {
  const {pathname, search} = useLocation();
  const navigate = useNavigate();
  useSurfaceBeta();
  if (pathname === '/life' && new URLSearchParams(search).get('section') === 'workflows') {
    return <main id="main-content" className="v7-page life-v8-page">
      <AppBar title="Workflows" eyebrow="Life" onBack={() => { void navigate('/life'); }}/>
      <section className="life-data-panel" aria-label="Workflows">
        {isFlagOn('workflows') || new URLSearchParams(search).has('run') ?
          <Suspense fallback={<p role="status">Opening workflows…</p>}><Workflows/></Suspense> :
          <p>Workflows are turned off on this device.</p>}
      </section>
    </main>;
  }
  if (v12On() && pathname === '/life' && new URLSearchParams(search).get('section') === 'companion') return <main id="main-content" className="v7-page life-v8-page">
    <AppBar title="Companion" eyebrow="Life" onBack={() => { void navigate('/life'); }}/>
    <section className="life-data-panel" aria-label="Companion"><p>Coming soon. Companion is not available in this build.</p><CompanionPhoneData/></section>
  </main>;
  if (pathname !== '/life/money') {
    if (!isFlagOn('v8Look')) return <LifeActivity/>;
    return pathname === '/life/activity' ? <Navigate replace to="/life"/> : <ActivityListV8/>;
  }
  if (isFlagOn('money')) return isFlagOn('v8Look')
    ? <Suspense fallback={<LifePanel page="money" label="Money"><Skeleton label="Loading bills" rows={2}/></LifePanel>}>
        <LifeMoney/>
      </Suspense>
    : <Navigate replace to="/money"/>;
  return (
    <LifePanel page="money" label="Money">{isFlagOn('v8Look') ?
      <LifeEmpty title="Money is turned off" detail="Enable Beta testing to use Money on this device."
        action={{label: 'Open Beta settings', to: '/settings?section=advanced'}}/> :
      <p>Money is available on Beta testing devices.</p>}
    </LifePanel>
  );
}

export default function Page() {
  return <LifeGate><LifeHub/></LifeGate>;
}
