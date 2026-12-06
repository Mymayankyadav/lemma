import {Link} from 'react-router';
import {Check, Circle, CircleDashed} from 'lucide-react';
import {
  readingProgressKey, sectionPath, type ReaderBook, type ReadingLayer, type ReadingSection, type SectionIndex,
} from '../shared/readingModel';

export default function ReaderContents({book, index, section, layer, onVisit}: {
  book: ReaderBook; index: SectionIndex; section: ReadingSection; layer: ReadingLayer; onVisit?: () => void;
}) {
  const progress = new Map(book.progress.map(row => [readingProgressKey(row.sectionId, row.layer), row]));
  return <nav className="reader-contents" aria-label="Book contents">
    <ol>{index.contents.map(({section: entry, depth}) => {
      const state = progress.get(readingProgressKey(entry.id, layer))?.state;
      const minutes = entry.minutes[layer];
      const current = entry.id === section.id;
      return <li key={entry.id} style={{paddingInlineStart: Math.min(depth, 4) * 10}}>
        <Link to={sectionPath(book.id, {sectionId: entry.id}, layer)} state={{readerFocus: 'heading'}} onClick={onVisit}
          aria-current={current ? 'location' : undefined}>
          {state === 'done' ? <Check aria-label="Read" size={16}/> : current
            ? <CircleDashed aria-hidden="true" size={16}/> : <Circle aria-hidden="true" size={16}/>}
          <span>{entry.label && <>{entry.label} · </>}{entry.title}</span>
          {state && state !== 'unread' && state !== 'done'
            ? <small>{state}</small> : minutes !== undefined ? <small>{Math.max(1, Math.round(minutes))} min</small> : null}
        </Link>
      </li>;
    })}</ol>
  </nav>;
}
