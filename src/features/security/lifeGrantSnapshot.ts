import type {SupabaseClient} from '@supabase/supabase-js';
import type {Connection} from './data';

export type LifeGrant = {id: string; client_id: string; scope: string; expires_at: string};
export type LifeGrants = {policyGeneration: number | null; grants: LifeGrant[]};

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
  const result = await (signal ? query.abortSignal(signal) : query);
  assertCurrent();
  if (result.error) throw new Error('Could not load active grants.');
  return {policyGeneration: data.generation, grants: result.data};
}

export function connectionPermissionSignature(connection: Connection, {policyGeneration, grants}: LifeGrants) {
  const entries = grants.filter(grant => grant.client_id === connection.id)
    .sort((left, right) => left.id.localeCompare(right.id))
    .map(grant => [grant.id, grant.scope, grant.expires_at]);
  return JSON.stringify([connection.id, connection.state, [...connection.scopes].sort(), policyGeneration, entries]);
}

export const connectionLockName = (owner: string, client: string) => `lemma.security.connection.${owner}:${client}`;
