import { BookOpen, Check } from 'lucide-react';
import { Link } from 'react-router';
import { libraryBookHref } from './entry';
import { attachedChatUrl, bookKindNames, sourceUploadKind, type LibraryBook, type Layer } from './model';

const labels: Record<Layer, string> = { original: 'Original', explained: 'Explained', crash: 'Crash' };
const outlineKinds = new Set(['part', 'chapter', 'section', 'subsection']);
const prettyDate = new Intl.DateTimeFormat(undefined, { dateStyle: 'medium' });
const quantity = (count: number, one: string, many = one + 's') => `${count} ${count === 1 ? one : many}`;

function cover(book: LibraryBook) {
  return <span className="reader-cover" data-format={book.kind} aria-hidden="true"><BookOpen size={19}/></span>;
}

export function fileDetails(book: LibraryBook) {
  const details = [bookKindNames[book.kind]];
  const hasPhysicalPages = book.kind === 'transcription' || sourceUploadKind(book.source) === 'pdf';
  if (book.pageCount !== null && (hasPhysicalPages || !book.chapters.length)) details.push(quantity(book.pageCount, 'page'));
  if (book.chapters.length) {
    const chapter = book.chapters.some(section => section.kind === 'chapter');
    details.push(quantity(book.chapters.length, chapter ? 'chapter' : 'section'));
  }
  return details.join(' · ');
}

export function BookRows({ books, recent = false }: { books: readonly LibraryBook[]; recent?: boolean }) {
  return <ul className={recent ? 'reader-book-list reader-recent' : 'reader-book-list'}>
    {books.map(book => {
      const { source, lastRead, progress, written } = book;
      return <li key={source.id}>
        <Link to={libraryBookHref(source.id)} className="reader-book-row" data-v7-state="row">
          {cover(book)}
          <span className="reader-book-title"><strong>{source.title}</strong>
            <small>{fileDetails(book)}{!recent && ` · ${source.path.title}`}</small>
            {recent && <progress max={100} value={progress} aria-label={`${source.title} reading progress`}/>}
          </span>
          {!recent && <span className="reader-book-metadata">
            <small>{progress}% read{' · '}{lastRead ? <time dateTime={lastRead}>{prettyDate.format(new Date(lastRead))}</time> : 'Unread'}</small>
            <small>{written.size ? (Object.keys(labels) as Layer[]).filter(layer => written.has(layer)).map(layer => labels[layer]).join(' · ') : 'Awaiting structure'}</small>
          </span>}
        </Link>
      </li>;
    })}
  </ul>;
}

export function BookPreparation({ book, chatUrl, selected = false, readHref, manageHref }: {
  book: LibraryBook;
  chatUrl?: string | null;
  selected?: boolean;
  readHref?: string;
  manageHref?: string;
}) {
  const chat = attachedChatUrl(chatUrl);
  const { source, preparation, chapters, sections, theoremCount } = book;
  const headings = selected ? sections.filter(section => outlineKinds.has(section.kind)) : [];
  const contents = headings.length ? headings : chapters;
  const totals = preparation.total;
  const unit = chapters.some(chapter => chapter.kind === 'chapter') ? 'chapter' : 'section';
  const units = totals === 1 ? unit : unit + 's';
  const progress = totals ? Math.round((preparation.explained + preparation.crash) * 50 / totals) : 0;
  const scanPath = selected && book.scanPageCount !== null && book.scanPageCount < (book.pageCount ?? 0)
    ? `/p/${encodeURIComponent(source.path.slug)}?${new URLSearchParams({ tab: 'sources', source: source.id })}` : null;
  return <article className="reader-preparation" aria-label={`${source.title} preparation`}>
    <header>{cover(book)}<div>
      <p className="reader-preparation-state">{book.awaitingTranscription ? 'Original pages ready' : sections.length ? 'Structure found' : 'Preparing this book'}</p>
      <h2>{source.title}</h2>
      <p>{fileDetails(book)}</p>
    </div></header>
    {sections.length > 0 && !book.awaitingTranscription && <p className="reader-preparation-found"><Check size={17} aria-hidden="true"/>{quantity(chapters.length, unit)} and {quantity(theoremCount, 'theorem or definition', 'theorems and definitions')} found</p>}
    {totals > 0 && <div className="reader-layer-status">
      <progress max={100} value={progress} aria-label="Claude writing progress"/>
      <p>{progress > 0 ? 'Written by Claude' : 'Claude writing progress'}</p>
      <ul><li>Explained · {preparation.explained} of {totals} {units}</li><li>Crash · {preparation.crash} of {totals} {units}</li></ul>
      {preparation.next !== null && (chat || progress > 0) && <p>{unit === 'chapter' ? 'Chapter' : 'Section'} {preparation.next} of {totals} is next</p>}
    </div>}
    {selected && contents.length > 0 && <details open className="reader-contents">
      <summary>Contents</summary>
      <ol>{contents.map(section => <li key={section.id}>{section.title || 'Untitled section'}</li>)}</ol>
    </details>}
    {(readHref || chat || scanPath || manageHref) && <footer>
      {readHref && <Link className="v7-button v7-primary" to={readHref}>Open book</Link>}
      {manageHref && <Link className="v7-button v7-secondary" to={manageHref}>Manage report</Link>}
      {scanPath && <Link className="v7-button v7-secondary" to={scanPath}>Transcribe pages</Link>}
      {chat && <a className="v7-button v7-secondary" href={chat} target="_blank" rel="noreferrer">Open the chat</a>}
    </footer>}
  </article>;
}
