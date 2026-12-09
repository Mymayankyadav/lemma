import type {SupabaseClient} from '@supabase/supabase-js';
import type {RevocationWorkerContext, RevocationWorkerResult, TutorRevocationOperation} from './revocationWorkerMessage';

type Kind = 'checkpoint' | 'exam';
type Resource = 'grants' | 'turns' | 'threads';
type ExportTable = `${'tutor' | 'exam_tutor'}_${Resource}` | 'projects' | 'checkpoints';
type Row = Record<string, unknown>;

export type IssuedTutorGrant = {id: string; turnId: string; expiresAt: string};
export type ScopedTutorGrant = IssuedTutorGrant & {
  kind: Kind;
  version: number;
  targetId: string;
  pathSlug: string;
  pathTitle: string;
  title: string;
  archivedExamPath?: boolean;
};

export type TutorGrantReader = {
  db: Pick<SupabaseClient, 'from' | 'rpc'>;
  ownerId: string;
  assertCurrent: () => void;
  signal?: AbortSignal;
};

const uuid = /^[\da-f]{8}-[\da-f]{4}-[\da-f]{4}-[\da-f]{4}-[\da-f]{12}$/i;

export function tutorGrantString(row: Row, key: string): string {
  const value = row[key];
  if (typeof value !== 'string' || !value) throw new Error('The tutor grant record is incomplete.');
  return value;
}

function isRecord(value: unknown): value is Row {
  return !!value && typeof value === 'object' && !Array.isArray(value);
}

export function tutorGrantTable(kind: Kind, resource: Resource): ExportTable {
  return `${kind === 'exam' ? 'exam_tutor' : 'tutor'}_${resource}`;
}

export async function readTutorGrantPage({db, ownerId, assertCurrent, signal}: TutorGrantReader,
  table: ExportTable, cursor: string | null, limit: number) {
  assertCurrent();
  signal?.throwIfAborted();
  const query = db.rpc('lemma_export_page', {p_table: table, p_cursor: cursor, p_limit: limit});
  const {data, error} = await (signal ? query.abortSignal(signal) : query);
  assertCurrent();
  if (error || !isRecord(data) || !Array.isArray(data.rows) ||
      (data.nextCursor !== null && typeof data.nextCursor !== 'string')) {
    throw new Error('Could not read tutor grants.');
  }
  const rows = data.rows.map((row: unknown) => {
    if (!isRecord(row) || row.user_id !== ownerId) throw new Error('The tutor grant belongs to another account.');
    return row;
  });
  return {rows, nextCursor: data.nextCursor};
}

function beforeUuid(id: string) {
  if (!uuid.test(id)) throw new Error('The tutor record ID is invalid.');
  const value = BigInt(`0x${id.replaceAll('-', '')}`);
  if (value === 0n) return null;
  const previous = (value - 1n).toString(16).padStart(32, '0');
  return JSON.stringify([`${previous.slice(0, 8)}-${previous.slice(8, 12)}-${previous.slice(12, 16)}-${previous.slice(16, 20)}-${previous.slice(20)}`]);
}

async function readRecord(reader: TutorGrantReader, table: ExportTable, id: string) {
  // The owner export sorts these tables by a single UUID. Read its exact row
  // through the existing keyset cursor instead of fetching the transcript.
  const {rows} = await readTutorGrantPage(reader, table, beforeUuid(id), 1);
  return rows[0]?.id === id ? rows[0] : undefined;
}

export async function readTutorGrantScope(reader: TutorGrantReader, kind: Kind, turnId: string) {
  const turn = await readRecord(reader, tutorGrantTable(kind, 'turns'), turnId);
  if (!turn) return;
  const thread = await readRecord(reader, tutorGrantTable(kind, 'threads'), tutorGrantString(turn, 'thread_id'));
  if (!thread) return;
  const version = Number(turn.version);
  if (!Number.isSafeInteger(version) || version < 1) throw new Error('The tutor turn version is unavailable.');

  const {db, ownerId, assertCurrent, signal} = reader;
  assertCurrent();
  signal?.throwIfAborted();
  const projectId = tutorGrantString(thread, 'project_id');
  const targetId = tutorGrantString(thread, kind === 'exam' ? 'sitting_id' : 'checkpoint_id');
  const project = db.from('projects').select('slug,title,status').eq('user_id', ownerId).eq('id', projectId);
  const target = db.from(kind === 'exam' ? 'exam_sittings' : 'checkpoints').select('title')
    .eq('user_id', ownerId).eq('id', targetId);
  const [path, question] = await Promise.all([
    (signal ? project.abortSignal(signal) : project).maybeSingle(),
    (signal ? target.abortSignal(signal) : target).maybeSingle(),
  ]);
  assertCurrent();
  if (path.error || question.error) throw new Error('Could not read the tutor grant’s study context.');
  // The owner export resolves archived paths that ordinary project reads hide.
  const [projectRow, targetRow] = await Promise.all([
    path.data ?? readRecord(reader, 'projects', projectId),
    question.data ?? (kind === 'checkpoint' ? readRecord(reader, 'checkpoints', targetId) : undefined),
  ]);
  assertCurrent();
  if (!projectRow || !targetRow) return;
  return {kind, version, targetId, pathSlug: tutorGrantString(projectRow, 'slug'), pathTitle: tutorGrantString(projectRow, 'title'),
    title: tutorGrantString(targetRow, 'title'), archivedExamPath: kind === 'exam' && projectRow.status === 'archived'};
}

type RevokeTarget = Pick<ScopedTutorGrant, 'kind' | 'id' | 'turnId' | 'version' | 'targetId' | 'pathSlug' | 'expiresAt'>;

export async function tutorGrantStillCurrent(reader: TutorGrantReader, grant: RevokeTarget) {
  const scope = await readTutorGrantScope(reader, grant.kind, grant.turnId);
  if (!scope || scope.archivedExamPath || scope.version !== grant.version ||
      scope.pathSlug !== grant.pathSlug || scope.targetId !== grant.targetId) return false;

  const row = await readRecord(reader, tutorGrantTable(grant.kind, 'grants'), grant.id);
  return !!row && row.turn_id === grant.turnId && row.expires_at === grant.expiresAt && row.revoked_at === null &&
    Date.parse(grant.expiresAt) > Date.now();
}

export async function revokeTutorGrantInWorker({grant}: TutorRevocationOperation,
  {db, ownerId, signal, sessionIsCurrent}: RevocationWorkerContext): Promise<RevocationWorkerResult> {
  if (grant.kind !== 'checkpoint' && grant.kind !== 'exam') return 'failed';
  const exam = grant.kind === 'exam';
  const run = async (): Promise<RevocationWorkerResult> => {
    if (!await sessionIsCurrent() || !await tutorGrantStillCurrent({db, ownerId, signal,
      assertCurrent: () => signal.throwIfAborted()}, grant) || !await sessionIsCurrent()) return 'changed';

    const command = {operation: 'revoke', operationId: crypto.randomUUID(), turnId: grant.turnId,
      expectedVersion: grant.version, grantId: grant.id};
    const {data, error} = await db.rpc(exam ? 'exam_tutor_owner_command' : 'tutor_owner_command', {
      p_owner: ownerId, p_slug: grant.pathSlug, p_checkpoint: exam ? null : grant.targetId,
      ...(exam ? {p_sitting: grant.targetId} : {}), p_command: command,
    }).abortSignal(signal);
    if (error || data?.operationId !== command.operationId || data.status !== 'revoke') return 'failed';
    return 'revoked';
  };
  // Share the foreground connector lock so an active Tutor window cannot hand off
  // this turn while the worker checks and revokes the grant.
  const scopeKey = JSON.stringify([ownerId, grant.pathSlug, exam ? `exam:${grant.targetId}` : grant.targetId]);
  return navigator.locks ? await navigator.locks.request(`lemma.tutor.connector.v1:${scopeKey}:`, {signal}, run) : run();
}
