import {useInfiniteQuery, useMutation, useQueryClient} from '@tanstack/react-query';
import {useState, useSyncExternalStore, type FormEvent} from 'react';
import {authGeneration, onAccountChange} from '../../../data/authBoundary';
import {getMode} from '../../../data/mode';
import {liveClient} from '../../../data/live/client';
import {Button} from '../../../ui/v7/components';
import {Group, InfoRow} from './SettingsLists';
import {isFlagOn} from '../../../flags';
import {ConsentDetails} from '../../oauth-consent/ConsentDetails';
import {assertSettingsOwner, captureSettingsOwner, isSettingsOwnerCurrent, settingsOwnerClient, useSettingsOwnerMutation,
  type SettingsOwnerScope} from '../v8/settingsOwnerWrite';
import '../v8/capture-tokens.css';

type CaptureToken = {
  id: string;
  label: string;
  expires_at: string;
  revoked_at: string | null;
  last_used_at: string | null;
};
const DEMO_KEY = 'lemma.example.capture-tokens.v1';
const TOKEN_PAGE_SIZE = 50;
const demoTokens = (): CaptureToken[] => JSON.parse(localStorage.getItem(DEMO_KEY) ?? '[]') as CaptureToken[];

async function listTokens(demo: boolean, offset: number): Promise<CaptureToken[]> {
  if (demo) {
    const ordered = demoTokens().sort((a, b) => Number(a.revoked_at !== null) - Number(b.revoked_at !== null)
      || (b.revoked_at ?? '').localeCompare(a.revoked_at ?? '')
      || b.expires_at.localeCompare(a.expires_at) || a.id.localeCompare(b.id));
    return ordered.slice(offset, offset + TOKEN_PAGE_SIZE + 1);
  }
  // Keep every revocable device (at most 30) above expired and revoked history.
  const {data, error} = await liveClient().from('life_capture_tokens')
    .select('id,label,expires_at,revoked_at,last_used_at')
    .order('revoked_at', {ascending: false, nullsFirst: true})
    .order('expires_at', {ascending: false}).order('id').range(offset, offset + TOKEN_PAGE_SIZE);
  if (error) throw new Error('Capture tokens could not be loaded');
  return data as CaptureToken[];
}

function tokenState(token: CaptureToken) {
  if (token.revoked_at) return 'Revoked';
  return new Date(token.expires_at).getTime() <= Date.now() ? 'Expired' : 'Active';
}

async function createToken(demo: boolean, label: string, db?: ReturnType<typeof liveClient>): Promise<string> {
  if (demo) {
    const tokens = demoTokens();
    if (tokens.some(token => token.label.toLowerCase() === label.toLowerCase() && tokenState(token) === 'Active')) {
      throw new Error('This device already has an active token');
    }
    const id = crypto.randomUUID();
    const expires_at = new Date(Date.now() + 365 * 86_400_000).toISOString();
    localStorage.setItem(DEMO_KEY, JSON.stringify([{id, label, expires_at, revoked_at: null, last_used_at: null}, ...tokens]));
    return 'example-token';
  }
  const {data, error} = await (db ?? liveClient()).rpc('life_create_capture_token', {p_label: label});
  if (error || typeof data?.token !== 'string') {
    throw new Error(error?.code === '22023' ? error.message : 'Capture token could not be created');
  }
  return data.token;
}

async function revokeToken(demo: boolean, id: string, db?: ReturnType<typeof liveClient>): Promise<void> {
  if (demo) {
    const tokens = demoTokens().map(token => token.id === id ? {...token, revoked_at: new Date().toISOString()} : token);
    localStorage.setItem(DEMO_KEY, JSON.stringify(tokens));
    return;
  }
  const {data, error} = await (db ?? liveClient()).rpc('life_revoke_capture_token', {p_id: id});
  if (error || !data) throw new Error('Capture token could not be revoked');
}

export function CaptureTokens() {
  return isFlagOn('v8Look') ? <OwnerCaptureTokens/> : <LegacyCaptureTokens/>;
}

function LegacyCaptureTokens() {
  const demo = getMode() === 'demo';
  const cache = useQueryClient();
  const key = ['capture-tokens', demo] as const;
  const create = useMutation({
    mutationFn: (label: string) => createToken(demo, label),
    onSuccess: () => cache.invalidateQueries({queryKey: key}),
  });
  const revoke = useMutation({
    mutationFn: (id: string) => revokeToken(demo, id),
    onSuccess: () => cache.invalidateQueries({queryKey: key}),
  });
  return <CaptureTokenPanel queryKey={key} load={offset => listTokens(demo, offset)} create={create} revoke={revoke}/>;
}

function OwnerCaptureTokens() {
  useSyncExternalStore(onAccountChange, authGeneration, authGeneration);
  const scope = captureSettingsOwner();
  const key = scope.mode === 'demo' ? `demo:${scope.profile}` : `account:${scope.generation}`;
  return <OwnerTokenActions key={key} scope={scope}/>;
}

function captureTokenQueryKey(scope: SettingsOwnerScope) {
  return scope.mode === 'demo' ? ['capture-tokens', true, scope.profile] as const :
    ['capture-tokens', false, scope.generation, scope.owner] as const;
}

function OwnerTokenActions({scope}: {scope: SettingsOwnerScope}) {
  const cache = useQueryClient();
  const key = captureTokenQueryKey(scope);
  const create = useSettingsOwnerMutation(async (label: string, scope) => {
    if (scope.mode === 'demo') return createToken(true, label);
    const {db, verify} = await settingsOwnerClient(scope);
    verify();
    const token = await createToken(false, label, db);
    verify();
    return token;
  }, (_, _label, scope) => cache.invalidateQueries({queryKey: captureTokenQueryKey(scope)}));
  const revoke = useSettingsOwnerMutation(async (id: string, scope) => {
    if (scope.mode === 'demo') return revokeToken(true, id);
    const {db, verify} = await settingsOwnerClient(scope);
    verify();
    await revokeToken(false, id, db);
    verify();
  }, (_, _id, scope) => cache.invalidateQueries({queryKey: captureTokenQueryKey(scope)}));

  return <CaptureTokenPanel v8 queryKey={key} enabled={scope.mode === 'demo' || !!scope.owner}
    load={async offset => {
      assertSettingsOwner(scope);
      const rows = await listTokens(scope.mode === 'demo', offset);
      assertSettingsOwner(scope);
      return rows;
    }} create={create} revoke={revoke} isCurrent={() => isSettingsOwnerCurrent(scope)}/>;
}

type TokenMutation<Data> = {
  mutate: (input: string) => void;
  mutateAsync: (input: string) => Promise<Data>;
  reset: () => void;
  isPending: boolean;
  isError: boolean;
  error: Error | null;
};

function CaptureTokenPanel({v8 = false, queryKey, enabled = true, load, create, revoke, isCurrent = () => true}: {
  v8?: boolean;
  queryKey: readonly unknown[];
  enabled?: boolean;
  load: (offset: number) => Promise<CaptureToken[]>;
  create: TokenMutation<string>;
  revoke: TokenMutation<void>;
  isCurrent?: () => boolean;
}) {
  const tokens = useInfiniteQuery({
    queryKey,
    enabled,
    initialPageParam: 0,
    queryFn: ({pageParam}) => load(pageParam),
    getNextPageParam: (last, _pages, offset) => last.length > TOKEN_PAGE_SIZE ? offset + TOKEN_PAGE_SIZE : undefined,
  });
  const visibleTokens = tokens.data?.pages.flatMap(page => page.slice(0, TOKEN_PAGE_SIZE));
  const [label, setLabel] = useState('');
  const [credential, setCredential] = useState('');
  const [copied, setCopied] = useState(false);

  async function issue(event: FormEvent) {
    event.preventDefault();
    if (!isCurrent() || !label.trim() || create.isPending) return;
    try {
      const token = await create.mutateAsync(label.trim());
      if (!isCurrent()) return;
      setCredential(token);
      setLabel('');
      setCopied(false);
      create.reset();
    } catch {
      // The mutation renders the failure beside the form.
    }
  }

  async function copy() {
    if (!isCurrent()) return;
    try {
      await navigator.clipboard.writeText(credential);
      if (isCurrent()) setCopied(true);
    } catch {
      if (isCurrent()) setCopied(false);
    }
  }

  return <Group title="Capture tokens" note="Use a separate token for each device that sends to your Inbox.">
    {v8 && <li className="settings-capture-consent" data-setting-id="capture-tokens">
      <ConsentDetails canRead="Nothing from your workspace."
        canPropose="Send text, links, images and files to your Inbox for you to review."
        cannot="Read existing items, approve proposals, change settings or use your other grants."
        expires="One year after the token is created. Each token’s expiry is shown below."
        revoke="Use Revoke next to the device below. Revoking a token is permanent; create a new token to reconnect the device."/>
    </li>}
    {tokens.isPending && <InfoRow label="Loading capture tokens"/>}
    {tokens.isError && !tokens.isFetchNextPageError && <li className="v7-set-row">
      <span role="alert">Capture tokens could not be loaded.</span>
      <Button onClick={() => void tokens.refetch()}>Retry</Button>
    </li>}
    {visibleTokens?.length === 0 && <InfoRow label="No capture tokens"/>}
    {visibleTokens?.map(token => {
      const state = tokenState(token);
      return <li key={token.id} className="v7-set-row">
        <span className="v7-set-text"><strong>{token.label}</strong>
          <small>{state}{token.last_used_at && ' · Used ' + new Date(token.last_used_at).toLocaleDateString()}</small></span>
        {v8 && <time className="settings-capture-expiry" dateTime={token.expires_at}>Expires {new Date(token.expires_at).toLocaleDateString()}</time>}
        {state === 'Active' && <Button variant="secondary" aria-label={'Revoke ' + token.label}
          disabled={revoke.isPending} onClick={() => revoke.mutate(token.id)}>Revoke</Button>}
      </li>;
    })}
    {tokens.hasNextPage && <li className="v7-set-row">
      {tokens.isFetchNextPageError && <span role="alert">More tokens could not be loaded.</span>}
      <Button variant="secondary" loading={tokens.isFetchingNextPage}
        onClick={() => void tokens.fetchNextPage()}>Load more tokens</Button>
    </li>}
    {revoke.isError && <li className="v7-set-row" role="alert">{revoke.error?.message}</li>}
    <li className="v7-set-row">
      <form onSubmit={issue} className="v7-set-text">
        <label htmlFor="capture-device">Device name</label>
        <input id="capture-device" className="v7-input" value={label} maxLength={100} data-setting-id={v8 ? 'capture-device' : undefined}
          onChange={event => setLabel(event.target.value)} required/>
        <Button type="submit" disabled={create.isPending || !label.trim()}>Create token</Button>
        {create.isError && <p role="alert">{create.error?.message}</p>}
      </form>
    </li>
    {credential && <li className="v7-set-row">
      <div className="v7-set-text">
        <p role="status">Copy this token into your Shortcut. It’s shown once.</p>
        <label htmlFor="capture-token-value">New capture token</label>
        <input id="capture-token-value" className="v7-input" value={credential} readOnly autoComplete="off"/>
        <div><Button variant="secondary" onClick={() => void copy()}>{copied ? 'Copied' : 'Copy token'}</Button>
          <Button variant="ghost" onClick={() => setCredential('')}>Done</Button></div>
      </div>
    </li>}
  </Group>;
}
