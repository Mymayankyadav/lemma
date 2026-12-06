import type {ReactNode} from 'react';
import {Link} from 'react-router';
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
