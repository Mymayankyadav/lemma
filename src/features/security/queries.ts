import {useQuery} from '@tanstack/react-query';
import {authGeneration, authOwner} from '../../data/authBoundary';
import {liveClient} from '../../data/live/client';
import {emptySnapshot, securityRpc, type SecuritySnapshot} from './data';
import {readLifeGrantSnapshot, withGrantDigests, type LifeGrants} from './lifeGrantSnapshot';

export type {LifeGrant, LifeGrants} from './lifeGrantSnapshot';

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
  return readLifeGrantSnapshot(liveClient(), owner, () => {currentSecurityOwner(generation);}, signal, clientId);
}

export function useLifeGrants(generation: number, demo: boolean, enabled: boolean) {
  return useQuery({
    queryKey: ['life-security-grants', generation, demo],
    enabled: enabled && (demo || !!authOwner()),
    queryFn: ({signal}): Promise<LifeGrants> => demo
      ? Promise.resolve({policyGeneration: null, grants: []}) : readLifeGrants(generation, signal).then(withGrantDigests),
    refetchInterval: demo ? false : 5_000,
  });
}
