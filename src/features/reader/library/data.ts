import { LemmaError, getApi } from '../../../data';
import { authGeneration, authOwner } from '../../../data/authBoundary';
import { readDeviceSession } from '../../../data/deviceSession';
import { getDemoProfile, getMode } from '../../../data/mode';
import { reader, type ReaderSectionInput } from '../../../data/reader';
import type { IngestProgress } from '../../../data/types';
import { chatLink } from '../../../lib/chat';
import { ingest, type IngestResult } from '../../../pdf/ingest';
import { textKind } from '../../../pdf/validate';
import { parseReaderDocument, type ReaderDocument } from '../../../reader/doc';
import { cleanTex } from '../../../reader/doc/latex-syntax';
import { saveSourceText, sourceHash, storeOriginal, type ReaderOriginalExtension } from '../../../../supabase/functions/reader-import/source';
import { documentPages, indexedText, markScanSections, pdfStructure, readerInput, readerSectionId, reconcilePdfSections, reconcileTextSections, structureRows, texPreamble } from './structure';
import { bookKind, importTitle, originalSectionAnchor, preparationStamp, scannedPageCount, sourceUploadKind, uploadKind, uploadProblem, type LibraryData, type LibrarySource, type PathChoice } from './model';
import type { AddRequest } from './AddBook';
import { downloadLinkedDocument } from './documentLink';
import { existingPages, invokeArxiv, libraryOwner, liveLibrary, liveSource, originalFile, sourceSectionAnchors, type IndexedPages } from './live';
import { ambiguousPdfText, pdfTextLayout, type PdfTextLayout } from './pdfScan';

type Stage = 'fetching' | 'downloading' | 'reading' | 'saving';
type Update = (stage: Stage, title?: string) => void;
type Result = { sourceId: string; transcription?: boolean; photoChat?: string };
const demoSections = new Map<string, ReaderSectionInput[]>();

function online() {
  if (!navigator.onLine) throw new LemmaError('offline', 'You’re offline. Connect to the internet and try again.');
}

/** Keep the same session between file parsing, source upload and the Reader command. */
async function inLibrarySession(run: (verify: () => void) => Promise<Result>): Promise<Result> {
  const generation = authGeneration(), mode = getMode();
  const profile = mode === 'demo' ? getDemoProfile() : null;
  const session = mode === 'live' ? readDeviceSession() : null;
  const verify = () => {
    const currentGeneration = authGeneration();
    const saved = mode === 'live' ? readDeviceSession() : null;
    const restored = generation === 0 && currentGeneration === 1 && session !== null && session.ownerId === authOwner();
    if (getMode() !== mode || (profile !== null && getDemoProfile() !== profile) ||
        (currentGeneration !== generation && !restored) ||
        saved?.ownerId !== session?.ownerId || saved?.sessionId !== session?.sessionId)
      throw new LemmaError('auth', 'The signed-in account changed.');
  };
  try { return await run(verify); } finally { verify(); }
}

function preferenceKey() {
  return `lemma.reader.path.${getMode() === 'demo' ? `demo.${getDemoProfile()}` : authOwner() ?? ''}`;
}

export function lastPath(): string | null {
  try { return localStorage.getItem(preferenceKey()); } catch { return null; }
}

export function rememberPath(pathId: string) {
  try { localStorage.setItem(preferenceKey(), pathId); } catch { /* Storage can be disabled. */ }
}

export async function loadLibrary(): Promise<LibraryData> {
  if (getMode() === 'live') return liveLibrary();
  const api = getApi();
  const projects = await api.listProjects();
  // Demo archived Paths remain readable; Deleted Paths stay off ordinary surfaces.
  const archived = projects.some(path => path.status === 'archived') ? await api.listArchivedProjects() : [];
  const deleted = new Set(archived.filter(path => path.deletion).map(path => path.id));
  const paths = projects.filter(path => !path.system && !deleted.has(path.id));
  const batches = await Promise.all(paths.map(async ({ id, slug, title }) => (await api.getProject(slug)).sources
    .map(source => ({ ...source, path: { id, slug, title } }))));
  const sources = batches.flat();
  return {
    sources,
    sections: sources.flatMap(source => (demoSections.get(source.id) ?? []).map(section => ({
      id: section.id, sourceId: source.id, parentId: section.parent_id ?? null, ord: section.ord, kind: section.kind, title: section.title, anchor: section.anchor,
      pageFrom: section.page_from, pageTo: section.page_to,
      minutes: section.minutes,
    }))),
    layers: [], progress: [], positions: [],
  };
}

interface ContentGuard { fingerprint: string; check: () => Promise<void>; physicalPageCount?: number }
interface PreparationReceipt { version: number; actionNo?: number }

async function preparationReceipt(sourceId: string, operationId: string, verify: () => void): Promise<PreparationReceipt | null> {
  const { db, userId, verify: verifyOwner } = await libraryOwner();
  verify();
  const { data, error } = await db.from('command_receipts').select('result').eq('user_id', userId)
    .eq('operation_id', operationId).eq('resource', 'reader_sections').eq('trusted_writer_version', 1).maybeSingle();
  verifyOwner();
  verify();
  if (error) throw error;
  const result = data?.result as { status?: string; actionNo?: number | null; changed?: { id: string; version: number }[] } | undefined;
  const version = result?.status === 'ok' ? result.changed?.find(row => row.id === sourceId)?.version : undefined;
  return Number.isInteger(version) && version! > 0 ? { version: version!,
    actionNo: Number.isSafeInteger(result?.actionNo) && result!.actionNo! > 0 ? result!.actionNo! : undefined } : null;
}

async function restoredOutline(sourceId: string, receipt: PreparationReceipt, verify: () => void): Promise<boolean> {
  if (receipt.actionNo === undefined) return false;
  const { db, userId, verify: verifyOwner } = await libraryOwner();
  verify();
  // History restores the old Reader revision. Its later journal action still
  // distinguishes that explicit choice from our original preparation receipt.
  const { data, error } = await db.from('action_changes').select('action_no,actions!inner(undoes)')
    .eq('actions.user_id', userId).eq('table_name', 'reader_sections').eq('op', 'update')
    .eq('new->>source_id', sourceId).eq('new->>structure_version', String(receipt.version))
    .gt('action_no', receipt.actionNo).not('actions.undoes', 'is', null)
    .order('action_no', { ascending: false }).limit(1).maybeSingle();
  verifyOwner();
  verify();
  if (error) throw error;
  return data !== null;
}

const deletionOperationId = (sourceId: string, version: number, stampedOperation: string) =>
  readerSectionId(sourceId, 'preparation-deletion:' + version + ':' + stampedOperation);

async function saveStructure(sourceId: string, document: ReaderDocument, verify: () => void, scanPages?: number[],
  verifyContent?: ContentGuard) {
  const sections = await structureRows(document, sourceId, scanPages !== undefined);
  verify();
  if (!sections.length) throw unreadable();
  if (scanPages) markScanSections(sections, scanPages);
  if (getMode() === 'demo') { demoSections.set(sourceId, sections); return; }
  const current = await reader.readBook(sourceId);
  verify();
  let replacing: PreparationReceipt | null = null;
  const prepared = async (version: number, anchors: (string | null)[], stampedAnchors: (string | null)[]) => {
    const previous = scannedPageCount(anchors);
    const needsCoverage = previous !== null && (scanPages === undefined || previous < scanPages.length);
    const stamp = preparationStamp(stampedAnchors);
    if (!verifyContent || !stamp) return !needsCoverage;
    // Only repair our own committed outline. A subsequent editor's structure wins.
    let receipt = await preparationReceipt(sourceId, stamp.operationId, verify);
    verify();
    const samePhysicalBounds = verifyContent.physicalPageCount === undefined ||
      stamp.physicalPageCount === verifyContent.physicalPageCount;
    if (receipt?.version === version && !needsCoverage && samePhysicalBounds && !(previous === null && scanPages !== undefined) &&
      stamp.fingerprint === verifyContent.fingerprint) return true;
    // Deletion-only writes preserve every surviving anchor. Their deterministic
    // receipts extend the last stamped write without invalidating chapter layers.
    while (receipt !== null && receipt.version < version) {
      const operation = await deletionOperationId(sourceId, receipt.version, stamp.operationId);
      verify();
      const next = await preparationReceipt(sourceId, operation, verify);
      if (next === null || next.version <= receipt.version || next.version > version) return true;
      receipt = next;
    }
    if (receipt?.version !== version) return true;
    replacing = receipt;
    return restoredOutline(sourceId, receipt, verify);
  };
  const [anchors, stampedAnchors] = current ? await Promise.all([
    sourceSectionAnchors(sourceId), sourceSectionAnchors(sourceId, true),
  ]) : [[], []];
  verify();
  if (current && await prepared(current.structure_version, anchors, stampedAnchors)) {
    await verifyContent?.check();
    verify();
    return;
  }
  let operationId: string = crypto.randomUUID();
  if (verifyContent) {
    // Keep stamps on untouched chapters, so a later batch does not invalidate
    // their Claude layers. Put the new stamp on a section that already changed.
    const saved = new Map<string, ReaderSectionInput>();
    if (current) {
      let offset = 0;
      for (;;) {
        const page = await reader.listSections(sourceId, { offset, limit: 400 });
        verify();
        for (const section of page.rows) saved.set(section.id, section);
        if (page.nextOffset === null) break;
        offset = page.nextOffset;
      }
    }
    if (document.format === 'markdown' || document.format === 'latex') {
      await reconcileTextSections(sections, [...saved.values()], sourceId, current?.structure_version ?? 0, document.format);
      verify();
    } else if (document.format === 'pdf') {
      await reconcilePdfSections(sections, [...saved.values()], sourceId, current?.structure_version ?? 0);
      verify();
    }
    const same = (section: ReaderSectionInput, previous: ReaderSectionInput, skipAnchor = false) =>
      Object.entries(section).every(([key, value]) => {
        if (key === 'anchor') return skipAnchor || originalSectionAnchor(value as string | null) === originalSectionAnchor(previous.anchor);
        if (key === 'minutes') return (['original', 'explained', 'crash'] as const)
          .every(layer => (section.minutes?.[layer] ?? 0) === (previous.minutes?.[layer] ?? 0));
        return JSON.stringify(value) === JSON.stringify(previous[key as keyof ReaderSectionInput]);
      });
    for (const section of sections) {
      const previous = saved.get(section.id);
      if (!previous) continue;
      const plain = originalSectionAnchor(section.anchor), old = originalSectionAnchor(previous.anchor);
      // A correction elsewhere must not change this digital chapter's anchor.
      const unchangedDigital = (scanPages?.length ?? 0) > 0 && scannedPageCount([old]) === null && plain.startsWith('lemma:scanned-pdf:section:0:') &&
        plain.slice('lemma:scanned-pdf:section:0:'.length) === old && same(section, previous, true);
      const unchangedText = (document.format === 'markdown' || document.format === 'latex') && same(section, previous, true);
      if (unchangedDigital || unchangedText || same(section, previous)) Object.assign(section, Object.fromEntries(
        (['id', 'parent_id', 'ord', 'kind', 'label', 'title', 'page_from', 'page_to', 'anchor', 'body', 'words', 'minutes'] as const)
          .map(key => [key, previous[key]])));
    }
    let changed = sections.findIndex(section => !saved.has(section.id) || !same(section, saved.get(section.id)!));
    const retained = new Set(sections.map(section => section.id));
    const removed = [...saved.keys()].some(id => !retained.has(id));
    // Correct physical bounds must survive even when the only body change is
    // retiring a fictitious page. Ordinary deletion-only writes keep anchors.
    if (changed < 0 && verifyContent.physicalPageCount !== undefined &&
        preparationStamp(stampedAnchors)?.physicalPageCount !== verifyContent.physicalPageCount) changed = 0;
    if (changed < 0 && !removed) { await verifyContent.check(); verify(); return; }
    if (changed < 0) {
      const stamp = preparationStamp(stampedAnchors);
      if (!current || !stamp) throw new LemmaError('conflict', 'This book changed while it was being prepared. Open it again to retry.');
      operationId = await deletionOperationId(sourceId, current.structure_version, stamp.operationId);
      verify();
    } else {
      const marked = sections[changed];
      const physical = verifyContent.physicalPageCount ? `pdf-pages:${verifyContent.physicalPageCount}:` : '';
      marked.anchor = `lemma:prepared:${current?.structure_version ?? 0}:${operationId}:${verifyContent.fingerprint}:${physical}${originalSectionAnchor(marked.anchor)}`;
    }
  }
  await verifyContent?.check();
  verify();
  // Recheck after parsing and content validation, immediately before writing.
  if (replacing && await restoredOutline(sourceId, replacing, verify)) return;
  const receipt = await reader.command({
    operationId, expectedVersion: current?.structure_version ?? 0,
    resource: 'reader_sections', operation: 'replace', target: { source_id: sourceId }, patch: { sections },
  });
  verify();
  if (receipt.status === 'conflict') {
    const latest = await reader.readBook(sourceId);
    verify();
    const [latestAnchors, latestStamped] = await Promise.all([
      sourceSectionAnchors(sourceId), sourceSectionAnchors(sourceId, true),
    ]);
    verify();
    if (!latest || !await prepared(latest.structure_version, latestAnchors, latestStamped))
      throw new LemmaError('conflict', 'This book changed while it was being prepared. Open it again to retry.');
    await verifyContent?.check();
    verify();
    return;
  }
  // A Sources correction may commit while the Reader command is in flight.
  // The stored fingerprint makes that failure recoverable after a reload too.
  await verifyContent?.check();
  verify();
}

const unreadable = () => new LemmaError('invalid', 'This file could not be read. Check the file and try again.');

interface PreparedFile { document: ReaderDocument | null; scanPages?: number[]; transcription?: boolean; verifyContent?: ContentGuard }
interface ParsedFile extends PreparedFile { extracted: IngestResult }
async function parseFile(file: File): Promise<ParsedFile> {
  const problem = uploadProblem(file);
  if (problem) throw new LemmaError('invalid', problem);
  try {
    if (uploadKind(file) === 'pdf') {
      const extracted = await ingest(file);
      return { extracted, document: await pdfStructure(extracted), transcription: !extracted.hasText,
        scanPages: extracted.hasText ? undefined : [] };
    }
    const document = await parseReaderDocument(await readerInput(file));
    if (!document.sections.length) throw unreadable();
    return { document, extracted: documentPages(document) };
  } catch { throw unreadable(); }
}

function extension(file: File): ReaderOriginalExtension | null {
  switch (uploadKind(file)) {
    case 'pdf': return 'pdf';
    case 'epub': return 'epub';
    case 'latex':
      if (/\.tar\.gz$/i.test(file.name)) return 'tar.gz';
      if (/\.tex\.gz$/i.test(file.name)) return 'tex.gz';
      return /\.zip$/i.test(file.name) ? 'zip' : 'tex';
    default: return null;
  }
}

async function uploadSource(api: ReturnType<typeof getApi>, path: PathChoice, file: File,
  onProgress: (progress: IngestProgress) => void, verify: () => void) {
  verify();
  try {
    const source = await api.addSource(path.id, file, onProgress);
    verify();
    return { source, created: true };
  } catch (error) {
    if (!(error instanceof LemmaError) || error.code !== 'conflict') throw error;
    verify();
    const hash = await sourceHash(file);
    verify();
    const project = await api.getProject(path.slug);
    verify();
    // The existing upload may have finished before a previous preparation failed.
    const source = project.sources.find(row => row.projectId === path.id && row.sha256 === hash && row.status === 'ready');
    if (!source) throw error;
    // Include the current attachment format too: a legacy text Source may now
    // have a rendered PDF attached, which first Read must open as a PDF.
    const current = getMode() === 'live' ? await liveSource(source.id) : source;
    verify();
    if (current.projectId !== path.id || current.sha256 !== hash || current.status !== 'ready') throw error;
    return { source: current, created: false };
  }
}

async function addLocal(request: Extract<AddRequest, { kind: 'file' }>, update: Update, verify: () => void): Promise<Result> {
  const { path, file: original } = request, api = getApi();
  const title = importTitle(original.name);
  update('reading', title);
  const problem = uploadProblem(original);
  if (problem) throw new LemmaError('invalid', problem);
  const native = extension(original);
  const suffix = native ?? 'md';
  // Providers may give a correct MIME type and an extensionless filename. Future reads keep the identified format.
  const file = uploadKind({ name: original.name, type: '' }) === uploadKind(original) ? original
    : new File([original], `${original.name}.${suffix}`, { type: original.type });
  if (uploadKind(file) === 'pdf') {
    const { source } = await uploadSource(api, path, file, progress => {
      if (progress.phase === 'uploading' || progress.phase === 'saving') update('saving', title);
    }, verify);
    return prepareSource({ ...source, path }, update, verify, file);
  }
  const { document, extracted } = await parseFile(file);
  if (document && !document.sections.length) throw unreadable();
  verify();
  online();
  update('saving', title);
  let sourceId: string;
  if (api.mode === 'live' && native) {
    const { db, userId, verify: verifyOwner } = await libraryOwner();
    verify();
    sourceId = await storeOriginal(db, userId, path.id, { file, filename: file.name, title, extension: native }, extracted);
    verifyOwner();
    if (native === 'tex') {
      const source = await liveSource(sourceId);
      verify();
      return prepareSource({ ...source, path }, update, verify, file);
    }
  } else {
    // The demo Sources adapter accepts text uploads and keeps their extracted pages in memory.
    const upload = api.mode === 'demo' && native && !textKind(file)
      ? new File([extracted.pages.map(page => page.body).join('\n\n')], file.name, { type: 'text/markdown' }) : file;
    let { source, created } = await uploadSource(api, path, upload, () => {}, verify);
    sourceId = source.id;
    if (api.mode === 'demo' && created && source.title !== title) source = await api.updateSource(sourceId, { title });
    if (uploadKind(file) === 'markdown') return prepareSource({ ...source, path }, update, verify, file, document ?? undefined);
  }
  verify();
  if (document) await saveStructure(sourceId, document, verify);
  return { sourceId, transcription: document === null };
}

async function sourcePages(source: LibrarySource, inspectNativeIndex = false): Promise<IndexedPages> {
  if (getMode() === 'live') return inspectNativeIndex ? existingPages(source, true) : existingPages(source);
  const api = getApi(), pages: IngestResult['pages'] = [];
  const transcribedPages: number[] = [];
  for (let page = 1; page <= (source.pageCount ?? 0); page++) {
    const result = await api.getSourcePage(source.id, page);
    if (result) pages.push({ page, label: result.label ?? String(page), body: result.body });
    if (result?.transcribedBy) transcribedPages.push(page);
  }
  return { pages, transcribedPages, outline: source.outline, pageCount: source.pageCount ?? 0, hasText: pages.some(page => !!page.body.trim()) };
}

export function prepareExisting(source: LibrarySource, update: Update): Promise<Result> {
  return inLibrarySession(verify => prepareSource(source, update, verify));
}

async function fromPdfOriginal(source: LibrarySource, file: File, verify: () => void): Promise<PreparedFile> {
  const full = await ingest(file);
  verify();
  // Re-read after extraction so saved transcriptions stay authoritative.
  const current = await liveSource(source.id);
  verify();
  if (current.status !== 'ready' && current.status !== 'extracting')
    throw new LemmaError('conflict', 'This book changed while it was being prepared. Open it again to retry.');
  const saved = await sourcePages(current);
  verify();
  const complete = mergePdfPages(full, saved, sourceUploadKind(current) === 'pdf');
  // A rendered PDF can be attached to a Source whose index still contains its
  // original logical text pages. Keep that index usable in Sources and the connector.
  const logicalIndex = saved.pageCount > full.pageCount ||
    (sourceUploadKind(current) !== 'pdf' && (saved.pages.length > 0 || (current.pageCount ?? 0) > 0));
  const { db, userId, verify: verifyOwner } = await libraryOwner();
  verify();
  const completed = await saveSourceText(db, userId, source.id, logicalIndex ? saved : complete,
    { pageCount: current.pageCount, status: current.status, hasText: current.hasText,
      ...(logicalIndex ? { preserveIndex: true } : { originalPageCount: full.pageCount }) });
  verifyOwner();
  if (!completed) throw new LemmaError('conflict', 'This book changed while it was being prepared. Open it again to retry.');
  const layout = !saved.transcribedPages.length && ambiguousPdfText(full.pages)
    ? await pdfTextLayout(file).catch(() => null) : null;
  verify();
  return { ...await preparedPdf(full.hasText, complete, layout),
    verifyContent: { ...await transcriptionGuard(current, saved, verify, ['pdf-original-v1', await sourceHash(file)]),
      physicalPageCount: full.pageCount } };
}

async function prepareSource(initialSource: LibrarySource, update: Update, verify: () => void, original?: File,
  uploadedMarkdown?: ReaderDocument): Promise<Result> {
  online();
  verify();
  // A retry can hold the source snapshot from when its upload was still in progress.
  const source = initialSource.status !== 'ready' && getMode() === 'live' ? await liveSource(initialSource.id) : initialSource;
  verify();
  // Connector and arXiv originals can be saved without browser extraction. Their
  // page count may cover only transcription, even when arXiv already saved a hash.
  const readPdfOriginal = getMode() === 'live' && ((sourceUploadKind(source) === 'markdown' &&
    /\.pdf$/i.test(source.storedName ?? '') && (source.status === 'ready' || source.status === 'extracting')) || (sourceUploadKind(source) === 'pdf' && (
    ((source.sha256 === null || bookKind(source) === 'arxiv') && /\.pdf$/i.test(source.storedName ?? '') &&
      (source.status === 'ready' || source.status === 'extracting')) ||
    (source.pageCount === null && source.status === 'ready'))));
  let indexed: IndexedPages | undefined;
  if (source.status !== 'ready') {
    // Connector attachments may remain extracting after save_pages commits a
    // transcription. Its saved provenance distinguishes them from an upload
    // whose ordinary extraction is still in progress.
    if (source.status === 'extracting' && sourceUploadKind(source) === 'pdf' && source.sha256 == null) {
      indexed = await sourcePages(source);
      verify();
    }
    if (!readPdfOriginal && (!indexed?.hasText || !indexed.transcribedPages.length))
      throw new LemmaError('conflict', 'The source upload hasn’t completed. Check it under Sources on its Path.');
  }
  update('reading', source.title);
  const kind = bookKind(source);
  const storedPdfPages = sourceUploadKind(source) === 'pdf' && (source.pageCount !== null || indexed !== undefined);
  let prepared: PreparedFile;
  if (readPdfOriginal) {
    // A same-hash text retry can recover a Source with a rendered PDF attached.
    // Its selected text file cannot supply that attachment's physical pages.
    const file = original && uploadKind(original) === 'pdf' ? original : await originalFile(source);
    verify();
    if (!file) throw new LemmaError('invalid', 'The original upload is unavailable. Try again.');
    if (uploadKind(file) !== 'pdf') throw unreadable();
    prepared = await fromPdfOriginal(source, file, verify);
  } else if (getMode() === 'live' && !storedPdfPages && (kind === 'arxiv' || kind === 'epub' || kind === 'latex')) {
    const file = original ?? await originalFile(source);
    verify();
    if (file && uploadKind(file) === 'pdf') prepared = await fromPdfOriginal(source, file, verify);
    else if (file) {
      const saved = extension(file) === 'tex' ? await sourcePages(source, true) : undefined;
      verify();
      if (saved?.legacyTexIndex) prepared = await fromSourcePages(source, verify, saved, file);
      else {
        const parsed = await parseFile(file);
        prepared = parsed;
        if (parsed.document && !parsed.document.sections.length) throw unreadable();
        if (source.pageCount === null) {
          verify();
          const { db, userId, verify: verifyOwner } = await libraryOwner();
          verify();
          await saveSourceText(db, userId, source.id, parsed.extracted);
          verifyOwner();
        }
      }
    } else prepared = await fromSourcePages(source, verify, indexed, original, uploadedMarkdown);
  } else prepared = await fromSourcePages(source, verify, indexed, original, uploadedMarkdown);
  const { document, transcription, scanPages, verifyContent } = prepared;
  verify();
  if (!document) return { sourceId: source.id, transcription: true };
  update('saving', source.title);
  await saveStructure(source.id, document, verify, scanPages, verifyContent);
  return { sourceId: source.id, transcription };
}

function transcriptionSnapshot(indexed: IndexedPages): string {
  const transcribed = new Set(indexed.transcribedPages);
  return JSON.stringify(indexed.pages.filter(page => transcribed.has(page.page)));
}

async function transcriptionGuard(source: LibrarySource, indexed: IndexedPages, verify: () => void,
  originalContext?: readonly [kind: string, value: string]): Promise<ContentGuard> {
  const snapshot = transcriptionSnapshot(indexed);
  const content = originalContext === undefined ? snapshot : JSON.stringify([snapshot, ...originalContext]);
  const digest = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(content));
  verify();
  const fingerprint = Array.from(new Uint8Array(digest), byte => byte.toString(16).padStart(2, '0')).join('');
  return { fingerprint, check: async () => {
    const latest = await sourcePages(source);
    verify();
    if (transcriptionSnapshot(latest) !== snapshot)
      throw new LemmaError('conflict', 'The transcription changed while this book was being prepared. Open it again to retry.');
  } };
}

function mergePdfPages(full: IngestResult, saved: IndexedPages, useSavedOutline = true): IndexedPages {
  const physical = (page: number) => page >= 1 && page <= full.pageCount;
  const transcribed = new Set(saved.transcribedPages.filter(physical));
  const pages = new Map(full.pages.filter(page => physical(page.page)).map(page => [page.page, page]));
  for (const page of saved.pages) if (transcribed.has(page.page)) pages.set(page.page, page);
  return { ...saved, pages: [...pages.values()].sort((a, b) => a.page - b.page),
    pageCount: full.pageCount, transcribedPages: [...transcribed],
    hasText: full.hasText || saved.pages.some(page => transcribed.has(page.page) && !!page.body.trim()),
    outline: full.outline.length ? full.outline : useSavedOutline ? saved.outline.filter(item => physical(item.page)) : [] };
}

async function preparedPdf(hasOriginalText: boolean, extracted: IndexedPages, layout: PdfTextLayout = null): Promise<PreparedFile> {
  // Selectable footers do not turn a scan into a digital text source.
  const scan = layout === 'scan' || (layout !== 'digital' && (!hasOriginalText || !extracted.hasText)) || extracted.transcribedPages.length > 0;
  const scanPages = scan ? extracted.transcribedPages : undefined;
  return { document: await pdfStructure(extracted), scanPages, transcription: scanPages?.length === 0 };
}

async function fromSourcePages(source: LibrarySource, verify: () => void, indexed?: IndexedPages, original?: File,
  uploadedMarkdown?: ReaderDocument): Promise<PreparedFile> {
  let extracted = indexed ?? await sourcePages(source);
  verify();
  let verifyContent = await transcriptionGuard(source, extracted, verify);
  if (sourceUploadKind(source) === 'pdf') {
    const transcribed = new Set(extracted.transcribedPages);
    // The legacy Sources index clips extracted pages at 20,000 UTF-16 units
    // (19,999 at a surrogate boundary). Recover dense pages from the original,
    // while keeping committed transcriptions authoritative.
    if (extracted.pages.some(page => !transcribed.has(page.page) && page.body.length >= 19_999)) {
      const file = original ?? (getMode() === 'live' ? await originalFile(source) : null);
      verify();
      if (file) {
        const full = await ingest(file);
        verify();
        extracted = mergePdfPages(full, extracted);
      }
    }
    let layout: PdfTextLayout = null;
    if (!transcribed.size && ambiguousPdfText(extracted.pages)) {
      // Layout is extra evidence; an unavailable original must not hide an indexed book.
      try {
        const file = original ?? (getMode() === 'live' ? await originalFile(source) : null);
        verify();
        if (file) layout = await pdfTextLayout(file);
      } catch { /* Keep the usable index when optional layout inspection is unavailable. */ }
      verify();
    }
    return { ...await preparedPdf(source.hasText, extracted, layout), verifyContent };
  }
  if (!extracted.hasText) return { document: null, transcription: true };
  const kind = textKind({ name: source.filename, type: '' });
  if (kind) {
    // Fresh Markdown keeps its complete original formatting. A duplicate with
    // saved corrections uses the same authoritative page snapshot as first Read.
    if (kind === 'md' && uploadedMarkdown && !extracted.transcribedPages.length)
      return { document: uploadedMarkdown, verifyContent };
    let body = await indexedText(extracted, source.sha256, kind);
    verify();
    if (kind === 'tex' && original) {
      const preamble = texPreamble(await original.text());
      verify();
      // Legacy indexing removed setup such as custom theorem and macro definitions.
      // Restore that context around the authoritative body, not the original prose.
      if (preamble && !/^\s*\\document(?:class|style)\b/.test(cleanTex(body))) {
        body = preamble + '\n' + body + '\n\\end{document}';
        // Attaching this context also refreshes our earlier body-only preparation.
        verifyContent = await transcriptionGuard(source, extracted, verify, ['tex-preamble-v1', preamble]);
      }
    }
    const file = new File([body], source.filename);
    return { document: await parseReaderDocument(file), verifyContent };
  }
  return { document: await pdfStructure(extracted), verifyContent };
}

async function addPhotos(request: Extract<AddRequest, { kind: 'photos' }>, update: Update, verify: () => void): Promise<Result> {
  const { path, files, captureId } = request;
  const [{ getQuickCaptureApi }, { quickCaptureProblem, quickCaptureName }, { photoPdf }] = await Promise.all([
    import('../../../data/quick-captures'), import('../../../data/quick-captures/model'), import('./photoPdf'),
  ]);
  if (!files.length || files.some(file => !file.type.startsWith('image/')))
    throw new LemmaError('invalid', 'Choose photos of the pages you want to transcribe.');
  const reason = quickCaptureProblem('', files.map(file => ({ file, name: file.name })));
  if (reason) throw new LemmaError('invalid', reason);
  update('reading', 'Photos of pages');
  const { file, pages } = await photoPdf(files);
  verify();
  online();
  update('saving', 'Photos of pages');
  const { source } = await uploadSource(getApi(), path, file, () => {}, verify);
  const prepared = await prepareSource({ ...source, path }, update, verify);
  const body = `Transcribe these photos into source ${source.short} on the Path ${path.slug}.`;
  const attachmentsToSave = await Promise.all(pages.map(async ({ image, name }, index) => ({
    id: await readerSectionId(captureId, `transcription-photo-${index}`), file: image, name: quickCaptureName(name, image.type),
  })));
  verify();
  const capture = await getQuickCaptureApi().save({ id: captureId, body, files: attachmentsToSave });
  verify();
  const attachments = capture.attachments.map(file => `${capture.id}.${file.id}`).join(', ');
  const prompt = `With the Lemma connector, open these quick-capture photos in page order using get(what=quick_capture_file): ${attachments}. Transcribe the pages as written, then use save_pages for source ${source.short} on the Path ${path.slug}. Set client to claude and use the photo order as the one-based PDF page numbers.`;
  return { ...prepared, photoChat: chatLink('claude', prompt) };
}

export function addToLibrary(request: AddRequest, update: Update): Promise<Result> {
  return inLibrarySession(async verify => {
    online();
    if (request.kind === 'file') return addLocal(request, update, verify);
    if (request.kind === 'photos') return addPhotos(request, update, verify);
    if (request.kind === 'url') {
      update('downloading', 'Linked document');
      const file = await downloadLinkedDocument(request.url);
      verify();
      return addLocal({ kind: 'file', file, path: request.path }, update, verify);
    }
    if (getMode() !== 'live') throw new LemmaError('auth', 'Sign in to import from arXiv.');
    update('fetching', request.id);
    const sourceId = await invokeArxiv(request.id, request.path.id);
    verify();
    const source = await liveSource(sourceId);
    verify();
    return prepareSource(source, update, verify);
  });
}
