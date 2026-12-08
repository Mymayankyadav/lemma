import {useQuery} from '@tanstack/react-query';
import {authGeneration, authOwner} from '../../data/authBoundary';
import {liveClient} from '../../data/live/client';
import {emptySnapshot, securityRpc, type SecuritySnapshot} from './data';

export type LifeGrant = {id: string; client_id: string; scope: string; expires_at: string};
export type LifeGrants = {policyGeneration: number | null; grants: LifeGrant[]};

export function currentSecurityOwner(generation: number) {
  const owner = authOwner();
  if (generation !== authGeneration() || !owner) throw new Error('The signed-in account changed.');
  return owner;
}

export function useSecurityOverview(generation: number, demo: boolean, enabled = true) {
  return useQuery({
    queryKey: ['life-security', generation, demo],
    enabled: enabled && (demo || !!authOwner()),
    queryFn: ({signal}) => demo ? emptySnapshot : securityRpc<SecuritySnapshot>('life_security_overview', {}, signal),
    refetchInterval: demo ? false : 5_000,
  });
}

export async function readLifeGrants(generation: number, signal?: AbortSignal, clientId?: string): Promise<LifeGrants> {
  const owner = currentSecurityOwner(generation);
  const client = liveClient();
  const policy = client.from('life_policy').select('enabled,generation').eq('user_id', owner).maybeSingle();
  const {data, error} = await (signal ? policy.abortSignal(signal) : policy);
  currentSecurityOwner(generation);
  if (error) throw new Error('Could not load active grants.');
  if (!data?.enabled) return {policyGeneration: null, grants: []};
  const now = new Date().toISOString();
  let query = client.from('life_grants').select('id,client_id,scope,expires_at').eq('user_id', owner)
    .eq('generation', data.generation).is('revoked_at', null).lte('issued_at', now).gt('expires_at', now)
    .order('expires_at').order('id');
  if (clientId) query = query.eq('client_id', clientId);
  const result = await (signal ? query.abortSignal(signal) : query);
  currentSecurityOwner(generation);
  if (result.error) throw new Error('Could not load active grants.');
  return {policyGeneration: data.generation, grants: result.data};
}

export function useLifeGrants(generation: number, demo: boolean, enabled: boolean) {
  return useQuery({
    queryKey: ['life-security-grants', generation, demo],
    enabled: enabled && (demo || !!authOwner()),
    queryFn: ({signal}): Promise<LifeGrants> => demo
      ? Promise.resolve({policyGeneration: null, grants: []}) : readLifeGrants(generation, signal),
    refetchInterval: demo ? false : 5_000,
  });
}
