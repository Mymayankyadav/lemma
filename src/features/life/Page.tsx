import {useInfiniteQuery, useQuery} from '@tanstack/react-query';
import {Activity, ArrowUpRight, CalendarClock, Package, Sparkles, TriangleAlert} from 'lucide-react';
import {Link, Navigate, useLocation} from 'react-router';
import type {ReactNode} from 'react';
import {useSurfaceBeta} from '../../app/surfaceBeta';
import {integrationQueryKey, integrations, readIntegrations} from '../../data/life/integrations';
import {getMode} from '../../data/mode';
import {useSettings} from '../../data/hooks';
import {ownerZone} from '../../lib/format';
import {isFlagOn} from '../../flags';
import {exampleBrokenRecipes, LIFE_PAGE_SIZE, listActivity, listNeedsReview, type ActivityGroup, type ActivityItem} from '../../data/life/feed';
import {Button} from '../../ui/v7/components';
import {LifeGate, LifePanel} from './Layout';
import {listLifeInbox} from './web/collections';
import {listMemoryProposals} from './memory/memories';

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
  const deliveriesFeed = useActivityFeed('deliveries', demo, zone, demo || settings.isSuccess);
  const weekFeed = useActivityFeed('week', demo, zone, demo || settings.isSuccess);
  const feeds = [deliveriesFeed, weekFeed];
  const proposals = useQuery({queryKey: ['life-needs-review', demo], queryFn: async () => demo ? (await Promise.all([
    listLifeInbox(true, ['collection'], 0), listMemoryProposals(true),
  ])).flatMap((items, index) => items.map(item => ({id: item.id, title: item.title, kind: index === 0 ? 'collection' : 'memory'})))
    : listNeedsReview(false)});
  const sources = useQuery({queryKey: integrationQueryKey(demo), queryFn: () => readIntegrations(demo)});
  const needsConnection = (sources.data ?? []).filter(source => source.status === 'needs_auth' || source.status === 'error');
  const deliveries = deliveriesFeed.data?.pages.flatMap(page => page.slice(0, LIFE_PAGE_SIZE)) ?? [];
  const week = weekFeed.data?.pages.flatMap(page => page.slice(0, LIFE_PAGE_SIZE)) ?? [];
  const pending = proposals.data ?? [];
  const needsReview = pending.filter(row => row.kind !== 'collection');
  const collections = pending.filter(row => row.kind === 'collection');
  const brokenRecipes = demo ? exampleBrokenRecipes : [];

  return <LifePanel page="activity" label="Activity">
    {(feeds.some(feed => feed.isPending) || proposals.isPending || sources.isPending) && !settings.isError && <p role="status">Loading Life activity…</p>}
    {(feeds.some(feed => feed.isError) || proposals.isError || sources.isError || settings.isError) && <p role="alert">Some activity could not be loaded.{' '}
      <Button onClick={() => {
        for (const feed of feeds) {
          if (feed.isFetchNextPageError) void feed.fetchNextPage();
          else if (feed.isError) void feed.refetch();
        }
        if (proposals.isError) void proposals.refetch();
        if (sources.isError) void sources.refetch();
        if (settings.isError) void settings.refetch();
      }}>Retry</Button></p>}
    <Group title="Needs you" empty={sources.isSuccess && proposals.isSuccess &&
      needsReview.length === 0 && needsConnection.length === 0 && brokenRecipes.length === 0}>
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
    <Group title="On the way" empty={deliveriesFeed.isSuccess && !deliveries.length}>
      {deliveries.map(row => <ActivityRow key={row.id} row={row}/>)}
    </Group>
    <Group title="From Claude" empty={proposals.isSuccess && !collections.length}>
      {collections.map(row => <li className="life-feed-row" key={row.id}>
        <span className="life-feed-icon"><Sparkles size={18} aria-hidden="true"/></span>
        <div><h3>{row.title}</h3><Link to="/proposals">Review in Inbox</Link></div>
      </li>)}
    </Group>
    <Group title="This week" empty={weekFeed.isSuccess && !week.length}>
      {week.map(row => <ActivityRow key={row.id} row={row}/>)}
    </Group>
    {feeds.some(feed => feed.hasNextPage) && <Button variant="secondary" loading={feeds.some(feed => feed.isFetchingNextPage)}
      onClick={() => {for (const feed of feeds) if (feed.hasNextPage) void feed.fetchNextPage();}}>Load more activity</Button>}
  </LifePanel>;
}

function LifeHub() {
  const {pathname} = useLocation();
  useSurfaceBeta();
  if (pathname !== '/life/money') return <LifeActivity/>;
  return isFlagOn('money') ? <Navigate replace to="/money"/> :
    <LifePanel page="money" label="Money"><p>Money is available on Beta testing devices.</p></LifePanel>;
}

export default function Page() {
  return <LifeGate><LifeHub/></LifeGate>;
}
