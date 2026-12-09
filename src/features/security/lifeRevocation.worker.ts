import {createClient} from '@supabase/supabase-js';
import {deviceSessionId} from '../../data/deviceSession';
import {supabasePublishableKey, supabaseUrl} from '../../data/env';
import type {SecuritySnapshot} from './data';
import {connectionLockName, connectionPermissionSignature, readLifeGrantSnapshot} from './lifeGrantSnapshot';
import {lifeRevocationRequestTimeout, type LifeRevocationRequest, type LifeRevocationResult} from './lifeRevocationMessage';
import {isLifeRevocationSessionCurrent} from './lifeRevocationSession';

// This worker has a dedicated asset sub-scope and never handles fetch events.
interface LifetimeEvent {waitUntil: (promise: Promise<unknown>) => void}
interface RevocationEvent extends LifetimeEvent {
  data: unknown;
  ports: readonly MessagePort[];
  source: {type?: string; url?: string} | null;
}
const worker = self as unknown as {
  skipWaiting(): Promise<void>;
  addEventListener(kind: 'install', listener: (event: LifetimeEvent) => void): void;
  addEventListener(kind: 'message', listener: (event: RevocationEvent) => void): void;
};

async function revokeConnection(request: LifeRevocationRequest, signal: AbortSignal): Promise<LifeRevocationResult> {
  const {ownerId, sessionId, clientId, accessToken, signature} = request;
  if (!supabaseUrl || !supabasePublishableKey || deviceSessionId(accessToken, ownerId) !== sessionId ||
      !await isLifeRevocationSessionCurrent(request)) return 'changed';
  signal.throwIfAborted();
  // Auth validates the pinned bearer and its session before reading the grants.
  const user = await fetch(`${supabaseUrl.replace(/\/$/, '')}/auth/v1/user`, {
    headers: {apikey: supabasePublishableKey, Authorization: `Bearer ${accessToken}`}, cache: 'no-store', signal,
  });
  if (!user.ok || (await user.json()).id !== ownerId) return 'changed';
  const db = createClient(supabaseUrl, supabasePublishableKey, {accessToken: async () => accessToken});
  const [overview, permissions] = await Promise.all([
    db.rpc('life_security_overview', {p_expected_owner: ownerId}).abortSignal(signal),
    readLifeGrantSnapshot(db, ownerId, () => signal.throwIfAborted(), signal, clientId),
  ]);
  if (overview.error || !overview.data) return 'failed';
  const connection = (overview.data as SecuritySnapshot).connections.find(row => row.id === clientId);
  if (!connection || connectionPermissionSignature(connection, permissions) !== signature ||
      !await isLifeRevocationSessionCurrent(request)) return 'changed';
  signal.throwIfAborted();
  const result = await db.rpc('life_security_connection', {
    p_expected_owner: ownerId, p_client: clientId, p_action: 'revoke',
  }).abortSignal(signal);
  return result.error || result.data !== true ? 'failed' : 'revoked';
}

async function execute(request: LifeRevocationRequest): Promise<LifeRevocationResult> {
  const signal = AbortSignal.timeout(lifeRevocationRequestTimeout);
  try {
    const run = () => revokeConnection(request, signal);
    return navigator.locks ? await navigator.locks.request(connectionLockName(request.ownerId, request.clientId), {signal}, run) : await run();
  } catch {
    return 'failed';
  }
}

function isLifeRevocationRequest(value: unknown): value is LifeRevocationRequest {
  if (!value || typeof value !== 'object') return false;
  const request = value as Partial<LifeRevocationRequest>;
  return request.kind === 'revoke-life-connection' &&
    [request.ownerId, request.sessionId, request.clientId, request.signature, request.accessToken]
      .every(field => typeof field === 'string' && field.length > 0);
}

worker.addEventListener('install', event => event.waitUntil(worker.skipWaiting()));
worker.addEventListener('message', event => {
  const [reply] = event.ports;
  if (!reply || event.source?.type !== 'window' || !event.source.url || !isLifeRevocationRequest(event.data)) return;
  const sender = new URL(event.source.url);
  if (sender.origin !== self.location.origin || !sender.pathname.startsWith(import.meta.env.BASE_URL)) return;
  event.waitUntil(execute(event.data).then(result => {reply.postMessage(result); reply.close();}));
});
