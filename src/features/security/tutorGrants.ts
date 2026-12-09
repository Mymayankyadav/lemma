import {authOwner} from '../../data/authBoundary';
import {liveClient} from '../../data/live/client';
import {currentSecurityOwner} from './queries';

type Kind = 'checkpoint' | 'exam';
type Resource = 'grants' | 'turns' | 'threads';
type ExportTable = `${'tutor' | 'exam_tutor'}_${Resource}` | 'projects' | 'checkpoints';
type Row = Record<string, unknown>;

type IssuedGrant = {id: string; turnId: string; expiresAt: string};
export type ScopedTutorGrant = IssuedGrant & {
  kind: Kind;
  version: number;
  targetId: string;
  pathSlug: string;
  pathTitle: string;
  title: string;
  archivedExamPath?: boolean;
};

export const scopedTutorGrantSettingId = ({kind, id}: Pick<ScopedTutorGrant, 'kind' | 'id'>) => `tutor-grant-${kind}-${id}`;
export const archivedExamRevokeReason = 'Revocation is unavailable while this path is archived. Reopen the study path to manage this grant in Exam Tutor.';

export function scopedTutorGrantsQuery(generation: number, demo: boolean, enabled = true) {
  return {
    queryKey: ['security-tutor-grants', generation, demo] as const,
    enabled: enabled && (demo || !!authOwner()),
    queryFn: ({signal}: {signal: AbortSignal}) => demo ? [] : readScopedTutorGrants(generation, signal),
  };
}

const pageSize = 100;
const uuid = /^[\da-f]{8}-[\da-f]{4}-[\da-f]{4}-[\da-f]{4}-[\da-f]{12}$/i;

function string(row: Row, key: string): string {
  const value = row[key];
  if (typeof value !== 'string' || !value) throw new Error('The tutor grant record is incomplete.');
  return value;
}

function isRecord(value: unknown): value is Row {
  return !!value && typeof value === 'object' && !Array.isArray(value);
}

function tutorTable(kind: Kind, resource: Resource): ExportTable {
  return `${kind === 'exam' ? 'exam_tutor' : 'tutor'}_${resource}`;
}

async function readPage(generation: number, table: ExportTable, cursor: string | null,
  limit: number, signal?: AbortSignal) {
  const owner = currentSecurityOwner(generation);
  if (signal?.aborted) throw signal.reason;
  const query = liveClient().rpc('lemma_export_page', {p_table: table, p_cursor: cursor, p_limit: limit});
  const {data, error} = await (signal ? query.abortSignal(signal) : query);
  currentSecurityOwner(generation);
  if (error || !isRecord(data) || !Array.isArray(data.rows) ||
      (data.nextCursor !== null && typeof data.nextCursor !== 'string')) {
    throw new Error('Could not read tutor grants.');
  }
  const rows = data.rows.map((row: unknown) => {
    if (!isRecord(row) || row.user_id !== owner) throw new Error('The tutor grant belongs to another account.');
    return row;
  });
  return {rows, nextCursor: data.nextCursor};
}

async function readIssued(generation: number, kind: Kind, activeAt?: number, signal?: AbortSignal) {
  const grants: IssuedGrant[] = [];
  let records = 0;
  let cursor: string | null = null;
  do {
    const page = await readPage(generation, tutorTable(kind, 'grants'), cursor, pageSize, signal);
    records += page.rows.length;
    for (const row of page.rows) {
      const expiresAt = string(row, 'expires_at');
      const expires = Date.parse(expiresAt);
      if (!Number.isFinite(expires)) throw new Error('A tutor grant expiry could not be verified.');
      if (row.revoked_at !== null || (activeAt !== undefined && expires <= activeAt)) continue;
      grants.push({id: string(row, 'id'), turnId: string(row, 'turn_id'), expiresAt});
    }
    // The owner export returns the last key on every nonempty page, even
    // when the next page is empty.
    if (page.rows.length < pageSize) break;
    if (!page.nextCursor || page.nextCursor === cursor) throw new Error('Could not finish reading tutor grants.');
    cursor = page.nextCursor;
  } while (cursor);
  return {grants, records};
}

function readKinds(generation: number, signal?: AbortSignal) {
  const now = Date.now();
  return Promise.all([readIssued(generation, 'checkpoint', now, signal), readIssued(generation, 'exam', now, signal)]);
}

export async function readTutorGrantCounts(generation: number, signal?: AbortSignal) {
  const [checkpoint, exam] = await readKinds(generation, signal);
  return {checkpoint: checkpoint.grants.length, exam: exam.grants.length,
    checkpointRecords: checkpoint.records, examRecords: exam.records};
}

function beforeUuid(id: string) {
  if (!uuid.test(id)) throw new Error('The tutor record ID is invalid.');
  const value = BigInt(`0x${id.replaceAll('-', '')}`);
  if (value === 0n) return null;
  const previous = (value - 1n).toString(16).padStart(32, '0');
  return JSON.stringify([`${previous.slice(0, 8)}-${previous.slice(8, 12)}-${previous.slice(12, 16)}-${previous.slice(16, 20)}-${previous.slice(20)}`]);
}

async function readRecord(generation: number, table: ExportTable, id: string, signal?: AbortSignal) {
  // The owner export sorts these tables by a single UUID. Read its exact row
  // through the existing keyset cursor instead of fetching the transcript.
  const {rows} = await readPage(generation, table, beforeUuid(id), 1, signal);
  return rows[0]?.id === id ? rows[0] : undefined;
}

async function readScope(generation: number, kind: Kind, turnId: string, signal?: AbortSignal) {
  const turn = await readRecord(generation, tutorTable(kind, 'turns'), turnId, signal);
  if (!turn) return;
  const thread = await readRecord(generation, tutorTable(kind, 'threads'), string(turn, 'thread_id'), signal);
  if (!thread) return;
  const version = Number(turn.version);
  if (!Number.isSafeInteger(version) || version < 1) throw new Error('The tutor turn version is unavailable.');

  const owner = currentSecurityOwner(generation);
  const projectId = string(thread, 'project_id');
  const targetId = string(thread, kind === 'exam' ? 'sitting_id' : 'checkpoint_id');
  const client = liveClient();
  const project = client.from('projects').select('slug,title,status').eq('user_id', owner).eq('id', projectId);
  const target = client.from(kind === 'exam' ? 'exam_sittings' : 'checkpoints').select('title')
    .eq('user_id', owner).eq('id', targetId);
  const [path, question] = await Promise.all([
    (signal ? project.abortSignal(signal) : project).maybeSingle(),
    (signal ? target.abortSignal(signal) : target).maybeSingle(),
  ]);
  currentSecurityOwner(generation);
  if (path.error || question.error) throw new Error('Could not read the tutor grant’s study context.');
  // The owner export resolves archived paths that ordinary project reads hide.
  const [projectRow, targetRow] = await Promise.all([
    path.data ?? readRecord(generation, 'projects', projectId, signal),
    question.data ?? (kind === 'checkpoint' ? readRecord(generation, 'checkpoints', targetId, signal) : undefined),
  ]);
  currentSecurityOwner(generation);
  if (!projectRow || !targetRow) return;
  return {kind, version, targetId, pathSlug: string(projectRow, 'slug'), pathTitle: string(projectRow, 'title'),
    title: string(targetRow, 'title'), archivedExamPath: kind === 'exam' && projectRow.status === 'archived'};
}

export async function readScopedTutorGrants(generation: number, signal?: AbortSignal): Promise<ScopedTutorGrant[]> {
  const [checkpoint, exam] = await readKinds(generation, signal);
  const cache = new Map<string, ReturnType<typeof readScope>>();
  async function describe(kind: Kind, grants: IssuedGrant[]) {
    return Promise.all(grants.map(async grant => {
      const key = `${kind}:${grant.turnId}`;
      const scope = cache.get(key) ?? readScope(generation, kind, grant.turnId, signal);
      cache.set(key, scope);
      const details = await scope;
      return details && {...details, ...grant};
    }));
  }
  const rows = await Promise.all([describe('checkpoint', checkpoint.grants), describe('exam', exam.grants)]);
  currentSecurityOwner(generation);
  return rows.flat().filter(grant => grant !== undefined)
    .sort((left, right) => Date.parse(left.expiresAt) - Date.parse(right.expiresAt));
}

export async function revokeScopedTutorGrant(generation: number, grant: ScopedTutorGrant) {
  if (grant.archivedExamPath) throw new Error(archivedExamRevokeReason);
  const {openLiveManualTutor} = await import('../../data/tutor/live-manual');
  const ownerId = currentSecurityOwner(generation);
  const exam = grant.kind === 'exam';
  const api = openLiveManualTutor({ownerId, generation, pathId: grant.pathSlug,
    checkpointId: exam ? `exam:${grant.targetId}` : grant.targetId, sittingId: exam ? grant.targetId : undefined});
  try {
    if (!api.revokeGrant) throw new Error('This tutor grant cannot be revoked.');
    await api.revokeGrant(grant.turnId, grant.version, grant.id);
  } finally {
    api.close();
  }
}

/** Check that the owner is about to revoke the same grant shown when the action was queued. */
export async function revokeScopedTutorGrantIfUnchanged(generation: number, grant: ScopedTutorGrant) {
  const scope = await readScope(generation, grant.kind, grant.turnId);
  if (!scope || scope.archivedExamPath || scope.version !== grant.version ||
      scope.pathSlug !== grant.pathSlug || scope.targetId !== grant.targetId) return 'changed';

  const row = await readRecord(generation, tutorTable(grant.kind, 'grants'), grant.id);
  if (!row || row.turn_id !== grant.turnId || row.expires_at !== grant.expiresAt || row.revoked_at !== null ||
      !(Date.parse(grant.expiresAt) > Date.now())) return 'changed';

  await revokeScopedTutorGrant(generation, grant);
  return 'revoked';
}

export async function revokeAllScopedTutorGrants(generation: number): Promise<number | null> {
  const kinds = ['checkpoint', 'exam'] as const;
  // The server decides expiry, so sweep unrevoked grants even if the device clock is ahead.
  await Promise.all(kinds.map(async kind => {
    const issued = await readIssued(generation, kind).catch(() => null);
    currentSecurityOwner(generation);
    const grants = issued?.grants.sort((left, right) => Date.parse(right.expiresAt) - Date.parse(left.expiresAt)) ?? [];
    for (const grant of grants) {
      try {
        const scope = await readScope(generation, kind, grant.turnId);
        if (scope && !scope.archivedExamPath) await revokeScopedTutorGrant(generation, {...scope, ...grant});
      } catch {
        currentSecurityOwner(generation);
        // A version conflict or lost response is resolved by the owner read below.
      }
    }
  }));

  const remaining = await Promise.all(kinds.map(kind => readIssued(generation, kind).catch(() => null)));
  currentSecurityOwner(generation);
  return remaining.every(result => result !== null) ? remaining.reduce((count, result) => count + result.grants.length, 0) : null;
}
