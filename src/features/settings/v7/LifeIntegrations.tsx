import {useEffect, useRef, useState, type FormEvent, type ReactNode} from 'react';
import {useMutation, useQuery, useQueryClient} from '@tanstack/react-query';
import {Link, useLocation, useNavigate, useSearchParams} from 'react-router';
import {isProvider, normalizeConfig, type Config, type Provider} from '../../../../supabase/functions/life-sync/providers';
import {changeIntegration, confirmGmailConnection, integrationQueryKey, integrations, readIntegrations, rememberGmailConfirmation, type IntegrationState} from '../../../data/life/integrations';
import {getMode} from '../../../data/mode';
import {isFlagOn} from '../../../flags';
import {isNative} from '../../../platform/native';
import {Button, Field} from '../../../ui/v7/Controls';
import {Sheet, Skeleton, useSnackbar, useUndo} from '../../../ui/v8';
import {formatDateTime} from '../../../lib/format';
import {ConsentDetails} from '../../oauth-consent/ConsentDetails';
import {SettingLink, SettingText, SettingsGroup} from '../v8/SettingControls';
import {changeOwnerIntegration, confirmOwnerGmailConnection, ownerIntegrationQueryKey, readOwnerIntegrationState,
  rememberOwnerGmailConfirmation, useIntegrationSession, useOwnerIntegrations} from '../v8/ownerIntegrations';
import {isSettingsOwnerCurrent, useSettingsOwnerMutation, type SettingsOwnerScope} from '../v8/settingsOwnerWrite';
import {SettingsSaveError, useSettingsAutoSave} from '../v8/useSettingsAutoSave';
import '../../life/web/life.css';

const providerNames = Object.keys(integrations) as Provider[];
const statusText: Record<IntegrationState['status'], string> = {
  ready: 'Connected', disconnected: 'Disconnected', needs_auth: 'Sign in again', quota: 'Waiting for provider quota', error: 'Sync failed. Lemma will retry.',
};

async function openGmailAuthorization({authorize, confirmation}: {authorize?: string; confirmation?: string}, native: boolean,
  confirm: () => void, report: (error: Error) => void, isCurrent = () => true,
  remember = rememberGmailConfirmation, finish = confirmGmailConnection) {
  if (!authorize || !isCurrent()) return;
  if (!confirmation) throw new Error('Gmail authorization could not open.');
  const url = new URL(authorize);
  if (url.origin !== 'https://accounts.google.com') throw new Error('Gmail authorization could not open.');
  remember(confirmation);
  if (!native) {if (isCurrent()) window.location.assign(url.href);return;}
  const {Browser} = await import('@capacitor/browser');
  if (!isCurrent()) return;
  const listener = await Browser.addListener('browserFinished', () => {
    void listener.remove();
    if (isCurrent()) void finish().then(() => {if (isCurrent()) confirm();}, error => {if (isCurrent()) report(error);});
  });
  try {if (isCurrent()) await Browser.open({url: url.href});else await listener.remove();}
  catch (error) {await listener.remove();throw error;}
}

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
      await openGmailAuthorization(result, native, () => {void cache.invalidateQueries({queryKey: key});}, error => setConfirmationError(error.message));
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
  return isFlagOn('v8Look') ? <V8LifeIntegrations/> : <LegacyLifeIntegrations/>;
}

function LegacyLifeIntegrations() {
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

const grantsPath = '/settings?section=security&view=connections#life-integration-grants';
const permissionDetails: Record<Provider, {read: string; cannot: string}> = {
  gmail: {read: 'Life Mail indexes the sender, subject and short redacted snippets from recent inbox messages.',
    cannot: 'Send, delete or change messages. Lemma’s index does not include full message bodies or attachments.'},
  github: {read: 'Public GitHub activity for the username you enter. It appears in the Life feed.', cannot: 'Read private repositories or act on your GitHub account.'},
  arxiv: {read: 'Public papers and metadata that match your queries. They appear in the Life feed.', cannot: 'Read a private account or make changes on arXiv.'},
  youtube: {read: 'Public video search results for your query. They appear in the Life feed.', cannot: 'Read your watch history or act on your YouTube account.'},
};

function IntegrationConsent({provider, children, revoke}: {provider: Provider; children?: ReactNode; revoke?: ReactNode}) {
  const details = permissionDetails[provider];
  return <ConsentDetails canRead={details.read} canPropose="Nothing" cannot={details.cannot}
    expires={provider === 'gmail' ? 'When you disconnect or Google revokes access' : 'When you stop following the source'}
    revoke={revoke ?? <Link to={grantsPath} data-setting-id="integration-revoke-path">Settings › Security › Connections</Link>}>
    {children}
  </ConsentDetails>;
}

function V8LifeIntegrations() {
  const {scope, generation, isCurrent} = useIntegrationSession();
  const cache = useQueryClient();
  const query = useOwnerIntegrations();
  const [params, setParams] = useSearchParams(), location = useLocation(), navigate = useNavigate();
  const selected = params.get('provider'), provider = isProvider(selected) ? selected : null;
  const returned = params.get('gmail');
  const consent = provider === 'gmail' && params.get('consent') === '1';
  const [notice, setNotice] = useState('');
  const handled = useRef(false);
  useEffect(() => {
    if (!returned) {handled.current = false;return;}
    if (handled.current || !isCurrent() || (returned !== 'confirm' && returned !== 'retry')) return;
    handled.current = true;
    if (returned === 'confirm') {
      setNotice('Confirming the Gmail connection…');
      void confirmOwnerGmailConnection(scope).then(() => {
        if (!isCurrent()) return;
        setNotice('Gmail connected.');
        void cache.invalidateQueries({queryKey: ownerIntegrationQueryKey(scope)});
      }, error => {if (isCurrent()) setNotice(error.message);});
    } else setNotice('Gmail could not connect. Try again.');
    const next = new URLSearchParams(params);
    next.delete('gmail');next.delete('consent');next.set('provider', 'gmail');
    setParams(next, {replace: true, state: location.state});
  }, [cache, generation, returned, params, setParams, location.state]);

  function select(nextProvider: Provider | null, nextConsent = false) {
    if (!nextProvider && location.state?.fromIntegrationsIndex) {void navigate(-1);return;}
    const next = new URLSearchParams(params);
    if (nextProvider !== provider) next.delete('setting');
    if (nextProvider) next.set('provider', nextProvider);
    else next.delete('provider');
    if (nextConsent) next.set('consent', '1');
    else next.delete('consent');
    const pushProvider = !!nextProvider && !provider;
    setParams(next, {replace: !pushProvider, state: pushProvider ? {...location.state, fromIntegrationsIndex: true} : location.state});
  }

  return <section className="v7-settings-body" aria-label="Life integrations">
    <Link className="v8-control" to={grantsPath} data-setting-id="manage-integration-grants">Manage grants in Security</Link>
    {notice && <p role="status">{notice}</p>}
    {query.isPending && <Skeleton label="Loading integrations" rows={4}/>}
    {query.isError && <p role="alert">{query.error.message} <button type="button" className="v8-control" onClick={() => void query.refetch()}>Retry</button></p>}
    {query.isSuccess && (provider ? <>
      <div><button type="button" className="v8-control" data-setting-id="all-integrations" onClick={() => select(null)}>All integrations</button></div>
      <SettingsGroup title={integrations[provider].label} id={`integration-${provider}`}>
        {provider === 'gmail' ? <GmailAccess key={generation} state={query.data.find(row => row.provider === provider)}
          consent={consent} setConsent={open => select(provider, open)}/> :
          <PublicSource key={`${generation}:${provider}`} provider={provider} state={query.data.find(row => row.provider === provider)}/>}
      </SettingsGroup>
    </> : <SettingsGroup title="Mail and public sources">
      {providerNames.map(name => <SettingLink key={name} id={`integration-${name}`} label={integrations[name].label}
        value={statusText[query.data.find(row => row.provider === name)?.status ?? 'disconnected']} onOpen={() => select(name)}/>)}
    </SettingsGroup>)}
  </section>;
}

function GmailAccess({state, consent, setConsent}: {state?: IntegrationState; consent: boolean; setConsent: (open: boolean) => void}) {
  const cache = useQueryClient();
  const [error, setError] = useState('');
  const action = useSettingsOwnerMutation(async (native: boolean, scope) => {
    const {receipt, binding} = await changeOwnerIntegration(scope, 'gmail', 'connect', {}, native);
    if (!binding) return;
    const stillCurrent = () => {
      try {binding.verify();return true;}
      catch {return false;}
    };
    await openGmailAuthorization(receipt, native,
      () => {void cache.invalidateQueries({queryKey: ownerIntegrationQueryKey(scope)});},
      failure => setError(failure.message), stillCurrent,
      proof => rememberOwnerGmailConfirmation(binding, proof),
      () => confirmOwnerGmailConnection(scope, receipt.confirmation));
    binding.verify();
  }, (_, _native, scope) => {
    setConsent(false);
    return cache.invalidateQueries({queryKey: ownerIntegrationQueryKey(scope)});
  });
  return <>
    {state?.status === 'ready' && <Link className="v8-control" to="/life/mail" data-setting-id="open-life-mail">Open Life Mail</Link>}
    {!consent && state?.status !== 'ready' && <div className="v8-settings-actions">
      <button type="button" className="v8-control v8-primary" data-setting-id="review-gmail-access" onClick={() => setConsent(true)}>Review Gmail access</button>
    </div>}
    <IntegrationConsent provider="gmail">{consent && <div className="v8-settings-actions">
      <button type="button" className="v8-control" data-setting-id="gmail-consent-deny" disabled={action.isPending} onClick={() => setConsent(false)}>Deny</button>
      <button type="button" className="v8-control v8-primary" data-setting-id="gmail-consent-allow" disabled={action.isPending} onClick={() => {setError('');action.mutate(isNative());}}>Allow read-only</button>
    </div>}</IntegrationConsent>
    {(error || action.error) && <p role="alert">{error || action.error?.message}</p>}
  </>;
}

const sourceField = {github: 'GitHub username', youtube: 'Search query', arxiv: 'Search queries, one per line'} as const;
const sourceLimits = {github: 39, youtube: 160, arxiv: 804} as const;

function sourceValue(config?: Config) {return config?.login ?? config?.queries?.join('\n') ?? '';}

function sourceConfig(provider: Exclude<Provider, 'gmail'>, value: string) {
  try {return normalizeConfig(provider, provider === 'github' ? {login: value} : {queries: provider === 'arxiv' ? value.split('\n') : [value]});}
  catch (error) {throw new SettingsSaveError(error instanceof Error ? error.message : 'Enter a valid public source.');}
}

function PublicSource({provider, state}: {provider: Exclude<Provider, 'gmail'>; state?: IntegrationState}) {
  const {scope} = useIntegrationSession();
  const cache = useQueryClient(), undo = useUndo(), snackbar = useSnackbar();
  const [draft, setDraft] = useState(() => sourceValue(state?.config));
  const connected = !!state && state.status !== 'disconnected';
  const update = useSettingsAutoSave({value: sourceValue(state?.config), persist: async value => {
    await changeOwnerIntegration(scope, provider, 'connect', sourceConfig(provider, value), isNative());
    if (isSettingsOwnerCurrent(scope)) await cache.invalidateQueries({queryKey: ownerIntegrationQueryKey(scope)});
  }});
  const follow = useSettingsOwnerMutation(async ({provider, value, native}: {provider: Exclude<Provider, 'gmail'>; value: string; native: boolean}, scope) => {
    const config = sourceConfig(provider, value);
    await changeOwnerIntegration(scope, provider, 'connect', config, native);
    return config;
  }, async (config, {provider, native}, scope) => {
    const key = ownerIntegrationQueryKey(scope);
    await cache.invalidateQueries({queryKey: key});
    if (isSettingsOwnerCurrent(scope)) undo({message: 'Saved', apply: () => {}, revert: async () => {
      if (!isSettingsOwnerCurrent(scope)) return;
      const current = (await readOwnerIntegrationState(scope)).find(row => row.provider === provider);
      if (!isSettingsOwnerCurrent(scope) || !current || sourceValue(current.config) !== sourceValue(config)) return;
      await changeOwnerIntegration(scope, provider, 'disconnect', {}, native);
      if (isSettingsOwnerCurrent(scope)) await cache.invalidateQueries({queryKey: key});
    }, onError: () => {if (isSettingsOwnerCurrent(scope)) snackbar.show({message: 'Could not undo the change. Try again.'});}});
  });
  const label = sourceField[provider];
  return <>
    <IntegrationConsent provider={provider}/>
    {provider === 'arxiv' && <p className="v8-settings-note">Use one query per line. Try <code>cat:math.GN</code> or <code>author:lastname</code>.</p>}
    {connected ? <SettingText id={`integration-${provider}-config`} label={label} value={update.value}
      maxLength={sourceLimits[provider]} multiline={provider === 'arxiv'} onSave={value => update.save(value.trim())}/> :
      <form className="v8-settings-provider-form" onSubmit={event => {event.preventDefault();follow.mutate({provider, value: draft, native: isNative()});}}>
        <label data-setting-id={`integration-${provider}-config`} className="v8-setting-field">{label}
          {provider === 'arxiv' ? <textarea className="v8-control v8-setting-input" rows={4} value={draft} maxLength={sourceLimits[provider]}
            required onChange={event => setDraft(event.currentTarget.value)}/> :
            <input className="v8-control v8-setting-input" value={draft} maxLength={sourceLimits[provider]}
              required onChange={event => setDraft(event.currentTarget.value)}/>}
        </label>
        <div className="v8-settings-actions"><button type="submit" className="v8-control v8-primary" data-setting-id={`follow-${provider}`}
          disabled={!draft.trim() || follow.isPending}>Follow source</button></div>
        {follow.error && <p role="alert">{follow.error.message}</p>}
      </form>}
  </>;
}

/** Canonical provider grants console, hosted by Settings › Security. */
export function LifeIntegrationGrants() {
  return isFlagOn('v8Look') && isFlagOn('life') ? <ProviderGrants/> : null;
}

function ProviderGrants() {
  const {scope} = useIntegrationSession();
  const cache = useQueryClient(), snackbar = useSnackbar(), undo = useUndo();
  const query = useOwnerIntegrations();
  const [confirmation, setConfirmation] = useState<SettingsOwnerScope | null>(null);
  const lock = useRef<Provider | null>(null);
  const [busy, setBusy] = useState<Provider | null>(null);
  async function disconnect(row: IntegrationState, scope: SettingsOwnerScope) {
    const key = ownerIntegrationQueryKey(scope);
    const isCurrent = () => isSettingsOwnerCurrent(scope);
    if (lock.current || !isCurrent()) return;
    lock.current = row.provider;setBusy(row.provider);
    try {
      const native = isNative();
      await changeOwnerIntegration(scope, row.provider, 'disconnect', {}, native);
      if (!isCurrent()) return;
      await cache.invalidateQueries({queryKey: key});
      if (!isCurrent()) return;
      setConfirmation(null);
      if (row.provider === 'gmail') snackbar.show({message: 'Gmail disconnected'});
      else undo({message: `Stopped following ${integrations[row.provider].label}`, apply: () => {}, revert: async () => {
        if (!isCurrent()) return;
        const active = (await readOwnerIntegrationState(scope)).some(current => current.provider === row.provider && current.status !== 'disconnected');
        if (active || !isCurrent()) return;
        await changeOwnerIntegration(scope, row.provider, 'connect', row.config, native);
        if (isCurrent()) await cache.invalidateQueries({queryKey: key});
      }, onError: () => {if (isCurrent()) snackbar.show({message: 'Could not undo the change. Try again.'});}});
    } catch {
      if (isCurrent()) {setConfirmation(null);snackbar.show({message: 'Could not stop the integration. Try again.'});}
    } finally {lock.current = null;setBusy(null);}
  }
  const rows = query.data?.filter(row => row.status !== 'disconnected') ?? [];
  const gmail = rows.find(row => row.provider === 'gmail');
  return <div id="life-integration-grants">
    <SettingsGroup title="Data integrations" id="integration-grants">
      {query.isPending && <Skeleton label="Loading data integrations" rows={3}/>}
      {query.isError && <p role="alert">{query.error.message} <button className="v8-control" type="button" onClick={() => void query.refetch()}>Retry</button></p>}
      {query.isSuccess && !rows.length && <p>No data integrations connected.</p>}
      {rows.map(row => <section key={row.provider} className="v8-settings-integration-grant" data-setting-id={`integration-${row.provider}-grant`}
        aria-label={`${integrations[row.provider].label} access`}>
        <h3>{integrations[row.provider].label}</h3>
        <p className="v8-settings-note">{statusText[row.status]}{row.syncedAt && ` · Last synced ${formatDateTime(row.syncedAt)}`}</p>
        <IntegrationConsent provider={row.provider} revoke="Use the action below."/>
        <div className="v8-settings-actions"><button type="button" className="v8-control v8-settings-danger" disabled={busy !== null}
          data-setting-id={`integration-${row.provider}-revoke`}
          onClick={() => row.provider === 'gmail' ? setConfirmation(scope) : void disconnect(row, scope)}>
          {row.provider === 'gmail' ? 'Disconnect Gmail' : `Stop following ${integrations[row.provider].label}`}
        </button></div>
      </section>)}
      <Link className="v8-control" to="/settings?section=integrations" data-setting-id="set-up-integration">Set up an integration</Link>
    </SettingsGroup>
    <Sheet open={!!gmail && !!confirmation && isSettingsOwnerCurrent(confirmation)} onClose={() => {if (busy !== 'gmail') setConfirmation(null);}}
      title="Disconnect Gmail?" cancelLabel="Keep Gmail connected" primary={{label: 'Disconnect Gmail', disabled: busy !== null,
        onClick: () => {if (gmail && confirmation) void disconnect(gmail, confirmation);}}}>
      <p>This ends Lemma’s access to Gmail. To connect again, approve access through Google.</p>
    </Sheet>
  </div>;
}
