import type {SupabaseClient} from '@supabase/supabase-js';
import type {Connection} from './data';

export type LifeGrant = {id: string; client_id: string; scope: string; expires_at: string};
export type LifeGrants = {policyGeneration: number | null; grants: LifeGrant[]; grantDigests?: Record<string, string>};

export async function readLifeGrantSnapshot(client: Pick<SupabaseClient, 'from'>, owner: string,
  assertCurrent: () => void, signal?: AbortSignal, clientId?: string): Promise<LifeGrants> {
  const policy = client.from('life_policy').select('enabled,generation').eq('user_id', owner);
  const {data, error} = await (signal ? policy.abortSignal(signal) : policy).maybeSingle();
  assertCurrent();
  if (error) throw new Error('Could not load active grants.');
  if (!data?.enabled) return {policyGeneration: null, grants: []};
  const now = new Date().toISOString();
  let query = client.from('life_grants').select('id,client_id,scope,expires_at').eq('user_id', owner)
    .eq('generation', data.generation).is('revoked_at', null).lte('issued_at', now).gt('expires_at', now)
    .order('expires_at').order('id');
  if (clientId) query = query.eq('client_id', clientId);
  const grants: LifeGrant[] = [];
  const pageSize = 1000;
  for (let start = 0; ; start += pageSize) {
    const page = query.range(start, start + pageSize - 1);
    const result = await (signal ? page.abortSignal(signal) : page);
    assertCurrent();
    if (result.error) throw new Error('Could not load active grants.');
    grants.push(...result.data);
    if (result.data.length < pageSize) return {policyGeneration: data.generation, grants};
  }
}

// Match PostgreSQL's UTC timestamp with six fractional digits. Date alone drops microseconds.
function digestEntry(grant: LifeGrant) {
  const micros = (grant.expires_at.match(/\.\d{3}(\d{1,3})/)?.[1] ?? '').padEnd(3, '0');
  const expiry = new Date(grant.expires_at).toISOString().slice(0, -1) + micros + 'Z';
  return `${grant.id} ${grant.scope} ${expiry}`;
}

/** Prepare small review tokens before enabling Revoke. Unload cannot wait for Web Crypto. */
export async function withGrantDigests(snapshot: LifeGrants): Promise<LifeGrants> {
  if (!globalThis.crypto?.subtle) return snapshot;
  const groups = new Map<string, string[]>([['', []]]);
  for (const grant of snapshot.grants) {
    const entries = groups.get(grant.client_id);
    if (entries) entries.push(digestEntry(grant));
    else groups.set(grant.client_id, [digestEntry(grant)]);
  }
  const digests = await Promise.all(Array.from(groups, async ([client, entries]) => {
    const bytes = new TextEncoder().encode(entries.sort().join('\n'));
    const digest = await crypto.subtle.digest('SHA-256', bytes);
    return [client, Array.from(new Uint8Array(digest), n => n.toString(16).padStart(2, '0')).join('')];
  }));
  return {...snapshot, grantDigests: Object.fromEntries(digests)};
}

export function connectionPermissionSignature(connection: Connection, {policyGeneration, grants}: LifeGrants) {
  const entries = grants.filter(grant => grant.client_id === connection.id)
    .sort((left, right) => left.id.localeCompare(right.id))
    .map(grant => [grant.id, grant.scope, grant.expires_at]);
  return JSON.stringify([connection.id, connection.state, [...connection.scopes].sort(), policyGeneration, entries]);
}

export const connectionLockName = (owner: string, client: string) => `lemma.security.connection.${owner}:${client}`;
