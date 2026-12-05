import {useEffect, useRef, useState, type FormEvent} from 'react';
import {useMutation, useQuery, useQueryClient} from '@tanstack/react-query';
import {useSearchParams} from 'react-router';
import type {Config, Provider} from '../../../../supabase/functions/life-sync/providers';
import {changeIntegration, confirmGmailConnection, integrationQueryKey, integrations, readIntegrations, rememberGmailConfirmation, type IntegrationState} from '../../../data/life/integrations';
import {getMode} from '../../../data/mode';
import {isNative} from '../../../platform/native';
import {Button, Field} from '../../../ui/v7/Controls';
import {formatDateTime} from '../../../lib/format';
import '../../life/web/life.css';

const providerNames = Object.keys(integrations) as Provider[];
const statusText: Record<IntegrationState['status'], string> = {
  ready: 'Connected', disconnected: 'Disconnected', needs_auth: 'Sign in again', quota: 'Waiting for provider quota', error: 'Sync failed. Lemma will retry.',
};

function IntegrationForm({provider, state, demo}: {provider: Provider; state?: IntegrationState; demo: boolean}) {
  const cache = useQueryClient();
  const key = integrationQueryKey(demo);
  const [confirmationError, setConfirmationError] = useState('');
  const [value, setValue] = useState(state?.config.login ?? state?.config.queries?.join('\n') ?? '');
  const integration = integrations[provider];
  const status = state?.status ?? 'disconnected';
  const connected = status !== 'disconnected';
  const action = useMutation({
    mutationFn: async ({action, config}: {action: 'connect' | 'disconnect'; config: Config}) => {
      setConfirmationError('');
      const native = isNative();
      const result = await changeIntegration(demo, provider, action, config, native);
      if (!result.authorize) return;
      if (!result.confirmation) throw new Error('Gmail authorization could not open.');
      rememberGmailConfirmation(result.confirmation);
      const authorize = new URL(result.authorize);
      if (authorize.origin !== 'https://accounts.google.com') throw new Error('Gmail authorization could not open.');
      if (!native) {
        window.location.assign(authorize.href);
        return;
      }
      const {Browser} = await import('@capacitor/browser');
      const listener = await Browser.addListener('browserFinished', () => {
        void listener.remove();
        void confirmGmailConnection().then(() => cache.invalidateQueries({queryKey: key}),
          (error: Error) => setConfirmationError(error.message));
      });
      try { await Browser.open({url: authorize.href}); }
      catch (error) { await listener.remove(); throw error; }
    },
    onSuccess: () => cache.invalidateQueries({queryKey: key}),
  });
  function connect(event: FormEvent) {
    event.preventDefault();
    const config: Config = provider === 'github' ? {login: value.trim()} : provider === 'gmail' ? {} :
      {queries: provider === 'youtube' ? [value.trim()] : value.split('\n').map(line => line.trim()).filter(Boolean)};
    action.mutate({action: 'connect', config});
  }
  return <li>
    <h2>{integration.label}</h2>
    <p>{integration.detail}</p>
    <p role="status">{statusText[status]}{state?.syncedAt && connected ? ' · ' + formatDateTime(state.syncedAt) : ''}</p>
    <form onSubmit={connect}>
      {provider === 'arxiv' ? <label>Search queries, one per line
        <textarea required className="v7-input" rows={3} maxLength={804} value={value} onChange={event => setValue(event.target.value)}/>
      </label> : provider === 'youtube' || provider === 'github' ?
        <Field label={provider === 'youtube' ? 'Search query' : 'GitHub username'}
          required maxLength={provider === 'youtube' ? 160 : 39} value={value} onChange={event => setValue(event.target.value)}/> : null}
      <div className="life-controls">
        {(!connected || provider !== 'gmail' || status === 'needs_auth' || status === 'error') &&
          <Button type="submit" loading={action.isPending} aria-label={(connected ? provider === 'gmail' ? 'Reconnect ' : 'Update ' : 'Connect ') + integration.label}>
            {connected ? provider === 'gmail' ? 'Reconnect' : 'Update' : 'Connect'}
          </Button>}
        {connected && <Button disabled={action.isPending} aria-label={'Disconnect ' + integration.label}
          onClick={() => action.mutate({action: 'disconnect', config: {}})}>Disconnect</Button>}
      </div>
    </form>
    {(action.isError || confirmationError) && <p role="alert">{action.error?.message || confirmationError}</p>}
  </li>;
}

export default function LifeIntegrations() {
  const demo = getMode() === 'demo';
  const cache = useQueryClient();
  const key = integrationQueryKey(demo);
  const query = useQuery({queryKey: key, queryFn: () => readIntegrations(demo)});
  const [params, setParams] = useSearchParams();
  const gmail = params.get('gmail');
  const [notice, setNotice] = useState('');
  const handledReturn = useRef(false);
  useEffect(() => {
    if (!gmail) {handledReturn.current = false; return;}
    if (handledReturn.current || (gmail !== 'confirm' && gmail !== 'retry')) return;
    handledReturn.current = true;
    if (gmail === 'confirm') {
      setNotice('Confirming the Gmail connection…');
      void confirmGmailConnection().then(() => {
        setNotice('Gmail connected.');
        void cache.invalidateQueries({queryKey: integrationQueryKey(demo)});
      }, (error: Error) => setNotice(error.message));
    } else setNotice('Gmail could not connect. Try again below.');
    const next = new URLSearchParams(params);
    next.delete('gmail');
    setParams(next, {replace: true});
  }, [cache, demo, gmail, params, setParams]);
  return <section className="life-data-panel" aria-label="Life integrations">
    {notice && <p role="status">{notice}</p>}
    {query.isPending && <p role="status">Loading integrations…</p>}
    {query.isError && <p role="alert">{query.error.message} <Button onClick={() => void query.refetch()}>Retry</Button></p>}
    {query.data && <ul className="life-data-list">{providerNames.map(provider => {
      const state = query.data?.find(row => row.provider === provider);
      return <IntegrationForm key={provider + ':' + JSON.stringify(state?.config ?? {})} provider={provider} state={state} demo={demo}/>;
    })}</ul>}
  </section>;
}
