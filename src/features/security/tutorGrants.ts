import {authOwner} from '../../data/authBoundary';
import {liveClient} from '../../data/live/client';
import {currentSecurityOwner} from './queries';
import {readTutorGrantPage, readTutorGrantScope, tutorGrantStillCurrent, tutorGrantString, tutorGrantTable,
  type IssuedTutorGrant, type ScopedTutorGrant, type TutorGrantReader} from './tutorGrantRevocation';

export type {ScopedTutorGrant} from './tutorGrantRevocation';
type Kind = ScopedTutorGrant['kind'];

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

function foregroundReader(generation: number, signal?: AbortSignal): TutorGrantReader {
  const ownerId = currentSecurityOwner(generation);
  return {ownerId, db: liveClient(), signal, assertCurrent: () => {currentSecurityOwner(generation);}};
}

async function readIssued(generation: number, kind: Kind, activeAt?: number, signal?: AbortSignal) {
  const reader = foregroundReader(generation, signal);
  const grants: IssuedTutorGrant[] = [];
  let records = 0;
  let cursor: string | null = null;
  do {
    const page = await readTutorGrantPage(reader, tutorGrantTable(kind, 'grants'), cursor, pageSize);
    records += page.rows.length;
    for (const row of page.rows) {
      const expiresAt = tutorGrantString(row, 'expires_at');
      const expires = Date.parse(expiresAt);
      if (!Number.isFinite(expires)) throw new Error('A tutor grant expiry could not be verified.');
      if (row.revoked_at !== null || (activeAt !== undefined && expires <= activeAt)) continue;
      grants.push({id: tutorGrantString(row, 'id'), turnId: tutorGrantString(row, 'turn_id'), expiresAt});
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

export async function readScopedTutorGrants(generation: number, signal?: AbortSignal): Promise<ScopedTutorGrant[]> {
  const [checkpoint, exam] = await readKinds(generation, signal);
  const reader = foregroundReader(generation, signal);
  const cache = new Map<string, ReturnType<typeof readTutorGrantScope>>();
  async function describe(kind: Kind, grants: IssuedTutorGrant[]) {
    return Promise.all(grants.map(async grant => {
      const key = `${kind}:${grant.turnId}`;
      const scope = cache.get(key) ?? readTutorGrantScope(reader, kind, grant.turnId);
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
  if (!await tutorGrantStillCurrent(foregroundReader(generation), grant)) return 'changed';
  await revokeScopedTutorGrant(generation, grant);
  return 'revoked';
}

export async function revokeAllScopedTutorGrants(generation: number): Promise<number | null> {
  const kinds = ['checkpoint', 'exam'] as const;
  // The server decides expiry, so sweep unrevoked grants even if the device clock is ahead.
  await Promise.all(kinds.map(async kind => {
    const issued = await readIssued(generation, kind).catch(() => null);
    const reader = foregroundReader(generation);
    const grants = issued?.grants.sort((left, right) => Date.parse(right.expiresAt) - Date.parse(left.expiresAt)) ?? [];
    for (const grant of grants) {
      try {
        const scope = await readTutorGrantScope(reader, kind, grant.turnId);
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
