import { LemmaError, getApi } from '../../../data';
import { authGeneration, authOwner } from '../../../data/authBoundary';
import { getDemoProfile, getMode } from '../../../data/mode';
import { reader, type ReaderSectionInput } from '../../../data/reader';
import { chatLink } from '../../../lib/chat';
import { ingest, type IngestResult } from '../../../pdf/ingest';
import { textKind } from '../../../pdf/validate';
import { parseReaderDocument, parseReaderPdf, type ReaderDocument } from '../../../reader/doc';
import { saveSourceText, storeOriginal, type ReaderOriginalExtension } from '../../../../supabase/functions/reader-import/source';
import { documentPages, readerInput, structureRows } from './structure';
import { bookKind, importTitle, uploadKind, uploadProblem, type LibraryData, type LibrarySource } from './model';
import type { AddRequest } from './AddBook';
import { existingPages, invokeArxiv, libraryOwner, liveLibrary, liveSource, originalFile } from './live';

type Stage = 'fetching' | 'reading' | 'saving';
type Update = (stage: Stage, title?: string) => void;
type Result = { sourceId: string; transcription?: boolean } | { photoChat: string };
const demoSections = new Map<string, ReaderSectionInput[]>();

function online() {
  if (!navigator.onLine) throw new LemmaError('offline', 'You’re offline. Connect to the internet and try again.');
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
      id: section.id, sourceId: source.id, parentId: section.parent_id ?? null, ord: section.ord, kind: section.kind, title: section.title,
    }))),
    layers: [], progress: [], positions: [],
  };
}

async function saveStructure(sourceId: string, document: ReaderDocument) {
  const sections = await structureRows(document, sourceId);
  if (!sections.length) throw unreadable();
  if (getMode() === 'demo') { demoSections.set(sourceId, sections); return; }
  const current = await reader.readBook(sourceId);
  if (current && (await reader.listSections(sourceId, { limit: 1 })).rows.length) return;
  const receipt = await reader.command({
    operationId: crypto.randomUUID(), expectedVersion: current?.structure_version ?? 0,
    resource: 'reader_sections', operation: 'replace', target: { source_id: sourceId }, patch: { sections },
  });
  if (receipt.status === 'conflict' && !(await reader.listSections(sourceId, { limit: 1 })).rows.length)
    throw new LemmaError('conflict', 'This book changed while it was being prepared. Open it again to retry.');
}

const unreadable = () => new LemmaError('invalid', 'This file could not be read. Check the file and try again.');

interface ParsedFile { document: ReaderDocument | null; extracted: IngestResult }
async function parseFile(file: File): Promise<ParsedFile> {
  const problem = uploadProblem(file);
  if (problem) throw new LemmaError('invalid', problem);
  try {
    if (uploadKind(file) === 'pdf') {
      const extracted = await ingest(file);
      return { extracted, document: extracted.hasText ? await parseReaderPdf(extracted) : null };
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
  const { path, file } = request, api = getApi();
  const generation = authGeneration(), title = importTitle(file.name);
  update('reading', title);
  const problem = uploadProblem(file);
  if (problem) throw new LemmaError('invalid', problem);
  if (uploadKind(file) === 'pdf') {
    const source = await api.addSource(path.id, file, progress => {
      if (progress.phase === 'uploading' || progress.phase === 'saving') update('saving', title);
    });
    if (generation !== authGeneration()) throw new LemmaError('auth', 'The signed-in account changed.');
    return prepareExisting({ ...source, path }, update);
  }
  const { document, extracted } = await parseFile(file);
  if (document && !document.sections.length) throw unreadable();
  if (generation !== authGeneration()) throw new LemmaError('auth', 'The signed-in account changed.');
  online();
  update('saving', title);
  let sourceId: string;
  const native = extension(file);
  if (api.mode === 'live' && native) {
    const { db, userId, verify } = await libraryOwner();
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
  if (generation !== authGeneration()) throw new LemmaError('auth', 'The signed-in account changed.');
  if (document) await saveStructure(sourceId, document);
  return { sourceId, transcription: document === null };
}

async function sourcePages(source: LibrarySource): Promise<IngestResult> {
  if (getMode() === 'live') return existingPages(source);
  const api = getApi(), pages: IngestResult['pages'] = [];
  for (let page = 1; page <= (source.pageCount ?? 0); page++) {
    const result = await api.getSourcePage(source.id, page);
    if (result) pages.push({ page, label: result.label ?? String(page), body: result.body });
  }
  return { pages, outline: source.outline, pageCount: source.pageCount ?? 0, hasText: pages.some(page => !!page.body.trim()) };
}

export async function prepareExisting(source: LibrarySource, update: Update): Promise<Result> {
  online();
  if (source.status !== 'ready') throw new LemmaError('conflict', 'The source upload hasn’t completed. Check it under Sources on its Path.');
  const generation = authGeneration();
  update('reading', source.title);
  const kind = bookKind(source);
  let document: ReaderDocument | null;
  if (getMode() === 'live' && (kind === 'arxiv' || kind === 'epub' || kind === 'latex')) {
    const file = await originalFile(source);
    if (file) {
      const parsed = await parseFile(file);
      document = parsed.document;
      if (document && !document.sections.length) throw unreadable();
      if (source.pageCount === null) {
        if (generation !== authGeneration()) throw new LemmaError('auth', 'The signed-in account changed.');
        const { db, userId, verify } = await libraryOwner();
        await saveSourceText(db, userId, source.id, parsed.extracted);
        verify();
      }
    } else document = await fromSourcePages(source);
  } else document = await fromSourcePages(source);
  if (!document) return { sourceId: source.id, transcription: true };
  if (generation !== authGeneration()) throw new LemmaError('auth', 'The signed-in account changed.');
  update('saving', source.title);
  await saveStructure(source.id, document);
  return { sourceId: source.id };
}

async function fromSourcePages(source: LibrarySource) {
  const extracted = await sourcePages(source);
  if (!extracted.hasText) return null;
  if (textKind({ name: source.filename, type: '' })) {
    const file = new File([extracted.pages.map(page => page.body).join('\n\n')], source.filename);
    return parseReaderDocument(file);
  }
  return parseReaderPdf(extracted);
}

async function addPhotos(request: Extract<AddRequest, { kind: 'photos' }>, update: Update): Promise<Result> {
  const [{ getQuickCaptureApi }, { quickCaptureId, quickCaptureName }] = await Promise.all([
    import('../../../data/quick-captures'), import('../../../data/quick-captures/model'),
  ]);
  if (request.files.some(file => !file.type.startsWith('image/')))
    throw new LemmaError('invalid', 'Choose photos of the pages you want to transcribe.');
  update('saving', 'Photos of pages');
  const capture = await getQuickCaptureApi().save({
    id: quickCaptureId(), body: `Photos for transcription into the Path ${request.path.title}.`,
    files: request.files.map(file => ({ id: quickCaptureId(), file, name: quickCaptureName(file.name, file.type) })),
  });
  const attachments = capture.attachments.map(file => `${capture.id}.${file.id}`).join(', ');
  const prompt = `With the Lemma connector, open these quick-capture photos in order using get(what=quick_capture_file): ${attachments}. Transcribe the pages as written, then use save_pages to create a book source on the Path ${request.path.slug}.`;
  return { photoChat: chatLink('claude', prompt) };
}

export async function addToLibrary(request: AddRequest, update: Update): Promise<Result> {
  online();
  if (request.kind === 'file') return addLocal(request, update);
  if (request.kind === 'photos') return addPhotos(request, update);
  if (getMode() !== 'live') throw new LemmaError('auth', 'Sign in to import from arXiv.');
  update('fetching', request.id);
  return prepareExisting(await liveSource(await invokeArxiv(request.id, request.path.id)), update);
}
