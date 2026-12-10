import type {Session} from '@supabase/supabase-js';
import {supabasePublishableKey, supabaseUrl} from '../../data/env';
import {authOwner} from '../../data/authBoundary';
import {deviceSessionId, readDeviceSession} from '../../data/deviceSession';
import {liveClient} from '../../data/live/client';
import workerPath from './revocation.worker?worker&url';
import {revocationRequestTimeout, type RevocationWorkerRequest, type RevocationWorkerResult,
  type SecurityRevocationOperation} from './revocationWorkerMessage';
import {sameRevocationSession, startRevocationSessionTracking, type RevocationSession} from './revocationSession';

let registration: Promise<ServiceWorker | null> | undefined;
let latestBearer: (RevocationSession & {accessToken: string}) | null = null;
let watchingAuth = false;

export function canPrepareBackgroundRevocation() {
  return typeof window !== 'undefined' && window.isSecureContext && import.meta.env.MODE !== 'android' &&
    !!readDeviceSession();
}

async function activateWorker(): Promise<ServiceWorker | null> {
  if (!('serviceWorker' in navigator) || !('indexedDB' in window)) return null;
  const script = new URL(workerPath, window.location.href);
  const registered = await navigator.serviceWorker.register(script.href, {
    type: 'module', scope: new URL('./lemma-security-revocation/', script).href,
  });
  const installing = registered.installing ?? registered.waiting ?? registered.active;
  if (!installing || installing.scriptURL !== script.href) return null;
  if (installing.state === 'activated') return installing;
  return new Promise(resolve => {
    const complete = (active: ServiceWorker | null) => {
      clearTimeout(timeout);
      installing.removeEventListener('statechange', check);
      resolve(active);
    };
    const check = () => {
      if (installing.state === 'activated') complete(installing);
      else if (installing.state === 'redundant') complete(null);
    };
    const timeout = window.setTimeout(() => complete(null), 3_000);
    installing.addEventListener('statechange', check);
    check();
  });
}

function rememberBearer(session: Session | null) {
  const ownerId = session?.user.id;
  const sessionId = ownerId && deviceSessionId(session.access_token, ownerId);
  latestBearer = session && ownerId && sessionId ? {ownerId, sessionId, accessToken: session.access_token} : null;
}

export async function prepareRevocationWorker() {
  try {
    registration ??= activateWorker().catch(() => null);
    const client = liveClient();
    if (!watchingAuth) {
      watchingAuth = true;
      client.auth.onAuthStateChange((_event, session) => rememberBearer(session));
    }
    const [active, {data: {session}, error}] = await Promise.all([registration, client.auth.getSession()]);
    if (error) return null;
    rememberBearer(session);
    if (!active) return null;
    await startRevocationSessionTracking();
    return active;
  } catch {
    return null;
  }
}

export async function sendBackgroundRevocation(worker: ServiceWorker | null, session: RevocationSession,
  operation: SecurityRevocationOperation): Promise<RevocationWorkerResult> {
  const bearer = latestBearer;
  if (authOwner() !== session.ownerId || !sameRevocationSession(readDeviceSession(), session) ||
      !bearer || !sameRevocationSession(bearer, session)) return 'changed';
  if (!worker) {
    if (operation.kind !== 'life-connection' || !operation.grantDigest || !supabaseUrl || !supabasePublishableKey) return 'failed';
    // Start the request synchronously. The server rechecks the reviewed grant and
    // the pinned first-party session even if the document exits during the read.
    const review = [...JSON.parse(operation.signature).slice(0, 4), operation.grantDigest];
    const response = await fetch(`${supabaseUrl}/rest/v1/rpc/life_security_revoke_reviewed`, {
      method: 'POST', keepalive: true, credentials: 'omit',
      headers: {apikey: supabasePublishableKey, Authorization: `Bearer ${bearer.accessToken}`, 'Content-Type': 'application/json'},
      body: JSON.stringify({p_expected_owner: session.ownerId, p_client: operation.clientId, p_review: review}),
    });
    if (!response.ok) return 'failed';
    const result: unknown = await response.json();
    return result === true ? 'revoked' : result === false ? 'changed' : 'failed';
  }
  const request: RevocationWorkerRequest = {...session, kind: 'revoke-security-grant', operation,
    accessToken: bearer.accessToken};
  return new Promise(resolve => {
    const {port1, port2} = new MessageChannel();
    const finish = (result: RevocationWorkerResult) => {
      clearTimeout(timeout);
      port1.close();
      resolve(result);
    };
    const timeout = window.setTimeout(() => finish('failed'), revocationRequestTimeout + 1_000);
    port1.onmessage = ({data}) => finish(data === 'revoked' || data === 'changed' ? data : 'failed');
    try {
      // Post synchronously on hide or pagehide. The worker owns the fresh read, the
      // comparison and the write even when the browser replaces this document.
      worker.postMessage(request, [port2]);
    } catch {
      port2.close();
      finish('failed');
    }
  });
}
