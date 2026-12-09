import type {Session} from '@supabase/supabase-js';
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

export function canPrepareRevocationWorker() {
  return typeof window !== 'undefined' && window.isSecureContext && import.meta.env.MODE !== 'android' &&
    'serviceWorker' in navigator && 'indexedDB' in window && !!readDeviceSession();
}

async function activateWorker(): Promise<ServiceWorker | null> {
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
    if (!active || error) return null;
    rememberBearer(session);
    await startRevocationSessionTracking();
    return active;
  } catch {
    return null;
  }
}

export function sendRevocationToWorker(worker: ServiceWorker, session: RevocationSession,
  operation: SecurityRevocationOperation): Promise<RevocationWorkerResult> {
  const bearer = latestBearer;
  if (authOwner() !== session.ownerId || !sameRevocationSession(readDeviceSession(), session) ||
      !bearer || !sameRevocationSession(bearer, session)) return Promise.resolve('changed');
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
