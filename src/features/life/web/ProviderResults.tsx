import {useQuery, useQueryClient} from '@tanstack/react-query';
import {BookOpen, ExternalLink, FolderPlus, Globe, GitFork, Play, Sparkles, Trash2} from 'lucide-react';
import {useEffect, useRef, useState, type PointerEvent} from 'react';
import {Link} from 'react-router';
import {liveClient} from '../../../data/live/client';
import {getDemoProfile, getMode} from '../../../data/mode';
import {isFlagOn} from '../../../flags';
import {chatLink} from '../../../lib/chat';
import {formatShortDate} from '../../../lib/format';
import {Button} from '../../../ui/v7/components';
import {Banner, ListRow, Sheet, Skeleton, useUndo} from '../../../ui/v8';
import {applyLifeRowAction} from '../../../data/life/rowActions';
import {demoWebResults, visibleDemoWebResults, type WebResult} from '../../../data/life/webResults';
import {refreshLifeFeeds, waitForLifeSnoozeCheck} from '../LifeQueries';
import {useLifeStoredUndo} from '../storedUndo';
import {LifeWorkspaceLink} from '../links';
import {LifeEmpty} from '../LifeStates';
import {applyCollectionChange, httpUrl, type Collection} from './collections';

type ResultProps = {
  offline?: boolean; term?: string; onClear?: () => void; collections?: Collection[];
  collectionsLoading?: boolean; collectionsFailed?: boolean; reloadCollections?: () => void;
  moreCollections?: () => void; loadingMore?: boolean;
};

function WebResultRow({result, disabled, add, remove}: {
  result: WebResult; disabled: boolean; add: () => void; remove: () => void;
}) {
  const row = useRef<HTMLLIElement>(null);
  const press = useRef<{pointerId: number; x: number; y: number; timer: number} | null>(null);
  const opened = useRef(false);
  function cancel() {window.clearTimeout(press.current?.timer); press.current = null;}
  useEffect(() => cancel, []);
  function menu() {
    opened.current = true;
    row.current?.querySelector<HTMLButtonElement>('button[aria-haspopup="menu"]')?.click();
  }
  function start(event: PointerEvent<HTMLLIElement>) {
    if (!event.isPrimary || event.button !== 0 || !(event.target instanceof Element) ||
      !event.target.closest('.v8-list-main')) return;
    cancel(); opened.current = false;
    press.current = {pointerId: event.pointerId, x: event.clientX, y: event.clientY, timer: window.setTimeout(menu, 500)};
  }
  const Icon = result.source_kind === 'arxiv' ? BookOpen : result.source_kind === 'youtube' ? Play
    : result.source_kind === 'github' ? GitFork : Globe;
  const date = result.occurred_at && Number.isFinite(Date.parse(result.occurred_at)) ? formatShortDate(result.occurred_at) : undefined;
  const source = [result.source_label, date].filter(Boolean).join(' · ');
  return <li ref={row} onPointerDown={start} onPointerMove={event => {
    const point = press.current;
    if (point?.pointerId === event.pointerId && Math.hypot(event.clientX - point.x, event.clientY - point.y) > 8) cancel();
  }} onPointerUp={cancel} onPointerLeave={cancel} onPointerCancel={cancel}
    onContextMenu={event => {
      if (!(event.target instanceof Element) || !event.target.closest('.v8-list-main')) return;
      event.preventDefault(); cancel(); menu();
    }} onClickCapture={event => {
      if (opened.current && event.detail > 0 && event.target instanceof Element && event.target.closest('.v8-list-main')) {
        opened.current = false; event.preventDefault(); event.stopPropagation();
      }
    }}>
    <ListRow leading={<Icon/>} title={<LifeWorkspaceLink url={result.external_url}>{result.title}</LifeWorkspaceLink>}
      subtitle={source || undefined} menuLabel={`Actions for ${result.title}`} actions={[
        {label: 'Open in tab', icon: <ExternalLink/>, onClick: () => {
          row.current?.querySelector<HTMLButtonElement>('.life-workspace-link')?.click();
        }},
        {label: 'Add to collection', icon: <FolderPlus/>, disabled, onClick: add},
        {label: 'Ask Claude', icon: <Sparkles/>, disabled, onClick: () => {
          window.open(chatLink('claude', 'Help me decide how to use a web result in my study. Ask me for the link first.'),
            '_blank', 'noopener,noreferrer');
        }},
        {label: 'Remove', icon: <Trash2/>, disabled, destructive: true, onClick: remove},
      ]}/>
  </li>;
}

export function ProviderResults({offline = false, term = '', onClear, collections, collectionsLoading, collectionsFailed,
  reloadCollections, moreCollections, loadingMore}: ResultProps) {
  const v8 = isFlagOn('v8Look');
  return v8 ? <ProviderResultsV8 offline={offline} term={term} onClear={onClear} collections={collections}
    collectionsLoading={collectionsLoading} collectionsFailed={collectionsFailed} reloadCollections={reloadCollections}
    moreCollections={moreCollections} loadingMore={loadingMore}/> : <LegacyProviderResults/>;
}

function useResults(v8: boolean) {
  const demo = getMode() === 'demo';
  const client = useQueryClient();
  const query = useQuery({
    queryKey: ['life-web-results', demo, v8],
    queryFn: async () => {
      if (demo) return v8 ? getDemoProfile() === 'first-use' ? [] : visibleDemoWebResults() : [...demoWebResults];
      if (v8) await waitForLifeSnoozeCheck(client, demo);
      let request = liveClient().from(v8 ? 'life_activity_triage_v' : 'life_activity_index_v')
        .select(v8 ? 'id,title,summary,external_url,source_kind,source_label,occurred_at' : 'id,title,summary,external_url,source_kind,source_label')
        .eq('kind', 'web');
      if (!v8) request = request.eq('dismissed', false);
      const {data, error} = await request.not('external_url', 'is', null)
        .in('source_kind', ['youtube', 'arxiv', 'github'])
        .order('occurred_at', {ascending: false}).order('id').limit(36);
      if (error) throw new Error('Web results could not be loaded.');
      return data as unknown as WebResult[];
    },
  });

  return query;
}

function ProviderResultsV8({offline = false, term = '', onClear, collections, collectionsLoading, collectionsFailed,
  reloadCollections, moreCollections, loadingMore}: ResultProps) {
  const demo = getMode() === 'demo';
  const query = useResults(true);
  const cache = useQueryClient();
  const runUndo = useUndo();
  const {busy, operation} = useLifeStoredUndo(demo, ['life-web-results', demo]);
  const [adding, setAdding] = useState<WebResult | null>(null);
  const disabled = offline || busy;
  const rows = query.data?.filter(result => !term || `${result.title} ${result.source_label} ${result.summary}`.toLocaleLowerCase().includes(term));
  async function changeCollection(collection: Collection, result: WebResult) {
    const receipt = await applyCollectionChange(demo, collection, {type: 'add', sourceId: result.id});
    void cache.invalidateQueries({queryKey: ['life-collections', demo]});
    return {undo: async () => {
      await receipt.undo();
      await cache.invalidateQueries({queryKey: ['life-collections', demo]});
    }};
  }
  return <section className="life-v8-group" aria-labelledby="life-web-results-title">
    <h2 id="life-web-results-title">Recent web results</h2>
    {query.isPending && !offline && <Skeleton label="Loading web results" rows={2}/>}
    {query.isError && !offline && <Banner kind="error" title={query.error.message} onRetry={() => {void query.refetch();}}/>}
    {query.data?.length === 0 && <LifeEmpty title="No web results" detail="Connect a source to see its results here."
      action={{label: 'Manage integrations', to: '/settings?section=integrations'}}/>}
    {term && onClear && !!query.data?.length && rows?.length === 0 && <LifeEmpty title="No matching web results"
      action={{label: 'Clear search', onClick: onClear}}/>}
    {!!rows?.length && <ul className="life-v8-card-list life-v8-rows">{rows.map(result =>
      <WebResultRow key={result.id} result={result} disabled={disabled} add={() => setAdding(result)} remove={() =>
        runUndo(operation('Web result removed', async () => {
          const receipt = await applyLifeRowAction(demo, {kind: 'activity', id: result.id}, {type: 'dismiss'});
          void refreshLifeFeeds(cache, demo);
          return {undo: async () => {await receipt.undo(); await refreshLifeFeeds(cache, demo);}};
        }, 'activity:' + result.id))}/>)}</ul>}
    {adding && <Sheet open onClose={() => setAdding(null)} title="Add to collection" initialDetent="half">
      <p>{adding.title}</p>
      {collectionsLoading && <Skeleton label="Loading collections" rows={2}/>}
      {collectionsFailed && <Banner kind="error" title="Collections could not be loaded" onRetry={reloadCollections}/>}
      {collections?.length === 0 && <LifeEmpty title="No saved collections" action={{label: 'Open Inbox', to: '/proposals'}}/>}
      <ul className="life-v8-card-list">{collections?.map(collection => <li key={collection.id}>
        <button type="button" className="v8-control v8-action-button" disabled={disabled || collection.rows.length >= 500}
          onClick={() => {
            const result = adding;
            setAdding(null);
            runUndo(operation('Added to collection', () => changeCollection(collection, result), 'collection:' + collection.id));
          }}>{collection.title}</button>
      </li>)}</ul>
      {moreCollections && <button type="button" className="v8-control v8-action-button" disabled={offline || loadingMore}
        onClick={moreCollections}>Load more collections</button>}
    </Sheet>}
  </section>;
}

function LegacyProviderResults() {
  const query = useResults(false);
  return <section className="life-feed-group" aria-label="Web results">
    <h2>Web results</h2>
    {query.isPending && <p role="status">Loading web results…</p>}
    {query.isError && <p role="alert">{query.error.message} <Button onClick={() => void query.refetch()}>Retry</Button></p>}
    {query.data?.length === 0 && <p>Connect a source in <Link to="/settings?section=integrations">Integrations</Link> to see results here.</p>}
    {query.data && <ul className="life-data-list">{query.data.map(result => {
      const url = httpUrl(result.external_url);
      return <li key={result.id}>
        <small>{result.source_label}</small>
        <h3>{url ? <a href={url} target="_blank" rel="noreferrer">{result.title}</a> : result.title}</h3>
        {result.summary && <p>{result.summary}</p>}
      </li>;
    })}</ul>}
  </section>;
}
