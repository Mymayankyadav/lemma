import {useInfiniteQuery, useMutation, useQueryClient} from '@tanstack/react-query';
import {Link} from 'react-router';
import {getMode} from '../../../data/mode';
import {liveClient} from '../../../data/live/client';
import {Button} from '../../../ui/v7/components';
import {downloadLifeFile, httpUrl, LIFE_INBOX_PAGE_SIZE, listLifeInbox, saveCollection, type LifeInboxItem} from './collections';
import './life.css';

type InboxAction = {kind: 'save' | 'discard' | 'download'; item: LifeInboxItem};

export function LifeInbox({collections, captures}: {collections: boolean; captures: boolean}) {
  const demo = getMode() === 'demo';
  const kinds: ('collection' | 'capture')[] = [];
  if (collections) kinds.push('collection');
  if (captures) kinds.push('capture');
  const cache = useQueryClient();
  const items = useInfiniteQuery({queryKey: ['life-inbox', demo, ...kinds], initialPageParam: 0,
    queryFn: ({pageParam}) => listLifeInbox(demo, kinds, pageParam),
    getNextPageParam: (last, _pages, offset) => last.length > LIFE_INBOX_PAGE_SIZE ? offset + LIFE_INBOX_PAGE_SIZE : undefined,
  });
  const visibleItems = items.data?.pages.flatMap(page => page.slice(0, LIFE_INBOX_PAGE_SIZE));
  const action = useMutation({
    mutationFn: async ({kind, item}: InboxAction) => {
      if (kind === 'save' && item.kind === 'collection') return saveCollection(demo, item);
      if (kind === 'discard') {
        const {error} = await liveClient().rpc('life_discard_capture', {p_id: item.id});
        if (error) throw new Error('Capture could not be discarded');
      } else if (kind === 'download' && item.kind === 'capture' && item.payload.type === 'file') {
        const {data, error} = await liveClient().rpc('life_capture_file', {p_id: item.id});
        if (error || typeof data !== 'string') throw new Error('Capture file could not be downloaded');
        const bytes = Uint8Array.from(atob(data), char => char.charCodeAt(0));
        downloadLifeFile(item.payload.name, new Blob([bytes], {type: 'application/octet-stream'}));
      }
    },
    onSuccess: async (_, {kind}) => {
      if (kind === 'download') return;
      await cache.invalidateQueries({queryKey: ['life-inbox']});
      await cache.invalidateQueries({queryKey: ['life-needs-review']});
      if (kind === 'save') await cache.invalidateQueries({queryKey: ['life-collections']});
    },
  });
  return <section className="life-data-panel" aria-labelledby="life-inbox-heading">
    <h2 id="life-inbox-heading">Life Inbox</h2>
    {collections && <nav className="life-data-links" aria-label="Life pages">
      <Link to="/life/web">Web</Link><Link to="/life/memory">Memory</Link>
    </nav>}
    {items.isPending && <p role="status">Loading Life items…</p>}
    {items.isError && !items.isFetchNextPageError && <p role="alert">Life Inbox items could not be loaded. <Button onClick={() => void items.refetch()}>Retry</Button></p>}
    {visibleItems?.length === 0 && <p>No Life items waiting.</p>}
    {action.isError && <p role="alert">{action.error.message}</p>}
    {action.isSuccess && action.variables.kind === 'save' && <p role="status">Collection saved.</p>}
    <ul className="life-data-list">{visibleItems?.map(item => <li key={item.id}>
      <h3>{item.title}</h3>
      {item.kind === 'collection' ? <>
        <p>Collection · {Array.isArray(item.payload.rows) ? item.payload.rows.length : 0} links and notes</p>
        <Button onClick={() => action.mutate({kind: 'save', item})} disabled={action.isPending}>Save collection</Button>
      </> : <>
        {item.payload.type === 'text' && <p className="life-data-copy">{item.payload.text}</p>}
        {item.payload.type === 'url' && <p><a href={httpUrl(item.payload.url)} target="_blank" rel="noreferrer">{item.payload.url}</a></p>}
        {item.payload.type === 'file' && <Button variant="secondary" disabled={action.isPending}
          onClick={() => action.mutate({kind: 'download', item})}>Download {item.payload.name}</Button>}
        <Button variant="secondary" onClick={() => action.mutate({kind: 'discard', item})} disabled={action.isPending}>Discard capture</Button>
      </>}
    </li>)}</ul>
    {items.isFetchNextPageError && <p role="alert">More Life items could not be loaded.</p>}
    {items.hasNextPage && <Button variant="secondary" loading={items.isFetchingNextPage}
      onClick={() => void items.fetchNextPage()}>Load more Life items</Button>}
  </section>;
}
