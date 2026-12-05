import {useInfiniteQuery} from '@tanstack/react-query';
import {Link} from 'react-router';
import {useSurfaceBeta} from '../../../app/surfaceBeta';
import {HubHeader} from '../../../app/v7/PageHeaders';
import NotFoundV7 from '../../../app/v7/NotFoundV7';
import {getMode} from '../../../data/mode';
import {isFlagOn} from '../../../flags';
import {Button} from '../../../ui/v7/components';
import {COLLECTION_PAGE_SIZE, collectionCsv, collectionValue, downloadLifeFile, httpUrl, listCollections} from './collections';
import './life.css';

export function LifeTabs({page}: {page: 'web' | 'memory'}) {
  return <nav className="life-data-links" aria-label="Life pages">
    <Link to="/life/web" aria-current={page === 'web' ? 'page' : undefined}>Web</Link>
    <Link to="/life/memory" aria-current={page === 'memory' ? 'page' : undefined}>Memory</Link>
  </nav>;
}

function LifeWeb() {
  const demo = getMode() === 'demo';
  const collections = useInfiniteQuery({queryKey: ['life-collections', demo], initialPageParam: 0,
    queryFn: ({pageParam}) => listCollections(demo, pageParam),
    getNextPageParam: (last, _pages, offset) => last.length > COLLECTION_PAGE_SIZE ? offset + COLLECTION_PAGE_SIZE : undefined,
  });
  const visibleCollections = collections.data?.pages.flatMap(page => page.slice(0, COLLECTION_PAGE_SIZE));
  return <main id="main-content" className="v7-page">
    <HubHeader title="Life · Web"/>
    <section className="life-data-panel" aria-label="Collections">
      <LifeTabs page="web"/>
      <h2>Collections</h2>
      {collections.isPending && <p role="status">Loading collections…</p>}
      {collections.isError && !collections.isFetchNextPageError && <p role="alert">Collections could not be loaded. <Button onClick={() => void collections.refetch()}>Retry</Button></p>}
      {visibleCollections?.length === 0 && <p>Save a collection from the <Link to="/proposals">Inbox</Link> to see it here.</p>}
      <ul className="life-data-list">{visibleCollections?.map(collection => <li key={collection.id}>
        <h3>{collection.title}</h3>
        <ul>{collection.rows.map(row => {
          if (collection.columns) return <li key={row.position}><dl className="life-collection-values">
            {collection.columns.map(column => {
              const value = collectionValue(row, column);
              if (value === null || value === '') return null;
              const href = column.type === 'url' && typeof value === 'string' ? httpUrl(value) : undefined;
              return <div key={column.key ?? column.name}><dt>{column.name}</dt>
                <dd>{href ? <a href={href} target="_blank" rel="noreferrer">{value}</a> : String(value)}</dd></div>;
            })}
          </dl></li>;
          const url = httpUrl(row.url);
          return <li key={row.position}>{url ? <a href={url} target="_blank" rel="noreferrer">{row.title}</a> : row.title}
            {row.note && <p>{row.note}</p>}</li>;
        })}</ul>
        <Button variant="secondary" onClick={() => downloadLifeFile(collection.title.replace(/[\\/:]/g, '-') + '.csv',
          new Blob([collectionCsv(collection.rows, collection.columns)], {type: 'text/csv;charset=utf-8'}))}>Export CSV</Button>
      </li>)}</ul>
      {collections.isFetchNextPageError && <p role="alert">More collections could not be loaded.</p>}
      {collections.hasNextPage && <Button variant="secondary" loading={collections.isFetchingNextPage}
        onClick={() => void collections.fetchNextPage()}>Load more collections</Button>}
    </section>
  </main>;
}

export default function Page() {
  useSurfaceBeta();
  return isFlagOn('life') ? <LifeWeb/> : <NotFoundV7/>;
}
