import { documentBlocks, referenceContext } from './markdown-lexer.ts';

/** OS-L47: bounded, heading-based Markdown import shared with research reports. */
export const MAX_MARKDOWN_BYTES = 256 * 1024;
export const MAX_MARKDOWN_SECTIONS = 256;
const MAX_SECTION_CHARS = 60_000;

export interface MarkdownSection {
  id: string;
  parent_id: string | null;
  ord: number;
  kind: 'section' | 'subsection' | 'other';
  title: string;
  anchor: string;
  body: string;
  words: number;
  minutes: { original: number };
}

export class MarkdownProblem extends Error {}

interface Span {
  start: number;
  end: number;
}

interface Fence extends Span {
  opener: string;
  marker: string;
}

interface Draft {
  level: number;
  title: string;
  parent: number | null;
  start: number;
  end: number;
  atomic: Span[];
  fences: Fence[];
}

function endBeforeBlankLines(source: string, start: number, end: number) {
  let cursor = end;
  while (cursor > start) {
    while (cursor > start && (source[cursor - 1] === ' ' || source[cursor - 1] === '\t')) cursor--;
    if (cursor <= start || source[cursor - 1] !== '\n') break;
    end = --cursor;
  }
  return end;
}

function protectBlock(draft: Draft, type: string, source: string, start: number, end: number) {
  if (type !== 'html' && type !== 'readerDisplay' && type !== 'code' && type !== 'def') return;
  // A terminating newline is separable. A literal of exactly 60,000 characters fits.
  end = endBeforeBlankLines(source, start, end);
  if (type !== 'code') {
    if (end - start > MAX_SECTION_CHARS) {
      if (type === 'def') throw new MarkdownProblem('A link definition exceeds the Reader section limit.');
      throw new MarkdownProblem('A single HTML or display-math block exceeds the 60,000-character Reader section limit.');
    }
    draft.atomic.push({ start, end });
    return;
  }
  const raw = source.slice(start, end);
  const opening = /^ {0,3}(`{3,}|~{3,})[^\n]*/.exec(raw);
  if (!opening) return; // Indented code has no delimiter to carry.
  const opener = opening[0] + '\n';
  const contentStart = start + opener.length;
  draft.atomic.push({ start, end: Math.min(end, contentStart) });
  draft.fences.push({ start: contentStart, end, opener, marker: opening[1] });
  const closing = /\n {0,3}(`{3,}|~{3,})[\t ]*$/.exec(raw);
  if (closing && closing[1][0] === opening[1][0] && closing[1].length >= opening[1].length) {
    draft.atomic.push({ start: start + closing.index + 1, end });
  }
}

// A hard cut in a long physical code line must not turn either fragment into
// a closing fence. In particular, keep a non-delimiter character with a suffix
// like "~~~" that originally followed ordinary text on the same line.
function fenceCut(source: string, offset: number, cut: number, fence: Fence) {
  const previousNewline = source.lastIndexOf('\n', cut - 1);
  if (previousNewline >= offset) return previousNewline + 1;
  const nextNewline = source.indexOf('\n', cut);
  const end = nextNewline < 0 ? source.length : nextNewline;
  const closes = (piece: string) => {
    const match = /^ {0,3}(`{3,}|~{3,})[\t ]*$/.exec(piece);
    return match && match[1].startsWith(fence.marker);
  };
  if (closes(source.slice(cut, end))) {
    while (cut > offset && [fence.marker[0], ' ', '\t'].includes(source[cut - 1])) cut--;
    if (cut > offset) cut--;
  }
  if (cut <= offset || closes(source.slice(offset, cut))) {
    throw new MarkdownProblem('A Markdown fence delimiter is too long for a Reader section.');
  }
  return cut;
}

function boundedParts(source: string, draft: Draft, references: (body: string) => string): string[] {
  const raw = source.slice(draft.start, draft.end);
  // Strip boundary blank lines only. Leading indentation can be literal code.
  const start = draft.start + (/^(?:[\t ]*\n)+/.exec(raw)?.[0].length ?? 0);
  const end = endBeforeBlankLines(source, start, draft.end);
  if (end <= start || !raw.trim()) return [''];

  const parts: string[] = [];
  let offset = start;
  while (offset < end) {
    const previous = offset;
    const opener = draft.fences.find(fence => fence.start <= offset && offset < fence.end)?.opener ?? '';
    let room = MAX_SECTION_CHARS - opener.length;
    while (room > 0) {
      let cut = Math.min(offset + room, end);
      if (cut < end) {
        const newline = source.lastIndexOf('\n', cut - 1);
        if (newline >= offset + room / 2) cut = newline + 1;
        const block = draft.atomic.find(block => block.start < cut && cut < block.end);
        if (block) cut = block.end <= offset + room ? block.end : block.start;
        else if (source[cut - 1] !== '\n' && source[cut] !== '\n') {
          const fence = draft.fences.find(fence => fence.start <= cut && cut < fence.end);
          if (fence) cut = fenceCut(source, offset, cut, fence);
        }
        if (/[\uD800-\uDBFF]/.test(source[cut - 1])) cut--;
      }
      if (cut <= offset) break;
      const body = opener + source.slice(offset, cut);
      const context = references(body);
      if (body.length + context.length <= MAX_SECTION_CHARS) {
        parts.push(context + body);
        offset = cut;
        break;
      }
      // A smaller piece may use fewer definitions. Re-evaluate its actual context.
      room = Math.max(MAX_SECTION_CHARS - opener.length - context.length, Math.floor((cut - offset) / 2));
    }
    if (offset === previous) {
      throw new MarkdownProblem('The Markdown delimiters or link definitions exceed the Reader section limit.');
    }
  }
  return parts;
}

async function sectionId(identity: string, index: number): Promise<string> {
  const hash = new Uint8Array(await crypto.subtle.digest('SHA-256', new TextEncoder().encode(`${identity}\0${index}`)));
  hash[6] = (hash[6] & 15) | 0x50;
  hash[8] = (hash[8] & 63) | 0x80;
  const hex = Array.from(hash.slice(0, 16), byte => byte.toString(16).padStart(2, '0')).join('');
  return `${hex.slice(0, 8)}-${hex.slice(8, 12)}-${hex.slice(12, 16)}-${hex.slice(16, 20)}-${hex.slice(20)}`;
}

/** Content stays Markdown. Rendering uses the Reader's existing safe renderer.
 * Pass the run/import identity to preserve section IDs when a write is retried. */
export async function markdownSections(markdown: string, title = 'Research report', identity: string = crypto.randomUUID()): Promise<MarkdownSection[]> {
  if (typeof markdown !== 'string' || !markdown.trim() || markdown.includes('\0')) {
    throw new MarkdownProblem('Choose a non-empty Markdown document without null characters.');
  }
  if (new TextEncoder().encode(markdown).byteLength > MAX_MARKDOWN_BYTES) {
    throw new MarkdownProblem('The Markdown document is larger than 256 KB.');
  }
  const source = markdown.replace(/\r\n?/g, '\n');
  const { tokens, ends } = documentBlocks(source);
  const references = referenceContext(tokens);
  const drafts: Draft[] = [];
  const stack: number[] = [];
  let current: Draft | undefined;
  const begin = (level: number, heading: string, start: number) => {
    while (stack.length && drafts[stack.at(-1)!].level >= level) stack.pop();
    const draft: Draft = { level, title: Array.from(heading.trim()).slice(0, 1000).join('') || title,
      parent: stack.at(-1) ?? null, start, end: start, atomic: [], fences: [] };
    stack.push(drafts.push(draft) - 1);
    if (drafts.length > MAX_MARKDOWN_SECTIONS) throw new MarkdownProblem('The Markdown document has too many headings.');
    return draft;
  };
  let start = 0;
  for (const token of tokens) {
    const end = ends.get(token)!;
    if (token.type === 'heading') {
      current = begin(token.depth, token.text.replace(/[^\S\n]*\n[^\S\n]*/g, ' '), end);
    } else if (current || token.type !== 'space') {
      current ??= begin(0, title, start);
      current.end = end;
      protectBlock(current, token.type, source, start, end);
    }
    start = end;
  }
  const rows: MarkdownSection[] = [];
  const draftIds = await Promise.all(drafts.map((_, index) => sectionId(identity, index)));
  for (const [index, draft] of drafts.entries()) {
    const parts = boundedParts(source, draft, references);
    for (const [part, body] of parts.entries()) {
      if (rows.length >= MAX_MARKDOWN_SECTIONS) throw new MarkdownProblem('The Markdown document needs too many sections.');
      const id = part ? await sectionId(identity, drafts.length + rows.length) : draftIds[index];
      const words = body.trim() ? body.trim().split(/\s+/u).length : 0;
      rows.push({ id, parent_id: part ? draftIds[index] : draft.parent === null ? null : draftIds[draft.parent],
        ord: rows.length, kind: part || draft.level === 0 ? 'other' : draft.level > 1 ? 'subsection' : 'section',
        title: part ? `${draft.title} (continued)` : draft.title, anchor: `markdown-${id}`,
        body, words, minutes: { original: words ? Math.max(1, Math.ceil(words / 200)) : 0 } });
    }
  }
  return rows;
}
