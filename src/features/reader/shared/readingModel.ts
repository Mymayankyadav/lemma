import type {ReaderQuoteAnchor} from '../../../data/reader';

export const READER_WIDE_WIDTH = 900;
export const READER_LAYERS = ['original', 'explained', 'crash'] as const;
export type ReadingLayer = (typeof READER_LAYERS)[number];
export const LAYER_TITLE: Record<ReadingLayer, string> = {
  original: 'Original', explained: 'Explained', crash: 'Crash',
};

export type ReadingSection = {
  id: string;
  parentId: string | null;
  ord: number;
  kind: string;
  title: string;
  label?: string | null;
  anchor?: string | null;
  pageFrom?: number | null;
  pageTo?: number | null;
  minutes: Partial<Record<ReadingLayer, number>>;
};

export type ReadingAnchor = {
  block: string | null;
  offset: number;
  fraction: number;
  page?: number;
  /** Visible top of an original PDF page, relative to its full rendered height. */
  pdfOffset?: number;
  /** The quote belongs to the wide Original text pane, alongside the selected layer. */
  originalText?: boolean;
  quote?: ReaderQuoteAnchor;
};

export type ReadingPosition = {
  sectionId: string;
  layer: ReadingLayer;
  anchor: ReadingAnchor;
  updatedAt: number;
};

export type ProgressState = 'unread' | 'reading' | 'skimmed' | 'done' | 'skipped';
export type ReadingProgress = {
  sectionId: string;
  layer: ReadingLayer;
  state: ProgressState;
  seconds: number;
};
export type ProgressChange = {
  sectionId: string;
  layer: ReadingLayer;
  seconds: number;
  finished: boolean;
};

export type ReadingTarget = {sectionId: string; anchor?: string; page?: number};
export type ReaderBook = {
  id: string;
  title: string;
  returnTo: string;
  pdf: boolean;
  structureVersion: number;
  pageCount: number | null;
  sections: ReadingSection[];
  position: ReadingPosition | null;
  progress: ReadingProgress[];
};

const textSections = new Set(['part', 'chapter', 'section', 'subsection', 'other']);

export function readerLayout(width: number) {
  return width >= READER_WIDE_WIDTH ? 'wide' : 'phone';
}

export function indexAnchors<T>(entries: readonly T[], anchorFor: (entry: T) => string | null | undefined) {
  const anchors = new Map<string, T | null>();
  for (const entry of entries) {
    const anchor = anchorFor(entry);
    // A bare name shared by multiple sections has no single target.
    if (anchor) anchors.set(anchor, anchors.has(anchor) ? null : entry);
  }
  return anchors;
}

export function indexSections(sections: readonly ReadingSection[]) {
  const byId = new Map(sections.map(section => [section.id, section]));
  const byAnchor = indexAnchors(sections, section => section.anchor);
  const children = new Map<string | null, ReadingSection[]>();
  const byOrder = [...sections].sort((a, b) => a.ord - b.ord);
  for (const section of byOrder) {
    const parent = section.parentId && byId.has(section.parentId) ? section.parentId : null;
    const siblings = children.get(parent) ?? [];
    if (!children.has(parent)) children.set(parent, siblings);
    siblings.push(section);
  }

  const ordered: {section: ReadingSection; depth: number}[] = [];
  const visited = new Set<string>();
  const walk = (roots: ReadingSection[]) => {
    const stack = roots.slice().reverse().map(section => ({section, depth: 0}));
    while (stack.length) {
      const entry = stack.pop()!;
      const {section, depth} = entry;
      if (visited.has(section.id)) continue;
      visited.add(section.id);
      ordered.push(entry);
      const nested = children.get(section.id) ?? [];
      for (let i = nested.length - 1; i >= 0; i--) stack.push({section: nested[i], depth: depth + 1});
    }
  };
  walk(children.get(null) ?? []);
  // Old or partial structures can contain a cycle. Keep their sections reachable.
  walk(byOrder);
  const chapters = ordered.filter(({section}) => textSections.has(section.kind));
  return {byId, byAnchor, ordered, contents: chapters.length ? chapters : ordered};
}

export type SectionIndex = ReturnType<typeof indexSections>;

export function layerFromQuery(value: string | null): ReadingLayer | undefined {
  return READER_LAYERS.find(layer => layer === value);
}

export function pageFromQuery(value: string | null): number | undefined {
  const page = Number(value);
  return Number.isSafeInteger(page) && page > 0 ? page : undefined;
}

export function resolveReadingVisit(
  index: SectionIndex, position: ReadingPosition | null, sectionParam: string | undefined, query: URLSearchParams, targetVisited = false,
  originalTextPane = true,
) {
  const savedSection = position && index.byId.get(position.sectionId);
  const section = sectionParam
    ? index.byId.get(sectionParam) ?? index.byAnchor.get(sectionParam) ?? undefined
    : savedSection || index.contents[0]?.section;
  const saved = section && position?.sectionId === section.id ? position : null;
  const anchor = query.get('anchor') || undefined;
  const page = pageFromQuery(query.get('page'));
  const layer = layerFromQuery(query.get('layer')) ??
    (anchor || page || saved?.anchor.originalText && !originalTextPane ? 'original' : saved?.layer ?? 'original');
  const resume = !!saved && (saved.layer === layer || saved.anchor.originalText && layer === 'original') && (targetVisited || (!anchor && !page));
  const restore = resume ? saved.anchor : null;
  const restoreText = restore?.pdfOffset === undefined && (!!restore?.quote?.exact || restore?.quote?.start !== undefined);
  return {
    section, layer, anchor: resume ? undefined : anchor, page: resume ? undefined : page,
    openPdf: page !== undefined && layer === 'original' && !restoreText, restore,
  };
}

export function sectionPath(book: string, target: ReadingTarget, layer?: ReadingLayer) {
  const query = new URLSearchParams();
  if (layer) query.set('layer', layer);
  if (target.anchor) query.set('anchor', target.anchor);
  if (target.page) query.set('page', String(target.page));
  const params = query.toString();
  return '/read/' + encodeURIComponent(book) + '/' + encodeURIComponent(target.sectionId) + (params ? '?' + params : '');
}

export function siblingSections(index: SectionIndex, section: ReadingSection) {
  const position = index.contents.findIndex(entry => entry.section.id === section.id);
  if (position >= 0) return {previous: index.contents[position - 1]?.section, next: index.contents[position + 1]?.section};
  const inBook = index.ordered.findIndex(entry => entry.section.id === section.id);
  if (inBook < 0) return {previous: undefined, next: undefined};
  const readable = new Set(index.contents.map(entry => entry.section.id));
  return {
    previous: index.ordered.slice(0, inBook).reverse().find(entry => readable.has(entry.section.id))?.section,
    next: index.ordered.slice(inBook + 1).find(entry => readable.has(entry.section.id))?.section,
  };
}

export function chapterFor(index: SectionIndex, section: ReadingSection) {
  const visited = new Set<string>();
  let cursor: ReadingSection | undefined = section;
  while (cursor && !visited.has(cursor.id)) {
    if (cursor.kind === 'chapter' || (!cursor.parentId && cursor !== section)) return cursor;
    visited.add(cursor.id);
    cursor = cursor.parentId ? index.byId.get(cursor.parentId) : undefined;
  }
  return undefined;
}

export function sectionCount(index: SectionIndex, section: ReadingSection) {
  const siblings = index.contents.filter(entry => entry.section.parentId === section.parentId);
  return {number: siblings.findIndex(entry => entry.section.id === section.id) + 1, total: siblings.length};
}

export function bookReadPercent(index: SectionIndex, progress: readonly ReadingProgress[]) {
  const done = new Set(progress.filter(row => row.state === 'done').map(row => row.sectionId));
  const sections = index.contents.filter(({section}) => !['part', 'chapter'].includes(section.kind));
  const denominator = sections.length ? sections : index.contents;
  return denominator.length
    ? Math.round(100 * denominator.filter(({section}) => done.has(section.id)).length / denominator.length)
    : 0;
}

export function applyProgress(previous: ReadingProgress | undefined, change: ProgressChange): ReadingProgress {
  const state = change.finished ? 'done' : (!previous || previous.state === 'unread' ? 'reading' : previous.state);
  return {
    sectionId: change.sectionId,
    layer: change.layer,
    state,
    seconds: (previous?.seconds ?? 0) + change.seconds,
  };
}

export function readingProgressKey(sectionId: string, layer: ReadingLayer) {
  return JSON.stringify([sectionId, layer]);
}
