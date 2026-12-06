import { useSyncExternalStore } from 'react';
import { useQuery } from '@tanstack/react-query';
import { Link, useSearchParams } from 'react-router';
import { authOwner, onAccountChange } from '../../../data/authBoundary';
import { readDeviceSession } from '../../../data/deviceSession';
import { getMode } from '../../../data/mode';
import { reader, type ReaderBook } from '../../../data/reader';
import { POLL_MS } from '../ask/model';
import { readPreparation } from '../ask/readerApi';
import ReaderFrame from '../read/ReaderFrame';
import { preparationCoverage } from './claudePreparation';
import './preparation.css';

async function books() {
  const rows: ReaderBook[] = [];
  let offset: number | null = 0;
  while (offset !== null) {
    const page = await reader.listBooks({ offset });
    rows.push(...page.rows);
    offset = page.nextOffset;
  }
  return rows;
}

export default function PreparationPage() {
  const [params] = useSearchParams();
  const owner = useSyncExternalStore(onAccountChange, authOwner, authOwner) ?? readDeviceSession()?.ownerId;
  const book = params.get('book');
  const live = getMode() !== 'demo' && !!owner;
  const list = useQuery({ queryKey: ['reader-library', owner, 'books'], queryFn: books, enabled: live });
  const active = list.data?.find(row => row.source_id === book);
  const prep = useQuery({ queryKey: ['reader-library', owner, 'preparation', book], enabled: live && !!active,
    queryFn: ({ signal }) => readPreparation(owner!, active!.source_id, signal), refetchInterval: POLL_MS });
  const data = prep.data && preparationCoverage(prep.data.sections, prep.data.layers);
  const unit = data && (data.total === 1 ? data.unit : data.unit + 's');

  return <ReaderFrame><div className="reader-library-preparation">
    <h1>Library</h1>
    {!live ? <p>Sign in to see your books.</p> : list.isPending ? <p role="status">Loading your books…</p> : list.isError ?
      <p role="alert">Could not load your books. <button type="button" className="reader-control" onClick={() => { void list.refetch(); }}>Try again</button></p> :
      <>
        {active && <article aria-label={`${active.title} preparation`}>
          <h2>{active.title}</h2>
          {prep.isError ? <p role="alert">Could not load writing progress.</p> : data ?
            <><progress max={Math.max(1, data.total * 2)} value={data.explained + data.crash} aria-label="Claude writing progress"/>
              <ul><li>Explained · {data.explained} of {data.total} {unit}</li><li>Crash · {data.crash} of {data.total} {unit}</li></ul></> :
            <p role="status">Loading writing progress…</p>}
          <Link className="reader-control" to={`/read/${encodeURIComponent(active.source_id)}`}>Open book</Link>
        </article>}
        {book && !active && <p>This book is unavailable in your Library.</p>}
        <h2>Books</h2>
        {list.data.length > 0 ? <ul>{list.data.map(row => <li key={row.source_id}>
          <Link className="reader-text-button" to={`/read?${new URLSearchParams({ book: row.source_id })}`}>{row.title}</Link>
        </li>)}</ul> : <p>No books yet.</p>}
      </>}
  </div></ReaderFrame>;
}
