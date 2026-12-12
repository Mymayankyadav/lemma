const graphemes = new Intl.Segmenter(undefined, {granularity: 'grapheme'});

// Each group can be NFC-normalized independently and keeps its source offset.
export function* normalizedGroups(raw: string): Generator<{0: string; index: number}> {
  for (const chunk of raw.matchAll(/\s+|\S+/gu)) {
    if (/^\s/u.test(chunk[0])) {yield chunk; continue;}
    for (const part of graphemes.segment(chunk[0])) yield {0: part.segment, index: chunk.index + part.index};
  }
}
