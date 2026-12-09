import {useEffect, useRef, useState} from 'react';
import {useQueryClient} from '@tanstack/react-query';
import {authGeneration, authOwner} from '../../data/authBoundary';
import {readDeviceSession} from '../../data/deviceSession';
import {useSnackbar} from '../../ui/v8/Snackbar';
import {securityRpc, type Connection, type SecuritySnapshot} from './data';
import {connectionLockName, connectionPermissionSignature as permissionSignature} from './lifeGrantSnapshot';
import {canPrepareLifeRevocationWorker, prepareLifeRevocationWorker, sendLifeRevocationToWorker} from './lifeRevocationBackground';
import {currentSecurityOwner, readLifeGrants, type LifeGrants} from './queries';
import type {DeferredRevocations} from './useDeferredRevocations';

export const connectionRestoreWindow = 60_000;

export type ConnectionRestoreReview = LifeGrants & {connection: Connection; finishAt: number};
const revocationKey = (clientId: string) => `life:${clientId}`;

async function withConnectionLock<T>(generation: number, client: string, work: () => Promise<T>): Promise<T> {
  const owner = currentSecurityOwner(generation);
  return navigator.locks ? navigator.locks.request(connectionLockName(owner, client), work) : work();
}

async function changeConnection(generation: number, client: string, action: 'resume' | 'revoke') {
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
  return {connection, ...permissions};
}

export function useConnectionRevocation(generation: number, enabled: boolean, revocations: DeferredRevocations) {
  const cache = useQueryClient();
  const {show} = useSnackbar();
  const [error, setError] = useState<{client: string; message: string} | null>(null);
  const [working, setWorking] = useState<string | null>(null);
  const [restoreReview, setRestoreReview] = useState<ConnectionRestoreReview | null>(null);
  const activeOperation = useRef<string | null>(null);
  const mounted = useRef(true);
  const canManage = enabled && !!authOwner();
  const supportsBackground = canManage && canPrepareLifeRevocationWorker();
  const [background, setBackground] = useState<{generation: number; worker: ServiceWorker | null}>();
  const revokeReady = !supportsBackground || background?.generation === generation;

  useEffect(() => {
    if (!supportsBackground) return;
    let live = true;
    void prepareLifeRevocationWorker().then(worker => {if (live) setBackground({generation, worker});});
    return () => {live = false;};
  }, [generation, supportsBackground]);

  useEffect(() => {
    mounted.current = true;
    return () => {mounted.current = false;};
  }, []);

  useEffect(() => {
    if (!restoreReview) return;
    const review = restoreReview;
    const timer = window.setTimeout(() => {
      setRestoreReview(current => current === review ? null : current);
    }, Math.max(0, review.finishAt - Date.now()));
    return () => window.clearTimeout(timer);
  }, [restoreReview]);

  function refresh() {
    if (generation !== authGeneration()) return;
    for (const key of ['life-security', 'life-security-grants', 'life-security-audit']) {
      void cache.invalidateQueries({queryKey: [key, generation]});
    }
  }

  function clearError(client: string) {
    setError(previous => previous?.client === client ? null : previous);
  }

  function startWork(client: string) {
    if (!canManage || activeOperation.current || revocations.status(revocationKey(client))) return false;
    activeOperation.current = client;
    setWorking(client);
    clearError(client);
    return true;
  }

  function finishWork() {
    activeOperation.current = null;
    if (mounted.current) setWorking(null);
    refresh();
  }

  function reportError(client: string, message: string) {
    if (mounted.current && generation === authGeneration()) setError({client, message});
  }

  function revoke(client: Connection, permissions: LifeGrants) {
    if (!canManage || !revokeReady || activeOperation.current === client.id || client.state === 'revoked' ||
        revocations.status(revocationKey(client.id))) return;
    clearError(client.id);
    const signature = permissionSignature(client, permissions);
    const worker = supportsBackground && background?.generation === generation ? background.worker : null;
    const session = worker ? readDeviceSession() : null;
    const errorMessage = 'Could not revoke access. Check the connection and try again.';
    revocations.schedule({
      key: revocationKey(client.id),
      revokedMessage: 'Connection revoked',
      changedMessage: 'Connection access changed. Review it before trying again.',
      errorMessage,
      commit: async () => {
        if (worker) {
          if (!session) return 'changed';
          const result = await sendLifeRevocationToWorker(worker, session, client.id, signature);
          if (result === 'failed') throw new Error(errorMessage);
          return result;
        }
        return withConnectionLock(generation, client.id, async () => {
          const current = await readConnection(generation, client.id);
          if (!current.connection || permissionSignature(current.connection, current) !== signature) return 'changed';
          await changeConnection(generation, client.id, 'revoke');
          return 'revoked';
        });
      },
      settled(outcome) {
        if (outcome === 'failed') reportError(client.id, errorMessage);
        refresh();
      },
    });
  }

  async function reviewSuspended(client: Connection) {
    if (!startWork(client.id)) return;
    try {
      const current = await readConnection(generation, client.id);
      if (current.connection?.state !== 'suspended') throw new Error('Access changed.');
      if (mounted.current) setRestoreReview({connection: current.connection, grants: current.grants,
        policyGeneration: current.policyGeneration, finishAt: Date.now() + connectionRestoreWindow});
    } catch {
      reportError(client.id, 'Could not review this connection. Check its current status and try again.');
    } finally {
      finishWork();
    }
  }

  async function confirmRestore() {
    const review = restoreReview;
    if (!review || !startWork(review.connection.id)) return;
    const {connection} = review;
    try {
      await withConnectionLock(generation, connection.id, async () => {
        const current = await readConnection(generation, connection.id);
        if (review.finishAt <= Date.now() || !current.connection ||
            permissionSignature(current.connection, current) !== permissionSignature(connection, review)) throw new Error('Access changed.');
        await changeConnection(generation, connection.id, 'resume');
      });
      if (generation === authGeneration()) show({message: 'Connection access restored'});
    } catch {
      reportError(connection.id, 'Could not restore access. Check the current connection status.');
    } finally {
      if (mounted.current) setRestoreReview(null);
      finishWork();
    }
  }

  function cancelRestore() {
    if (!activeOperation.current) setRestoreReview(null);
  }

  return {revoke, revokeReady, reviewSuspended, restoreReview, confirmRestore, cancelRestore, error: error?.message,
    isWorking: (client: string) => working === client,
    isPending: (client: string) => working === client || revocations.status(revocationKey(client)) !== undefined,
    isRevoking: (client: string) => revocations.status(revocationKey(client)) !== undefined,
    canUndo: (client: string) => revocations.status(revocationKey(client)) === 'waiting',
    undo: (client: string) => revocations.undo(revocationKey(client))};
}
