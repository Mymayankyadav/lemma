import {useCallback, useEffect, useRef, useState} from 'react';
import {useQueryClient} from '@tanstack/react-query';
import {authGeneration, authOwner} from '../../data/authBoundary';
import {useSnackbar, useUndo} from '../../ui/v8/Snackbar';
import {securityRpc, type Connection, type ConnectionAction, type SecuritySnapshot} from './data';
import {currentSecurityOwner, readLifeGrants} from './queries';

export const connectionUndoWindow = 5_000;
const storagePrefix = 'lemma.security.pending-revocation.';

type Revocation = {
  operation: string;
  client: string;
  policyGeneration: number;
  grantIds: string[];
  finishAt: number;
};

const timers = new Map<string, number>();
const writing = new Set<string>();
const volatile = new Map<string, Revocation>();
const jobKey = (owner: string, client: string) => `${storagePrefix}${owner}:${client}`;

async function withJob<T>(key: string, work: () => Promise<T>): Promise<T> {
  // Tabs share the durable intent. Serialize the final check and mutation in
  // browsers that support origin-wide locks.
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
  try {localStorage.setItem(key, JSON.stringify(job));}
  catch {volatile.set(key, job);}
}

function removeJob(key: string, job: Revocation) {
  if (readJob(key)?.operation !== job.operation) return;
  volatile.delete(key);
  try {localStorage.removeItem(key);} catch { /* The connection remains protected by the server. */ }
}

function jobKeys(owner: string) {
  const prefix = `${storagePrefix}${owner}:`;
  let keys = [...volatile.keys()];
  try {keys = keys.concat(Object.keys(localStorage));} catch { /* Storage is optional. */ }
  return [...new Set(keys.filter(key => key.startsWith(prefix)))];
}

function cancelTimer(key: string) {
  window.clearTimeout(timers.get(key));
  timers.delete(key);
}

function scheduleJob(key: string, job: Revocation, finish: (key: string, job: Revocation) => Promise<void>) {
  cancelTimer(key);
  timers.set(key, window.setTimeout(() => {
    timers.delete(key);
    void finish(key, job);
  }, Math.max(0, job.finishAt - Date.now())));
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
  const state = overview.connections.find(row => row.id === client)?.state;
  return {state, ...permissions};
}

function samePermissions(job: Revocation, current: Awaited<ReturnType<typeof readConnection>>) {
  return current.state === 'suspended' && current.policyGeneration === job.policyGeneration &&
    current.grants.every(grant => job.grantIds.includes(grant.id));
}

/** A hard revoke needs fresh OAuth consent to reconnect. Only a suspension
 * originating in this page can be undone, before finalizing that revocation.
 */
export function useConnectionRevocation(generation: number, enabled: boolean) {
  const cache = useQueryClient();
  const runUndo = useUndo();
  const {show} = useSnackbar();
  const [error, setError] = useState<{client: string; message: string} | null>(null);
  const [working, setWorking] = useState<string[]>([]);
  const owner = enabled ? authOwner() : null;
  const notice = useRef<string | null>(null);

  const refresh = useCallback(() => {
    if (generation !== authGeneration()) return;
    void Promise.all(['life-security', 'life-security-grants', 'life-security-audit'].map(key =>
      cache.invalidateQueries({queryKey: [key, generation]})));
  }, [cache, generation]);

  const finish = useCallback(async (key: string, job: Revocation): Promise<void> => {
    if (generation !== authGeneration() || readJob(key)?.operation !== job.operation || writing.has(key)) return;
    writing.add(key);
    setWorking(current => [...current, job.client]);
    try {
      const outcome = await withJob(key, async () => {
        const latest = readJob(key);
        if (latest?.operation !== job.operation) return null;
        // A different tab may have scheduled the pre-acknowledgement intent.
        // Honor the complete Undo window recorded after suspension succeeded.
        if (latest.finishAt > Date.now()) {
          scheduleJob(key, latest, finish);
          return null;
        }
        const current = await readConnection(generation, job.client);
        if (readJob(key)?.operation !== job.operation) return null;
        const revoked = samePermissions(job, current);
        if (revoked) await changeConnection(generation, job.client, 'revoke');
        removeJob(key, job);
        return revoked || current.state === 'revoked' ? 'Connection revoked' : 'Connection access changed';
      });
      if (outcome) setError(previous => previous?.client === job.client ? null : previous);
      if (outcome && generation === authGeneration() && notice.current === job.operation) {
        notice.current = null;
        show({message: outcome});
      }
    } catch {
      if (generation === authGeneration()) {
        setError({client: job.client, message: 'Could not finish revoking this connection. Check its status and retry.'});
        if (notice.current === job.operation) {
          notice.current = null;
          show({message: 'Could not finish revoking the connection'});
        }
      }
    } finally {
      writing.delete(key);
      setWorking(current => current.filter(id => id !== job.client));
      refresh();
    }
  }, [generation, refresh, show]);

  const schedule = useCallback((key: string, job: Revocation) => {
    scheduleJob(key, job, finish);
  }, [finish]);

  useEffect(() => {
    if (!owner) return;
    // Recover pending permanent revocations after reload. This path does not
    // carry the original page's one-shot Undo closure.
    for (const key of jobKeys(owner)) {
      const job = readJob(key);
      if (job && key === jobKey(owner, job.client) && !timers.has(key) && !writing.has(key)) schedule(key, job);
    }
  }, [owner, schedule]);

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
        // A lost response may still have suspended the connection. Recovery
        // checks authoritative state before it can finalize this intent.
        saveJob(key, intent);
        try {
          await changeConnection(generation, client.id, 'suspend');
        } catch (failure) {
          const observed = await readConnection(generation, client.id).catch(() => null);
          if (!observed) {
            schedule(key, intent);
            throw failure;
          }
          if (!samePermissions(intent, observed)) {
            removeJob(key, intent);
            throw failure;
          }
        }
        const acknowledged = {...intent, finishAt: Date.now() + connectionUndoWindow};
        saveJob(key, acknowledged);
        return acknowledged;
      });
      if (!job) return;
      notice.current = job.operation;
      runUndo({
        message: 'Connection access suspended',
        apply: () => schedule(key, job),
        revert: async () => {
          currentSecurityOwner(generation);
          if (readJob(key)?.operation !== job.operation || job.finishAt <= Date.now() || writing.has(key)) {
            throw new Error('The revocation is already being finalized.');
          }
          cancelTimer(key);
          writing.add(key);
          setWorking(ids => [...ids, job.client]);
          try {
            await withJob(key, async () => {
              const latest = await readConnection(generation, client.id);
              if (readJob(key)?.operation !== job.operation || !samePermissions(job, latest) || !latest.grants.length) {
                throw new Error('The original access has changed or expired.');
              }
              await changeConnection(generation, client.id, 'resume');
              removeJob(key, job);
            });
            show({message: 'Connection access restored'});
          } catch (failure) {
            if (readJob(key)?.operation === job.operation) schedule(key, job);
            throw failure;
          } finally {
            writing.delete(key);
            setWorking(ids => ids.filter(id => id !== client.id));
            refresh();
          }
        },
        onError: () => {
          if (generation === authGeneration()) setError({client: client.id, message: 'Could not undo the revocation. Check the current connection status.'});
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

  async function revokePermanently(client: Connection) {
    if (!owner) return;
    const key = jobKey(owner, client.id);
    if (writing.has(key)) return;
    cancelTimer(key);
    const job = readJob(key);
    if (job) {
      await finish(key, job);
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

  return {revoke, revokePermanently, error: error?.message,
    isPending: (client: string) => working.includes(client) || !!(owner && timers.has(jobKey(owner, client)))};
}
