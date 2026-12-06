import type {ReaderBlock, ReaderDocument, ReaderSection} from '../../../reader/doc';
import {locationTarget, textParts, type ReadingReferences} from './readingContent';
import {indexAnchors, type ReadingSection, type ReadingTarget} from './readingModel';

function flatten(sections: ReaderSection[]) {
  const stack = sections.slice().reverse().map(section => ({section, parent: null as string | null}));
  const result: typeof stack = [];
  while (stack.length) {
    const entry = stack.pop()!;
    result.push(entry);
    const {section} = entry;
    for (let i = section.children.length - 1; i >= 0; i--) {
      stack.push({section: section.children[i], parent: section.id});
    }
  }
  return result;
}

const key = (value: string) => value.normalize('NFC').trim().replace(/\s+/g, ' ');

export function indexOriginal(document: ReaderDocument, stored: ReadingSection[]) {
  const sections = new Map<string, string>();
  const originals = new Map<string, ReaderSection>();
  const byAnchor = indexAnchors(stored, section => section.anchor);
  const source = flatten(document.sections);
  const sourceLabels = indexAnchors(source, ({section}) => section.label);
  const sourceIds = new Set(source.map(({section}) => section.id));
  const direct = new Map<string, ReadingSection>();
  for (const {section} of source) {
    const idLabel = sourceLabels.get(section.id);
    const byId = idLabel === undefined || idLabel?.section === section ? byAnchor.get(section.id) : undefined;
    const byLabel = section.label && sourceLabels.get(section.label)?.section === section &&
      (!sourceIds.has(section.label) || section.label === section.id) ? byAnchor.get(section.label) : undefined;
    const target = byId ?? byLabel;
    if (target) direct.set(section.id, target);
  }
  // Reserve known targets before matching repeated chapter titles in reading order.
  const used = new Set([...direct.values()].map(section => section.id));
  const inOrder = [...stored].sort((a, b) => a.ord - b.ord);
  const byParent = new Map<string | null, ReadingSection[]>();
  for (const section of inOrder) {
    const entries = byParent.get(section.parentId) ?? [];
    entries.push(section);
    byParent.set(section.parentId, entries);
  }
  for (const {section, parent} of source) {
    let found = direct.get(section.id);
    if (!found) {
      const parentId = parent ? sections.get(parent) : null;
      const candidates = parentId === undefined ? inOrder : byParent.get(parentId) ?? [];
      const matches = candidates.filter(candidate => !used.has(candidate.id) && candidate.kind === section.kind &&
        key(candidate.title) === key(section.title));
      const numbered = matches.find(candidate => section.number && candidate.label?.replace(/^§\s*/, '') === section.number);
      const paged = matches.find(candidate => section.pageFrom && candidate.pageFrom === section.pageFrom);
      found = numbered ?? paged ?? matches[0];
    }
    if (!found) continue;
    used.add(found.id);
    sections.set(section.id, found.id);
    originals.set(found.id, section);
  }
  return {document, sections, originals};
}

export function indexedSectionBlocks(indexed: ReturnType<typeof indexOriginal>, row: ReadingSection) {
  const direct = indexed.originals.get(row.id);
  if (direct || !row.parentId) return direct?.blocks;
  const parent = indexed.originals.get(row.parentId);
  if (!parent) return undefined;
  // The Library stores theorem children as their own rows. Their typed blocks
  // still belong to the parent in the parsed document.
  const blockId = row.anchor && (indexed.document.references[row.anchor]?.blockId ?? row.anchor);
  const theorems = [...textParts(parent.blocks)].flatMap(({block}) =>
    block.type === 'theorem' && block.kind === row.kind ? [block] : []);
  const anchored = theorems.find(block => block.id === blockId);
  if (anchored) return [anchored];
  const matches = theorems.filter(block => {
    const name = block.name ?? block.kind[0].toUpperCase() + block.kind.slice(1);
    const title = [name, block.number, block.title].filter(Boolean).join(' ');
    return block.page === (row.pageFrom ?? undefined) && key(title) === key(row.title);
  });
  return matches.length === 1 ? matches : undefined;
}

export function bookReferences(stored: ReadingSection[], indexed: ReturnType<typeof indexOriginal> | null): ReadingReferences {
  const names = new Map<string, ReadingTarget>();
  const anchors = indexAnchors(stored, section => section.anchor);
  for (const section of stored) {
    const {id, anchor, label} = section;
    names.set(id, {sectionId: id});
    if (anchor && anchors.get(anchor) === section) names.set(anchor, {sectionId: id});
    if (label && anchors.get(label) !== null && !names.has(label)) names.set(label, {sectionId: id});
  }
  const sections = indexed?.sections ?? new Map<string, string>();
  if (indexed) {
    for (const [name, location] of Object.entries(indexed.document.references)) {
      const target = locationTarget(sections, location);
      if (target) names.set(name, target);
    }
  }
  return {names, sections};
}

export function documentBlocks(doc: ReaderDocument) {
  return flatten(doc.sections).flatMap(({section}) => section.blocks);
}

/** Native imports index virtual pages in the same order as their parsed sections. */
export function nativePageTarget(indexed: ReturnType<typeof indexOriginal>, outline: readonly {title: string; page: number}[]) {
  const sections = flatten(indexed.document.sections);
  const starts: {page: number; target: ReadingTarget}[] = [];
  let cursor = 0;
  for (const {title, page} of outline) {
    const at = sections.findIndex(({section}, index) => index >= cursor && section.title.slice(0, 200) === title);
    if (at < 0) continue;
    cursor = at + 1;
    const {section} = sections[at];
    const sectionId = indexed.sections.get(section.id);
    if (sectionId) starts.push({page, target: {sectionId, anchor: section.blocks[0]?.id}});
  }
  starts.reverse();
  return (page: number) => starts.find(start => start.page <= page)?.target;
}

function pagePartKey({block, text}: {block: ReaderBlock; text: string}) {
  const image = block.type === 'figure' ? block.image ?? block.images?.[0] : undefined;
  // The importer strips NUL bytes from text, leaving distinct keys for image targets.
  return key(text) || (image ? '\0' + image + '\0' : '');
}

/** Virtual text pages retain whole-document IDs and section ownership. */
export function textPageTargets(
  indexed: ReturnType<typeof indexOriginal>, pages: {page: number; document: ReaderDocument}[], outline: readonly {page: number}[],
  outlineTarget?: (page: number) => ReadingTarget | undefined,
) {
  const entries = flatten(indexed.document.sections).flatMap(({section}) => {
    const sectionId = indexed.sections.get(section.id);
    return sectionId ? [...textParts(section.blocks)].map(part => ({block: part.block, text: pagePartKey(part), sectionId})) : [];
  }).filter(entry => entry.text);
  const targets = new Map<number, ReadingTarget>();
  if (!entries.length) return targets;
  const starts = new Set(outline.map(item => item.page));
  const fragments = pages.map(page => ({
    page: page.page, parts: [...textParts(documentBlocks(page.document))].map(part => ({...part, text: pagePartKey(part)})).filter(part => part.text),
  }));
  const runs = [{page: 0, start: 0}];
  let nextHeading = 0;
  for (const fragment of fragments) {
    if (!starts.has(fragment.page)) continue;
    const heading = fragment.parts.find(part => part.block.type === 'heading');
    if (!heading || heading.block.type !== 'heading') continue;
    const level = heading.block.level;
    const start = entries.findIndex((entry, index) => index >= nextHeading && entry.block.type === 'heading' &&
      entry.block.level === level && entry.text === heading.text);
    if (start < 0) continue;
    runs.push({page: fragment.page, start});
    nextHeading = start + 1;
  }
  let runIndex = -1, cursor = 0;
  let spans: {start: number; end: number; target: ReadingTarget}[] = [];
  let source = '';
  for (const fragment of fragments) {
    let current = 0;
    while (current + 1 < runs.length && runs[current + 1].page <= fragment.page) current++;
    if (current !== runIndex) {
      runIndex = current;
      cursor = 0;
      let offset = 0;
      const run = entries.slice(runs[current].start, runs[current + 1]?.start);
      spans = run.map(entry => {
        const start = offset;
        offset += entry.text.length + 1;
        return {start, end: offset - 1, target: {sectionId: entry.sectionId, anchor: entry.block.id}};
      });
      source = run.map(entry => entry.text).join(' ');
    }
    let target: ReadingTarget | undefined;
    for (const part of fragment.parts) {
      const at = source.indexOf(part.text, cursor);
      if (at < 0) continue;
      target ??= spans.find(span => span.start <= at && at < span.end)?.target;
      cursor = at + part.text.length;
    }
    // A chunk can cut a code fence or TeX environment. Its run's heading is
    // still a valid Original anchor when the standalone fragment cannot match.
    const fallback = outlineTarget?.(fragment.page) ?? spans[0]?.target;
    if (target ?? fallback) targets.set(fragment.page, (target ?? fallback)!);
  }
  return targets;
}

export function localDocumentReferences(document: ReaderDocument, sectionId: string): ReadingReferences {
  const sections = new Map(flatten(document.sections).map(({section}) => [section.id, sectionId]));
  const names = new Map<string, ReadingTarget>();
  for (const [name, location] of Object.entries(document.references)) {
    const target = locationTarget(sections, location);
    if (target) names.set(name, target);
  }
  return {names, sections};
}
