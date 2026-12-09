import {infiniteQueryOptions, type InfiniteData, type QueryFunctionContext} from '@tanstack/react-query';
import {liveClient} from '../../../data/live/client';
import {assertSettingsOwner, type SettingsOwnerScope} from './settingsOwnerWrite';

export type CaptureTokenMetadata = {
  id: string;
  label: string;
  expires_at: string;
  revoked_at: string | null;
  last_used_at: string | null;
};

export const demoCaptureTokensKey = 'lemma.example.capture-tokens.v1';
const pageSize = 50;
export const captureTokenSettingPrefix = 'capture-token-';
export const captureTokenSettingId = (id: string) => captureTokenSettingPrefix + id;

export const demoCaptureTokens = (): CaptureTokenMetadata[] =>
  JSON.parse(localStorage.getItem(demoCaptureTokensKey) ?? '[]') as CaptureTokenMetadata[];

export async function readCaptureTokenPage(demo: boolean, offset: number, owner?: string, signal?: AbortSignal): Promise<CaptureTokenMetadata[]> {
  if (demo) {
    const ordered = demoCaptureTokens().sort((a, b) => Number(a.revoked_at !== null) - Number(b.revoked_at !== null)
      || (b.revoked_at ?? '').localeCompare(a.revoked_at ?? '')
      || b.expires_at.localeCompare(a.expires_at) || a.id.localeCompare(b.id));
    return ordered.slice(offset, offset + pageSize + 1);
  }
  const metadata = liveClient().from('life_capture_tokens').select('id,label,expires_at,revoked_at,last_used_at');
  const scoped = owner ? metadata.eq('user_id', owner) : metadata;
  const page = scoped.order('revoked_at', {ascending: false, nullsFirst: true})
    .order('expires_at', {ascending: false}).order('id').range(offset, offset + pageSize);
  // Keep every revocable device above expired and revoked history.
  const {data, error} = await (signal ? page.abortSignal(signal) : page);
  if (error) throw new Error('Capture tokens could not be loaded');
  return data;
}

export function captureTokenState(token: CaptureTokenMetadata) {
  if (token.revoked_at) return 'Revoked';
  return new Date(token.expires_at).getTime() <= Date.now() ? 'Expired' : 'Active';
}

export const captureTokenExpiry = (token: CaptureTokenMetadata) => new Date(token.expires_at).toLocaleDateString();

export function captureTokenQueryKey(scope: SettingsOwnerScope) {
  return scope.mode === 'demo' ? ['capture-tokens', true, scope.profile] as const :
    ['capture-tokens', false, scope.generation, scope.owner] as const;
}

type PageRequest = Pick<QueryFunctionContext<readonly unknown[], number>, 'pageParam' | 'signal'>;

export function captureTokenQueryOptions(queryKey: readonly unknown[], queryFn: (request: PageRequest) => Promise<CaptureTokenMetadata[]>, enabled = true) {
  return infiniteQueryOptions({queryKey, enabled, initialPageParam: 0, queryFn,
    getNextPageParam: (last, _pages, offset) => last.length > pageSize ? offset + pageSize : undefined,
  });
}

export function ownerCaptureTokenQuery(scope: SettingsOwnerScope, enabled = true) {
  return captureTokenQueryOptions(captureTokenQueryKey(scope), async ({pageParam, signal}) => {
    assertSettingsOwner(scope);
    const rows = await readCaptureTokenPage(scope.mode === 'demo', pageParam, scope.mode === 'live' ? scope.owner ?? undefined : undefined, signal);
    assertSettingsOwner(scope);
    // The shared cache contains display metadata only, including for older demo rows.
    return rows.map(({id, label, expires_at, revoked_at, last_used_at}) => ({id, label, expires_at, revoked_at, last_used_at}));
  }, enabled && (scope.mode === 'demo' || !!scope.owner));
}

export function captureTokenRows(data?: InfiniteData<CaptureTokenMetadata[]>) {
  return data?.pages.flatMap(page => page.slice(0, pageSize));
}
