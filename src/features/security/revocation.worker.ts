import {createClient} from '@supabase/supabase-js';
import {deviceSessionId} from '../../data/deviceSession';
import {supabasePublishableKey, supabaseUrl} from '../../data/env';
import type {SecuritySnapshot} from './data';
import {connectionLockName, connectionPermissionSignature, readLifeGrantSnapshot} from './lifeGrantSnapshot';
import {revokeMoneyGrantInWorker} from './moneyGrantRevocation';
import {isRevocationSessionCurrent} from './revocationSession';
import {revocationRequestTimeout, type LifeRevocationOperation, type RevocationWorkerContext,
  type RevocationWorkerRequest, type RevocationWorkerResult} from './revocationWorkerMessage';
import {revokeSiteAccessInWorker} from './rules/siteAccessRevocation';
import {revokeTutorGrantInWorker} from './tutorGrantRevocation';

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

async function revokeConnection({clientId, signature}: LifeRevocationOperation,
  {db, ownerId, signal, sessionIsCurrent}: RevocationWorkerContext): Promise<RevocationWorkerResult> {
  const [overview, permissions] = await Promise.all([
    db.rpc('life_security_overview', {p_expected_owner: ownerId}).abortSignal(signal),
    readLifeGrantSnapshot(db, ownerId, () => signal.throwIfAborted(), signal, clientId),
  ]);
  if (overview.error || !overview.data) return 'failed';
  const connection = (overview.data as SecuritySnapshot).connections.find(row => row.id === clientId);
  if (!connection || connectionPermissionSignature(connection, permissions) !== signature ||
      !await sessionIsCurrent()) return 'changed';
  signal.throwIfAborted();
  const result = await db.rpc('life_security_connection', {
    p_expected_owner: ownerId, p_client: clientId, p_action: 'revoke',
  }).abortSignal(signal);
  return result.error || result.data !== true ? 'failed' : 'revoked';
}

async function execute(request: RevocationWorkerRequest): Promise<RevocationWorkerResult> {
  const {ownerId, sessionId, accessToken, operation} = request;
  const serviceUrl = supabaseUrl?.replace(/\/$/, '');
  const apikey = supabasePublishableKey;
  if (!serviceUrl || !apikey || deviceSessionId(accessToken, ownerId) !== sessionId) return 'changed';
  const signal = AbortSignal.timeout(revocationRequestTimeout);
  try {
    if (!await isRevocationSessionCurrent(request)) return 'changed';
    signal.throwIfAborted();
    const db = createClient(serviceUrl, apikey, {accessToken: async () => accessToken});
    const sessionIsCurrent = async () => {
      if (!await isRevocationSessionCurrent(request)) return false;
      // This Auth read follows the grant check. A global sign-out can revoke the
      // session while the original bearer remains usable by PostgREST until expiry.
      const user = await fetch(`${serviceUrl}/auth/v1/user`, {
        headers: {apikey, Authorization: `Bearer ${accessToken}`}, cache: 'no-store', signal,
      });
      return user.ok && (await user.json()).id === ownerId && await isRevocationSessionCurrent(request);
    };
    const context = {db, ownerId, signal, sessionIsCurrent};
    switch (operation.kind) {
      case 'life-connection': {
        const run = () => revokeConnection(operation, context);
        return navigator.locks ? await navigator.locks.request(connectionLockName(ownerId, operation.clientId), {signal}, run) : await run();
      }
      case 'money-grant': return await revokeMoneyGrantInWorker(operation, context);
      case 'tutor-grant': return await revokeTutorGrantInWorker(operation, context);
      case 'site-access': return await revokeSiteAccessInWorker(operation, context);
    }
  } catch {
    return 'failed';
  }
}

const nonempty = (field: unknown): field is string => typeof field === 'string' && field.length > 0;

function isRevocationWorkerRequest(value: unknown): value is RevocationWorkerRequest {
  if (!value || typeof value !== 'object') return false;
  const {kind, ownerId, sessionId, accessToken, operation} = value as Partial<RevocationWorkerRequest>;
  if (kind !== 'revoke-security-grant' || ![ownerId, sessionId, accessToken].every(nonempty)) return false;
  switch (operation?.kind) {
    case 'life-connection': return nonempty(operation.clientId) && nonempty(operation.signature);
    case 'money-grant': return nonempty(operation.id) && nonempty(operation.signature);
    case 'tutor-grant': {
      const grant = operation.grant;
      return !!grant && (grant.kind === 'checkpoint' || grant.kind === 'exam') && Number.isSafeInteger(grant.version) &&
        [grant.id, grant.turnId, grant.targetId, grant.pathSlug, grant.expiresAt].every(nonempty);
    }
    case 'site-access': return (operation.from === 'web' || operation.from === 'ipad') && !!operation.site && nonempty(operation.site.origin);
    default: return false;
  }
}

worker.addEventListener('install', event => event.waitUntil(worker.skipWaiting()));
worker.addEventListener('message', event => {
  const [reply] = event.ports;
  if (!reply || event.source?.type !== 'window' || !event.source.url || !isRevocationWorkerRequest(event.data)) return;
  const sender = new URL(event.source.url);
  if (sender.origin !== self.location.origin || !sender.pathname.startsWith(import.meta.env.BASE_URL)) return;
  event.waitUntil(execute(event.data).then(result => {reply.postMessage(result); reply.close();}));
});
