import {useQuery} from '@tanstack/react-query';
import {useSyncExternalStore} from 'react';
import {authGeneration, authOwner} from '../../data/authBoundary';
import {exampleBrokenRecipes} from '../../data/life/feed';
import {integrationQueryKey, readIntegrations} from '../../data/life/integrations';
import {liveClient} from '../../data/live/client';
import {getDemoProfile, getMode} from '../../data/mode';
import {isFlagOn} from '../../flags';
import {recentSession, subscribeRecentSession} from '../../ui/v7/recentScope';
import {listMemoryProposals} from '../life/memory/memories';

async function currentSession<T>(scope: string, read: () => Promise<T>): Promise<T> {
  if (scope !== recentSession()) throw new Error('The signed-in account changed.');
  const result = await read();
  if (scope !== recentSession()) throw new Error('The signed-in account changed.');
  return result;
}

async function pendingLifeReviews(owner: string, signal: AbortSignal): Promise<number> {
  // Match Life's Needs you group. An exact count keeps this independent of the page's row limit.
  const {count, error} = await liveClient().from('life_proposals')
    .select('id', {count: 'exact', head: true}).eq('user_id', owner)
    .eq('status', 'pending').neq('kind', 'collection').abortSignal(signal);
  if (error || count === null) throw new Error('Items waiting for review could not be counted.');
  return count;
}

async function pendingSecurityRequests(owner: string, signal: AbortSignal): Promise<number> {
  const db = liveClient();
  const {data: policy, error: policyError} = await db.from('life_policy')
    .select('generation').eq('user_id', owner).eq('enabled', true).abortSignal(signal).maybeSingle();
  if (policyError) throw new Error('Life security could not be loaded.');
  if (!policy) return 0;
  const {count, error} = await db.from('life_access_requests')
    .select('id,life_clients!inner(status)', {count: 'exact', head: true}).eq('user_id', owner)
    .eq('generation', policy.generation).eq('decision', 'pending').eq('life_clients.status', 'active')
    .gt('deadline_at', new Date().toISOString()).abortSignal(signal);
  if (error || count === null) throw new Error('Access requests could not be counted.');
  return count;
}

export function attentionText(count: number) {
  return count === 1 ? '1 item needs you' : `${count} items need you`;
}

/** Shared by the More tab and its two attention rows. Existing invalidations also refresh these counts. */
export function useNavigationAttention(read = true) {
  const scope = useSyncExternalStore(subscribeRecentSession, recentSession, recentSession);
  const demo = getMode() === 'demo', owner = authOwner();
  const available = isFlagOn('life') && (demo || !!owner);
  const enabled = available && read;
  const connections = useQuery({
    queryKey: [...integrationQueryKey(demo), 'attention', scope],
    enabled,
    queryFn: () => currentSession(scope, async () => (await readIntegrations(demo))
      .filter(source => source.status === 'needs_auth' || source.status === 'error').length),
  });
  const reviews = useQuery({
    queryKey: ['life-needs-review', demo, 'attention', scope],
    enabled,
    queryFn: ({signal}) => currentSession(scope, async () => demo
      ? (getDemoProfile() === 'first-use' ? 0 : exampleBrokenRecipes.length) + (await listMemoryProposals(true)).length
      : owner ? pendingLifeReviews(owner, signal) : 0),
  });
  const access = useQuery({
    queryKey: ['life-security', authGeneration(), demo, 'attention', scope],
    enabled: enabled && !demo,
    queryFn: ({signal}) => currentSession(scope, () => owner ? pendingSecurityRequests(owner, signal) : Promise.resolve(0)),
    refetchInterval: 30_000,
  });
  const life = available ? (connections.data ?? 0) + (reviews.data ?? 0) : 0;
  const security = available && !demo ? access.data ?? 0 : 0;
  const failed = enabled && (connections.isError || reviews.isError || (!demo && access.isError));
  function retry() {
    if (connections.isError) void connections.refetch();
    if (reviews.isError) void reviews.refetch();
    if (!demo && access.isError) void access.refetch();
  }
  return {life, security, total: life + security, failed, retry};
}
