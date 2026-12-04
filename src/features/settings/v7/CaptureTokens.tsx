import {useMutation, useQuery, useQueryClient} from '@tanstack/react-query';
import {useState, type FormEvent} from 'react';
import {getMode} from '../../../data/mode';
import {liveClient} from '../../../data/live/client';
import {Button} from '../../../ui/v7/components';
import {Group, InfoRow} from './SettingsLists';

type CaptureToken = {
  id: string;
  label: string;
  expires_at: string;
  revoked_at: string | null;
  last_used_at: string | null;
};
const DEMO_KEY = 'lemma.example.capture-tokens.v1';
const demoTokens = (): CaptureToken[] => JSON.parse(localStorage.getItem(DEMO_KEY) ?? '[]') as CaptureToken[];

async function listTokens(demo: boolean): Promise<CaptureToken[]> {
  if (demo) return demoTokens();
  const {data, error} = await liveClient().from('life_capture_tokens')
    .select('id,label,expires_at,revoked_at,last_used_at')
    .order('created_at', {ascending: false}).limit(100);
  if (error) throw new Error('Capture tokens could not be loaded');
  return data as CaptureToken[];
}

function tokenState(token: CaptureToken) {
  if (token.revoked_at) return 'Revoked';
  return new Date(token.expires_at).getTime() <= Date.now() ? 'Expired' : 'Active';
}

async function createToken(demo: boolean, label: string): Promise<string> {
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
  const {data, error} = await liveClient().rpc('life_create_capture_token', {p_label: label});
  if (error || typeof data?.token !== 'string') {
    throw new Error(error?.code === '22023' ? error.message : 'Capture token could not be created');
  }
  return data.token;
}

async function revokeToken(demo: boolean, id: string): Promise<void> {
  if (demo) {
    const tokens = demoTokens().map(token => token.id === id ? {...token, revoked_at: new Date().toISOString()} : token);
    localStorage.setItem(DEMO_KEY, JSON.stringify(tokens));
    return;
  }
  const {data, error} = await liveClient().rpc('life_revoke_capture_token', {p_id: id});
  if (error || !data) throw new Error('Capture token could not be revoked');
}

export function CaptureTokens() {
  const demo = getMode() === 'demo';
  const cache = useQueryClient();
  const key = ['capture-tokens', demo] as const;
  const tokens = useQuery({queryKey: key, queryFn: () => listTokens(demo)});
  const create = useMutation({
    mutationFn: (label: string) => createToken(demo, label),
    onSuccess: () => cache.invalidateQueries({queryKey: key}),
  });
  const revoke = useMutation({
    mutationFn: (id: string) => revokeToken(demo, id),
    onSuccess: () => cache.invalidateQueries({queryKey: key}),
  });
  const [label, setLabel] = useState('');
  const [credential, setCredential] = useState('');
  const [copied, setCopied] = useState(false);

  async function issue(event: FormEvent) {
    event.preventDefault();
    if (!label.trim() || create.isPending) return;
    try {
      setCredential(await create.mutateAsync(label.trim()));
      setLabel('');
      setCopied(false);
      create.reset();
    } catch {
      // The mutation renders the failure beside the form.
    }
  }

  async function copy() {
    try {
      await navigator.clipboard.writeText(credential);
      setCopied(true);
    } catch {
      setCopied(false);
    }
  }

  return <Group title="Capture tokens" note="Use a separate token for each device that sends to your Inbox.">
    {tokens.isPending && <InfoRow label="Loading capture tokens"/>}
    {tokens.isError && <li className="v7-set-row">
      <span role="alert">Capture tokens could not be loaded.</span>
      <Button onClick={() => void tokens.refetch()}>Retry</Button>
    </li>}
    {tokens.data?.length === 0 && <InfoRow label="No capture tokens"/>}
    {tokens.data?.map(token => {
      const state = tokenState(token);
      return <li key={token.id} className="v7-set-row">
        <span className="v7-set-text"><strong>{token.label}</strong>
          <small>{state}{token.last_used_at && ' · Used ' + new Date(token.last_used_at).toLocaleDateString()}</small></span>
        {state === 'Active' && <Button variant="secondary" aria-label={'Revoke ' + token.label}
          disabled={revoke.isPending} onClick={() => revoke.mutate(token.id)}>Revoke</Button>}
      </li>;
    })}
    {revoke.isError && <li className="v7-set-row" role="alert">{revoke.error.message}</li>}
    <li className="v7-set-row">
      <form onSubmit={issue} className="v7-set-text">
        <label htmlFor="capture-device">Device name</label>
        <input id="capture-device" className="v7-input" value={label} maxLength={100}
          onChange={event => setLabel(event.target.value)} required/>
        <Button type="submit" disabled={create.isPending || !label.trim()}>Create token</Button>
        {create.isError && <p role="alert">{create.error.message}</p>}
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
