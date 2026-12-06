import type {ReaderDocument, ReaderSection} from '../../../reader/doc';
import {locationTarget, type ReadingReferences} from './readingContent';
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

export function localDocumentReferences(document: ReaderDocument, sectionId: string): ReadingReferences {
  const sections = new Map(flatten(document.sections).map(({section}) => [section.id, sectionId]));
  const names = new Map<string, ReadingTarget>();
  for (const [name, location] of Object.entries(document.references)) {
    const target = locationTarget(sections, location);
    if (target) names.set(name, target);
  }
  return {names, sections};
}
