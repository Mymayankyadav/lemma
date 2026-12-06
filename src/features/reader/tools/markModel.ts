import type {ReaderColour, ReaderMark, ReaderMarkKind, ReaderQuoteAnchor} from '../../../data/reader';
import type {ReaderBlock, ReaderInline} from '../../../reader/doc';
import type {SectionContent} from '../shared/readingContent';
import {LAYER_TITLE, sectionPath, type ReaderBook, type SectionIndex} from '../shared/readingModel';
import {findMarkQuote, markContextScore, markPageFragments, normalizeMarkText, type MarkFragment} from './markAnchors';

export const markColours = ['yellow', 'pink', 'green', 'blue'] as const satisfies readonly ReaderColour[];
export const markKinds = {highlight: 'Highlight', bookmark: 'Bookmark', note: 'Note'} satisfies Record<ReaderMarkKind, string>;

export function sameMarkAnchor(left: ReaderQuoteAnchor, right: ReaderQuoteAnchor) {
  return left.exact === right.exact && left.prefix === right.prefix && left.suffix === right.suffix &&
    left.start === right.start && left.end === right.end && left.page === right.page;
}

function mathText(markup: string) {
  return new DOMParser().parseFromString(markup, 'text/html').body.textContent ?? '';
}

function inlineText(inlines: ReaderInline[]): string {
  return inlines.map(inline => {
    if ('content' in inline && inline.content) return inlineText(inline.content);
    if (inline.type === 'math') return inline.tex;
    if (inline.type === 'mathml') return mathText(inline.mathml);
    return 'text' in inline ? inline.text : '';
  }).join('');
}

const equationLabel = (number: string) => number.startsWith('(') ? number : '(' + number + ')';

function readingParts(blocks: ReaderBlock[], inheritedPage?: number): {text: string; page?: number}[] {
  return blocks.flatMap(block => {
    const page = block.page ?? inheritedPage;
    const part = (text: string | undefined) => text ? [{text, page}] : [];
    const children = (items: ReaderBlock[]) => readingParts(items, page);
    switch (block.type) {
      case 'heading': case 'paragraph': return part(inlineText(block.content));
      case 'theorem': return [...part([block.name ?? block.kind, block.number, block.title].filter(Boolean).join(' ')), ...children(block.blocks)];
      case 'proof': return [...part(block.title ? 'Proof · ' + block.title : 'Proof'), ...children(block.blocks)];
      case 'equation': return part([block.tex ?? (block.mathml ? mathText(block.mathml) : block.text),
        // ReadingBlocks renders row numbers as adjacent inline spans.
        block.rows?.length ? block.rows.flatMap(row => row.number ? [equationLabel(row.number)] : []).join('') :
          block.number && equationLabel(block.number)].filter(Boolean).join(' '));
      case 'list': return block.items.flatMap(children);
      case 'quote': return children(block.blocks);
      case 'code': return part(block.text);
      case 'footnote': return [...part(block.number + '.'), ...children(block.blocks)];
      case 'figure': return [...part(inlineText(block.body ?? [])), ...children(block.blocks ?? []),
        ...part((block.number ? 'Figure ' + block.number + ' · ' : '') + inlineText(block.caption))];
      case 'table': return part([inlineText(block.caption ?? []), ...block.rows.map(row => row.map(inlineText).join(' '))].join(' '));
    }
  });
}

export type MarkStatus = 'found' | 'missing' | 'ambiguous' | 'location' | 'unverified';
export type MarkLocation = {status: MarkStatus; page?: number; fragments?: MarkFragment[]};

/** A physical transcription can be stronger evidence than an unrelated native duplicate. */
export function transcribedMarkContextScore(mark: ReaderMark, content: SectionContent | undefined, page: number) {
  const blocks = content?.original.blocks ?? [];
  const visible = blocks[0]?.type === 'heading' ? blocks.slice(1) : blocks;
  const text = normalizeMarkText(readingParts(visible).filter(part => part.page === page).map(part => part.text).join(' '));
  const found = findMarkQuote(text, mark.anchor);
  return found.status === 'found' ? markContextScore(text, mark.anchor, found.from, found.to) : 0;
}

/** Check Marks whose layer is not mounted, using the same math source and text as the reading surface. */
export function resolveLayerMark(mark: ReaderMark, content: SectionContent | undefined, pdf: boolean, title?: string): MarkLocation {
  if (!mark.anchor.exact) return {status: 'location', page: mark.anchor.page};
  if (!content) return {status: 'unverified'};
  let blocks = content[mark.layer]?.blocks ?? [];
  const nativePdf = pdf && mark.layer === 'original' && mark.anchor.page !== undefined;
  // The PDF parser's leading outline heading is omitted by the reading view;
  // neither it nor the displayed section title proves text exists on paper.
  if (nativePdf && blocks[0]?.type === 'heading') blocks = blocks.slice(1);
  if (mark.layer === 'original' && title && (!pdf || mark.anchor.page === undefined) && (pdf || blocks[0]?.type !== 'heading')) {
    // A displayed title is not evidence that a native PDF quote moved pages.
    const heading: ReaderBlock = {type: 'heading', id: 'reader-title', level: 1, content: [{type: 'text', text: title}]};
    blocks = [heading, ...blocks.slice(blocks[0]?.type === 'heading' ? 1 : 0)];
  }
  let text = '', previousPage: number | undefined;
  const spans = readingParts(blocks).flatMap(part => {
    const body = normalizeMarkText(part.text);
    if (!body) return [];
    if (text) text += nativePdf && (!part.page || !previousPage ||
      part.page !== previousPage && part.page !== previousPage + 1) ? '\0' : ' ';
    const span = {text: body, page: part.page, start: text.length, end: text.length + body.length};
    text += body;
    previousPage = part.page;
    return [span];
  });
  const pageSpans = nativePdf ? spans.filter(span => span.page === mark.anchor.page) : [];
  const preferred = pageSpans.length ? {from: pageSpans[0].start, to: pageSpans.at(-1)!.end, localOffsets: true} : undefined;
  // Native PDF offsets are page-local. Use the physical page only to break an
  // equal-context tie, so a unique quote can still move to a different page.
  const anchor = nativePdf && !preferred ? {...mark.anchor, start: undefined, end: undefined} : mark.anchor;
  const result = findMarkQuote(text, anchor, preferred);
  if (result.status === 'found') {
    const page = spans.find(span => span.end > result.from)?.page ?? mark.anchor.page;
    if (nativePdf) {
      const fragments = markPageFragments(text, result.from, result.to,
        spans.map(span => ({page: span.page, from: span.start, to: span.end})));
      if (!fragments) return {status: 'unverified'};
      if (fragments.length) return {status: 'found', page, fragments};
    }
    return {status: result.status, page};
  }
  // Transcriptions can dehyphenate or otherwise differ from selectable PDF text.
  // They can confirm a quote, but cannot prove it disappeared from the paper.
  const unverified = pdf && mark.layer === 'original' && mark.anchor.page !== undefined;
  return {status: result.status === 'missing' && unverified ? 'unverified' : result.status};
}

export function layerMarkStatus(mark: ReaderMark, content: SectionContent | undefined, pdf: boolean, title?: string): MarkStatus {
  return resolveLayerMark(mark, content, pdf, title).status;
}

export function filterMarks(marks: ReaderMark[], kind: ReaderMarkKind | '', colour: ReaderColour | '') {
  return marks.filter(mark => (!kind || mark.kind === kind) && (!colour || mark.colour === colour));
}

export function markPath(book: ReaderBook, mark: ReaderMark, page = mark.anchor.page) {
  return sectionPath(book.id, {sectionId: mark.section_id, page}, mark.layer) + '&mark=' + encodeURIComponent(mark.id);
}

export function markLabel(mark: ReaderMark, page = mark.anchor.page) {
  const kind = markKinds[mark.kind];
  return (mark.colour ? mark.colour[0].toUpperCase() + mark.colour.slice(1) + ' ' + kind.toLowerCase() : kind) +
    ' · ' + LAYER_TITLE[mark.layer] + (page ? ' · p. ' + page : '');
}

const markdownLiteral = (value: string) => value.replace(/[\\`*_\[\]<>#|~]/g, '\\$&');
const markdownLine = (value: string) => markdownLiteral(value.replace(/[\r\n]+/g, ' '));
const markdownQuote = (value: string) => value.split(/\r\n?|\n/).map(line => '> ' + markdownLiteral(line)).join('\n');

export function marksMarkdown(
  book: ReaderBook, index: SectionIndex, marks: ReaderMark[], statusFor: (mark: ReaderMark) => MarkStatus,
  pageFor: (mark: ReaderMark) => number | undefined = mark => mark.anchor.page,
) {
  const grouped = new Map<string, ReaderMark[]>();
  for (const mark of marks) {
    if (!grouped.has(mark.section_id)) grouped.set(mark.section_id, []);
    grouped.get(mark.section_id)!.push(mark);
  }
  const entries = [...grouped].sort(([a], [b]) => (index.byId.get(a)?.ord ?? Infinity) - (index.byId.get(b)?.ord ?? Infinity));
  const output = ['# ' + markdownLine(book.title) + ' — Marks'];
  for (const [id, rows] of entries) {
    output.push('## ' + markdownLine(index.byId.get(id)?.title ?? 'Unavailable section'));
    for (const mark of rows) {
      output.push('### ' + markLabel(mark, pageFor(mark)));
      const status = statusFor(mark);
      if (status === 'missing') output.push('Quote no longer found.');
      if (status === 'ambiguous') output.push('Quote matches multiple passages.');
      if (mark.anchor.exact) output.push(markdownQuote(mark.anchor.exact));
      if (mark.note) output.push(markdownQuote(mark.note));
    }
  }
  return output.join('\n\n') + '\n';
}

export function downloadMarks(title: string, markdown: string) {
  const filename = title.replace(/[^\p{L}\p{N}._-]+/gu, '-').replace(/^[.-]+|[.-]+$/g, '').slice(0, 100);
  const url = URL.createObjectURL(new Blob([markdown], {type: 'text/markdown;charset=utf-8'}));
  const link = document.createElement('a');
  link.href = url;
  link.download = (filename || 'Book') + '-marks.md';
  link.click();
  window.setTimeout(() => URL.revokeObjectURL(url), 1000);
}
