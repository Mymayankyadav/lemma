import { useEffect, type RefObject } from 'react';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { reader } from '../../../data/reader';
import { passageSelector, quotedRange } from './anchors';
import type { Passage } from './model';
import { readHighlights } from './readerApi';

export async function savePassageMark(book: string, passage: Passage, operationId: string, note?: string) {
  const result = await reader.command({
    operationId, resource: 'reader_marks', operation: 'create', expectedVersion: 0,
    target: { source_id: book, id: operationId },
    patch: {
      section_id: passage.sectionId, layer: passage.layer, anchor: passage.anchor,
      ...(note === undefined ? { kind: 'highlight', colour: 'yellow' } : { kind: 'note', note }),
    },
  });
  if (result.status !== 'ok') throw new Error('The passage changed. Select it again to save your mark.');
}

export function usePassageHighlights(owner: string, book: string, section: string, root: RefObject<HTMLDivElement | null>) {
  const client = useQueryClient();
  const key = ['reader-passage-highlights', owner, book, section];
  const { data: marks } = useQuery({ queryKey: key, queryFn: ({ signal }) => readHighlights(owner, book, section, signal) });
  useEffect(() => {
    const container = root.current;
    if (!container || !marks?.length || typeof Highlight === 'undefined' || !CSS.highlights) return;
    const name = 'lemma-reader-passage';
    let frame = 0;
    function paint() {
      const ranges: Range[] = [];
      for (const pane of container!.querySelectorAll<HTMLElement>(passageSelector)) {
        for (const mark of marks!) {
          if (mark.layer !== pane.dataset.readerPassage) continue;
          const range = quotedRange(pane, mark.anchor);
          if (range) ranges.push(range);
        }
      }
      CSS.highlights.set(name, new Highlight(...ranges));
    }
    const observer = new MutationObserver(() => {
      cancelAnimationFrame(frame);
      frame = requestAnimationFrame(paint);
    });
    observer.observe(container, { childList: true, subtree: true, attributes: true, attributeFilter: ['open'] });
    paint();
    return () => { observer.disconnect(); cancelAnimationFrame(frame); CSS.highlights.delete(name); };
  }, [marks, root]);
  return () => client.invalidateQueries({ queryKey: key });
}
