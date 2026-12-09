import type {Session} from '@supabase/supabase-js';
import {authOwner} from '../../data/authBoundary';
import {deviceSessionId, readDeviceSession} from '../../data/deviceSession';
import {liveClient} from '../../data/live/client';
import workerPath from './lifeRevocation.worker?worker&url';
import {lifeRevocationRequestTimeout, type LifeRevocationRequest, type LifeRevocationResult} from './lifeRevocationMessage';
import {sameLifeRevocationSession, startLifeRevocationSessionTracking, type LifeRevocationSession} from './lifeRevocationSession';

let registration: Promise<ServiceWorker | null> | undefined;
let latestBearer: (LifeRevocationSession & {accessToken: string}) | null = null;
let watchingAuth = false;

export function canPrepareLifeRevocationWorker() {
  return typeof window !== 'undefined' && window.isSecureContext && import.meta.env.MODE !== 'android' &&
    'serviceWorker' in navigator && 'indexedDB' in window && !!readDeviceSession();
}

async function activateWorker(): Promise<ServiceWorker | null> {
  const script = new URL(workerPath, window.location.href);
  const registered = await navigator.serviceWorker.register(script.href, {
    type: 'module', scope: new URL('./lemma-life-revocation/', script).href,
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

export async function prepareLifeRevocationWorker() {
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
    await startLifeRevocationSessionTracking();
    return active;
  } catch {
    return null;
  }
}

export function sendLifeRevocationToWorker(worker: ServiceWorker, session: LifeRevocationSession,
  clientId: string, signature: string): Promise<LifeRevocationResult> {
  const bearer = latestBearer;
  if (authOwner() !== session.ownerId || !sameLifeRevocationSession(readDeviceSession(), session) ||
      !bearer || !sameLifeRevocationSession(bearer, session)) return Promise.resolve('changed');
  const request: LifeRevocationRequest = {...session, kind: 'revoke-life-connection', clientId, signature,
    accessToken: bearer.accessToken};
  return new Promise(resolve => {
    const {port1, port2} = new MessageChannel();
    const finish = (result: LifeRevocationResult) => {
      clearTimeout(timeout);
      port1.close();
      resolve(result);
    };
    const timeout = window.setTimeout(() => finish('failed'), lifeRevocationRequestTimeout + 1_000);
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
