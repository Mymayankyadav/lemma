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
import {cleanTex} from '../../../reader/doc/latex-syntax';
import {sourceHash} from '../../../../supabase/functions/reader-import/source';
import {MAX_SOURCE_FILE_BYTES, textKind} from '../../../pdf/validate';
import {bookReferences, documentBlocks, indexedSectionBlocks, indexOriginal, localDocumentReferences, nativePageTarget, textPageTargets} from './documentModel';
import {readReaderAttachment, readerAttachmentFormat} from './readerAttachment';
import {
  acknowledgePosition, acknowledgeProgress, cachePendingPosition, cachePendingProgress, pendingReadingPosition, readingWriteQueue,
  readPendingProgress, progressIntentId, progressRetryId, positionOperationId, positionObservationTime, positionPdfOffset, positionOriginalText, type PendingProgressWrite,
} from './positionCache';
import {placeFigures, type ReadingBlocksContent, type SectionContent, type WrittenLayer} from './readingContent';
import {PROGRESS_FLUSH_MS} from './readingPosition';
import {
  applyProgress, readingProgressKey, type ReaderBook, type ReadingProgress, type ReadingPosition, type ReadingSection, type ReadingTarget, type ProgressChange,
} from './readingModel';

type SourceFile = {
  filename: string; storage_path: string | null; outline: OutlineItem[]; has_text: boolean;
  projects: {slug: string} | null; version: number;
  sha256?: string | null; status?: string; bytes?: number | null;
};

export type LiveReadingBook = ReaderBook & {ownerId: string; source: SourceFile; nativeOriginal?: ReaderDocument};
type OriginalIndex = ReturnType<typeof indexOriginal> & {pageTarget?: (page: number) => ReadingTarget | undefined};
const indexedBooks = new Map<string, {book: LiveReadingBook; task: Promise<OriginalIndex | null>}>();
const attachedPages = new WeakMap<ReaderDocument, IngestedPage[]>();
const inspectedOriginals = new Map<string, Promise<ReaderDocument | null>>();
const enqueue = readingWriteQueue();
const batchSize = 250;
type ProgressQueue = {jobs: PendingProgressWrite[]; flushing?: Promise<ReadingProgress>};
type ProgressQueues = Map<string, ProgressQueue>;
const pendingProgress = new Map<string, ProgressQueues>();
const progressRetryWaiters = new Set<() => void>();
const knownPositionVersions = new Map<string, {id: string; version: number; operationId: string; position: ReadingPosition}>();

onAccountChange(() => {
  indexedBooks.clear();
  inspectedOriginals.clear();
  knownPositionVersions.clear();
  // Keep queued writes when the SDK first publishes the restored account.
  if (authGeneration() !== 1 || !authOwner()) pendingProgress.clear();
  for (const retry of progressRetryWaiters) retry();
});

function account(visitOwner?: string) {
  const owner = visitOwner ?? authOwner() ?? readDeviceSession()?.ownerId;
  const generation = authGeneration();
  // An outgoing visit may flush after logout/account publication. Its intent
  // still belongs in the original owner's local queue; verify blocks dispatch.
  if (!owner || (visitOwner === undefined && authSignedOut())) throw new LemmaError('auth', 'Sign in to open a book.');
  return {
    owner,
    verify() {
      const current = authGeneration();
      const currentOwner = authOwner() ?? readDeviceSession()?.ownerId;
      // The saved account can be published when its SDK session first comes online.
      const restored = generation === 0 && current === 1 && currentOwner === owner;
      if ((current !== generation && !restored) || authSignedOut() || currentOwner !== owner) {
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

async function journalEntry(owner: string, table: 'reader_layers' | 'reader_positions', record: {id: string; version: number}, handoff?: string) {
  let query = liveClient().from('action_changes').select('action_number:action_no::text,actions!inner(created_at,undoes)')
    .eq('actions.user_id', owner).eq('table_name', table).eq('row_pk', JSON.stringify({user_id: owner, id: record.id}));
  if (handoff) query = query.eq('actions.source', 'claude').eq('new->>handoff_id', handoff).eq('new->>cleared', 'false')
    .is('actions.undone_by', null).is('actions.undoes', null);
  else query = query.eq('new->>version', String(record.version));
  return checked(await query.order('action_no', {ascending: false}).limit(1).maybeSingle()) as
    {action_number: string; actions: {created_at: string; undoes: number | null}} | null;
}

async function journalDate(owner: string, table: 'reader_layers', record: {id: string; version: number}, handoff?: string) {
  return (await journalEntry(owner, table, record, handoff))?.actions.created_at ?? null;
}

async function storedPositionRecord(owner: string, record: ReaderPosition) {
  const entry = await journalEntry(owner, 'reader_positions', record);
  let operationId: string | undefined;
  let anchorOperationId: string | undefined;
  let observedAt: number | null = null;
  if (entry) {
    let query = liveClient().from('command_receipts').select('operation_id')
      .eq('user_id', owner).eq('resource', 'reader_positions').eq('trusted_writer_version', 1)
      .contains('result', {status: 'ok', changed: [{id: record.id, version: record.version}]});
    if (entry.actions.undoes === null) query = query.eq('result->>actionNo', entry.action_number);
    // Normal writes allocate globally unique revisions. Source undo/redo
    // restores the complete row and its revision, so its original successful
    // receipt still identifies the PDF offset or Original text pane. That receipt is metadata only:
    // the inverse action remains the current position's ordering authority.
    const receipt = checked(await query.maybeSingle()) as {operation_id: string} | null;
    anchorOperationId = receipt?.operation_id;
    if (entry.actions.undoes === null) {
      operationId = anchorOperationId;
      observedAt = operationId ? positionObservationTime(operationId) : null;
    }
  }
  const pdfOffset = anchorOperationId && record.anchor?.page ? positionPdfOffset(anchorOperationId) : null;
  const position: ReadingPosition = {
    sectionId: record.section_id, layer: record.layer,
    anchor: {block: null, offset: 0, fraction: 0, page: record.anchor?.page, quote: record.anchor ?? undefined,
      ...(pdfOffset !== null ? {pdfOffset} : {})},
    updatedAt: observedAt ?? (entry ? Date.parse(entry.actions.created_at) : 0),
  };
  if (anchorOperationId && positionOriginalText(anchorOperationId)) position.anchor.originalText = true;
  return {position, operationId};
}

async function storedPosition(owner: string, record: ReaderPosition | null): Promise<ReadingPosition | null> {
  return record ? (await storedPositionRecord(owner, record)).position : null;
}

async function sourceBlob(id: string) {
  const url = await getApi().getSourcePdfUrl(id);
  if (!url) return null;
  const response = await fetch(url);
  if (!response.ok) throw new LemmaError('server', 'The original book file could not be loaded.');
  if (Number(response.headers.get('content-length')) > MAX_SOURCE_FILE_BYTES) return null;
  const blob = await response.blob();
  return blob.size > MAX_SOURCE_FILE_BYTES ? null : blob;
}

// A user can attach the identical file to an existing text-only Source. Its
// pages can change without advancing the Source version, so take a fresh
// snapshot on open and use that same snapshot for virtual-page citations.
async function attachedTex(id: string, source: SourceFile, identity: ReturnType<typeof account>) {
  const blob = await sourceBlob(id);
  identity.verify();
  const format = readerAttachmentFormat(source.filename);
  const file = blob && format && await readReaderAttachment(blob, source.filename, format);
  if (!file) return null; // A rendered PDF can retain a .tex filename.
  const {existingPages} = await import('../library/live');
  identity.verify();
  const indexed = await existingPages({id, filename: source.filename, outline: source.outline ?? [], pageCount: null},
    true, identity.owner);
  identity.verify();
  const verified = source.storage_path === `${identity.owner}/${id}.pdf` && source.status === 'ready' &&
    source.bytes === blob.size && source.sha256 === await sourceHash(file);
  if (verified && !indexed.legacyTexIndex) return parseReaderDocument(file);
  const {indexedText, texPreamble} = await import('../library/structure');
  let body = await indexedText(indexed, null, 'tex', 'reader');
  if (verified && indexed.legacyTexIndex) {
    const preamble = texPreamble(await file.text());
    if (preamble && !/^\s*\\document(?:class|style)\b/.test(cleanTex(body)))
      body = preamble + '\n' + body + '\n\\end{document}';
  }
  const document = await parseReaderDocument(new File([body], source.filename));
  attachedPages.set(document, indexed.pages);
  return document;
}

function inspectNativeOriginal(id: string, source: SourceFile, identity: ReturnType<typeof account>) {
  const format = readerAttachmentFormat(source.filename);
  if (!format || !/\.pdf$/i.test(source.storage_path ?? '')) return null;
  if (format[1] === 'tex') return attachedTex(id, source, identity);
  const key = JSON.stringify([identity.owner, id, source.storage_path, source.version]);
  const cached = inspectedOriginals.get(key);
  if (cached) return cached;
  const task = sourceBlob(id).then(async blob => {
    identity.verify();
    const file = blob && await readReaderAttachment(blob, source.filename, format);
    return file ? parseReaderDocument(file) : null;
  });
  inspectedOriginals.set(key, task);
  if (inspectedOriginals.size > 2) inspectedOriginals.delete(inspectedOriginals.keys().next().value!);
  void task.catch(() => { if (inspectedOriginals.get(key) === task) inspectedOriginals.delete(key); });
  return task;
}

async function sourcePages(book: string, owner: string) {
  type Page = IngestedPage & {transcribed_at: string | null};
  const pages: Page[] = [];
  for (let offset = 0; ; offset += batchSize) {
    const rows = checked(await liveClient().from('source_pages').select('page,label,body,transcribed_at')
      .eq('user_id', owner).eq('source_id', book).order('page').range(offset, offset + batchSize - 1)) as Page[];
    pages.push(...rows.map(row => ({...row, label: row.label ?? String(row.page)})));
    if (rows.length < batchSize) return pages;
  }
}

async function getDocument(book: LiveReadingBook, owner: string): Promise<{
  document: ReaderDocument; pages?: {page: number; document: ReaderDocument}[];
} | null> {
  if (book.nativeOriginal) {
    const attached = attachedPages.get(book.nativeOriginal);
    const pages = attached ?? await sourcePages(book.id, owner).catch(() => []);
    const starts = new Set((book.source.outline ?? []).map(item => item.page));
    // Fresh native imports store Markdown pages. Earlier text indexes can
    // retain raw TeX when their Original is later restored from the file.
    const legacyTex = !!attached || book.nativeOriginal.format === 'latex' && pages.some(page =>
      starts.has(page.page) && /^\s*\\(?:chapter|section)\b/.test(page.body));
    return {document: book.nativeOriginal, pages: await Promise.all(pages.map(async ({page, body}) => ({
      page, document: await (legacyTex ? parseReaderDocument(new File([body], 'source.tex')) : markdown(body)),
    })))};
  }
  if (book.pdf || !book.source.storage_path) {
    const pages = await sourcePages(book.id, owner);
    if (!pages.length) return null;
    if (book.pdf) return {document: await parseReaderPdf({
        pages, pageCount: book.pageCount ?? pages.at(-1)!.page, outline: book.source.outline ?? [],
        hasText: book.source.has_text,
      })};
    const starts = new Set((book.source.outline ?? []).map(item => item.page));
    const headings = pages.filter(page => starts.has(page.page)).map(page => page.body.trimStart());
    const tex = headings.length
      ? headings.some(heading => /^\\(?:chapter|section)\b/.test(heading))
      : pages.some(page => /^\s*\\(?:documentclass|chapter|section|subsection|begin\s*\{(?:document|theorem|proof|equation|align)\})/m.test(page.body));
    const kind = textKind({name: book.source.filename ?? '', type: ''}) ?? (tex ? 'tex' : 'md');
    const {indexedText} = await import('../library/structure');
    const body = await indexedText({
      pages, pageCount: book.pageCount ?? pages.length, outline: book.source.outline ?? [], hasText: book.source.has_text,
      transcribedPages: pages.filter(page => page.transcribed_at).map(page => page.page),
    }, kind === 'md' ? book.source.sha256 : null, kind, 'reader');
    const parse = (text: string) => parseReaderDocument(new File([text], book.source.filename || 'source.' + kind,
      {type: kind === 'tex' ? 'application/x-tex' : 'text/markdown'}));
    const document = await parse(body);
    const fragments = await Promise.all(pages.map(async page => ({page: page.page, document: await parse(page.body)})));
    return {document, pages: fragments};
  }
  const blob = await sourceBlob(book.id);
  return blob ? {document: await parseReaderDocument(new File([blob], book.source.filename, {type: blob.type}))} : null;
}

function originalIndex(book: LiveReadingBook, owner: string): Promise<OriginalIndex | null> {
  const key = JSON.stringify([owner, book.id, book.structureVersion, book.source.version]);
  const cached = indexedBooks.get(key);
  if (cached?.book === book) return cached.task;
  const task = getDocument(book, owner).then(source => {
    if (!source) return null;
    const indexed = indexOriginal(source.document, book.sections);
    const outline = book.source.outline ?? [];
    const outlineTarget = book.nativeOriginal ? nativePageTarget(indexed, outline) : undefined;
    if (source.pages) {
      const targets = textPageTargets(indexed, source.pages, outline, outlineTarget);
      return {...indexed, pageTarget: (page: number) => targets.get(page) ?? outlineTarget?.(page)};
    }
    return indexed;
  });
  indexedBooks.set(key, {book, task});
  if (indexedBooks.size > 2) indexedBooks.delete(indexedBooks.keys().next().value!);
  void task.catch(() => { if (indexedBooks.get(key)?.task === task) indexedBooks.delete(key); });
  return task;
}

async function markdown(body: string) {
  return parseReaderDocument(new File([body], 'section.md', {type: 'text/markdown'}));
}

function pageCitation(page: number, section: ReadingSection, book: ReaderBook, pageTarget: OriginalIndex['pageTarget']) {
  if (!book.pdf) {
    const target = pageTarget?.(page);
    return target ? {...target, label: 'p. ' + page} : null;
  }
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
  original: ReadingBlocksContent, figures: Parameters<typeof placeFigures>[1],
  pageTarget: OriginalIndex['pageTarget'],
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
      const citation = ref.kind === 'page' ? pageCitation(ref.page, section, book, pageTarget) : sectionCitation(ref.section_id, book);
      return citation ? [citation] : [];
    }),
    ...placeFigures(blocks, figures, localReferences.names, section.id, false),
  };
}

async function readProgress(owner: string, book: string, change: ProgressChange) {
  return checked(await liveClient().from('reader_progress')
    .select('id,source_id,section_id,layer,status,seconds_read,version')
    .eq('user_id', owner).eq('source_id', book).eq('section_id', change.sectionId).eq('layer', change.layer)
    .maybeSingle()) as ReaderProgress | null;
}

function progressQueues(owner: string, book: string) {
  const key = JSON.stringify([owner, book]);
  const queues: ProgressQueues = pendingProgress.get(key) ?? new Map();
  const loaded = new Set([...queues.values()].flatMap(queue => queue.jobs.map(progressIntentId)));
  for (const job of readPendingProgress(owner, book)) {
    if (loaded.has(progressIntentId(job))) continue;
    const queueKey = readingProgressKey(job.change.sectionId, job.change.layer);
    const queue: ProgressQueue = queues.get(queueKey) ?? {jobs: []};
    queue.jobs.push(job);
    queues.set(queueKey, queue);
  }
  pendingProgress.set(key, queues);
  return queues;
}

async function send(command: ReaderCommand, verify: () => void) {
  verify();
  try {return await reader.command(command);}
  catch (error) {
    // A response can be lost after commit. Retrying the same envelope reuses its receipt.
    if (!(error instanceof LemmaError) || error.code !== 'server' || !navigator.onLine) throw error;
    verify();
    return reader.command(command);
  }
}

function waitForProgressRetry() {
  return new Promise<void>(resolve => {
    const retry = () => {
      window.clearTimeout(timer);
      window.removeEventListener('online', retry);
      progressRetryWaiters.delete(retry);
      resolve();
    };
    const timer = window.setTimeout(retry, PROGRESS_FLUSH_MS);
    window.addEventListener('online', retry);
    progressRetryWaiters.add(retry);
  });
}

async function writeProgress(identity: ReturnType<typeof account>, book: string, job: PendingProgressWrite, stage: () => void) {
  let conflicts = 0;
  for (;;) {
    try {
      identity.verify();
      const {sectionId, layer} = job.change;
      const replaying = !!job.issued;
      if (!job.issued) {
        const previous = await readProgress(identity.owner, book, job.change);
        identity.verify();
        const {state, seconds} = applyProgress(previous ? progressModel(previous) : undefined, job.change);
        job.issued = {operationId: job.operationId, expectedVersion: previous?.version ?? 0, state, seconds};
        stage();
      }
      // Persist the operation before dispatch. A lost response can be replayed
      // after reload without applying the same reading time twice.
      const {operationId, expectedVersion, state, seconds} = job.issued;
      const receipt = await send({
        resource: 'reader_progress', operation: 'set', operationId, expectedVersion,
        target: {source_id: book, section_id: sectionId, layer}, patch: {status: state, seconds_read: seconds},
      }, identity.verify);
      identity.verify();
      let status = receipt.status;
      const collision = receipt.status === 'conflict' && receipt.conflict.reason === 'operationId reused with a different payload';
      if (collision) {
        // A duplicated tab may have prepared this immutable intent against a
        // newer row. The stored receipt proves whether that intent already ran.
        const stored = checked(await liveClient().from('command_receipts').select('status:result->>status')
          .eq('user_id', identity.owner).eq('operation_id', operationId).eq('resource', 'reader_progress')
          .eq('trusted_writer_version', 1).maybeSingle()) as {status: string} | null;
        identity.verify();
        if (stored?.status !== 'ok' && stored?.status !== 'conflict') {
          throw new LemmaError('server', 'The reading progress receipt is not available yet.');
        }
        status = stored.status;
      }
      if (status === 'ok') {
        // Another device may have advanced the row since the original write.
        const current = replaying || collision ? await readProgress(identity.owner, book, job.change) : null;
        identity.verify();
        return current ? progressModel(current) : collision
          ? {sectionId, layer, state: 'unread' as const, seconds: 0} : {sectionId, layer, state, seconds};
      }
      const successor = await progressRetryId(operationId);
      identity.verify();
      job.operationId = successor;
      job.issued = undefined;
      stage();
    } catch (error) {
      if (!(error instanceof LemmaError) || (error.code !== 'server' && error.code !== 'offline')) throw error;
      await waitForProgressRetry();
      continue;
    }
    if (++conflicts === 3) {
      conflicts = 0;
      await waitForProgressRetry();
    }
  }
}

function flushProgress(identity: ReturnType<typeof account>, book: string, queues: ProgressQueues, key: string, queue: ProgressQueue) {
  queue.flushing ??= enqueue(JSON.stringify([identity.owner, book, key]), async () => {
    try {
      let saved: ReadingProgress;
      do {
        const job = queue.jobs[0];
        saved = await writeProgress(identity, book, job, () => cachePendingProgress(identity.owner, book, job));
        identity.verify();
        acknowledgeProgress(identity.owner, book, job);
        queue.jobs.shift();
      } while (queue.jobs.length);
      return saved;
    } finally {
      queue.flushing = undefined;
      if (!queue.jobs.length) queues.delete(key);
    }
  });
  return queue.flushing;
}

function quoteFor(position: ReadingPosition): ReaderQuoteAnchor | null {
  const {quote, page, pdfOffset} = position.anchor;
  if (pdfOffset !== undefined && page) return {exact: '', prefix: '', suffix: '', page};
  return quote ?? (page ? {exact: '', prefix: '', suffix: '', page} : null);
}

async function writePosition(identity: ReturnType<typeof account>, book: string, initial: ReadingPosition) {
  const key = JSON.stringify([identity.owner, book, 'position']);
  let position = initial;
  for (let attempt = 0; attempt < 3; attempt++) {
    identity.verify();
    const previous = await reader.readPosition(book);
    identity.verify();
    let saved: ReadingPosition | null = null;
    let sameVersion = false;
    if (previous) {
      const known = knownPositionVersions.get(key);
      const stored = await storedPositionRecord(identity.owner, previous);
      sameVersion = known?.id === previous.id && known.version === previous.version && known.operationId === stored.operationId;
      saved = sameVersion ? known!.position : stored.position;
      identity.verify();
    }
    // Other tabs share the pending slot. It also breaks ties between two
    // observations made within one millisecond, before either was dispatched.
    const pending = pendingReadingPosition(identity.owner, book, null);
    if (pending && pending.updatedAt >= position.updatedAt) position = pending;
    const sameTimeChange = sameVersion && pending === position && saved?.updatedAt === position.updatedAt &&
      JSON.stringify(saved) !== JSON.stringify(position);
    if (saved && saved.updatedAt >= position.updatedAt && !sameTimeChange) {
      acknowledgePosition(identity.owner, book, position);
      return saved;
    }
    const operationId = positionOperationId(position.updatedAt, position.anchor.page ? position.anchor.pdfOffset : undefined, position.anchor.originalText);
    const receipt = await send({
      resource: 'reader_positions', operation: 'set', operationId,
      target: {source_id: book}, expectedVersion: previous?.version ?? 0,
      patch: {section_id: position.sectionId, layer: position.layer, anchor: quoteFor(position)},
    }, identity.verify);
    identity.verify();
    if (receipt.status === 'ok') {
      if (receipt.changed[0]) knownPositionVersions.set(key, {...receipt.changed[0], operationId, position});
      acknowledgePosition(identity.owner, book, position);
      return JSON.stringify(position) !== JSON.stringify(initial) ? position : null;
    }
  }
  throw new LemmaError('conflict', 'The reading position changed on another device.');
}

export const liveReader = {
  async book(id: string): Promise<LiveReadingBook | null> {
    const identity = account();
    const book = await reader.readBook(id);
    if (!book) return null;
    const [source, pages, position, progress] = await Promise.all([
      liveClient().from('sources').select('filename,storage_path,outline,has_text,version,sha256,bytes,status,projects(slug)')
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
    const nativeOriginal = await inspectNativeOriginal(id, file, identity);
    identity.verify();
    return {
      ownerId: identity.owner, source: file, nativeOriginal: nativeOriginal ?? undefined,
      id: book.source_id, title: book.title, pageCount: book.page_count, structureVersion: book.structure_version,
      pdf: !nativeOriginal && (/\.pdf$/i.test(file.filename) || /\.pdf$/i.test(file.storage_path ?? '') ||
        (!file.filename && (book.page_count ?? 0) > 0)),
      returnTo: file.projects?.slug ? '/p/' + encodeURIComponent(file.projects.slug) : '/projects',
      sections: pages, position: pendingReadingPosition(identity.owner, id, position),
      progress: progress.map(progressModel),
    };
  },
  async section(book: LiveReadingBook, section: ReadingSection): Promise<SectionContent> {
    const identity = account(book.ownerId);
    identity.verify();
    const [indexed, row, layers, figures] = await Promise.all([
      originalIndex(book, identity.owner).catch(() => null),
      reader.readSection(book.id, section.id),
      all(request => reader.listLayers(book.id, section.id, request)),
      all(request => reader.listFigures(book.id, section.id, request)),
    ]);
    const typed = indexed && indexedSectionBlocks(indexed, section);
    const fallback = !typed && row?.body ? await markdown(row.body) : null;
    const blocks = typed ?? (fallback ? documentBlocks(fallback) : []);
    const references = bookReferences(book.sections, indexed);
    const localReferences = fallback ? localDocumentReferences(fallback, section.id) : undefined;
    const original: ReadingBlocksContent = {
      blocks, macros: indexed?.document.macros ?? {}, assets: indexed?.document.assets ?? {}, localReferences,
      ...placeFigures(blocks, figures, localReferences?.names ?? references.names, section.id, true),
    };
    const written = await Promise.all(layers.filter(layer => !layer.cleared).map(async row =>
      [row.layer, await writtenLayer(row, book, section, identity.owner, original, figures, indexed?.pageTarget)] as const));
    identity.verify();
    return {original, references, ...Object.fromEntries(written)};
  },
  async pdfUrl(book: string, owner?: string) {
    const identity = account(owner);
    identity.verify();
    const url = await getApi().getSourcePdfUrl(book);
    identity.verify();
    return url;
  },
  async savePosition(book: string, position: ReadingPosition, owner?: string) {
    const identity = account(owner);
    cachePendingPosition(identity.owner, book, position);
    const key = JSON.stringify([identity.owner, book, 'position']);
    return enqueue(key, () => writePosition(identity, book, position));
  },
  async resumePosition(book: string, owner?: string) {
    const identity = account(owner);
    const key = JSON.stringify([identity.owner, book, 'position']);
    return enqueue(key, async () => {
      identity.verify();
      const pending = pendingReadingPosition(identity.owner, book, null);
      return pending ? writePosition(identity, book, pending) : null;
    });
  },
  async saveProgress(book: string, change: ProgressChange, owner?: string): Promise<ReadingProgress> {
    const identity = account(owner);
    const queues = progressQueues(identity.owner, book);
    const key = readingProgressKey(change.sectionId, change.layer);
    const queue: ProgressQueue = queues.get(key) ?? {jobs: []};
    if (change.seconds || change.finished) {
      // Persist the immutable intent before its first read, so closing this
      // tab while offline cannot discard elapsed time or a completed section.
      const operationId = crypto.randomUUID();
      const job = {change: {...change}, intentId: operationId, operationId};
      queue.jobs.push(job);
      queues.set(key, queue);
      cachePendingProgress(identity.owner, book, job);
    }
    if (!queue.jobs.length) {
      identity.verify();
      const current = await readProgress(identity.owner, book, change);
      identity.verify();
      return current ? progressModel(current) : {...change, state: 'unread'};
    }
    return flushProgress(identity, book, queues, key, queue);
  },
  async resumeProgress(book: string, onSaved: (progress: ReadingProgress) => void, owner?: string) {
    const identity = account(owner);
    identity.verify();
    const queues = progressQueues(identity.owner, book);
    await Promise.allSettled([...queues].map(([key, queue]) => flushProgress(identity, book, queues, key, queue).then(onSaved)));
  },
};
