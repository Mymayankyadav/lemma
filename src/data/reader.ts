import {createClient} from '@supabase/supabase-js';
import {LemmaError} from './api';
import {authGeneration, authOwner, authSignedOut} from './authBoundary';
import {deviceSessionId, readDeviceSession} from './deviceSession';
import {supabasePublishableKey, supabaseUrl} from './env';
import type {
  ReaderBook, ReaderCheck, ReaderCheckAnswer, ReaderCommand, ReaderFigure, ReaderLayerRecord,
  ReaderMark, ReaderPage, ReaderPageRequest, ReaderPlan, ReaderPosition, ReaderProgress,
  ReaderReceipt, ReaderSection, ReaderTurn, ReaderUndoReceipt,
} from './reader/types';

export type * from './reader/types';

type ReaderRows = {
  reader_books: ReaderBook;
  reader_sections: ReaderSection;
  reader_layers: ReaderLayerRecord;
  reader_marks: ReaderMark;
  reader_positions: ReaderPosition;
  reader_progress: ReaderProgress;
  reader_figures: ReaderFigure;
  reader_checks: ReaderCheck;
  reader_check_answers: ReaderCheckAnswer;
  reader_plans: ReaderPlan;
  reader_turns: ReaderTurn;
};
type Relation = keyof ReaderRows;

const sectionFields = 'id,source_id,section_id,version';
const recordFields = 'id,source_id,version';
const fields: Record<Relation, string> = {
  reader_books: 'source_id,project_id,title,page_count,structure_version',
  reader_sections: 'id,source_id,parent_id,ord,kind,label,title,page_from,page_to,anchor,body,words,minutes,structure_version,active',
  reader_layers: sectionFields + ',layer,body,refs,author,handoff_id,stale,cleared',
  reader_marks: sectionFields + ',kind,layer,colour,anchor,note',
  reader_positions: sectionFields + ',layer,anchor',
  reader_progress: sectionFields + ',layer,status,seconds_read',
  reader_figures: sectionFields + ',anchor,spec,caption,author',
  reader_checks: sectionFields + ',plan_id,block_id,questions',
  reader_check_answers: recordFields + ',check_id,question_id,answer',
  reader_plans: recordFields + ',goal,ends_at,minutes,blocks,exam_id',
  reader_turns: sectionFields + ',layer,anchor,question,state,answer,answer_refs,figure_id,check_id',
};

async function ownerClient() {
  const generation = authGeneration();
  if (authSignedOut()) throw new LemmaError('auth', 'Sign in to access the reader.');
  const startedSession = readDeviceSession();
  const shared = (await import('./live/client')).liveClient();
  const {data: {session}, error} = await shared.auth.getSession();
  if (error || !session) throw new LemmaError('auth', 'Sign in to access the reader.');
  const owner = session.user.id;
  const token = session.access_token;
  const sessionId = deviceSessionId(token, owner);
  const matchesSession = (saved: ReturnType<typeof readDeviceSession>) =>
    saved?.ownerId === owner && saved.sessionId === sessionId;
  if (startedSession && !matchesSession(startedSession)) {
    throw new LemmaError('auth', 'The signed-in account changed.');
  }
  const usesSavedSession = startedSession !== null || readDeviceSession() !== null;
  const verify = () => {
    const currentGeneration = authGeneration();
    const currentOwner = authOwner();
    // The SDK can publish the saved account for the first time during getSession().
    const restored = generation === 0 && currentGeneration === 1 && currentOwner === owner && startedSession !== null;
    // Another tab can change storage before the SDK publishes the account change.
    const saved = readDeviceSession();
    if (authSignedOut() || (currentOwner !== null && currentOwner !== owner) ||
        (currentGeneration !== generation && !restored) ||
        ((usesSavedSession || saved !== null) && !matchesSession(saved))) {
      throw new LemmaError('auth', 'The signed-in account changed.');
    }
  };
  verify();
  if (!supabaseUrl || !supabasePublishableKey) {
    throw new LemmaError('server', 'Lemma Supabase configuration is missing');
  }
  // Pin this request to its verified bearer. The shared client's auth store
  // can change before PostgREST sends the request or retries it.
  const db = createClient(supabaseUrl, supabasePublishableKey, {
    accessToken: async () => token,
    global: {fetch: (input, init) => {
      verify();
      return fetch(input, init);
    }},
  });
  return {db, owner, verify};
}

function checked<T>(result: {data: T; error: {message: string; code?: string} | null}, verify: () => void): T {
  verify();
  const {error} = result;
  if (error) {
    const code = error.code ?? '';
    if (code === '42501' || code === 'PGRST301') throw new LemmaError('auth', error.message);
    if (code === 'P0002') throw new LemmaError('not_found', error.message);
    if (code === '23505' || code === '40001') throw new LemmaError('conflict', error.message);
    if (/^(22|23)/.test(code)) throw new LemmaError('invalid', error.message);
    throw new LemmaError('server', error.message);
  }
  return result.data;
}

type Filters<T> = Partial<{[K in keyof T]: NonNullable<T[K]>}>;
async function read<K extends Relation>(table: K, filters: Filters<ReaderRows[K]>) {
  const {db, owner, verify} = await ownerClient();
  let query = db.from(table).select(fields[table]).eq('user_id', owner);
  for (const [column, value] of Object.entries(filters)) query = query.eq(column, value);
  return {query, verify};
}

async function page<K extends Relation>(
  table: K, filters: Filters<ReaderRows[K]>, request: ReaderPageRequest = {},
): Promise<ReaderPage<ReaderRows[K]>> {
  const {offset = 0, limit = 100} = request;
  if (!Number.isSafeInteger(offset) || offset < 0 ||
      !Number.isSafeInteger(limit) || limit < 1 || limit > 500 ||
      !Number.isSafeInteger(offset + limit)) {
    throw new LemmaError('invalid', 'Reader pages need a nonnegative offset and a limit of 1–500.');
  }
  const {query, verify} = await read(table, filters);
  if (table === 'reader_sections') query.order('ord');
  const id = table === 'reader_books' ? 'source_id' : 'id';
  const rows = checked(await query.order(id).range(offset, offset + limit), verify) as ReaderRows[K][];
  return {rows: rows.slice(0, limit), nextOffset: rows.length > limit ? offset + limit : null};
}

async function single<K extends Relation>(table: K, filters: Filters<ReaderRows[K]>): Promise<ReaderRows[K] | null> {
  const {query, verify} = await read(table, filters);
  return checked(await query.maybeSingle(), verify) as ReaderRows[K] | null;
}

async function command(input: ReaderCommand): Promise<ReaderReceipt> {
  const {db, verify} = await ownerClient();
  return checked(await db.rpc('reader_command', {p: {...input, schemaVersion: 1}}), verify) as ReaderReceipt;
}

async function undo(actionNo: number): Promise<ReaderUndoReceipt> {
  const {db, owner, verify} = await ownerClient();
  return checked(await db.rpc('undo_action', {p_user: owner, p_no: actionNo}), verify) as ReaderUndoReceipt;
}

export const reader = {
  listBooks: (request?: ReaderPageRequest, project_id?: string) =>
    page('reader_books', project_id === undefined ? {} : {project_id}, request),
  readBook: (source_id: string) => single('reader_books', {source_id}),
  listSections: (source_id: string, request?: ReaderPageRequest) =>
    page('reader_sections', {source_id, active: true}, request),
  readSection: (source_id: string, id: string) => single('reader_sections', {source_id, id}),
  listLayers: (source_id: string, section_id: string, request?: ReaderPageRequest) =>
    page('reader_layers', {source_id, section_id}, request),
  listMarks: (source_id: string, request?: ReaderPageRequest) => page('reader_marks', {source_id}, request),
  readPosition: (source_id: string) => single('reader_positions', {source_id}),
  listProgress: (source_id: string, request?: ReaderPageRequest) => page('reader_progress', {source_id}, request),
  listFigures: (source_id: string, section_id: string, request?: ReaderPageRequest) =>
    page('reader_figures', {source_id, section_id}, request),
  listChecks: (source_id: string, request?: ReaderPageRequest) => page('reader_checks', {source_id}, request),
  listCheckAnswers: (source_id: string, check_id: string, request?: ReaderPageRequest) =>
    page('reader_check_answers', {source_id, check_id}, request),
  listPlans: (source_id: string, request?: ReaderPageRequest) => page('reader_plans', {source_id}, request),
  listTurns: (source_id: string, section_id: string, request?: ReaderPageRequest) =>
    page('reader_turns', {source_id, section_id}, request),
  command,
  undo,
  /** Redo by undoing the inverse action number returned by undo. */
  redo: undo,
};
