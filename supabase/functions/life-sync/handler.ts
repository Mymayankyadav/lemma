import {
  arxiv, github, gmail, gmailScope, googleTokens, isProvider, normalizeConfig, ProviderError, youtube,
  type Config, type Fetch, type GoogleClient, type Item, type Provider,
} from './providers.ts';

export type Job = {owner: string; provider: Provider; config: Config; job: string; refresh: string | null; continuation: string | null};
type SyncStatus = 'ready' | 'needs_auth' | 'quota' | 'error';
export type Result = {status: SyncStatus; items?: Item[]; refresh?: string; continuation?: string; invalidContinuation?: boolean};
type Action = 'start' | 'complete' | 'connect' | 'disconnect';
type Key = 'google_client_id' | 'google_client_secret' | 'youtube_key' | 'github_token';
type OAuth = {stateHash: string; verifier: string; code: string};

export type SyncDependencies = {
  fetch: Fetch;
  cronSecret: string;
  callbackUrl: string;
  appUrl: string;
  now: () => Date;
  sleep: (milliseconds: number) => Promise<void>;
  owner: (authorization: string) => Promise<string | null>;
  key: (name: Key) => Promise<string | null>;
  control: (owner: string, provider: Provider, action: Action, payload?: unknown) => Promise<{applied?: boolean; revoke?: string | null}>;
  stageOAuth: (hash: string, code: string) => Promise<{native: boolean} | null>;
  takeOAuth: (owner: string, proofHash: string) => Promise<OAuth | null>;
  claim: () => Promise<Job[]>;
  active: (job: Job) => Promise<boolean>;
  finish: (job: Job, result: Result) => Promise<boolean>;
  reserveYouTube: () => Promise<boolean>;
};

const cors = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Headers': 'authorization, apikey, x-client-info, content-type',
  'Access-Control-Allow-Methods': 'POST, OPTIONS',
  'Cache-Control': 'no-store',
  'Referrer-Policy': 'no-referrer',
};
const json = (body: unknown, status = 200) => Response.json(body, {status, headers: cors});
const bytes = new TextEncoder();

function randomState(): string {
  return btoa(String.fromCharCode(...crypto.getRandomValues(new Uint8Array(32))))
    .replaceAll('+', '-').replaceAll('/', '_').replace(/=+$/, '');
}
async function sha256(value: string): Promise<Uint8Array> {
  return new Uint8Array(await crypto.subtle.digest('SHA-256', bytes.encode(value)));
}
async function hash(value: string) {
  return [...await sha256(value)].map(byte => byte.toString(16).padStart(2, '0')).join('');
}
async function challenge(value: string) {
  return btoa(String.fromCharCode(...await sha256(value))).replaceAll('+', '-').replaceAll('/', '_').replace(/=+$/, '');
}
async function verifies(supplied: string | null, secret: string) {
  if (!supplied || supplied.length > 1024 || secret.length < 32) return false;
  const [a, b] = await Promise.all([sha256(supplied), sha256(secret)]);
  let diff = 0;
  for (let i = 0; i < a.length; i++) diff |= a[i] ^ b[i];
  return diff === 0;
}

async function googleClient(deps: SyncDependencies): Promise<GoogleClient | null> {
  const [id, secret] = await Promise.all([deps.key('google_client_id'), deps.key('google_client_secret')]);
  return id && secret ? {id, secret, redirect: deps.callbackUrl} : null;
}

class RetiredJob extends Error {}
class LeaseCheckError extends Error {}

async function runJob(job: Job, deps: SyncDependencies): Promise<Result | null> {
  let rotated: string | undefined;
  const requireActive = async () => {
    let active: boolean;
    try {active = await deps.active(job);} catch {throw new LeaseCheckError();}
    if (active !== true) throw new RetiredJob();
  };
  // A job can be disconnected, replaced or expire while an earlier request
  // is in flight. Recheck its database lease before every subsequent read.
  const get: Fetch = async (input, init) => {
    await requireActive();
    return deps.fetch(input, init);
  };
  try {
    await requireActive();
    const config = normalizeConfig(job.provider, job.config);
    switch (job.provider) {
      case 'gmail': {
        const config = await googleClient(deps);
        if (!config) return {status: 'error'};
        if (!job.refresh) return {status: 'needs_auth'};
        const tokens = await googleTokens(get, config, {refresh: job.refresh});
        rotated = tokens.refresh || undefined;
        const page = await gmail(get, tokens.access, deps.now(), job.continuation ?? undefined);
        return {status: 'ready', items: page.items, continuation: page.next, refresh: rotated};
      }
      case 'youtube': {
        const key = await deps.key('youtube_key');
        if (!key) return {status: 'error'};
        return {status: 'ready', items: await youtube(get, config.queries![0], key, async () => {
          await requireActive();
          return deps.reserveYouTube();
        })};
      }
      case 'arxiv': {
        const items: Item[] = [];
        for (const query of config.queries!) {
          if (query !== config.queries![0]) await deps.sleep(3100);
          items.push(...await arxiv(get, query));
        }
        return {status: 'ready', items: [...new Map(items.map(item => [item.key, item])).values()]};
      }
      case 'github': {
        const key = await deps.key('github_token');
        if (!key) return {status: 'error'};
        return {status: 'ready', items: await github(get, config.login!, key)};
      }
    }
  } catch (error) {
    if (error instanceof RetiredJob) return null;
    if (error instanceof LeaseCheckError) throw error;
    return {status: error instanceof ProviderError ? error.kind : 'error', refresh: rotated,
      ...(error instanceof ProviderError && error.invalidContinuation ? {invalidContinuation: true} : {})};
  }
}

function callbackResult(deps: SyncDependencies, native: boolean, success: boolean) {
  const safeHeaders = {...cors, 'Content-Security-Policy': "default-src 'none'; frame-ancestors 'none'", 'X-Content-Type-Options': 'nosniff'};
  if (!native) {
    try {
      const next = new URL(deps.appUrl);
      if (next.protocol !== 'https:' || next.username || next.password) throw new Error('Invalid app URL');
      next.hash = '/settings?section=integrations&gmail=' + (success ? 'confirm' : 'retry');
      return new Response(null, {status: 303, headers: {...safeHeaders, Location: next.href}});
    } catch {
      return json({error: 'The Life callback is unavailable.'}, 503);
    }
  }
  const text = success ? 'Gmail authorized. Close this tab to confirm the connection in Lemma.' :
    'Gmail could not be connected. Return to Lemma to try again.';
  return new Response('<!doctype html><html lang="en"><meta charset="utf-8"><title>Lemma · Gmail</title><p>' + text + '</p></html>', {
    status: success ? 200 : 400, headers: {...safeHeaders, 'Content-Type': 'text/html; charset=utf-8'},
  });
}

async function callback(request: Request, deps: SyncDependencies) {
  const params = new URL(request.url).searchParams;
  const state = params.get('state');
  if (!state || !/^[A-Za-z0-9_-]{43}$/.test(state)) return json({error: 'The Gmail connection request has expired.'}, 400);
  const code = params.get('code');
  if (params.has('error') || !code || code.length > 2048) return callbackResult(deps, false, false);
  const handoff = await deps.stageOAuth(await hash(state), code);
  if (!handoff) return json({error: 'The Gmail connection request has expired.'}, 400);
  return callbackResult(deps, handoff.native, true);
}

async function confirmGmail(deps: SyncDependencies, owner: string, proof: unknown) {
  if (typeof proof !== 'string' || !/^[A-Za-z0-9_-]{43}$/.test(proof)) {
    return json({error: 'Return to the tab that started the Gmail connection.'}, 409);
  }
  const google = await googleClient(deps);
  if (!google) return json({error: 'Gmail is awaiting setup by the Lemma owner.'}, 503);
  const handoff = await deps.takeOAuth(owner, await hash(proof));
  if (!handoff) return json({error: 'Authorize Gmail again from this device.'}, 409);
  try {
    const tokens = await googleTokens(deps.fetch, google, {code: handoff.code, verifier: handoff.verifier});
    if (!tokens.refresh) throw new Error('Missing offline authorization');
    const outcome = await deps.control(owner, 'gmail', 'complete', {stateHash: handoff.stateHash, refresh: tokens.refresh});
    if (!outcome.applied) return json({error: 'The Gmail connection changed. Try again.'}, 409);
    return json({status: 'ready'});
  } catch {
    return json({error: 'Gmail could not be connected. Try again.'}, 503);
  }
}

export async function handleLifeSync(request: Request, deps: SyncDependencies): Promise<Response> {
  if (request.method === 'OPTIONS') return new Response(null, {status: 204, headers: cors});
  try {
    if (request.method === 'GET') return await callback(request, deps);
    if (request.method !== 'POST') return json({error: 'Method unavailable.'}, 405);
    const raw = await request.text();
    if (raw.length > 8192) return json({error: 'Life request is too large.'}, 413);
    const body = JSON.parse(raw) as {action?: string; provider?: unknown; config?: unknown; native?: boolean; proof?: unknown} | null;
    if (body?.action === 'sync') {
      if (!await verifies(request.headers.get('X-Lemma-Life-Sync'), deps.cronSecret)) return json({error: 'Sync authorization required.'}, 401);
      const jobs = await deps.claim();
      const outcomes = await Promise.allSettled(jobs.map(async job => {
        const result = await runJob(job, deps);
        return result ? deps.finish(job, result) : false;
      }));
      if (outcomes.some(outcome => outcome.status === 'rejected')) return json({error: 'Some Life sources could not be saved.'}, 503);
      return json({processed: outcomes.filter(outcome => outcome.status === 'fulfilled' && outcome.value).length});
    }

    const authorization = request.headers.get('Authorization');
    const owner = authorization?.startsWith('Bearer ') ? await deps.owner(authorization) : null;
    if (!owner) return json({error: 'Sign in to manage Life integrations.'}, 401);
    if (body?.action === 'confirm' && body.provider === 'gmail') return await confirmGmail(deps, owner, body.proof);
    if (!body || !isProvider(body.provider) || (body.action !== 'connect' && body.action !== 'disconnect')) {
      return json({error: 'Invalid Life integration request.'}, 400);
    }
    const provider = body.provider;
    if (body.action === 'disconnect') {
      const result = await deps.control(owner, provider, 'disconnect');
      if (provider === 'gmail' && result.revoke) {
        await deps.fetch('https://oauth2.googleapis.com/revoke', {
          method: 'POST', body: new URLSearchParams({token: result.revoke}), signal: AbortSignal.timeout(9000), redirect: 'error',
        }).catch(() => undefined);
      }
      return json({status: 'disconnected'});
    }
    if (provider === 'gmail') {
      const google = await googleClient(deps);
      if (!google) return json({error: 'Gmail is awaiting setup by the Lemma owner.'}, 503);
      const state = randomState(), verifier = randomState(), proof = randomState();
      await deps.control(owner, 'gmail', 'start', {stateHash: await hash(state), verifier, proofHash: await hash(proof), native: body.native === true});
      const url = new URL('https://accounts.google.com/o/oauth2/v2/auth');
      url.search = new URLSearchParams({
        client_id: google.id, redirect_uri: google.redirect, response_type: 'code', scope: gmailScope,
        access_type: 'offline', prompt: 'consent', state, code_challenge: await challenge(verifier), code_challenge_method: 'S256',
      }).toString();
      return json({authorize: url.href, confirmation: proof});
    }
    let config: Config;
    try {
      config = normalizeConfig(provider, body.config);
    } catch (error) {
      return json({error: (error as Error).message}, 400);
    }
    if (provider === 'youtube' && !await deps.key('youtube_key') || provider === 'github' && !await deps.key('github_token')) {
      return json({error: 'This provider is awaiting setup by the Lemma owner.'}, 503);
    }
    await deps.control(owner, provider, 'connect', config);
    return json({status: 'ready'});
  } catch (error) {
    return error instanceof SyntaxError ? json({error: 'Invalid Life request.'}, 400) :
      json({error: 'Life sync is temporarily unavailable.'}, 503);
  }
}
