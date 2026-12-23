import { createClient } from '@supabase/supabase-js';
import { LemmaError } from '../../../data/api';
import { authGeneration, authOwner, authSignedOut } from '../../../data/authBoundary';
import { deviceSessionId, readDeviceSession } from '../../../data/deviceSession';
import { supabasePublishableKey, supabaseUrl } from '../../../data/env';
import { liveClient } from '../../../data/live/client';
import { checked, sourceRow } from '../../../data/live/helpers';
import type { ReaderGeneratedLayer, ReaderPlan, ReaderPosition, ReaderProgress, ReaderSection } from '../../../data/reader';
import type { IngestResult } from '../../../pdf/ingest';
import { MAX_SOURCE_FILE_BYTES } from '../../../pdf/validate';
import { readerOriginal } from '../../../../supabase/functions/reader-import/original';
import type { LibraryData, LibrarySource, PositionSummary } from './model';

export async function libraryOwner() {
  const generation = authGeneration(), startedSession = readDeviceSession();
  if (authSignedOut()) throw new LemmaError('auth', 'Sign in to open your Library.');
  const { data: { session }, error } = await liveClient().auth.getSession();
  if (error || !session) throw new LemmaError('auth', 'Sign in to open your Library.');
  const userId = session.user.id, token = session.access_token;
  const sessionId = deviceSessionId(token, userId);
  const matchesSession = (saved: ReturnType<typeof readDeviceSession>) => saved?.ownerId === userId && saved.sessionId === sessionId;
  if (startedSession && !matchesSession(startedSession)) throw new LemmaError('auth', 'The signed-in account changed.');
  const usesSavedSession = startedSession !== null || readDeviceSession() !== null;
  const verify = () => {
    const currentGeneration = authGeneration(), currentOwner = authOwner();
    const restored = generation === 0 && currentGeneration === 1 && currentOwner === userId && startedSession !== null;
    // Another tab can change the saved session before the SDK announces it here.
    const saved = readDeviceSession();
    if (authSignedOut() || (currentOwner !== null && currentOwner !== userId) ||
        (currentGeneration !== generation && !restored) || ((usesSavedSession || saved !== null) && !matchesSession(saved)))
      throw new LemmaError('auth', 'The signed-in account changed.');
  };
  verify();
  if (!supabaseUrl || !supabasePublishableKey) throw new LemmaError('server', 'Lemma Supabase configuration is missing');
  // Use the verified bearer for every request, even if the SDK session changes while an import is in flight.
  const db = createClient(supabaseUrl, supabasePublishableKey, {
    accessToken: async () => token,
    global: { fetch: (input, init) => { verify(); return fetch(input, init); } },
  });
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

type ReadQuery = { table: 'reader_positions' | 'reader_progress'; ids: string[] };

async function lastRead(context: LibraryOwner, { table, ids }: ReadQuery) {
  const { db, userId } = context;
  // Restoring a deleted source reinserts reading rows, but is not a new read.
  const query = db.from('action_changes').select('row_pk,actions!inner(created_at)')
    .eq('actions.user_id', userId).is('actions.undoes', null).eq('table_name', table).not('new', 'is', null);
  // A later skip/reset changes completion, not the time this book was read.
  if (table === 'reader_progress') query.in('new->>status', ['reading', 'skimmed', 'done']);
  if (ids.length === 1) query.eq('row_pk', JSON.stringify({ user_id: userId, id: ids[0] }));
  else query.in('row_pk->>id', ids);
  const result = await query.order('action_no', { ascending: false }).limit(1);
  const [row] = checked(result) as unknown as { row_pk: { id: string }; actions: { created_at: string } }[];
  return row ? { id: row.row_pk.id, time: row.actions.created_at } : null;
}

export async function liveLibrary(): Promise<LibraryData> {
  const context = await libraryOwner();
  const { db, userId, verify } = context;
  const [sources, sections, layers, positions, progress] = await Promise.all([
    allRows<SourceRow>((first, last) => db.from('sources').select(librarySourceFields).eq('user_id', userId)
      .neq('projects.status', 'archived').eq('projects.system', false).order('id').range(first, last)),
    allRows<Pick<ReaderSection, 'id' | 'source_id' | 'parent_id' | 'ord' | 'title' | 'kind' | 'anchor' | 'active' | 'page_from' | 'page_to' | 'minutes'>>((first, last) =>
      db.from('reader_sections').select('id,source_id,parent_id,ord,title,kind,anchor,active,page_from,page_to,minutes').eq('user_id', userId)
        .or('active.eq.true,anchor.like.lemma:prepared:%').order('id').range(first, last)),
    allRows<{ section_id: string; layer: ReaderGeneratedLayer; author: string; stale: boolean }>((first, last) =>
      db.from('reader_layers').select('section_id,layer,author,stale').eq('user_id', userId)
        .eq('cleared', false).eq('stale', false).order('id').range(first, last)),
    allRows<Pick<ReaderPosition, 'id' | 'source_id' | 'section_id' | 'layer'>>((first, last) =>
      db.from('reader_positions').select('id,source_id,section_id,layer').eq('user_id', userId).order('id').range(first, last)),
    allRows<Pick<ReaderProgress, 'id' | 'source_id' | 'section_id' | 'layer' | 'status' | 'seconds_read'>>((first, last) =>
      db.from('reader_progress').select('id,source_id,section_id,layer,status,seconds_read').eq('user_id', userId).order('id').range(first, last)),
  ]);
  const visible = new Set(sources.map(source => source.id as string));
  const visiblePositions = positions.filter(position => visible.has(position.source_id));
  // OS-L29 retains progress on retired sections. It still records when this book
  // was read; only completion percentages depend on the active outline.
  const visibleProgress = progress.filter(row => visible.has(row.source_id));
  const queries: ReadQuery[] = visiblePositions.map(({ id }) => ({ table: 'reader_positions', ids: [id] }));
  const progressBySource = new Map<string, string[]>();
  for (const { id, source_id } of visibleProgress) {
    const previous = progressBySource.get(source_id);
    if (previous) previous.push(id);
    else progressBySource.set(source_id, [id]);
  }
  // Only the most recent progress in each group is needed to rank the book.
  for (const ids of progressBySource.values()) {
    for (let offset = 0; offset < ids.length; offset += 48) {
      queries.push({ table: 'reader_progress', ids: ids.slice(offset, offset + 48) });
    }
  }
  const times = { reader_positions: new Map<string, string>(), reader_progress: new Map<string, string>() };
  for (let offset = 0; offset < queries.length; offset += 8) {
    verify();
    await Promise.all(queries.slice(offset, offset + 8).map(async query => {
      const match = await lastRead(context, query);
      if (match) times[query.table].set(match.id, match.time);
    }));
  }
  const readPositions: PositionSummary[] = visiblePositions.flatMap(({ id, source_id, section_id, layer }) => {
    const readAt = times.reader_positions.get(id);
    return readAt ? [{ sourceId: source_id, sectionId: section_id, layer, readAt }] : [];
  });
  verify();
  return {
    sources: sources.map(librarySource),
    sections: sections.filter(row => row.active).map(row => ({ id: row.id, sourceId: row.source_id, parentId: row.parent_id, kind: row.kind, ord: row.ord, title: row.title, anchor: row.anchor,
      pageFrom: row.page_from, pageTo: row.page_to, minutes: row.minutes })),
    preparationAnchors: sections.filter(row => row.anchor?.startsWith('lemma:prepared:')).map(row => ({ sourceId: row.source_id, anchor: row.anchor })),
    layers: layers.map(row => ({ sectionId: row.section_id, layer: row.layer, author: row.author, stale: row.stale })),
    positions: readPositions,
    progress: visibleProgress.map(row => ({ sourceId: row.source_id, sectionId: row.section_id, layer: row.layer, state: row.status, secondsRead: row.seconds_read,
      readAt: times.reader_progress.get(row.id) })),
  };
}

export async function liveLibraryPlans() {
  const { db, userId, verify } = await libraryOwner();
  const now = new Date().toISOString();
  const plans = await allRows<Pick<ReaderPlan, 'id' | 'source_id' | 'ends_at' | 'blocks' | 'exam_id'>>((first, last) =>
    db.from('reader_plans').select('id,source_id,ends_at,blocks,exam_id').eq('user_id', userId)
      .gte('ends_at', now).order('ends_at').order('id').range(first, last));
  const exams = new Set(plans.flatMap(plan => plan.exam_id ? [plan.exam_id] : []));
  const examDates = new Map<string, string>();
  const ids = [...exams];
  for (let offset = 0; offset < ids.length; offset += 48) {
    const rows = checked(await db.from('exam_sittings').select('id,starts_at').eq('user_id', userId)
      .in('id', ids.slice(offset, offset + 48)).neq('status', 'cancelled')) as { id: string; starts_at: string | null }[];
    for (const exam of rows) if (exam.starts_at) examDates.set(exam.id, exam.starts_at);
  }
  verify();
  return plans.map(plan => ({ id: plan.id, sourceId: plan.source_id, endsAt: plan.ends_at,
    blocks: plan.blocks.length, examDate: plan.exam_id ? examDates.get(plan.exam_id) : undefined }));
}

export async function sourceSectionAnchors(sourceId: string, includeRetired = false): Promise<(string | null)[]> {
  const { db, userId, verify } = await libraryOwner();
  const rows = await allRows<Pick<ReaderSection, 'anchor'>>((first, last) => {
    const query = db.from('reader_sections').select('anchor').eq('user_id', userId).eq('source_id', sourceId);
    return (includeRetired ? query.like('anchor', 'lemma:prepared:%') : query.eq('active', true)).order('id').range(first, last);
  });
  verify();
  return rows.map(row => row.anchor);
}

export type IndexedPages = IngestResult & { transcribedPages: number[]; legacyTexIndex?: boolean };

export async function existingPages(source: Pick<LibrarySource, 'id' | 'filename' | 'outline' | 'pageCount'>,
  inspectNativeIndex = false, expectedOwner?: string): Promise<IndexedPages> {
  const { db, userId, verify } = await libraryOwner();
  if (expectedOwner && userId !== expectedOwner) throw new LemmaError('auth', 'The signed-in account changed.');
  const pages = await allRows<{ page: number; label: string | null; body: string; transcribed_at: string | null }>((first, last) => db.from('source_pages')
    .select('page,label,body,transcribed_at').eq('user_id', userId).eq('source_id', source.id).order('page').range(first, last));
  verify();
  let legacyTexIndex = false;
  if (inspectNativeIndex && /\.(?:tex|latex|ltx)$/i.test(source.filename)) {
    // A ready text-only Source keeps its raw TeX index when an identical native
    // original is attached later. Fresh native imports have a derived index.
    const attached = await db.from('action_changes').select('action_no,actions!inner(user_id)')
      .eq('actions.user_id', userId).eq('table_name', 'sources').eq('row_pk', JSON.stringify({ id: source.id })).eq('op', 'update')
      .contains('old', { status: 'ready', storage_path: null })
      .contains('new', { status: 'ready', storage_path: `${userId}/${source.id}.pdf` }).limit(1);
    verify();
    legacyTexIndex = (checked(attached) as unknown[]).length > 0;
  }
  const pageCount = Math.max(source.pageCount ?? 0, pages.at(-1)?.page ?? 0);
  return { pageCount, outline: source.outline, hasText: pages.some(page => !!page.body.trim()),
    legacyTexIndex,
    transcribedPages: pages.filter(page => !!page.transcribed_at).map(page => page.page),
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
  const original = await readerOriginal(data, source.filename);
  verify();
  // A connector can attach a rendered PDF while retaining a legacy .tex name.
  // Native attachments have their restored MIME; an ordinary PDF keeps the bucket's PDF MIME.
  const filename = original.type === 'application/pdf' && !/\.pdf$/i.test(source.filename) ? `${source.filename}.pdf` : source.filename;
  return new File([original], filename, { type: original.type });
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
