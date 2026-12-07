import {LemmaError} from '../../../data/api';
import type {ReaderMark} from '../../../data/reader';

/** Match the existing notes.front varchar(1500) limit before proposing a card. */
export function highlightProposal(mark: ReaderMark, sectionTitle: string, source: string | null, page = mark.anchor.page) {
  if (mark.kind !== 'highlight' || !mark.anchor.exact.trim()) throw new LemmaError('invalid', 'Select a highlight with a quote.');
  const prefix = 'Recall the highlighted statement from ';
  const title = Array.from(sectionTitle).slice(0, 1500 - prefix.length - 1).join('');
  return {
    front: prefix + title + '.', back: mark.anchor.exact, type: 'basic', kind: 'other',
    ...(source ? {source} : {}),
    ...(page ? {page: String(page)} : {}),
  };
}
