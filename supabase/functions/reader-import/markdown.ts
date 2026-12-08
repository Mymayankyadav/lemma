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

interface Draft {
  level: number;
  title: string;
  lines: string[];
  parent: number | null;
}

function sectionBody(lines: string[]): string {
  let start = 0, end = lines.length;
  while (start < end && /^[\t ]*$/.test(lines[start])) start++;
  while (end > start && /^[\t ]*$/.test(lines[end - 1])) end--;
  return lines.slice(start, end).join('\n');
}

const setext = (line: string) => /^ {0,3}(=+|-+)[\t ]*$/.exec(line);
const paragraphLine = (line: string, first: boolean) => line.trim() !== '' &&
  !(first && /^(?: {4}|\t)/.test(line)) &&
  !/^ {0,3}(?:#{1,6}(?:[\t ]|$)|`{3,}|~{3,}|>|[-+*][\t ]|\d+[.)][\t ])/.test(line) &&
  !/^ {0,3}(?:(?:\*[\t ]*){3,}|(?:_[\t ]*){3,}|(?:-[\t ]*){3,})$/.test(line);

function boundedParts(body: string): string[] {
  if (!body) return [''];
  const parts: string[] = [];
  while (body.length > MAX_SECTION_CHARS) {
    let cut = body.lastIndexOf('\n', MAX_SECTION_CHARS - 1);
    if (cut < MAX_SECTION_CHARS / 2) cut = MAX_SECTION_CHARS;
    else cut++;
    // Preserve non-BMP characters when a paragraph needs a hard cut.
    if (cut === MAX_SECTION_CHARS && /[\uD800-\uDBFF]/.test(body[cut - 1])) cut--;
    parts.push(body.slice(0, cut));
    body = body.slice(cut);
  }
  if (body) parts.push(body);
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
  const lines = markdown.replace(/\r\n?/g, '\n').split('\n');
  const drafts: Draft[] = [];
  const stack: number[] = [];
  let current: Draft | undefined;
  let fence: { marker: string; width: number } | undefined;
  let paragraphThrough = -1;
  const begin = (level: number, heading: string) => {
    while (stack.length && drafts[stack.at(-1)!].level >= level) stack.pop();
    current = { level, title: Array.from(heading.trim()).slice(0, 1000).join('') || title, lines: [], parent: stack.at(-1) ?? null };
    const index = drafts.push(current) - 1;
    stack.push(index);
    if (drafts.length > MAX_MARKDOWN_SECTIONS) throw new MarkdownProblem('The Markdown document has too many headings.');
  };
  for (let index = 0; index < lines.length; index++) {
    const line = lines[index];
    const marker = /^ {0,3}(`{3,}|~{3,})(.*)$/.exec(line);
    if (fence) {
      current!.lines.push(line);
      if (marker && marker[1][0] === fence.marker && marker[1].length >= fence.width && !marker[2].trim()) fence = undefined;
      continue;
    }
    if (marker && !(marker[1][0] === '`' && marker[2].includes('`'))) {
      if (!current) begin(0, title);
      current!.lines.push(line);
      fence = { marker: marker[1][0], width: marker[1].length };
      continue;
    }
    const heading = /^ {0,3}(#{1,6})(?:[\t ]+|$)(.*)$/.exec(line);
    if (heading) {
      begin(heading[1].length, heading[2].replace(/[\t ]+#+[\t ]*$/, ''));
      continue;
    }
    if (index > paragraphThrough && paragraphLine(line, true)) {
      let end = index;
      while (end + 1 < lines.length && !setext(lines[end + 1]) && paragraphLine(lines[end + 1], false)) end++;
      paragraphThrough = end;
      const underline = setext(lines[end + 1] ?? '');
      if (underline) {
        begin(underline[1][0] === '=' ? 1 : 2, lines.slice(index, end + 1).map(part => part.trim()).join(' '));
        index = end + 1;
        continue;
      }
    }
    if (!current) {
      if (!line.trim()) continue;
      begin(0, title);
    }
    current!.lines.push(line);
  }
  const rows: MarkdownSection[] = [];
  const draftIds = await Promise.all(drafts.map((_, index) => sectionId(identity, index)));
  for (const [index, draft] of drafts.entries()) {
    const parts = boundedParts(sectionBody(draft.lines));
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
