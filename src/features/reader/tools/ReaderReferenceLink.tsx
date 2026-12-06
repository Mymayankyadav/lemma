import type {ReactNode} from 'react';
import {Link} from 'react-router';
import type {WrittenLayer} from '../shared/readingContent';
import {sectionPath, type ReadingLayer, type ReadingTarget} from '../shared/readingModel';
import type {OpenReaderPeek} from './referencePreview';

export default function ReaderReferenceLink({book, target, layer, onReference, children, 'aria-label': label}: {
  book: string; target: ReadingTarget; layer: ReadingLayer; onReference?: OpenReaderPeek;
  children: ReactNode; 'aria-label'?: string;
}) {
  return <Link to={sectionPath(book, target, layer)} state={{readerFocus: 'heading'}} aria-label={label} onClick={event => {
    if (event.defaultPrevented || event.button !== 0 || event.altKey || event.ctrlKey || event.metaKey || event.shiftKey) return;
    if (onReference?.(target, layer, event.currentTarget)) event.preventDefault();
  }}>{children}</Link>;
}

export function OriginalCitations({book, written, onReference}: {book: string; written: WrittenLayer; onReference: OpenReaderPeek}) {
  if (!written.citations.length) return null;
  return <nav className="reader-citations" aria-label="Original citations">
    {/* Page citations carry a physical page or an imported text page's block anchor. */}
    {written.citations.map((citation, index) => <ReaderReferenceLink key={index}
      book={book} target={citation} layer="original"
      onReference={'anchor' in citation || 'page' in citation ? undefined : onReference}>
      {citation.label}
    </ReaderReferenceLink>)}
  </nav>;
}
