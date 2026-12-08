import type { Source } from '../../../data/types';
import { isPdfFile, MAX_SOURCE_FILE_BYTES, textKind } from '../../../pdf/validate';

export type UploadKind = 'pdf' | 'epub' | 'latex' | 'markdown';
export type BookKind = UploadKind | 'arxiv' | 'transcription' | 'source';
export type Layer = 'original' | 'explained' | 'crash';
export type WrittenLayer = Exclude<Layer, 'original'>;
export const SCANNED_STRUCTURE_ANCHOR = 'lemma:scanned-pdf';
const preparationPattern = /^lemma:prepared:(\d+):([a-f0-9-]{36}):([a-f0-9]{64}):(?:pdf-pages:(\d+):)?/;

export function preparationStamp(anchors: Iterable<string | null | undefined>) {
  let latest: { baseVersion: number; operationId: string; fingerprint: string; physicalPageCount?: number } | null = null;
  for (const anchor of anchors) {
    const match = preparationPattern.exec(anchor ?? '');
    if (match && (!latest || Number(match[1]) > latest.baseVersion))
      latest = { baseVersion: Number(match[1]), operationId: match[2], fingerprint: match[3],
        ...(Number.isSafeInteger(Number(match[4])) && Number(match[4]) > 0 ? { physicalPageCount: Number(match[4]) } : {}) };
  }
  return latest;
}

export const originalSectionAnchor = (anchor: string | null | undefined) => (anchor ?? '').replace(preparationPattern, '');

export function scannedPageCount(anchors: Iterable<string | null | undefined>): number | null {
  let count: number | null = null, legacy: number | null = null;
  for (const stored of anchors) {
    const anchor = originalSectionAnchor(stored);
    if (anchor === SCANNED_STRUCTURE_ANCHOR) legacy ??= 0;
    const section = /^lemma:scanned-pdf:section:(\d+):/.exec(anchor ?? '');
    if (section) count = (count ?? 0) + Number(section[1]);
    const whole = /^lemma:scanned-pdf:(\d+)$/.exec(anchor ?? '');
    if (whole) legacy = Math.max(legacy ?? 0, Number(whole[1]));
  }
  return count ?? legacy;
}

export const bookKindNames: Record<BookKind, string> = {
  pdf: 'PDF', epub: 'EPUB', latex: 'LaTeX', markdown: 'Markdown',
  arxiv: 'arXiv', transcription: 'Transcription', source: 'Source',
};

export interface PathChoice { id: string; slug: string; title: string }
export interface LibrarySource extends Source { path: PathChoice; storedName?: string }
export interface SectionSummary {
  id: string;
  sourceId: string;
  parentId: string | null;
  ord: number;
  kind: string;
  title: string;
  anchor?: string | null;
  pageFrom?: number | null;
  pageTo?: number | null;
  minutes?: Partial<Record<Layer, number>>;
}
export interface LayerSummary { sectionId: string; layer: WrittenLayer; author: string; stale: boolean }
export interface ProgressSummary { sourceId?: string; sectionId: string; layer: Layer; state: string; readAt?: string | null; secondsRead?: number }
export interface PositionSummary { sourceId: string; sectionId?: string; layer: Layer; readAt: string }

export interface LibraryData {
  sources: readonly LibrarySource[];
  sections: readonly SectionSummary[];
  preparationAnchors?: readonly Pick<SectionSummary, 'sourceId' | 'anchor'>[];
  layers: readonly LayerSummary[];
  progress: readonly ProgressSummary[];
  positions: readonly PositionSummary[];
}

/** OS-L36 supplies the attached chat URL. Only Claude conversation links are shown. */
export function attachedChatUrl(value?: string | null): string | null {
  if (!value) return null;
  try {
    const url = new URL(value);
    return url.origin === 'https://claude.ai' && !url.username && !url.password && /^\/chat\/[\w-]+\/?$/.test(url.pathname)
      ? url.href : null;
  } catch { return null; }
}

export interface LibraryBook {
  source: LibrarySource;
  kind: BookKind;
  sections: readonly SectionSummary[];
  chapters: readonly SectionSummary[];
  theoremCount: number;
  pageCount: number | null;
  awaitingTranscription: boolean;
  scanPageCount: number | null;
  preparationOperationId?: string;
  lastRead: string | null;
  currentSection?: SectionSummary;
  currentLayer: Layer;
  minutesLeft: number | null;
  unreadSections: readonly SectionSummary[];
  progress: number;
  written: ReadonlySet<Layer>;
  preparation: { total: number; explained: number; crash: number; next: number | null };
}

const structuralKinds = new Set(['part', 'chapter', 'section', 'subsection']);
const theoremKinds = new Set(['theorem', 'definition', 'lemma', 'proposition', 'corollary']);

export function uploadKind(file: Pick<File, 'name' | 'type'>): UploadKind | null {
  if (isPdfFile(file)) return 'pdf';
  if (/\.epub$/i.test(file.name) || file.type === 'application/epub+zip') return 'epub';
  if (/\.(?:zip|tar\.gz|tex\.gz)$/i.test(file.name)) return 'latex';
  const text = textKind(file);
  return text === 'tex' ? 'latex' : text === 'md' ? 'markdown' : null;
}

export function uploadProblem(file: Pick<File, 'name' | 'type' | 'size'>): string | null {
  if (file.size > MAX_SOURCE_FILE_BYTES) return 'Choose a file no larger than 50 MB.';
  if (!file.size) return 'This file is empty and could not be read.';
  if (!uploadKind(file)) return 'Choose a PDF, EPUB, LaTeX archive, .tex, or Markdown file.';
  return null;
}

export function bookKind(source: LibrarySource): BookKind {
  if (/^arxiv [\w.-]+\.(?:pdf|tex|tex\.gz|tar\.gz|zip)$/i.test(source.filename)) return 'arxiv';
  return sourceUploadKind(source) ?? (source.filename ? 'source' : 'transcription');
}

export function sourceUploadKind(source: LibrarySource): UploadKind | null {
  return uploadKind({ name: source.filename, type: '' }) ?? uploadKind({ name: source.storedName ?? '', type: '' });
}

export function importTitle(name: string): string {
  return name.replace(/\.(?:tar\.gz|tex\.gz|pdf|epub|tex|latex|ltx|zip|md|markdown)$/i, '').trim() || 'Untitled source';
}

export function defaultPath(paths: readonly PathChoice[], saved: string | null): string {
  return paths.find(path => path.id === saved)?.id ?? paths[0]?.id ?? '';
}

function byKey<T>(rows: readonly T[], key: (row: T) => string) {
  const groups = new Map<string, T[]>();
  for (const row of rows) {
    const id = key(row), group = groups.get(id);
    if (group) group.push(row);
    else groups.set(id, [row]);
  }
  return groups;
}

function sectionOrder(sections: readonly SectionSummary[]): SectionSummary[] {
  const byParent = byKey(sections, section => section.parentId ?? '');
  const order = (a: SectionSummary, b: SectionSummary) => a.ord - b.ord || a.id.localeCompare(b.id);
  for (const children of byParent.values()) children.sort(order);
  const visited = new Set<string>(), ordered: SectionSummary[] = [];
  function visit(root: SectionSummary) {
    const pending = [root];
    while (pending.length) {
      const section = pending.pop()!;
      if (visited.has(section.id)) continue;
      visited.add(section.id);
      ordered.push(section);
      const children = byParent.get(section.id) ?? [];
      for (let i = children.length - 1; i >= 0; i--) pending.push(children[i]);
    }
  }
  for (const root of byParent.get('') ?? []) visit(root);
  // A saved partial tree should still be visible in the Library.
  for (const section of [...sections].sort(order)) visit(section);
  return ordered;
}

function compareReadTimes(left: string, right: string): number {
  const difference = Date.parse(left) - Date.parse(right);
  if (Number.isFinite(difference) && difference !== 0) return difference;
  if (!Number.isFinite(difference)) return left < right ? -1 : left > right ? 1 : 0;
  // PostgreSQL timestamps retain microseconds beyond JavaScript's milliseconds.
  const fraction = (value: string) => /[T ]\d{2}:\d{2}:\d{2}\.(\d+)/.exec(value)?.[1] ?? '';
  const a = fraction(left), b = fraction(right), width = Math.max(a.length, b.length);
  return a.padEnd(width, '0') < b.padEnd(width, '0') ? -1 : a.padEnd(width, '0') > b.padEnd(width, '0') ? 1 : 0;
}

function savedBooks(data: LibraryData): LibraryBook[] {
  const bySource = byKey(data.sections, section => section.sourceId);
  const preparations = byKey<Pick<SectionSummary, 'sourceId' | 'anchor'>>(data.preparationAnchors ?? data.sections, section => section.sourceId);
  const positions = new Map(data.positions.map(position => [position.sourceId, position]));
  const layers = byKey(data.layers.filter(layer => !layer.stale), layer => layer.sectionId);
  const progress = byKey(data.progress, read => read.sectionId);
  const sectionSources = new Map(data.sections.map(section => [section.id, section.sourceId]));
  const readingHistory = byKey(data.progress, read => read.sourceId ?? sectionSources.get(read.sectionId) ?? '');
  return data.sources.map(source => {
    const kind = bookKind(source);
    const sections = sectionOrder(bySource.get(source.id) ?? []);
    const structure = sections.filter(section => structuralKinds.has(section.kind));
    const numberedChapters = sections.filter(section => section.kind === 'chapter');
    const chapterIds = new Set(numberedChapters.map(section => section.id));
    const children = new Map(structure.map(section => [section.id, section.parentId]));
    const units = structure.length ? structure.filter(section => section.kind !== 'part') : sections;
    // For documents with no chapter headings, the top-level reading sections serve as chapters.
    const unitIds = new Set(units.map(section => section.id));
    const chapters = numberedChapters.length ? numberedChapters : units.filter(section => !section.parentId || !unitIds.has(section.parentId));
    if (!numberedChapters.length) for (const section of chapters) chapterIds.add(section.id);
    const position = positions.get(source.id);
    const progressRows = sections.flatMap(section => progress.get(section.id) ?? []);
    const latest = (readingHistory.get(source.id) ?? []).filter(row => row.readAt)
      .sort((a, b) => compareReadTimes(a.readAt ?? '', b.readAt ?? '')).at(-1);
    const lastRead = [position?.readAt, latest?.readAt].flatMap(value => value ? [value] : []).sort(compareReadTimes).at(-1) ?? null;
    const currentLayer = position?.layer ?? latest?.layer ?? 'original';
    const layerProgress = new Map(progressRows.filter(row => row.layer === currentLayer).map(row => [row.sectionId, row]));
    const unreadSections = units.filter(section => !['done', 'skimmed'].includes(layerProgress.get(section.id)?.state ?? ''));
    const timed = unreadSections.filter(section => (section.minutes?.[currentLayer] ?? 0) > 0);
    const estimate = timed.reduce((total, section) => total + Math.max(1 / 60,
      section.minutes![currentLayer]! - (layerProgress.get(section.id)?.secondsRead ?? 0) / 60), 0);
    const written = new Set<Layer>(sections.length ? ['original'] : []);
    for (const section of sections) for (const layer of layers.get(section.id) ?? []) written.add(layer.layer);

    const members = new Map(chapters.map(chapter => [chapter.id, [chapter]]));
    const chapterFor = new Map<string, string | null>(chapters.map(chapter => [chapter.id, chapter.id]));
    for (const unit of units) {
      if (chapterIds.has(unit.id)) continue;
      let ancestor = unit.parentId;
      const seen = new Set([unit.id]);
      while (ancestor && !seen.has(ancestor) && !chapterFor.has(ancestor)) {
        seen.add(ancestor);
        ancestor = children.get(ancestor) ?? null;
      }
      const chapter = ancestor ? chapterFor.get(ancestor) ?? null : null;
      for (const id of seen) chapterFor.set(id, chapter);
      if (chapter) members.get(chapter)?.push(unit);
    }
    const hasClaudeLayer = (section: SectionSummary, layer: WrittenLayer) => layers.get(section.id)?.some(row => row.layer === layer && row.author === 'claude');
    const complete = (chapter: SectionSummary, layer: WrittenLayer) => {
      const items = members.get(chapter.id) ?? [chapter];
      // Claude may write a whole chapter in its own row, or write each section separately.
      return hasClaudeLayer(chapter, layer) || (items.length > 1 && items.slice(1).every(item => hasClaudeLayer(item, layer)));
    };
    const incomplete = chapters.findIndex(chapter => !complete(chapter, 'explained') || !complete(chapter, 'crash'));
    const scanPageCount = scannedPageCount(sections.map(section => section.anchor));
    const physicalPages = sections.reduce((last, section) => Math.max(last, section.pageTo ?? section.pageFrom ?? 0), 0);
    const stamp = preparationStamp((preparations.get(source.id) ?? []).map(section => section.anchor));
    return {
      source, kind, sections, chapters, lastRead, written, currentLayer, unreadSections,
      currentSection: sections.find(section => section.id === position?.sectionId) ?? sections.find(section => section.id === latest?.sectionId),
      minutesLeft: scanPageCount === 0 || !units.length ? null : unreadSections.length === 0 ? 0 : timed.length ? Math.ceil(estimate) : null,
      theoremCount: sections.filter(section => theoremKinds.has(section.kind)).length,
      pageCount: stamp?.physicalPageCount ?? (sourceUploadKind(source) !== 'pdf' && physicalPages > 0 ? physicalPages : source.pageCount),
      awaitingTranscription: scanPageCount === 0,
      scanPageCount,
      preparationOperationId: stamp?.operationId,
      progress: units.length ? Math.round(100 * (units.length - unreadSections.length) / units.length) : 0,
      preparation: {
        total: chapters.length,
        explained: chapters.filter(chapter => complete(chapter, 'explained')).length,
        crash: chapters.filter(chapter => complete(chapter, 'crash')).length,
        next: incomplete < 0 ? null : incomplete + 1,
      },
    };
  });
}

export function libraryBooks(data: LibraryData): { books: LibraryBook[]; recent: LibraryBook[] } {
  const books = savedBooks(data).sort((a, b) => a.source.title.localeCompare(b.source.title));
  const recent = books.filter(book => book.lastRead !== null)
    .sort((a, b) => compareReadTimes(b.lastRead ?? '', a.lastRead ?? '')).slice(0, 3);
  return { books, recent };
}
