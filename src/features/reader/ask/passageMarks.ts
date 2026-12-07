import { saveReaderMark } from '../tools/markStore';
import type { Passage } from './model';

export function savePassageMark(owner: string, book: string, passage: Passage, operationId: string, note: string) {
  return saveReaderMark(owner, {
    operationId, resource: 'reader_marks', operation: 'create', expectedVersion: 0,
    target: { source_id: book, id: operationId },
    patch: { section_id: passage.sectionId, layer: passage.layer, anchor: passage.anchor, kind: 'note', note },
  });
}
