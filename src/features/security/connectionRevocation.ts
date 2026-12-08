import {useCallback, useEffect, useRef, useState} from 'react';
import {useQueryClient} from '@tanstack/react-query';
import {useLocation, useNavigate} from 'react-router';
import {authGeneration, authOwner} from '../../data/authBoundary';
import {useSnackbar, useUndo} from '../../ui/v8/Snackbar';
import {securityRpc, type Connection, type ConnectionAction, type SecuritySnapshot} from './data';
import {currentSecurityOwner, readLifeGrants, type LifeGrant} from './queries';
import {pendingConnectionPrefix} from './revocationRecovery';
import {securityView} from './routes';

export const connectionUndoWindow = 5_000;
export const connectionRestoreWindow = 60_000;
const changed = 'lemma:connection-revocation';

type Revocation = {
  operation: string;
  client: string;
  policyGeneration: number;
  grantIds: string[];
  finishAt: number;
};

export type ConnectionRestoreReview = {
  connection: Connection;
  grants: LifeGrant[];
  policyGeneration: number | null;
  finishAt: number;
  job?: Revocation;
};

type Update = {generation: number; client: string; operation: string; message?: string; error?: string};
const timers = new Map<string, {id: number; generation: number}>();
const writing = new Set<string>();
const volatile = new Map<string, Revocation>();
// Carry a review across router navigation without writing grant or client
// details into browser history. Only the receiving Security screen gets it.
let pendingRestore: {generation: number; owner: string; operation: string; review: ConnectionRestoreReview} | null = null;
const jobKey = (owner: string, client: string) => `${pendingConnectionPrefix}${owner}:${client}`;
const notify = (detail: Update) => window.dispatchEvent(new CustomEvent(changed, {detail}));

async function withJob<T>(key: string, work: () => Promise<T>): Promise<T> {
  // Serialize this device's intent across tabs. This is not evidence that a
  // suspension still belongs to the originating operation.
  return navigator.locks ? await navigator.locks.request(key, work) : work();
}

function readJob(key: string): Revocation | undefined {
  try {
    const raw = localStorage.getItem(key);
    if (!raw) return volatile.get(key);
    const job = JSON.parse(raw);
    if (typeof job.operation === 'string' && typeof job.client === 'string' &&
        Number.isSafeInteger(job.policyGeneration) && Number.isFinite(job.finishAt) &&
        Array.isArray(job.grantIds) && job.grantIds.every((id: unknown) => typeof id === 'string')) return job;
  } catch {
    return volatile.get(key);
  }
}

function saveJob(key: string, job: Revocation) {
  try {localStorage.setItem(key, JSON.stringify(job)); volatile.delete(key);}
  catch {volatile.set(key, job);}
}

function removeJob(key: string, job: Revocation) {
  if (readJob(key)?.operation !== job.operation) return;
  volatile.delete(key);
  try {localStorage.removeItem(key);} catch { /* Access remains governed by the server. */ }
}

function jobKeys(owner: string) {
  const prefix = `${pendingConnectionPrefix}${owner}:`;
  let keys = [...volatile.keys()];
  try {keys = keys.concat(Object.keys(localStorage));} catch { /* Storage is optional. */ }
  return [...new Set(keys.filter(key => key.startsWith(prefix)))];
}

function cancelTimer(key: string) {
  window.clearTimeout(timers.get(key)?.id);
  timers.delete(key);
}

function scheduleJob(generation: number, key: string, job: Revocation, minimumDelay = 0) {
  cancelTimer(key);
  timers.set(key, {generation, id: window.setTimeout(() => {
    timers.delete(key);
    void finish(generation, key, job);
  }, Math.max(minimumDelay, job.finishAt - Date.now()))});
}

async function changeConnection(generation: number, client: string, action: ConnectionAction) {
  currentSecurityOwner(generation);
  if (await securityRpc<boolean>('life_security_connection', {p_client: client, p_action: action}) !== true) {
    throw new Error('The connection update was not confirmed.');
  }
}

async function readConnection(generation: number, client: string) {
  currentSecurityOwner(generation);
  const [overview, permissions] = await Promise.all([
    securityRpc<SecuritySnapshot>('life_security_overview', {}),
    readLifeGrants(generation, undefined, client),
  ]);
  currentSecurityOwner(generation);
  const connection = overview.connections.find(row => row.id === client);
  return {connection, state: connection?.state, ...permissions};
}

function samePermissions(job: {policyGeneration: number | null; grantIds: string[]}, current: Awaited<ReturnType<typeof readConnection>>) {
  return current.state === 'suspended' && current.policyGeneration === job.policyGeneration &&
    current.grants.every(grant => job.grantIds.includes(grant.id));
}

/** Finalization only restricts access. It runs independently of React and the
 * Security screen, including after an authenticated app restart on Today.
 */
async function finish(generation: number, key: string, job: Revocation): Promise<void> {
  if (generation !== authGeneration() || readJob(key)?.operation !== job.operation) return;
  if (writing.has(key)) {
    scheduleJob(generation, key, job, 1_000);
    return;
  }
  writing.add(key);
  notify({generation, client: job.client, operation: job.operation});
  try {
    const message = await withJob(key, async () => {
      const latest = readJob(key);
      if (latest?.operation !== job.operation) return;
      // Another tab may have a timer from before the suspension response or
      // before the owner opened the explicit restoration consent.
      if (latest.finishAt > Date.now()) {
        scheduleJob(generation, key, latest);
        return;
      }
      const current = await readConnection(generation, job.client);
      if (readJob(key)?.operation !== job.operation) return;
      const revoked = samePermissions(job, current);
      if (revoked) await changeConnection(generation, job.client, 'revoke');
      removeJob(key, job);
      if (pendingRestore?.operation === job.operation) pendingRestore = null;
      return revoked || current.state === 'revoked' ? 'Connection revoked' : 'Connection access changed';
    });
    if (message) notify({generation, client: job.client, operation: job.operation, message});
  } catch {
    // Keep the intent for the next online event or app entry. The server-side
    // suspension continues denying access while finalization is unavailable.
    notify({generation, client: job.client, operation: job.operation,
      error: 'Could not finish revoking this connection. Check its status and retry.'});
  } finally {
    writing.delete(key);
    notify({generation, client: job.client, operation: job.operation});
  }
}

export function recoverConnectionRevocations(generation: number) {
  const owner = currentSecurityOwner(generation);
  for (const key of jobKeys(owner)) {
    if (timers.has(key) && timers.get(key)!.generation !== generation) cancelTimer(key);
    const job = readJob(key);
    if (job && key === jobKey(owner, job.client) && !timers.has(key) && !writing.has(key)) scheduleJob(generation, key, job);
  }
}

/** Undo opens fresh owner consent. The existing RPC has no suspension receipt
 * or revision, so a matching grant set cannot prove that another device has not
 * independently stopped the connection. Never silently resume from that state.
 */
export function useConnectionRevocation(generation: number, enabled: boolean) {
  const cache = useQueryClient();
  const location = useLocation();
  const navigate = useNavigate();
  const runUndo = useUndo();
  const {show} = useSnackbar();
  const [error, setError] = useState<{client: string; message: string} | null>(null);
  const [working, setWorking] = useState<string[]>([]);
  const [restoreReview, setRestoreReview] = useState<ConnectionRestoreReview | null>(null);
  const owner = enabled ? authOwner() : null;
  const notice = useRef<string | null>(null);

  const refresh = useCallback(() => {
    if (generation !== authGeneration()) return;
    void Promise.all(['life-security', 'life-security-grants', 'life-security-audit'].map(key =>
      cache.invalidateQueries({queryKey: [key, generation]})));
  }, [cache, generation]);

  useEffect(() => {
    if (!owner) return;
    const update = (event: Event) => {
      const detail = (event as CustomEvent<Update>).detail;
      if (detail.generation !== generation || generation !== authGeneration()) return;
      setWorking(current => writing.has(jobKey(owner, detail.client))
        ? [...new Set([...current, detail.client])] : current.filter(id => id !== detail.client));
      if (detail.error) setError({client: detail.client, message: detail.error});
      if (detail.message) {
        setError(previous => previous?.client === detail.client ? null : previous);
        setRestoreReview(previous => previous?.job?.operation === detail.operation ? null : previous);
      }
      if ((detail.message || detail.error) && notice.current === detail.operation) {
        notice.current = null;
        show({message: detail.message ?? 'Could not finish revoking the connection'});
      }
      refresh();
    };
    window.addEventListener(changed, update);
    recoverConnectionRevocations(generation);
    return () => {window.removeEventListener(changed, update);};
  }, [generation, owner, refresh, show]);

  useEffect(() => {
    const params = new URLSearchParams(location.search);
    if (!owner || generation !== authGeneration() || location.pathname !== '/settings' ||
        params.get('section') !== 'security' || params.get('view') !== 'connections') return;
    const pending = pendingRestore;
    if (!pending || pending.operation !== location.state?.restoreConnectionOperation) return;
    pendingRestore = null;
    if (pending.owner !== owner || pending.generation !== generation || pending.review.finishAt <= Date.now() ||
        readJob(jobKey(owner, pending.review.connection.id))?.operation !== pending.operation) return;
    setRestoreReview(pending.review);
  }, [generation, location, owner]);

  useEffect(() => {
    if (!restoreReview || restoreReview.job) return;
    const review = restoreReview;
    const timeout = window.setTimeout(() => {
      setRestoreReview(current => current === review ? null : current);
    }, Math.max(0, review.finishAt - Date.now()));
    return () => window.clearTimeout(timeout);
  }, [restoreReview]);

  async function reviewSuspended(client: Connection) {
    if (!owner) return;
    const key = jobKey(owner, client.id);
    if (writing.has(key) || readJob(key)) return;
    writing.add(key);
    setWorking(ids => [...ids, client.id]);
    setError(previous => previous?.client === client.id ? null : previous);
    try {
      const current = await readConnection(generation, client.id);
      if (current.state !== 'suspended' || !current.connection || readJob(key)) throw new Error('Access changed.');
      // A previously suspended client has no revocation intent from this UI.
      // Reviewing or dismissing it must never create a terminal revoke.
      setRestoreReview({connection: current.connection, grants: current.grants,
        policyGeneration: current.policyGeneration, finishAt: Date.now() + connectionRestoreWindow});
    } catch {
      if (generation === authGeneration()) setError({client: client.id, message: 'Could not review this connection. Check its current status and try again.'});
    } finally {
      writing.delete(key);
      setWorking(ids => ids.filter(id => id !== client.id));
      refresh();
    }
  }

  async function revoke(client: Connection) {
    if (!owner) return;
    const key = jobKey(owner, client.id);
    if (writing.has(key) || readJob(key)) return;
    writing.add(key);
    setWorking(current => [...current, client.id]);
    setError(previous => previous?.client === client.id ? null : previous);
    try {
      const job = await withJob(key, async () => {
        if (readJob(key)) return null;
        const current = await readConnection(generation, client.id);
        if (current.state !== 'active' || current.policyGeneration === null || !current.grants.length) {
          throw new Error('The connection no longer has active access.');
        }
        const intent = {operation: crypto.randomUUID(), client: client.id, policyGeneration: current.policyGeneration,
          grantIds: current.grants.map(grant => grant.id), finishAt: Date.now() + connectionUndoWindow};
        saveJob(key, intent);
        try {
          await changeConnection(generation, client.id, 'suspend');
        } catch (failure) {
          // A lost response is ambiguous. Recover restrictively; observing a
          // suspended row must never manufacture an acknowledged Undo action.
          scheduleJob(generation, key, intent);
          throw failure;
        }
        const acknowledged = {...intent, finishAt: Date.now() + connectionUndoWindow};
        saveJob(key, acknowledged);
        return acknowledged;
      });
      if (!job) return;
      notice.current = job.operation;
      runUndo({
        message: 'Connection access suspended',
        apply: () => scheduleJob(generation, key, job),
        revert: async () => {
          currentSecurityOwner(generation);
          if (readJob(key)?.operation !== job.operation || job.finishAt <= Date.now() || writing.has(key)) {
            throw new Error('The revocation is already being finalized.');
          }
          cancelTimer(key);
          writing.add(key);
          setWorking(ids => [...ids, job.client]);
          let review: ConnectionRestoreReview;
          try {
            review = await withJob(key, async () => {
              const latest = await readConnection(generation, client.id);
              if (readJob(key)?.operation !== job.operation || !samePermissions(job, latest) || !latest.grants.length || !latest.connection) {
                throw new Error('The original access has changed or expired.');
              }
              const reviewJob = {...job, finishAt: Date.now() + connectionRestoreWindow};
              saveJob(key, reviewJob);
              scheduleJob(generation, key, reviewJob);
              notice.current = null;
              return {connection: latest.connection, grants: latest.grants, policyGeneration: latest.policyGeneration,
                finishAt: reviewJob.finishAt, job: reviewJob};
            });
          } catch (failure) {
            if (readJob(key)?.operation === job.operation) scheduleJob(generation, key, readJob(key)!);
            throw failure;
          } finally {
            writing.delete(key);
            setWorking(ids => ids.filter(id => id !== client.id));
            refresh();
          }
          currentSecurityOwner(generation);
          // The shell's snackbar may outlive this mounted Security pane.
          // Returning to Connections also reapplies native screen protection.
          pendingRestore = {generation, owner, operation: job.operation, review};
          await navigate(securityView('connections'), {state: {restoreConnectionOperation: job.operation}});
        },
        onError: () => {
          if (generation !== authGeneration()) return;
          const message = 'Could not undo the revocation. Check the current connection status.';
          setError({client: client.id, message});
          show({message});
        },
      });
    } catch {
      if (generation === authGeneration()) setError({client: client.id, message: 'Could not revoke access. Check the connection and try again.'});
    } finally {
      writing.delete(key);
      setWorking(ids => ids.filter(id => id !== client.id));
      refresh();
    }
  }

  async function confirmRestore() {
    const review = restoreReview;
    if (!owner || !review) return;
    const {job, connection} = review;
    const key = jobKey(owner, connection.id);
    if (writing.has(key)) return;
    writing.add(key);
    if (job) cancelTimer(key);
    setWorking(ids => [...ids, connection.id]);
    try {
      await withJob(key, async () => {
        currentSecurityOwner(generation);
        const current = await readConnection(generation, connection.id);
        const intentMatches = job ? readJob(key)?.operation === job.operation : !readJob(key);
        const permissions = {policyGeneration: review.policyGeneration, grantIds: review.grants.map(grant => grant.id)};
        if (!intentMatches || review.finishAt <= Date.now() || !samePermissions(permissions, current)) throw new Error('Access changed.');
        // This explicit confirmation is a NEW authorization decision. It does
        // not claim to reverse only a provably originating suspension.
        await changeConnection(generation, connection.id, 'resume');
        if (job) removeJob(key, job);
      });
      if (generation === authGeneration()) show({message: 'Connection access restored'});
    } catch {
      if (generation === authGeneration()) setError({client: connection.id, message: 'Could not restore access. Check the current connection status.'});
      const remaining = readJob(key);
      if (job && remaining?.operation === job.operation) scheduleJob(generation, key, remaining);
    } finally {
      writing.delete(key);
      setWorking(ids => ids.filter(id => id !== connection.id));
      setRestoreReview(null);
      refresh();
    }
  }

  function cancelRestore() {
    if (!owner || !restoreReview) return;
    const {job, connection} = restoreReview;
    const key = jobKey(owner, connection.id);
    if (writing.has(key)) return;
    setRestoreReview(null);
    if (job && readJob(key)?.operation === job.operation) {
      const immediate = {...job, finishAt: Date.now()};
      saveJob(key, immediate);
      scheduleJob(generation, key, immediate);
    }
  }

  async function revokePermanently(client: Connection) {
    if (!owner) return;
    const key = jobKey(owner, client.id);
    if (writing.has(key)) return;
    cancelTimer(key);
    const job = readJob(key);
    if (job) {
      const immediate = {...job, finishAt: Date.now()};
      saveJob(key, immediate);
      await finish(generation, key, immediate);
      return;
    }
    writing.add(key);
    setWorking(ids => [...ids, client.id]);
    setError(previous => previous?.client === client.id ? null : previous);
    try {
      await withJob(key, () => changeConnection(generation, client.id, 'revoke'));
      if (generation === authGeneration()) show({message: 'Connection revoked'});
    } catch {
      if (generation === authGeneration()) setError({client: client.id, message: 'Could not revoke access. Try again.'});
    } finally {
      writing.delete(key);
      setWorking(ids => ids.filter(id => id !== client.id));
      refresh();
    }
  }

  return {revoke, revokePermanently, reviewSuspended, restoreReview, confirmRestore, cancelRestore, error: error?.message,
    isWorking: (client: string) => working.includes(client),
    isPending: (client: string) => working.includes(client) || !!(owner && timers.get(jobKey(owner, client))?.generation === generation)};
}
