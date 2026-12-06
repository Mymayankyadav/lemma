import {Link} from 'react-router';
import {Check, Circle, CircleDashed} from 'lucide-react';
import {
  bookReadPercent, LAYER_TITLE, READER_LAYERS, readingProgressKey, sectionPath,
  type ProgressState, type ReaderBook, type ReadingLayer, type ReadingSection, type SectionIndex,
} from '../shared/readingModel';
import './readerContents.css';

const stateLabels: Record<ProgressState, string> = {
  done: 'Done', skimmed: 'Skimmed', reading: 'Reading', skipped: 'Skipped', unread: 'Unread',
};

export default function ReaderContents({book, index, section, layer, onVisit}: {
  book: ReaderBook; index: SectionIndex; section: ReadingSection; layer: ReadingLayer; onVisit?: () => void;
}) {
  const progress = new Map(book.progress.map(row => [readingProgressKey(row.sectionId, row.layer), row.state]));
  const percent = bookReadPercent({...index, contents: index.ordered}, book.progress.filter(row => row.layer === layer));
  return <nav className="reader-contents reader-tools-contents" aria-label="Book contents">
    <div className="reader-contents-progress">
      <span>{LAYER_TITLE[layer]} progress</span><span>{percent}% read</span>
      <progress aria-label={LAYER_TITLE[layer] + ' progress'} max={100} value={percent}/>
    </div>
    <ol>{index.ordered.map(({section: entry, depth}) => {
      const state = progress.get(readingProgressKey(entry.id, layer));
      const current = entry.id === section.id;
      return <li key={entry.id} style={{paddingInlineStart: Math.min(depth, 4) * 6}}>
        <Link className="reader-contents-link" to={sectionPath(book.id, {sectionId: entry.id}, layer)}
          state={{readerFocus: 'heading'}} onClick={onVisit} aria-current={current ? 'location' : undefined}>
          {state === 'done' ? <Check size={16} aria-hidden="true"/> : current
            ? <CircleDashed size={16} aria-hidden="true"/> : <Circle size={16} aria-hidden="true"/>}
          <span>{entry.label && <>{entry.label} · </>}{entry.title}</span>
        </Link>
        <dl className="reader-contents-layers">
          {READER_LAYERS.map(choice => {
            const minutes = entry.minutes[choice];
            const status = progress.get(readingProgressKey(entry.id, choice)) ?? 'unread';
            return <div key={choice}>
              <dt>{LAYER_TITLE[choice]}</dt>
              <dd>{minutes !== undefined && <>{Math.max(1, Math.round(minutes))} min · </>}{stateLabels[status]}</dd>
            </div>;
          })}
        </dl>
      </li>;
    })}</ol>
  </nav>;
}
