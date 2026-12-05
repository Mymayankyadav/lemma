import { LemmaError } from '../../../data/api';
import { authGeneration, authOwner } from '../../../data/authBoundary';
import { liveClient } from '../../../data/live/client';
import { checked, sourceRow } from '../../../data/live/helpers';
import type { ReaderGeneratedLayer, ReaderPosition, ReaderProgress, ReaderSection } from '../../../data/reader';
import type { IngestResult } from '../../../pdf/ingest';
import { MAX_SOURCE_FILE_BYTES } from '../../../pdf/validate';
import type { LibraryData, LibrarySource, PositionSummary } from './model';

export async function libraryOwner() {
  const db = liveClient();
  const { data: { session }, error } = await db.auth.getSession();
  if (error || !session) throw new LemmaError('auth', 'Sign in to open your Library.');
  const userId = session.user.id, generation = authGeneration();
  const verify = () => {
    if (authGeneration() !== generation || (authOwner() !== null && authOwner() !== userId))
      throw new LemmaError('auth', 'The signed-in account changed.');
  };
  return { db, userId, verify };
}
type LibraryOwner = Awaited<ReturnType<typeof libraryOwner>>;

async function allRows<T>(load: (first: number, last: number) => PromiseLike<{ data: unknown; error: unknown }>): Promise<T[]> {
  const size = 400, rows: T[] = [];
  for (let start = 0; ; start += size) {
    const batch = checked(await load(start, start + size - 1)) as T[];
    rows.push(...batch);
    if (batch.length < size) return rows;
  }
}

type SourceRow = Parameters<typeof sourceRow>[0] & { projects: { id: string; slug: string; title: string } };
const librarySourceFields = '*,projects!inner(id,slug,title)';

function librarySource(row: SourceRow): LibrarySource {
  return { ...sourceRow(row), path: row.projects, storedName: (row.storage_path as string | null)?.split('/').at(-1) };
}

export async function liveSource(id: string): Promise<LibrarySource> {
  const { db, userId, verify } = await libraryOwner();
  const row = checked(await db.from('sources').select(librarySourceFields).eq('user_id', userId).eq('id', id).single()) as unknown as SourceRow;
  verify();
  return librarySource(row);
}

async function lastRead(context: LibraryOwner, position: Pick<ReaderPosition, 'id' | 'source_id' | 'layer'>): Promise<PositionSummary | null> {
  const { db, userId } = context;
  // OS-L29 records each position change in the action journal, including its device-independent time.
  const result = await db.from('action_changes').select('actions!inner(created_at)')
    .eq('actions.user_id', userId).eq('table_name', 'reader_positions')
    .eq('row_pk', JSON.stringify({ user_id: userId, id: position.id })).not('new', 'is', null)
    .order('action_no', { ascending: false }).limit(1);
  const row = (checked(result) as unknown as { actions: { created_at: string } }[])[0];
  return row ? { sourceId: position.source_id, layer: position.layer, readAt: row.actions.created_at } : null;
}

export async function liveLibrary(): Promise<LibraryData> {
  const context = await libraryOwner();
  const { db, userId, verify } = context;
  const [sources, sections, layers, positions, progress] = await Promise.all([
    allRows<SourceRow>((first, last) => db.from('sources').select(librarySourceFields).eq('user_id', userId)
      .neq('projects.status', 'archived').eq('projects.system', false).order('id').range(first, last)),
    allRows<Pick<ReaderSection, 'id' | 'source_id' | 'parent_id' | 'ord' | 'title' | 'kind' | 'anchor'>>((first, last) =>
      db.from('reader_sections').select('id,source_id,parent_id,ord,title,kind,anchor').eq('user_id', userId)
        .eq('active', true).order('id').range(first, last)),
    allRows<{ section_id: string; layer: ReaderGeneratedLayer; author: string; stale: boolean }>((first, last) =>
      db.from('reader_layers').select('section_id,layer,author,stale').eq('user_id', userId)
        .eq('cleared', false).eq('stale', false).order('id').range(first, last)),
    allRows<Pick<ReaderPosition, 'id' | 'source_id' | 'layer'>>((first, last) =>
      db.from('reader_positions').select('id,source_id,layer').eq('user_id', userId).order('id').range(first, last)),
    allRows<Pick<ReaderProgress, 'section_id' | 'layer' | 'status'>>((first, last) =>
      db.from('reader_progress').select('section_id,layer,status').eq('user_id', userId).order('id').range(first, last)),
  ]);
  const visible = new Set(sources.map(source => source.id as string));
  const readPositions: PositionSummary[] = [];
  const readable = positions.filter(position => visible.has(position.source_id));
  for (let offset = 0; offset < readable.length; offset += 8) {
    verify();
    const read = await Promise.all(readable.slice(offset, offset + 8).map(position => lastRead(context, position)));
    readPositions.push(...read.filter(position => position !== null));
  }
  verify();
  return {
    sources: sources.map(librarySource),
    sections: sections.map(row => ({ id: row.id, sourceId: row.source_id, parentId: row.parent_id, kind: row.kind, ord: row.ord, title: row.title, anchor: row.anchor })),
    layers: layers.map(row => ({ sectionId: row.section_id, layer: row.layer, author: row.author, stale: row.stale })),
    positions: readPositions,
    progress: progress.map(row => ({ sectionId: row.section_id, layer: row.layer, state: row.status })),
  };
}

export type IndexedPages = IngestResult & { transcribedCount: number };

export async function existingPages(source: LibrarySource): Promise<IndexedPages> {
  const { db, userId, verify } = await libraryOwner();
  const pages = await allRows<{ page: number; label: string | null; body: string; transcribed_at: string | null }>((first, last) => db.from('source_pages')
    .select('page,label,body,transcribed_at').eq('user_id', userId).eq('source_id', source.id).order('page').range(first, last));
  verify();
  const pageCount = Math.max(source.pageCount ?? 0, pages.at(-1)?.page ?? 0);
  return { pageCount, outline: source.outline, hasText: pages.some(page => !!page.body.trim()),
    transcribedCount: pages.filter(page => !!page.transcribed_at).length,
    pages: pages.map(({ page, label, body }) => ({ page, label: label ?? String(page), body })) };
}

export async function originalFile(source: LibrarySource): Promise<File | null> {
  const { db, userId, verify } = await libraryOwner();
  const record = checked(await db.from('sources').select('storage_path,bytes').eq('user_id', userId).eq('id', source.id)
    .single().returns<{ storage_path: string | null; bytes: number | null }>());
  const path = record.storage_path;
  if (!path) return null;
  if (typeof path !== 'string' || !path.startsWith(`${userId}/${source.id}.`)) throw new LemmaError('invalid', 'The original upload is unavailable.');
  if (record.bytes != null && Number(record.bytes) > MAX_SOURCE_FILE_BYTES) throw new LemmaError('invalid', 'Choose a file no larger than 50 MB.');
  const { data, error } = await db.storage.from('sources').download(path);
  verify();
  if (error || !data) throw new LemmaError('server', 'Could not open the original upload. Try again.');
  return new File([data], source.filename, { type: data.type });
}

export async function invokeArxiv(id: string, pathId: string): Promise<string> {
  const { db, verify } = await libraryOwner();
  const { data, error } = await db.functions.invoke<{ sourceId: string }>('reader-import', { body: { arxiv: id, pathId } });
  verify();
  if (error) {
    const response = (error as { context?: unknown }).context;
    if (response instanceof Response) {
      const result = await response.json().catch(() => null) as { error?: unknown } | null;
      if (typeof result?.error === 'string') throw new LemmaError('invalid', result.error);
    }
    throw new LemmaError('server', 'Could not import from arXiv. Check your connection and try again.');
  }
  if (typeof data?.sourceId !== 'string') throw new LemmaError('server', 'arXiv returned an unreadable import result.');
  return data.sourceId;
}
