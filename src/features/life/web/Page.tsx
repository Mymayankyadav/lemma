import {useInfiniteQuery} from '@tanstack/react-query';
import {FolderOpen, Inbox, Search, Settings2} from 'lucide-react';
import {useState} from 'react';
import {Link, useLocation, useNavigate, useSearchParams} from 'react-router';
import {openSearch} from '../../../app/v7/PageHeaders';
import {getMode} from '../../../data/mode';
import {isFlagOn} from '../../../flags';
import {LifeGate, LifePanel} from '../Layout';
import {useLifeReviewQueue} from '../LifeQueries';
import {LifeEmpty, LifeStatus, useLifeOffline} from '../LifeStates';
import {LifeWorkspaceLink} from '../links';
import {Button} from '../../../ui/v7/components';
import {Banner, ListRow, Skeleton, SnackbarProvider} from '../../../ui/v8';
import {CollectionDetail, exportCollection} from './CollectionDetail';
import {COLLECTION_PAGE_SIZE, collectionCell, httpUrl, listCollections, type CollectionRow} from './collections';
import {ProviderResults} from './ProviderResults';
import {ReferenceStatuses, useReferenceProgress} from './referenceProgress';
import './life.css';

function useCollections(editable = false, search = '', enabled = true, id?: string) {
  const demo = getMode() === 'demo';
  const listKey = editable ? ['life-collections', demo, 'editable', search] : ['life-collections', demo];
  const queryKey = id ? [...listKey, 'by-id', id] : listKey;
  const collections = useInfiniteQuery({queryKey, initialPageParam: 0, enabled,
    queryFn: ({pageParam}) => listCollections(demo, pageParam, editable, search, id),
    getNextPageParam: (last, _pages, offset) => last.length > COLLECTION_PAGE_SIZE ? offset + COLLECTION_PAGE_SIZE : undefined,
  });
  const visibleCollections = collections.data?.pages.flatMap(page => page.slice(0, COLLECTION_PAGE_SIZE));
  return {collections, visibleCollections};
}

export function CollectionList() {
  const offline = useLifeOffline();
  return isFlagOn('v8Look')
    ? <SnackbarProvider><BrowserCollectionsV8 offline={offline}/></SnackbarProvider>
    : <CollectionListing offline={offline}/>;
}

function BrowserCollectionsV8({offline}: {offline: boolean}) {
  const progress = useReferenceProgress(getMode() === 'demo', offline);
  return <CollectionListing offline={offline} onRead={(collection, row) => progress.change(collection, row, 'read', true)}/>;
}

function CollectionListing({offline, onRead, id}: {offline: boolean; id?: string; onRead?: (collection: string, row: CollectionRow) => void}) {
  const v8 = Boolean(onRead);
  const {collections, visibleCollections} = useCollections(v8, '', true, id);
  return <>
      <h2>Collections</h2>
      {v8 && offline && <Banner kind="offline" detail={visibleCollections ? 'Showing your last loaded collections.' : 'Reconnect to load collections.'}/>}
      {collections.isPending && (v8 ? !offline && <Skeleton label="Loading collections"/> : <p role="status">Loading collections…</p>)}
      {collections.isError && !collections.isFetchNextPageError && (v8 ? !offline && <Banner kind="error" title="Collections could not be loaded"
        onRetry={() => {void collections.refetch();}}/> : <p role="alert">Collections could not be loaded. <Button onClick={() => void collections.refetch()}>Retry</Button></p>)}
      {visibleCollections?.length === 0 && (id ? <p>Collection not found.</p> : v8 ? <LifeEmpty title="No saved collections" action={{label: 'Open Inbox', to: '/proposals'}}/>
        : <p>Save a collection from the <Link to="/proposals">Inbox</Link> to see it here.</p>)}
      <ul className="life-data-list">{visibleCollections?.map(collection => <li key={collection.id}>
        <h3>{collection.title}</h3>
        <ul>{collection.rows.map(row => {
          const opened = onRead && (() => onRead(collection.id, row));
          if (collection.columns) return <li key={row.reference_id ?? row.position}><dl className="life-collection-values">
            {collection.columns.map(column => {
              const {value, text} = collectionCell(row, column);
              if (value === null || value === '') return null;
              const href = column.type === 'url' && typeof value === 'string' ? httpUrl(value) : undefined;
              return <div key={column.key ?? column.name}><dt>{column.name}</dt>
                <dd>{href ? (v8 ? <LifeWorkspaceLink url={typeof value === 'string' ? value : null} onConfirm={opened}>{text}</LifeWorkspaceLink>
                  : <a href={href} target="_blank" rel="noreferrer">{text}</a>) : text}</dd></div>;
            })}
          </dl>{v8 && <ReferenceStatuses row={row}/>}</li>;
          const url = httpUrl(row.url);
          return <li key={row.reference_id ?? row.position}>{url ? (v8 ? <LifeWorkspaceLink url={row.url} onConfirm={opened}>{row.title ?? 'Open reference'}</LifeWorkspaceLink>
            : <a href={url} target="_blank" rel="noreferrer">{row.title}</a>) : row.title}
            {row.note && <p>{row.note}</p>}{v8 && <ReferenceStatuses row={row}/>}</li>;
        })}</ul>
        <Button variant="secondary" onClick={() => exportCollection(collection)}>Export CSV</Button>
      </li>)}</ul>
      {collections.isFetchNextPageError && <p role="alert">More collections could not be loaded.</p>}
      {collections.hasNextPage && <Button variant="secondary" loading={collections.isFetchingNextPage}
        onClick={() => void collections.fetchNextPage()}>Load more collections</Button>}
  </>;
}

function WebV8({linked}: {linked?: string}) {
  const navigate = useNavigate();
  const [params, setParams] = useSearchParams();
  const location = useLocation();
  const demo = getMode() === 'demo';
  const offline = useLifeOffline();
  const [search, setSearch] = useState('');
  const term = search.trim().toLocaleLowerCase();
  const destinations = useCollections(true, '', !linked);
  const searched = useCollections(true, linked ? '' : term, !offline, linked);
  const {collections, visibleCollections} = offline && !searched.visibleCollections ? destinations : searched;
  const proposals = useLifeReviewQueue(demo);
  const waiting = proposals.data?.collectionCount;
  const [selected, setSelected] = useState<string | null>(null);
  const collection = visibleCollections?.find(row => row.id === (linked ?? selected));
  const matches = visibleCollections?.filter(item => item.title.toLocaleLowerCase().includes(term));

  function backToList() {
    setSelected(null);
    if (linked) {
      const next = new URLSearchParams(params);
      next.delete('collection');
      setParams(next, {replace: true, state: location.state});
    }
  }

  if (collection) return <CollectionDetail key={collection.id} collection={collection} demo={demo} offline={offline} back={backToList}/>;
  if (linked) return <LifePanel page="web" label="Web collection" onBack={backToList}>
    {offline ? <Banner kind="offline" detail="Reconnect to load this collection."/>
      : collections.isError ? <Banner kind="error" title="Collection could not be loaded" onRetry={() => {void collections.refetch();}}/>
      : collections.isPending ? <Skeleton label="Loading collection"/>
      : <LifeEmpty title="Collection not found" action={{label: 'View collections', onClick: backToList}}/>}
  </LifePanel>;
  return <LifePanel page="web" label="Collections" counts={{web: waiting}} actions={[
    {label: 'Search', icon: <Search/>, onClick: openSearch},
    {label: 'Search settings', icon: <Settings2/>, onClick: () => void navigate('/settings?section=integrations')},
  ]}>
    {offline && <Banner kind="offline" detail="Reconnect to refresh collections and web results."/>}
    <label className="life-web-filter">Search collections and results
      <input type="search" className="v7-input" value={search} onChange={event => setSearch(event.target.value)}/>
    </label>
    <section className="life-v8-group" aria-labelledby="life-collections-title">
      <h2 id="life-collections-title">Saved collections</h2>
      {collections.isPending && !offline && <Skeleton label="Loading collections" rows={2}/>}
      {collections.isError && !offline && <Banner kind="error" title="Collections could not be loaded"
        onRetry={() => {void (collections.isFetchNextPageError ? collections.fetchNextPage() : collections.refetch());}}/>}
      {!term && visibleCollections?.length === 0 && <LifeEmpty title="No saved collections"
        detail={waiting ? `${waiting} ${waiting === 1 ? 'collection is' : 'collections are'} waiting in the Inbox.` : undefined}
        action={{label: 'Open Inbox', to: '/proposals'}}/>}
      {!!term && matches?.length === 0 && <LifeEmpty title={offline ? 'No matches in loaded collections' : 'No matching collections'}
        action={{label: 'Clear search', onClick: () => setSearch('')}}/>}
      {!!matches?.length && <ul className="life-v8-card-list life-v8-rows">{matches.map(item => <li key={item.id}>
        <ListRow title={item.title} subtitle={`${item.rows.length} ${item.rows.length === 1 ? 'reference' : 'references'}`} leading={<FolderOpen/>}
          onOpen={() => setSelected(item.id)}/>
      </li>)}</ul>}
      {!!waiting && !!visibleCollections?.length && <Link className="v8-control v8-action-button" to="/proposals">
        <LifeStatus icon={Inbox} tone="attention">{waiting} {waiting === 1 ? 'collection' : 'collections'} waiting</LifeStatus>
      </Link>}
      {collections.hasNextPage && <button type="button" className="v8-control v8-action-button"
        disabled={collections.isFetchingNextPage || offline} onClick={() => {void collections.fetchNextPage();}}>Load more collections</button>}
    </section>
    <ProviderResults offline={offline} term={term} onClear={() => setSearch('')} collections={destinations.visibleCollections}
      collectionsLoading={destinations.collections.isPending} collectionsFailed={destinations.collections.isError}
      reloadCollections={() => {void destinations.collections.refetch();}}
      moreCollections={destinations.collections.hasNextPage ? () => {void destinations.collections.fetchNextPage();} : undefined}
      loadingMore={destinations.collections.isFetchingNextPage}/>
  </LifePanel>;
}

export default function Page() {
  const [params] = useSearchParams();
  const linked = params.get('collection') || undefined;
  const offline = useLifeOffline();
  return <LifeGate>{isFlagOn('v8Look') ? <WebV8 linked={linked}/> : <LifePanel page="web" label="Collections">
    <CollectionListing offline={offline} id={linked}/>{!linked && <ProviderResults/>}
  </LifePanel>}</LifeGate>;
}
