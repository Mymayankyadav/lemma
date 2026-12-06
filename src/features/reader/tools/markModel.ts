import type {ReaderColour, ReaderMark, ReaderMarkKind} from '../../../data/reader';
import type {ReaderBlock, ReaderInline} from '../../../reader/doc';
import type {SectionContent} from '../shared/readingContent';
import {LAYER_TITLE, sectionPath, type ReaderBook, type SectionIndex} from '../shared/readingModel';
import {findMarkQuote, normalizeMarkText} from './markAnchors';

export const markColours = ['yellow', 'pink', 'green', 'blue'] as const satisfies readonly ReaderColour[];
export const markKinds = {highlight: 'Highlight', bookmark: 'Bookmark', note: 'Note'} satisfies Record<ReaderMarkKind, string>;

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

function readingText(blocks: ReaderBlock[]): string {
  return blocks.map(block => {
    switch (block.type) {
      case 'heading': case 'paragraph': return inlineText(block.content);
      case 'theorem': return [block.name ?? block.kind, block.number, block.title, readingText(block.blocks)].filter(Boolean).join(' ');
      case 'proof': return (block.title ? 'Proof · ' + block.title : 'Proof') + ' ' + readingText(block.blocks);
      case 'equation': return [block.tex ?? (block.mathml ? mathText(block.mathml) : block.text),
        block.rows?.length ? block.rows.flatMap(row => row.number ? [equationLabel(row.number)] : []).join(' ') :
          block.number && equationLabel(block.number)].filter(Boolean).join(' ');
      case 'list': return block.items.map(readingText).join(' ');
      case 'quote': return readingText(block.blocks);
      case 'code': return block.text;
      case 'footnote': return block.number + '. ' + readingText(block.blocks);
      case 'figure': return [inlineText(block.body ?? []), readingText(block.blocks ?? []),
        (block.number ? 'Figure ' + block.number + ' · ' : '') + inlineText(block.caption)].join(' ');
      case 'table': return [inlineText(block.caption ?? []), ...block.rows.map(row => row.map(inlineText).join(' '))].join(' ');
    }
  }).join(' ');
}

export type MarkStatus = 'found' | 'missing' | 'ambiguous' | 'location' | 'unverified';

/** Check Marks whose layer is not mounted, using the same math source and text as the reading surface. */
export function layerMarkStatus(mark: ReaderMark, content: SectionContent | undefined, pdf: boolean): MarkStatus {
  if (!mark.anchor.exact) return 'location';
  if (!content) return 'unverified';
  const {page} = mark.anchor;
  const blocks = content[mark.layer]?.blocks ?? [];
  const text = normalizeMarkText(readingText(page ? blocks.filter(block => !block.page || block.page === page) : blocks));
  const result = findMarkQuote(text, mark.anchor).status;
  // Image-only originals can still have a live PDF.js text layer. A rough imported index cannot prove a quote disappeared there.
  return result === 'missing' && pdf && mark.layer === 'original' ? 'unverified' : result;
}

export function filterMarks(marks: ReaderMark[], kind: ReaderMarkKind | '', colour: ReaderColour | '') {
  return marks.filter(mark => (!kind || mark.kind === kind) && (!colour || mark.colour === colour));
}

export function markPath(book: ReaderBook, mark: ReaderMark) {
  return sectionPath(book.id, {sectionId: mark.section_id, page: mark.anchor.page}, mark.layer) + '&mark=' + encodeURIComponent(mark.id);
}

export function markLabel(mark: ReaderMark) {
  const kind = markKinds[mark.kind];
  return (mark.colour ? mark.colour[0].toUpperCase() + mark.colour.slice(1) + ' ' + kind.toLowerCase() : kind) +
    ' · ' + LAYER_TITLE[mark.layer] + (mark.anchor.page ? ' · p. ' + mark.anchor.page : '');
}

const markdownLiteral = (value: string) => value.replace(/[\\`*_\[\]<>#|~]/g, '\\$&');
const markdownLine = (value: string) => markdownLiteral(value.replace(/[\r\n]+/g, ' '));
const markdownQuote = (value: string) => value.split(/\r\n?|\n/).map(line => '> ' + markdownLiteral(line)).join('\n');

export function marksMarkdown(
  book: ReaderBook, index: SectionIndex, marks: ReaderMark[], statusFor: (mark: ReaderMark) => MarkStatus,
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
      output.push('### ' + markLabel(mark));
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
