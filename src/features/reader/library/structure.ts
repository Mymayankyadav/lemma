import type { ReaderSectionInput } from '../../../data/reader';
import { MAX_SOURCE_FILE_BYTES } from '../../../pdf/validate';
import { MAX_READER_SECTIONS, parseReaderPdf, type ReaderBlock, type ReaderDocument, type ReaderInline, type ReaderSection } from '../../../reader/doc';
import type { IngestResult } from '../../../pdf/ingest';
import { MAX_PAGE_CHARS, splitTextSource } from '../../../pdf/text-source';
import { cleanTex, TexCursor, verbatimEnvs } from '../../../reader/doc/latex-syntax';
import { originalSectionAnchor, SCANNED_STRUCTURE_ANCHOR } from './model';

const CONTENT_LIMIT = 60_000;
const SCAN_CHILD_ORDER = 2_000_000_000;
const SCAN_ORDER_PAGES = Math.floor(SCAN_CHILD_ORDER / MAX_READER_SECTIONS);
const theoremKinds = new Set(['theorem', 'definition', 'lemma', 'proposition', 'corollary']);

function codeFence(code: string, minimum: number) {
  let width = minimum;
  for (const run of code.matchAll(/`+/g)) width = Math.max(width, run[0].length + 1);
  return '`'.repeat(width);
}

function inlines(items: ReaderInline[]): string {
  return items.map(item => {
    switch (item.type) {
      case 'emphasis': return `*${inlines(item.content)}*`;
      case 'strong': return `**${inlines(item.content)}**`;
      case 'link': return `[${inlines(item.content)}](<${item.href.replace(/[<>\r\n]/g, encodeURIComponent)}>)`;
      case 'math': return `$${item.tex}$`;
      case 'mathml': return item.mathml;
      case 'code': { const fence = codeFence(item.text, 1); return `${fence} ${item.text} ${fence}`; }
      case 'reference': return item.content ? inlines(item.content) : item.text;
      default: return item.text;
    }
  }).join('');
}

function heading(block: Extract<ReaderBlock, { type: 'theorem' }>) {
  const label = block.name ?? block.kind[0].toUpperCase() + block.kind.slice(1);
  return [label, block.number, block.title].filter(Boolean).join(' ');
}

function blockText(block: ReaderBlock): string {
  switch (block.type) {
    case 'heading': return `${'#'.repeat(Math.min(6, Math.max(1, block.level)))} ${inlines(block.content)}`;
    case 'paragraph': return inlines(block.content);
    case 'theorem': return `**${heading(block)}**\n\n${blocksText(block.blocks)}`;
    case 'proof': return `**${block.title ?? 'Proof'}**\n\n${blocksText(block.blocks)}`;
    case 'equation': return block.tex ? `$$\n${block.tex}\n$$${block.number ? `\n\n(${block.number})` : ''}` : block.mathml ?? block.text ?? '';
    case 'list': return block.items.map((item, index) => {
      const marker = block.ordered ? `${(block.start ?? 1) + index}. ` : '- ';
      const [first, ...rest] = blocksText(item).split('\n');
      return marker + first + rest.map(line => '\n' + ' '.repeat(marker.length) + line).join('');
    }).join('\n');
    case 'quote': return blocksText(block.blocks).split('\n').map(line => `> ${line}`).join('\n');
    case 'code': { const fence = codeFence(block.text, 3); return `${fence}${block.language ?? ''}\n${block.text}\n${fence}`; }
    case 'figure': {
      const caption = [block.number ? `Figure ${block.number}` : '', inlines(block.caption) || block.alt].filter(Boolean).join(' · ');
      return [caption, inlines(block.body ?? []), blocksText(block.blocks ?? [])].filter(Boolean).join('\n\n');
    }
    case 'table': {
      const rows = block.rows.map(row => '| ' + row.map(cell => inlines(cell).replaceAll('|', '\\|')).join(' | ') + ' |');
      if (rows.length) rows.splice(1, 0, '| ' + block.rows[0].map(() => '---').join(' | ') + ' |');
      return [inlines(block.caption ?? []), rows.join('\n')].filter(Boolean).join('\n\n');
    }
    case 'footnote': return `[^${block.number}]: ${blocksText(block.blocks).replaceAll('\n', '\n    ')}`;
  }
}

const blocksText = (blocks: ReaderBlock[]): string => blocks.map(blockText).filter(Boolean).join('\n\n').replaceAll('\0', '');

/** OS-L30 IDs are document-local. Keep a stable UUID within the source for first-open races and links. */
export async function readerSectionId(sourceId: string, documentId: string): Promise<string> {
  const digest = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(`${sourceId}:${documentId}`));
  const bytes = new Uint8Array(digest, 0, 16);
  bytes[6] = 0x80 | (bytes[6] & 0x0f);
  bytes[8] = 0x80 | (bytes[8] & 0x3f);
  const hex = Array.from(bytes, byte => byte.toString(16).padStart(2, '0')).join('');
  return `${hex.slice(0, 8)}-${hex.slice(8, 12)}-${hex.slice(12, 16)}-${hex.slice(16, 20)}-${hex.slice(20)}`;
}

/** A scan still has original pages before it has transcribed text. Keep its outline when available. */
export async function pdfStructure(extracted: IngestResult): Promise<ReaderDocument | null> {
  if (!extracted.pageCount) return null;
  const document = await parseReaderPdf(extracted);
  if (document.sections.length || extracted.hasText) return document;
  return { ...document, sections: [{
    id: 'pdf-original-pages', title: 'Original pages', kind: 'section', pageFrom: 1, pageTo: extracted.pageCount,
    children: [], blocks: [], words: 0, minutes: { original: 0, explained: 0, crash: 0 },
  }] };
}

function splitBody(body: string, max = CONTENT_LIMIT): string[] {
  const parts: string[] = [];
  let offset = 0;
  while (body.length - offset > max) {
    let end = body.lastIndexOf('\n\n', offset + max - 2);
    end = end > offset + max / 2 ? end + 2 : offset + max;
    if ((body.codePointAt(end - 1) ?? 0) > 0xffff) end--;
    parts.push(body.slice(offset, end));
    offset = end;
  }
  return [...parts, body.slice(offset)];
}

function nestedBlocks(block: ReaderBlock): ReaderBlock[] {
  if ('blocks' in block) return block.blocks ?? [];
  return block.type === 'list' ? block.items.flat() : [];
}

function theoremBlocks(blocks: ReaderBlock[]): Extract<ReaderBlock, { type: 'theorem' }>[] {
  return blocks.flatMap(block => [
    ...(block.type === 'theorem' && theoremKinds.has(block.kind) ? [block] : []),
    ...theoremBlocks(nestedBlocks(block)),
  ]);
}

export async function structureRows(document: ReaderDocument, sourceId: string, scan = false): Promise<ReaderSectionInput[]> {
  // A first transcription must not change the identity of a digital PDF's chapters.
  scan ||= document.format === 'pdf';
  const drafts: (Omit<ReaderSectionInput, 'id' | 'parent_id'> & { key: string; parent: string | null })[] = [];
  const matches = new Map<string, number>();
  const texLabels = new Map<string, string[]>();
  if (document.format === 'latex') for (const [label, location] of Object.entries(document.references)) {
    const labels = texLabels.get(location.blockId) ?? [];
    labels.push(label); texLabels.set(location.blockId, labels);
  }

  // A later transcription can reveal a heading in front of the first saved chapter.
  // Key scanned headings by their own page and heading rather than their parser position.
  function scanKey(page: number | undefined, kind: string, label: string | undefined, title: string) {
    const identity = JSON.stringify([page, kind, label, title]);
    const copy = matches.get(identity) ?? 0;
    matches.set(identity, copy + 1);
    return `scan:${identity}:${copy}`;
  }

  type Tail = { section: ReaderSection; key: string; title: string; continued: string[] };
  function appendTail({ section, key, title, continued }: Tail) {
    const childOrder = scan ? SCAN_CHILD_ORDER : section.children.length;
    for (const [i, part] of continued.entries()) drafts.push({
      key: `${key}-continued-${i}`, parent: key, ord: childOrder + i,
      kind: 'other', title: `${title} (continued)`, body: part,
    });
    for (const [i, block] of theoremBlocks(section.blocks).entries()) {
      const title = heading(block);
      const blockKey = scan ? scanKey(block.page, block.kind, block.number, title) : block.id;
      const authoredLabel = texLabels.get(block.id)?.find(label => label !== `${block.name} ${block.number}`);
      drafts.push({
        key: blockKey, parent: key, ord: childOrder + continued.length + i,
        kind: block.kind, title, label: block.number ?? null, anchor: authoredLabel ?? blockKey,
        body: splitBody(blocksText(block.blocks))[0], page_from: block.page ?? null, page_to: block.page ?? null,
      });
    }
  }
  const frame = (sections: ReaderSection[], parent: string | null, tail?: Tail) => ({ sections, parent, tail, index: 0,
    usePageOrder: scan && sections.every(section => (section.pageFrom ?? 1) <= SCAN_ORDER_PAGES), pageOrders: new Map<number, number>() });
  const stack = [frame(document.sections, null)];
  while (stack.length) {
      const current = stack.at(-1)!;
      if (current.index === current.sections.length) {
        stack.pop();
        if (current.tail) appendTail(current.tail);
        continue;
      }
      const index = current.index++, section = current.sections[index];
      const { parent, usePageOrder, pageOrders } = current;
      const title = section.title.trim() || document.title?.trim() || 'Text';
      const [body, ...continued] = splitBody(blocksText(section.blocks));
      const page = section.pageFrom ?? 1;
      const label = section.number ?? section.label;
      const key = scan ? scanKey(section.pageFrom, section.kind, label, title) : section.id;
      const onPage = pageOrders.get(page) ?? 0;
      pageOrders.set(page, onPage + 1);
      const ord = usePageOrder ? (page - 1) * MAX_READER_SECTIONS + onPage : index;
      drafts.push({
        key, parent, ord, kind: section.kind, title, body,
        label: label ?? null,
        anchor: section.label ?? key,
        page_from: section.pageFrom ?? null,
        page_to: section.pageFrom === undefined ? null : section.pageTo ?? section.pageFrom,
        words: section.words, minutes: section.minutes,
      });
      stack.push(frame(section.children, key, { section, key, title, continued }));
  }
  const ids = new Map(await Promise.all(drafts.map(async ({ key }) => [key, await readerSectionId(sourceId, key)] as const)));
  return drafts.map(({ key, parent, ...row }) => ({ ...row, id: ids.get(key)!, parent_id: parent ? ids.get(parent)! : null }));
}

/** Preserve reading-data identities when corrected text changes the parser's sequential IDs. */
export async function reconcileTextSections(rows: ReaderSectionInput[], saved: ReaderSectionInput[], sourceId: string,
  baseVersion: number, format: ReaderDocument['format']) {
  const group = (items: ReaderSectionInput[], key: (row: ReaderSectionInput) => string) => {
    const result = new Map<string, ReaderSectionInput[]>();
    for (const row of items) { const value = key(row), found = result.get(value) ?? []; found.push(row); result.set(value, found); }
    return result;
  };
  const parent = (row: ReaderSectionInput) => row.parent_id ?? '';
  const incoming = group(rows, parent), previous = group(saved, parent), oldById = new Map(saved.map(row => [row.id, row]));
  const label = (row: ReaderSectionInput) => {
    const anchor = originalSectionAnchor(row.anchor);
    return format === 'latex' && anchor && !/^(?:section-\d+|block-\d+|text:)/.test(anchor) ? JSON.stringify([row.kind, anchor]) : '';
  };
  const title = (row: ReaderSectionInput) => JSON.stringify([row.kind, row.title]);
  // Theorem display numbers change on insertion; their authored body does not.
  const content = (row: ReaderSectionInput) => {
    const name = theoremKinds.has(row.kind) && row.label
      ? row.title.endsWith(` ${row.label}`) ? row.title.slice(0, -row.label.length - 1) : row.title.replace(` ${row.label} `, ' ')
      : row.title;
    return JSON.stringify([row.kind, name, row.body ?? '']);
  };
  const passage = (row: ReaderSectionInput) => {
    const body = (row.body ?? '').replace(/^#{1,6}[ \t]+[^\n]*(?:\n\n|$)/, '');
    return body.trim() ? JSON.stringify([row.kind, body]) : '';
  };
  const used = new Set<string>(), matches = new Map<ReaderSectionInput, ReaderSectionInput>();
  const reserve = (row: ReaderSectionInput, prior: ReaderSectionInput) => {
    if (matches.has(row) || used.has(prior.id)) return;
    matches.set(row, prior);
    used.add(prior.id);
  };
  const reserveUnique = (before: Map<string, ReaderSectionInput[]>, after: Map<string, ReaderSectionInput[]>) => {
    for (const [key, next] of after) {
      const prior = before.get(key);
      if (prior?.length === 1 && next.length === 1) reserve(next[0], prior[0]);
    }
  };
  reserveUnique(group(saved.filter(row => label(row)), label), group(rows.filter(row => label(row)), label));
  const pending = [{ rows: incoming.get('') ?? [], parentId: null as string | null }];
  while (pending.length) {
    const current = pending.pop()!, siblings = current.rows.slice().sort((a, b) => a.ord - b.ord);
    const old = (previous.get(current.parentId ?? '') ?? []).slice().sort((a, b) => a.ord - b.ord);
    // Reserve the strongest matches across the whole sibling group before
    // an inserted chapter can claim the ID of a renamed chapter by title.
    const oldContent = group(old, content);
    for (const [key, next] of group(siblings, content)) {
      const prior = oldContent.get(key);
      if (prior?.length !== next.length) continue;
      next.forEach((row, index) => reserve(row, prior[index]));
    }
    reserveUnique(group(old.filter(row => passage(row)), passage), group(siblings.filter(row => passage(row)), passage));
    reserveUnique(group(old, title), group(siblings.filter(row => !theoremKinds.has(row.kind)), title));
    for (const [index, row] of siblings.entries()) {
      const originalId = row.id;
      const authored = label(row);
      const match = matches.get(row);
      row.parent_id = current.parentId;
      if (match) row.id = match.id;
      else row.id = await readerSectionId(sourceId, JSON.stringify(['text-section-v1', baseVersion,
        current.parentId, authored || title(row), row.body ?? '', index]));
      if (!authored && !row.anchor) row.anchor = `text:${row.id}`;
      pending.push({ rows: incoming.get(originalId) ?? [], parentId: row.id });
    }
    // Gaps are valid in OS-L29. Keep existing ordinals whenever inserted rows
    // fit between them, so untouched chapters do not invalidate their layers.
    const fixed = siblings.map(row => {
      const prior = oldById.get(row.id);
      return prior && parent(prior) === (current.parentId ?? '') ? prior.ord : null;
    });
    let lower = -1, start = 0, possible = true;
    const orders: number[] = [];
    for (let end = 0; end <= siblings.length; end++) {
      if (end === siblings.length && start === end) break;
      if (end < siblings.length && fixed[end] === null) continue;
      const upper = end < siblings.length ? fixed[end]! : 2_147_483_647;
      const step = Math.min(1024, Math.floor((upper - lower) / (end - start + 1)));
      if (upper <= lower || step < 1) { possible = false; break; }
      for (let index = start; index < end; index++) orders[index] = lower + step * (index - start + 1);
      if (end < siblings.length) orders[end] = upper;
      lower = upper; start = end + 1;
    }
    siblings.forEach((row, index) => { row.ord = possible ? orders[index] : (index + 1) * 1024; });
  }
}

/** Corrected PDF headings retain reading data at the same unambiguous physical location. */
export async function reconcilePdfSections(rows: ReaderSectionInput[], saved: ReaderSectionInput[], sourceId: string, baseVersion: number) {
  const group = (items: ReaderSectionInput[], key: (row: ReaderSectionInput) => string) => {
    const result = new Map<string, ReaderSectionInput[]>();
    for (const row of items) { const value = key(row), found = result.get(value) ?? []; found.push(row); result.set(value, found); }
    return result;
  };
  const parent = (row: ReaderSectionInput) => row.parent_id ?? '';
  const incoming = group(rows, parent), previous = group(saved, parent), savedIds = new Set(saved.map(row => row.id));
  const location = (row: ReaderSectionInput) => JSON.stringify([row.page_from ?? null, row.kind, row.label ?? null]);
  const heading = (row: ReaderSectionInput) => JSON.stringify([location(row), row.title]);
  const content = (row: ReaderSectionInput) => JSON.stringify([heading(row), row.body ?? '']);
  const pending = [{ rows: incoming.get('') ?? [], parentId: null as string | null }];
  while (pending.length) {
    const current = pending.pop()!, siblings = current.rows.slice().sort((a, b) => a.ord - b.ord);
    const old = (previous.get(current.parentId ?? '') ?? []).slice().sort((a, b) => a.ord - b.ord);
    const matches = new Map<ReaderSectionInput, ReaderSectionInput>(), used = new Set<string>();
    for (const key of [content, heading, location]) {
      const before = group(old.filter(row => !used.has(row.id)), key);
      const after = group(siblings.filter(row => !matches.has(row)), key);
      for (const [value, next] of after) {
        const prior = before.get(value);
        if (!prior || prior.length !== next.length || (key !== content && next.length !== 1)) continue;
        if (key === location && next[0].page_from == null && next[0].kind !== 'other') continue;
        next.forEach((row, index) => { matches.set(row, prior[index]); used.add(prior[index].id); });
      }
    }
    for (const [index, row] of siblings.entries()) {
      const originalId = row.id, match = matches.get(row);
      row.parent_id = current.parentId;
      if (match) row.id = match.id;
      // A changed cohort of identical headings has no safe old identity to reuse.
      else if (savedIds.has(row.id)) row.id = await readerSectionId(sourceId,
        JSON.stringify(['pdf-section-v1', baseVersion, current.parentId, originalId, index]));
      pending.push({ rows: incoming.get(originalId) ?? [], parentId: row.id });
    }
  }
}

/** Recover original TeX setup without treating comments or literal examples as a document boundary. */
export function texPreamble(source: string): string | null {
  const cursor = new TexCursor(cleanTex(source));
  const tokens = /\\([A-Za-z@]+\*?|[^\n])|[{}]/g;
  let depth = 0;
  for (let token = tokens.exec(cursor.source); token; token = tokens.exec(cursor.source)) {
    cursor.index = tokens.lastIndex;
    const command = token[1];
    if (command === 'begin') {
      const name = cursor.argument()?.trim();
      if (!depth && name === 'document') return cursor.source.slice(0, cursor.index);
      if (name && verbatimEnvs.has(name)) cursor.environment(name, true);
    } else if (command === 'verb' || command === 'verb*') cursor.verbatim();
    else if (command === 'url' || command === 'href') cursor.argument();
    else if (token[0] === '{') depth++;
    else if (token[0] === '}') depth = Math.max(0, depth - 1);
    tokens.lastIndex = cursor.index;
  }
  return null;
}

/** Record each transcribed page once so a later batch leaves unrelated section anchors intact. */
export function markScanSections(sections: ReaderSectionInput[], transcribedPages: number[]) {
  const starts = sections.filter(section => section.page_from != null && !theoremKinds.has(section.kind))
    .sort((a, b) => a.page_from! - b.page_from!);
  const ordered = starts.length ? starts : sections.slice(0, 1);
  const counts = ordered.map(() => 0);
  let index = 0;
  for (const page of transcribedPages) {
    while (index + 1 < ordered.length && page >= ordered[index + 1].page_from!) index++;
    counts[index]++;
  }
  for (const [i, section] of ordered.entries()) {
    section.anchor = `${SCANNED_STRUCTURE_ANCHOR}:section:${counts[i]}:${section.anchor ?? ''}`;
  }
}

/** Searchable text for legacy source pages when the native file is EPUB or a LaTeX archive. */
export function documentPages(document: ReaderDocument) {
  const pages: { page: number; label: string; body: string }[] = [];
  const outline: { title: string; page: number; level: number }[] = [];
  const stack = document.sections.map(section => ({ section, level: 0 })).reverse();
  while (stack.length) {
      const { section, level } = stack.pop()!;
      if (section.title) outline.push({ title: section.title.slice(0, 200), page: pages.length + 1, level });
      for (const body of splitBody(blocksText(section.blocks), 8_000)) {
        const page = pages.length + 1;
        pages.push({ page, label: String(page), body });
      }
      for (let i = section.children.length - 1; i >= 0; i--) stack.push({ section: section.children[i], level: level + 1 });
  }
  return { pages, outline, pageCount: pages.length, hasText: pages.some(page => !!page.body.trim()) };
}

/** Recover legacy text cuts without consuming genuine paragraph/heading boundaries. */
export async function indexedText(indexed: IngestResult & { transcribedPages: number[] }, sha?: string | null,
  kind: 'md' | 'tex' = 'md', fallback: 'library' | 'reader' = 'library'): Promise<string> {
  const { pages, outline } = indexed, transcribed = new Set(indexed.transcribedPages), starts = new Set(outline.map(item => item.page));
  const joins = pages.map((page, index) => {
    const next = pages[index + 1];
    return !!next && next.page === page.page + 1 && !starts.has(next.page) && !transcribed.has(page.page) && !transcribed.has(next.page) &&
      !page.body.includes('\n\n') && !next.body.includes('\n\n') &&
      (page.body.length === MAX_PAGE_CHARS || (page.body.length === MAX_PAGE_CHARS - 1 && (next.body.codePointAt(0) ?? 0) > 0xffff));
  });
  const text = (closed: boolean[]) => pages.map((page, index) => page.body + (index === pages.length - 1 ? '' : closed[index] ? '' : '\n\n')).join('');
  const closed = joins.map(() => false), spaced = text(closed);
  if (!joins.some(Boolean)) return spaced;
  // The source hash resolves otherwise indistinguishable full-length paragraphs.
  if (sha && !transcribed.size) {
    for (const candidate of [spaced, text(joins)]) for (const ending of ['\n', '\r\n', '\r']) for (const suffix of ['', ending]) {
      const value = candidate.replaceAll('\n', ending) + suffix;
      const bytes = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(value));
      const hash = Array.from(new Uint8Array(bytes), byte => byte.toString(16).padStart(2, '0')).join('');
      if (hash === sha) return value;
    }
    if (kind === 'md') {
      // A document can mix hard cuts with full-length paragraphs. Only accept
      // a mixed reconstruction when its original checksum proves every choice.
      const cuts = joins.flatMap((join, index) => join ? [index] : []);
      function* masks() {
        if (cuts.length <= 7) {
          for (let mask = 1; mask < 2 ** cuts.length - 1; mask++) {
            const candidate = joins.map(() => false);
            cuts.forEach((cut, bit) => { candidate[cut] = !!(mask & (2 ** bit)); });
            yield candidate;
          }
        } else {
          // Large indexes cannot be searched exponentially. Prioritize single
          // deviations from either extreme and bound the additional hashing.
          for (const cut of cuts.slice(0, 64)) {
            const spacedMask = joins.map(() => false), closedMask = joins.slice();
            spacedMask[cut] = true; closedMask[cut] = false;
            yield spacedMask; yield closedMask;
          }
        }
      }
      let budget = 128 * 1024 * 1024;
      mixed: for (const ending of ['\n', '\r\n', '\r']) for (const suffix of ['', ending]) for (const mask of masks()) {
        const value = text(mask).replaceAll('\n', ending) + suffix;
        const bytes = new TextEncoder().encode(value);
        if (bytes.byteLength > budget) break mixed;
        budget -= bytes.byteLength;
        const digest = await crypto.subtle.digest('SHA-256', bytes);
        const hash = Array.from(new Uint8Array(digest), byte => byte.toString(16).padStart(2, '0')).join('');
        if (hash === sha) return value;
      }
    }
  }
  // Opening Original keeps its hard cuts unless the complete checksum above
  // proved a different layout. Never join across a corrected page.
  if (fallback === 'reader') return text(joins);
  const samePages = (read: IngestResult) => read.pages.length === pages.length && read.pages.every((page, index) => page.body === pages[index].body);
  if (kind === 'tex') {
    // Legacy TeX pages omit the preamble, so its original checksum may be
    // unrecoverable. Reconnect cuts inside a structural command or its argument.
    const candidate = text(joins), cuts: number[] = [];
    let offset = 0;
    for (let i = 0; i < pages.length; i++) {
      offset += pages[i].body.length;
      cuts.push(offset);
      if (!joins[i]) offset += 2;
    }
    const command = /\\(?:part|chapter|(?:sub){0,2}section|(?:sub)?paragraph|begin|end|label|ref|eqref)\*?\s*(?:\[[^\]]*\]\s*)?\{/g;
    let match: RegExpExecArray | null, cut = 0;
    while ((match = command.exec(candidate))) {
      let end = command.lastIndex, depth = 1;
      while (end < candidate.length && depth) {
        const char = candidate[end++];
        if (char === '\\') { end++; continue; }
        if (char === '{') depth++;
        else if (char === '}') depth--;
      }
      if (depth) break;
      while (cut < cuts.length && cuts[cut] <= match.index) cut++;
      while (cut < cuts.length && cuts[cut] < end) { if (joins[cut]) closed[cut] = true; cut++; }
      command.lastIndex = end;
    }
    const recovered = text(closed), replay = splitTextSource(recovered, 'tex');
    return samePages(replay) && outline.every(item => replay.outline.some(row =>
      row.page === item.page && row.title === item.title && row.level === item.level)) ? recovered : spaced;
  }
  // Without original bytes, close only cuts proven to manufacture an outline entry.
  let replay = splitTextSource(spaced, 'md');
  for (let i = 0; i < joins.length; i++) {
    if (!joins[i] || !replay.outline.some(item => item.page === pages[i + 1].page)) continue;
    closed[i] = true;
    const candidate = splitTextSource(text(closed), 'md');
    if (samePages(candidate) && !candidate.outline.some(item => item.page === pages[i + 1].page) &&
        outline.every(item => candidate.outline.some(row => row.page === item.page && row.title === item.title && row.level === item.level))) replay = candidate;
    else closed[i] = false;
  }
  return text(closed);
}

export const indexedMarkdown = (indexed: IngestResult & { transcribedPages: number[] }, sha?: string | null) => indexedText(indexed, sha, 'md');

/** arXiv sometimes supplies a gzip-compressed standalone TeX document. */
export async function readerInput(file: File): Promise<File> {
  if (!/\.tex\.gz$/i.test(file.name)) return file;
  const reader = file.stream().pipeThrough(new DecompressionStream('gzip')).getReader();
  const chunks: Uint8Array<ArrayBuffer>[] = [];
  let total = 0;
  try {
    for (;;) {
      const { value, done } = await reader.read();
      if (done) break;
      total += value.byteLength;
      if (total > MAX_SOURCE_FILE_BYTES) throw new Error('The uncompressed document is larger than 50 MB.');
      chunks.push(new Uint8Array(value));
    }
  } finally { await reader.cancel().catch(() => undefined); }
  return new File(chunks, file.name.slice(0, -3), { type: 'text/x-tex' });
}
