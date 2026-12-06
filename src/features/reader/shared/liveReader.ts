import {getApi} from '../../../data';
import {LemmaError} from '../../../data/api';
import {authGeneration, authOwner, authSignedOut, onAccountChange} from '../../../data/authBoundary';
import {readDeviceSession} from '../../../data/deviceSession';
import {liveClient} from '../../../data/live/client';
import {
  reader, type ReaderCommand, type ReaderLayerRecord, type ReaderPage, type ReaderPageRequest,
  type ReaderPosition, type ReaderProgress, type ReaderQuoteAnchor, type ReaderSection,
} from '../../../data/reader';
import {parseReaderDocument, parseReaderPdf, type ReaderDocument} from '../../../reader/doc';
import type {OutlineItem, IngestedPage} from '../../../pdf/parse';
import {MAX_SOURCE_FILE_BYTES} from '../../../pdf/validate';
import {bookReferences, documentBlocks, indexOriginal, localDocumentReferences} from './documentModel';
import {acknowledgePosition, cachePendingPosition, pendingReadingPosition, readingWriteQueue} from './positionCache';
import {placeFigures, type ReadingBlocksContent, type SectionContent, type WrittenLayer} from './readingContent';
import {
  applyProgress, type ReaderBook, type ReadingProgress, type ReadingPosition, type ReadingSection, type ProgressChange,
} from './readingModel';

type SourceFile = {
  filename: string; storage_path: string | null; outline: OutlineItem[]; has_text: boolean;
  projects: {slug: string} | null;
};

export type LiveReadingBook = ReaderBook & {source: SourceFile};
const indexedBooks = new Map<string, Promise<ReturnType<typeof indexOriginal> | null>>();
const enqueue = readingWriteQueue();
const batchSize = 250;
type ProgressWrite = {
  change: ProgressChange;
  issued?: {command: ReaderCommand; result: ReadingProgress};
};
const pendingProgress = new Map<string, ProgressWrite[]>();
const knownPositionVersions = new Map<string, {id: string; version: number}>();

onAccountChange(() => {
  indexedBooks.clear();
  pendingProgress.clear();
  knownPositionVersions.clear();
});

function account() {
  const owner = authOwner() ?? readDeviceSession()?.ownerId;
  const generation = authGeneration();
  if (!owner || authSignedOut()) throw new LemmaError('auth', 'Sign in to open a book.');
  return {
    owner,
    verify() {
      const current = authGeneration();
      const currentOwner = authOwner();
      // The saved account can be published when its SDK session first comes online.
      const restored = generation === 0 && current === 1 && currentOwner === owner;
      if ((current !== generation && !restored) || authSignedOut() || (currentOwner && currentOwner !== owner)) {
        throw new LemmaError('auth', 'The signed-in account changed.');
      }
    },
  };
}

function checked<T>(response: {data: T; error: {message: string} | null}): T {
  if (response.error) throw new LemmaError('server', response.error.message);
  return response.data;
}

async function all<T>(read: (request: ReaderPageRequest) => Promise<ReaderPage<T>>) {
  const rows: T[] = [];
  let offset: number | null = 0;
  while (offset !== null) {
    const page: ReaderPage<T> = await read({offset, limit: batchSize});
    rows.push(...page.rows);
    offset = page.nextOffset;
  }
  return rows;
}

function sectionModel(row: ReaderSection): ReadingSection {
  return {
    id: row.id, parentId: row.parent_id, ord: row.ord, kind: row.kind, title: row.title, label: row.label,
    anchor: row.anchor, pageFrom: row.page_from, pageTo: row.page_to, minutes: row.minutes,
  };
}

function progressModel(row: ReaderProgress): ReadingProgress {
  return {sectionId: row.section_id, layer: row.layer, state: row.status, seconds: row.seconds_read};
}

async function journalDate(owner: string, table: 'reader_layers' | 'reader_positions', record: {id: string; version: number}, handoff?: string) {
  let query = liveClient().from('action_changes').select('actions!inner(created_at)')
    .eq('actions.user_id', owner).eq('table_name', table).eq('row_pk', JSON.stringify({user_id: owner, id: record.id}));
  if (handoff) query = query.eq('actions.source', 'claude').eq('new->>handoff_id', handoff).eq('new->>cleared', 'false')
    .is('actions.undone_by', null).is('actions.undoes', null);
  else query = query.eq('new->>version', String(record.version));
  const row = checked(await query.order('action_no', {ascending: false}).limit(1).maybeSingle()) as
    {actions: {created_at: string}} | null;
  return row?.actions.created_at ?? null;
}

async function storedPosition(owner: string, record: ReaderPosition | null): Promise<ReadingPosition | null> {
  if (!record) return null;
  const at = await journalDate(owner, 'reader_positions', record);
  return {
    sectionId: record.section_id, layer: record.layer,
    anchor: {block: null, offset: 0, fraction: 0, page: record.anchor?.page, quote: record.anchor ?? undefined},
    updatedAt: at ? Date.parse(at) : 0,
  };
}

async function getDocument(book: LiveReadingBook, owner: string): Promise<ReaderDocument | null> {
  if (book.pdf) {
    const pages: IngestedPage[] = [];
    for (let offset = 0; ; offset += batchSize) {
      const rows = checked(await liveClient().from('source_pages').select('page,label,body')
        .eq('user_id', owner).eq('source_id', book.id).order('page').range(offset, offset + batchSize - 1)) as IngestedPage[];
      pages.push(...rows.map(row => ({...row, label: row.label ?? String(row.page)})));
      if (rows.length < batchSize) break;
    }
    if (!pages.length) return null;
    return parseReaderPdf({
      pages, pageCount: book.pageCount ?? pages.at(-1)!.page, outline: book.source.outline ?? [],
      hasText: book.source.has_text,
    });
  }
  if (!book.source.storage_path) return null;
  const url = await getApi().getSourcePdfUrl(book.id);
  if (!url) return null;
  const response = await fetch(url);
  if (!response.ok) throw new LemmaError('server', 'The original book file could not be loaded.');
  if (Number(response.headers.get('content-length')) > MAX_SOURCE_FILE_BYTES) return null;
  const blob = await response.blob();
  if (blob.size > MAX_SOURCE_FILE_BYTES) return null;
  return parseReaderDocument(new File([blob], book.source.filename, {type: blob.type}));
}

function originalIndex(book: LiveReadingBook, owner: string) {
  const key = JSON.stringify([owner, book.id, book.structureVersion]);
  const cached = indexedBooks.get(key);
  if (cached) return cached;
  const task = getDocument(book, owner).then(doc => doc ? indexOriginal(doc, book.sections) : null);
  indexedBooks.set(key, task);
  if (indexedBooks.size > 2) indexedBooks.delete(indexedBooks.keys().next().value!);
  void task.catch(() => { if (indexedBooks.get(key) === task) indexedBooks.delete(key); });
  return task;
}

async function markdown(body: string) {
  return parseReaderDocument(new File([body], 'section.md', {type: 'text/markdown'}));
}

function pdfCitation(page: number, section: ReadingSection, book: ReaderBook) {
  // Overlapping ranges are common: prefer the narrowest section on the cited page.
  const containing = book.sections.filter(row => row.pageFrom && row.pageTo && row.pageFrom <= page && page <= row.pageTo)
    .sort((a, b) => (a.pageTo! - a.pageFrom!) - (b.pageTo! - b.pageFrom!) || b.ord - a.ord);
  return {sectionId: containing[0]?.id ?? section.id, page, label: 'p. ' + page};
}

function sectionCitation(id: string, book: ReaderBook) {
  const source = book.sections.find(row => row.id === id);
  return source ? {sectionId: id, label: source.label ? source.label + ' · ' + source.title : source.title} : null;
}

async function writtenLayer(
  row: ReaderLayerRecord, book: LiveReadingBook, section: ReadingSection, owner: string,
  original: ReadingBlocksContent, references: SectionContent['references'],
  figures: Parameters<typeof placeFigures>[1],
): Promise<WrittenLayer> {
  const [doc, writtenAt] = await Promise.all([
    markdown(row.body),
    row.author === 'claude' && row.handoff_id ? journalDate(owner, 'reader_layers', row, row.handoff_id) : null,
  ]);
  const blocks = documentBlocks(doc);
  const localReferences = localDocumentReferences(doc, section.id);
  return {
    blocks, macros: original.macros, assets: original.assets, localReferences, claude: row.author === 'claude', writtenAt, stale: row.stale,
    citations: row.refs.flatMap(ref => {
      const citation = ref.kind === 'page' ? pdfCitation(ref.page, section, book) : sectionCitation(ref.section_id, book);
      return citation ? [citation] : [];
    }),
    ...placeFigures(blocks, figures, references.names, section.id, false, localReferences.names),
  };
}

async function readProgress(owner: string, book: string, change: ProgressChange) {
  return checked(await liveClient().from('reader_progress')
    .select('id,source_id,section_id,layer,status,seconds_read,version')
    .eq('user_id', owner).eq('source_id', book).eq('section_id', change.sectionId).eq('layer', change.layer)
    .maybeSingle()) as ReaderProgress | null;
}

async function send(command: ReaderCommand) {
  try {return await reader.command(command);}
  catch (error) {
    // A response can be lost after commit. Retrying the same envelope reuses its receipt.
    if (!(error instanceof LemmaError) || error.code !== 'server' || !navigator.onLine) throw error;
    return reader.command(command);
  }
}

function quoteFor(position: ReadingPosition): ReaderQuoteAnchor | null {
  const {quote, page} = position.anchor;
  return quote ?? (page ? {exact: '', prefix: '', suffix: '', page} : null);
}

export const liveReader = {
  async book(id: string): Promise<LiveReadingBook | null> {
    const identity = account();
    const book = await reader.readBook(id);
    if (!book) return null;
    const [source, pages, position, progress] = await Promise.all([
      liveClient().from('sources').select('filename,storage_path,outline,has_text,projects(slug)')
        .eq('user_id', identity.owner).eq('id', id).maybeSingle(),
      all(async request => {
        const page = await reader.listSections(id, request);
        return {...page, rows: page.rows.map(sectionModel)};
      }),
      reader.readPosition(id).then(row => storedPosition(identity.owner, row)),
      all(request => reader.listProgress(id, request)),
    ]);
    identity.verify();
    const file = checked(source) as unknown as SourceFile | null;
    if (!file) return null;
    return {
      source: file, id: book.source_id, title: book.title, pageCount: book.page_count, structureVersion: book.structure_version,
      pdf: /\.pdf$/i.test(file.filename) || (!file.filename && (book.page_count ?? 0) > 0),
      returnTo: file.projects?.slug ? '/p/' + encodeURIComponent(file.projects.slug) : '/projects',
      sections: pages, position: pendingReadingPosition(identity.owner, id, position),
      progress: progress.map(progressModel),
    };
  },
  async section(book: LiveReadingBook, section: ReadingSection): Promise<SectionContent> {
    const identity = account();
    const [indexed, row, layers, figures] = await Promise.all([
      originalIndex(book, identity.owner).catch(() => null),
      reader.readSection(book.id, section.id),
      all(request => reader.listLayers(book.id, section.id, request)),
      all(request => reader.listFigures(book.id, section.id, request)),
    ]);
    const fallback = !indexed?.originals.has(section.id) && row?.body ? await markdown(row.body) : null;
    const blocks = indexed?.originals.get(section.id)?.blocks ?? (fallback ? documentBlocks(fallback) : []);
    const references = bookReferences(book.sections, indexed);
    const localReferences = fallback ? localDocumentReferences(fallback, section.id) : undefined;
    const original: ReadingBlocksContent = {
      blocks, macros: indexed?.document.macros ?? {}, assets: indexed?.document.assets ?? {}, localReferences,
      ...placeFigures(blocks, figures, references.names, section.id, true, localReferences?.names),
    };
    const written = await Promise.all(layers.filter(layer => !layer.cleared).map(async row =>
      [row.layer, await writtenLayer(row, book, section, identity.owner, original, references, figures)] as const));
    identity.verify();
    return {original, references, ...Object.fromEntries(written)};
  },
  pdfUrl(book: string) {
    return getApi().getSourcePdfUrl(book);
  },
  async savePosition(book: string, position: ReadingPosition) {
    const identity = account();
    cachePendingPosition(identity.owner, book, position);
    const key = JSON.stringify([identity.owner, book, 'position']);
    return enqueue(key, async () => {
      for (let attempt = 0; attempt < 3; attempt++) {
        identity.verify();
        const previous = await reader.readPosition(book);
        const known = knownPositionVersions.get(key);
        if (previous && (!known || previous.id !== known.id || previous.version !== known.version)) {
          const saved = await storedPosition(identity.owner, previous);
          identity.verify();
          if (saved && saved.updatedAt >= position.updatedAt) {
            acknowledgePosition(identity.owner, book, position);
            return saved;
          }
        }
        identity.verify();
        const receipt = await send({
          resource: 'reader_positions', operation: 'set', operationId: crypto.randomUUID(),
          target: {source_id: book}, expectedVersion: previous?.version ?? 0,
          patch: {section_id: position.sectionId, layer: position.layer, anchor: quoteFor(position)},
        });
        if (receipt.status === 'ok') {
          if (receipt.changed[0]) knownPositionVersions.set(key, receipt.changed[0]);
          acknowledgePosition(identity.owner, book, position);
          return null;
        }
      }
      throw new LemmaError('conflict', 'The reading position changed on another device.');
    });
  },
  async saveProgress(book: string, change: ProgressChange): Promise<ReadingProgress> {
    const identity = account();
    const key = JSON.stringify([identity.owner, book, change.sectionId, change.layer]);
    return enqueue(key, async () => {
      identity.verify();
      const jobs = pendingProgress.get(key) ?? [];
      if (change.seconds || change.finished) {
        const last = jobs.at(-1);
        if (last && !last.issued) {
          last.change = {...change, seconds: last.change.seconds + change.seconds, finished: last.change.finished || change.finished};
        } else jobs.push({change});
        pendingProgress.set(key, jobs);
      }
      let updated: ReadingProgress | undefined;
      while (jobs.length) {
        const job = jobs[0];
        for (let attempt = 0; attempt < 3; attempt++) {
          identity.verify();
          if (!job.issued) {
            const previous = await readProgress(identity.owner, book, job.change);
            identity.verify();
            const result = applyProgress(previous ? progressModel(previous) : undefined, job.change);
            job.issued = {result, command: {
              resource: 'reader_progress', operation: 'set', operationId: crypto.randomUUID(),
              target: {source_id: book, section_id: change.sectionId, layer: change.layer}, expectedVersion: previous?.version ?? 0,
              patch: {status: result.state, seconds_read: result.seconds},
            }};
          }
          // Keep the issued envelope until its outcome is known so an interrupted
          // response can never cause a second increment for the same reading time.
          const receipt = await send(job.issued.command);
          if (receipt.status === 'ok') {
            updated = job.issued.result;
            jobs.shift();
            break;
          }
          job.issued = undefined;
          if (attempt === 2) throw new LemmaError('conflict', 'The reading progress changed on another device.');
        }
      }
      pendingProgress.delete(key);
      if (updated) return updated;
      const current = await readProgress(identity.owner, book, change);
      identity.verify();
      return current ? progressModel(current) : {...change, state: 'unread'};
    });
  },
};
