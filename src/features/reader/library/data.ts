import { LemmaError, getApi } from '../../../data';
import { authGeneration, authOwner } from '../../../data/authBoundary';
import { getDemoProfile, getMode } from '../../../data/mode';
import { reader, type ReaderSectionInput } from '../../../data/reader';
import { chatLink } from '../../../lib/chat';
import { ingest, type IngestResult } from '../../../pdf/ingest';
import { textKind } from '../../../pdf/validate';
import { parseReaderDocument, type ReaderDocument } from '../../../reader/doc';
import { saveSourceText, sourceHash, storeOriginal, type ReaderOriginalExtension } from '../../../../supabase/functions/reader-import/source';
import { documentPages, markScanSections, pdfStructure, readerInput, readerSectionId, structureRows } from './structure';
import { bookKind, importTitle, scannedPageCount, sourceUploadKind, uploadKind, uploadProblem, type LibraryData, type LibrarySource } from './model';
import type { AddRequest } from './AddBook';
import { existingPages, invokeArxiv, libraryOwner, liveLibrary, liveSource, originalFile, sourceSectionAnchors, type IndexedPages } from './live';

type Stage = 'fetching' | 'reading' | 'saving';
type Update = (stage: Stage, title?: string) => void;
type Result = { sourceId: string; transcription?: boolean; photoChat?: string };
const demoSections = new Map<string, ReaderSectionInput[]>();

function online() {
  if (!navigator.onLine) throw new LemmaError('offline', 'You’re offline. Connect to the internet and try again.');
}

function verifyAccount(generation: number) {
  if (generation !== authGeneration()) throw new LemmaError('auth', 'The signed-in account changed.');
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
  const paths = (await api.listProjects()).filter(path => path.status !== 'archived' && !path.system);
  const batches = await Promise.all(paths.map(async ({ id, slug, title }) => (await api.getProject(slug)).sources
    .map(source => ({ ...source, path: { id, slug, title } }))));
  const sources = batches.flat();
  return {
    sources,
    sections: sources.flatMap(source => (demoSections.get(source.id) ?? []).map(section => ({
      id: section.id, sourceId: source.id, parentId: section.parent_id ?? null, ord: section.ord, kind: section.kind, title: section.title, anchor: section.anchor,
    }))),
    layers: [], progress: [], positions: [],
  };
}

async function saveStructure(sourceId: string, document: ReaderDocument, scanPages?: number[]) {
  const generation = authGeneration();
  const sections = await structureRows(document, sourceId, scanPages !== undefined);
  verifyAccount(generation);
  if (!sections.length) throw unreadable();
  if (scanPages) markScanSections(sections, scanPages);
  if (getMode() === 'demo') { demoSections.set(sourceId, sections); return; }
  const current = await reader.readBook(sourceId);
  const prepared = async () => {
    verifyAccount(generation);
    const anchors = await sourceSectionAnchors(sourceId);
    verifyAccount(generation);
    if (!anchors.length) return false;
    const previous = scannedPageCount(anchors);
    return previous === null || (scanPages !== undefined && previous >= scanPages.length);
  };
  if (current && await prepared()) return;
  verifyAccount(generation);
  const receipt = await reader.command({
    operationId: crypto.randomUUID(), expectedVersion: current?.structure_version ?? 0,
    resource: 'reader_sections', operation: 'replace', target: { source_id: sourceId }, patch: { sections },
  });
  if (receipt.status === 'conflict' && !await prepared())
    throw new LemmaError('conflict', 'This book changed while it was being prepared. Open it again to retry.');
}

const unreadable = () => new LemmaError('invalid', 'This file could not be read. Check the file and try again.');

interface PreparedFile { document: ReaderDocument | null; scanPages?: number[]; transcription?: boolean }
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

async function addLocal(request: Extract<AddRequest, { kind: 'file' }>, update: Update): Promise<Result> {
  const { path, file: original } = request, api = getApi();
  const generation = authGeneration(), title = importTitle(original.name);
  update('reading', title);
  const problem = uploadProblem(original);
  if (problem) throw new LemmaError('invalid', problem);
  const native = extension(original);
  const suffix = native ?? 'md';
  // Providers may give a correct MIME type and an extensionless filename. Future reads keep the identified format.
  const file = uploadKind({ name: original.name, type: '' }) === uploadKind(original) ? original
    : new File([original], `${original.name}.${suffix}`, { type: original.type });
  if (uploadKind(file) === 'pdf') {
    const source = await api.addSource(path.id, file, progress => {
      if (progress.phase === 'uploading' || progress.phase === 'saving') update('saving', title);
    });
    verifyAccount(generation);
    return prepareExisting({ ...source, path }, update);
  }
  const { document, extracted } = await parseFile(file);
  if (document && !document.sections.length) throw unreadable();
  verifyAccount(generation);
  online();
  update('saving', title);
  let sourceId: string;
  if (api.mode === 'live' && native) {
    const { db, userId, verify } = await libraryOwner();
    verifyAccount(generation);
    sourceId = await storeOriginal(db, userId, path.id, { file, filename: file.name, title, extension: native }, extracted);
    verify();
  } else {
    // The demo Sources adapter accepts text uploads and keeps their extracted pages in memory.
    const upload = api.mode === 'demo' && native && !textKind(file)
      ? new File([extracted.pages.map(page => page.body).join('\n\n')], file.name, { type: 'text/markdown' }) : file;
    const source = await api.addSource(path.id, upload, () => {});
    sourceId = source.id;
    if (api.mode === 'demo' && source.title !== title) await api.updateSource(sourceId, { title });
  }
  verifyAccount(generation);
  if (document) await saveStructure(sourceId, document);
  return { sourceId, transcription: document === null };
}

async function sourcePages(source: LibrarySource): Promise<IndexedPages> {
  if (getMode() === 'live') return existingPages(source);
  const api = getApi(), pages: IngestResult['pages'] = [];
  const transcribedPages: number[] = [];
  for (let page = 1; page <= (source.pageCount ?? 0); page++) {
    const result = await api.getSourcePage(source.id, page);
    if (result) pages.push({ page, label: result.label ?? String(page), body: result.body });
    if (result?.transcribedBy) transcribedPages.push(page);
  }
  return { pages, transcribedPages, outline: source.outline, pageCount: source.pageCount ?? 0, hasText: pages.some(page => !!page.body.trim()) };
}

export async function prepareExisting(initialSource: LibrarySource, update: Update): Promise<Result> {
  online();
  const generation = authGeneration();
  // A retry can hold the source snapshot from when its upload was still in progress.
  const source = initialSource.status !== 'ready' && getMode() === 'live' ? await liveSource(initialSource.id) : initialSource;
  verifyAccount(generation);
  if (source.status !== 'ready') throw new LemmaError('conflict', 'The source upload hasn’t completed. Check it under Sources on its Path.');
  update('reading', source.title);
  const kind = bookKind(source);
  const storedPdfPages = source.pageCount !== null && sourceUploadKind(source) === 'pdf';
  let prepared: PreparedFile;
  if (getMode() === 'live' && !storedPdfPages && (kind === 'arxiv' || kind === 'epub' || kind === 'latex')) {
    const file = await originalFile(source);
    verifyAccount(generation);
    if (file) {
      const parsed = await parseFile(file);
      prepared = parsed;
      if (parsed.document && !parsed.document.sections.length) throw unreadable();
      if (source.pageCount === null) {
        verifyAccount(generation);
        const { db, userId, verify } = await libraryOwner();
        verifyAccount(generation);
        await saveSourceText(db, userId, source.id, parsed.extracted);
        verify();
      }
    } else prepared = await fromSourcePages(source);
  } else prepared = await fromSourcePages(source);
  const { document, transcription, scanPages } = prepared;
  if (!document) return { sourceId: source.id, transcription: true };
  verifyAccount(generation);
  update('saving', source.title);
  await saveStructure(source.id, document, scanPages);
  return { sourceId: source.id, transcription };
}

async function fromSourcePages(source: LibrarySource): Promise<PreparedFile> {
  const extracted = await sourcePages(source);
  if (sourceUploadKind(source) === 'pdf') {
    // Sources can classify a PDF with selectable footers as a scan. A saved transcription can then set hasText.
    const scan = !source.hasText || !extracted.hasText || extracted.transcribedPages.length > 0;
    const scanPages = scan ? extracted.transcribedPages : undefined;
    return { document: await pdfStructure(extracted), scanPages, transcription: scanPages?.length === 0 };
  }
  if (!extracted.hasText) return { document: null, transcription: true };
  if (textKind({ name: source.filename, type: '' })) {
    const file = new File([extracted.pages.map(page => page.body).join('\n\n')], source.filename);
    return { document: await parseReaderDocument(file) };
  }
  return { document: await pdfStructure(extracted) };
}

async function addPhotos(request: Extract<AddRequest, { kind: 'photos' }>, update: Update): Promise<Result> {
  const generation = authGeneration(), { path, files, captureId } = request;
  const [{ getQuickCaptureApi }, { quickCaptureProblem, quickCaptureName }, { photoPdf }] = await Promise.all([
    import('../../../data/quick-captures'), import('../../../data/quick-captures/model'), import('./photoPdf'),
  ]);
  if (!files.length || files.some(file => !file.type.startsWith('image/')))
    throw new LemmaError('invalid', 'Choose photos of the pages you want to transcribe.');
  const reason = quickCaptureProblem('', files.map(file => ({ file, name: file.name })));
  if (reason) throw new LemmaError('invalid', reason);
  update('reading', 'Photos of pages');
  const { file, pages } = await photoPdf(files);
  verifyAccount(generation);
  online();
  update('saving', 'Photos of pages');
  const api = getApi();
  let source;
  try { source = await api.addSource(path.id, file, () => {}); }
  catch (error) {
    if (!(error instanceof LemmaError) || error.code !== 'conflict') throw error;
    const hash = await sourceHash(file);
    source = (await api.getProject(path.slug)).sources.find(row => row.sha256 === hash && row.status === 'ready');
    if (!source) throw error;
  }
  verifyAccount(generation);
  const prepared = await prepareExisting({ ...source, path }, update);
  const body = `Transcribe these photos into source ${source.short} on the Path ${path.slug}.`;
  const attachmentsToSave = await Promise.all(pages.map(async ({ image, name }, index) => ({
    id: await readerSectionId(captureId, `transcription-photo-${index}`), file: image, name: quickCaptureName(name, image.type),
  })));
  verifyAccount(generation);
  const capture = await getQuickCaptureApi().save({ id: captureId, body, files: attachmentsToSave });
  const attachments = capture.attachments.map(file => `${capture.id}.${file.id}`).join(', ');
  const prompt = `With the Lemma connector, open these quick-capture photos in page order using get(what=quick_capture_file): ${attachments}. Transcribe the pages as written, then use save_pages for source ${source.short} on the Path ${path.slug}. Set client to claude and use the photo order as the one-based PDF page numbers.`;
  return { ...prepared, photoChat: chatLink('claude', prompt) };
}

export async function addToLibrary(request: AddRequest, update: Update): Promise<Result> {
  online();
  if (request.kind === 'file') return addLocal(request, update);
  if (request.kind === 'photos') return addPhotos(request, update);
  if (getMode() !== 'live') throw new LemmaError('auth', 'Sign in to import from arXiv.');
  const generation = authGeneration();
  update('fetching', request.id);
  const sourceId = await invokeArxiv(request.id, request.path.id);
  verifyAccount(generation);
  const source = await liveSource(sourceId);
  verifyAccount(generation);
  return prepareExisting(source, update);
}
