import {useEffect, useRef, useState, useSyncExternalStore, type FormEvent} from 'react';
import {useMutation, useQueryClient} from '@tanstack/react-query';
import {ChevronRight, Monitor, ShieldCheck, Smartphone} from 'lucide-react';
import {Link, useSearchParams} from 'react-router';
import {authGeneration, onAccountChange} from '../../data/authBoundary';
import {getMode} from '../../data/mode';
import {isFlagOn} from '../../flags';
import {Button, Field, Sheet, Skeleton} from '../../ui/v7/components';
import {Skeleton as V8Skeleton} from '../../ui/v8/Feedback';
import {SnackbarProvider} from '../../ui/v8/Snackbar';
import {hasMoneyWebPin, unlockMoneyWeb} from '../money/appLock';
import {BrowserSafety} from './BrowserSafety';
import {WhatItSaw} from './WhatItSaw';
import {securityRpc, type Connection, type ConnectionAction} from './data';
import {securityPlatform} from './platform';
import {useSecurityOverview} from './queries';
import {securityHref} from './routes';
import {SecurityV8} from './SecurityV8';
import {SiteRules} from './rules/SiteRules';
import './security.css';

export {securityHref} from './routes';
const scopeLabels: Record<string, string> = {
  'life.context.read': 'Life context', 'life.items.read': 'Life items', 'life.propose': 'Inbox proposals',
  'life.browser': 'Browser', 'life.watch': 'Watch', 'life.lookup': 'Lookup',
};

const blockedClasses = [
  ['Sensitive fields', 'Claude never reads or types passwords, codes, PINs or card details.'],
  ['Payments', 'You start and complete payments in your UPI app.'],
] as const;

function useScreenProtection() {
  const [port] = useState(securityPlatform);
  const [state, setState] = useState<'checking' | 'ready' | 'unavailable'>(port.android ? 'checking' : 'ready');
  useEffect(() => {
    let active = true;
    void port.protect(true).then(() => {
      if (active) setState('ready');
    }, () => {
      if (active) setState('unavailable');
    });
    return () => {
      active = false;
      void port.protect(false).catch(() => {});
    };
  }, [port]);
  return {state, port};
}

export function SecurityCentre() {
  const generation = useSyncExternalStore(onAccountChange, authGeneration, authGeneration);
  const [params] = useSearchParams();
  const {state, port} = useScreenProtection();
  const v8 = isFlagOn('v8Look');
  if (state === 'checking') return v8 ? <V8Skeleton label="Protecting this screen…"/> : <Skeleton/>;
  if (state === 'unavailable') return <p role="alert">Update the app to protect this screen.</p>;
  if (v8) return <SnackbarProvider><SecurityV8 key={generation} generation={generation} view={params.get('view')} port={port}/></SnackbarProvider>;
  return <Centre key={generation} generation={generation} view={params.get('view')} port={port}/>;
}

function Centre({view, generation, port}: {view: string | null; generation: number; port: ReturnType<typeof securityPlatform>}) {
  const demo = getMode() === 'demo';
  const queryClient = useQueryClient();
  const queryKey = ['life-security', generation, demo] as const;
  const security = useSecurityOverview(generation, demo);
  const [confirm, setConfirm] = useState<'stop' | {client: Connection; action: ConnectionAction} | null>(null);
  const formBusy = useRef(false);
  const [message, setMessage] = useState('');
  const [pin, setPin] = useState('');
  const [lockError, setLockError] = useState('');
  const needsWebPin = () => !demo && !port.android && hasMoneyWebPin();

  const action = useMutation({
    mutationFn: async (target: NonNullable<typeof confirm>) => {
      if (generation !== authGeneration()) throw new Error('The signed-in account changed.');
      if (target === 'stop') return securityRpc('life_security_stop', {});
      return securityRpc('life_security_connection', {p_client: target.client.id, p_action: target.action});
    },
    async onSuccess(_, target) {
      setConfirm(null);
      setPin('');
      if (target === 'stop') setMessage('AI access stopped.');
      else setMessage(target.client.label + (target.action === 'resume' ? ' resumed.' : target.action === 'revoke' ? ' revoked.' : ' suspended.'));
      await Promise.all([queryClient.invalidateQueries({queryKey}), queryClient.invalidateQueries({queryKey: ['life-security-audit', generation]})]);
    },
  });

  function openConfirm(target: typeof confirm) {
    if (formBusy.current) return;
    action.reset();
    setPin('');
    setLockError('');
    setMessage('');
    setConfirm(target);
  }

  async function perform(event: FormEvent) {
    event.preventDefault();
    if (!confirm || formBusy.current) return;
    formBusy.current = true;
    setLockError('');
    try {
      const allowed = confirm !== 'stop' || (needsWebPin() ? await unlockMoneyWeb(pin) : await port.confirm());
      setPin('');
      if (generation !== authGeneration()) return;
      if (!allowed) {
        setLockError(port.canConfirm ? 'Unlock the app to stop access.' : 'Update the app to stop access.');
        return;
      }
      await action.mutateAsync(confirm).catch(() => {});
    } catch {
      setLockError('Could not unlock the app.');
    } finally {
      formBusy.current = false;
    }
  }

  const snapshot = security.data;
  const title = confirm === 'stop' ? 'Stop all AI access' : confirm?.action === 'revoke' ? 'Revoke connection' :
    confirm?.action === 'resume' ? 'Resume connection' : 'Suspend connection';

  if (view === 'rules') return <SiteRules demo={demo} generation={generation} back={securityHref}/>;
  if (view === 'browser-safety') return <BrowserSafety demo={demo} generation={generation} back={securityHref}/>;
  if (view === 'audit') return <div className="v7-settings-body life-security">
    <Link to={securityHref}>Connections and security</Link>
    <WhatItSaw connections={snapshot?.connections ?? []} generation={generation} demo={demo}/>
  </div>;
  if (view === 'blocked') return <div className="v7-settings-body life-security">
    <Link to={securityHref}>Connections and security</Link>
    <section className="life-security-panel" aria-label="Blocked for AI">
      <h2>Blocked for AI</h2>
      <ul>{blockedClasses.map(([label, hint]) => <li key={label}><strong>{label}</strong><p>{hint}</p></li>)}</ul>
    </section>
  </div>;

  return <div className="v7-settings-body life-security">
    <section className="life-security-panel life-security-live" aria-labelledby="life-live-heading">
      <ShieldCheck aria-hidden="true"/>
      <div><h2 id="life-live-heading">Live session</h2>
        {security.isPending ? <Skeleton/> : snapshot?.sessions.length ? <ul>
          {snapshot.sessions.map(session => <li key={session.id}>
            <strong>{session.mode === 'drive' ? 'Drive' : session.mode === 'watch' ? 'Watch' : 'Lookup'}</strong>
            {' · ' + session.device} <small>Ends at <time dateTime={session.expiresAt}>
              {new Intl.DateTimeFormat(undefined, {timeStyle: 'short'}).format(Date.parse(session.expiresAt))}
            </time></small>
          </li>)}
        </ul> : <p>{snapshot ? (snapshot.stopped ? 'AI access is stopped.' : 'No session is active.') : 'Session status is unavailable.'}</p>}
      </div>
    </section>
    {security.isError && <div role="alert"><p>Could not load Life connections.</p><Button onClick={() => void security.refetch()}>Retry</Button></div>}
    <section className="life-security-panel" aria-labelledby="life-connections-heading">
      <h2 id="life-connections-heading">Connections</h2>
      {snapshot && (snapshot.connections.length ? <ul className="life-security-connections">
        {snapshot.connections.map(client => <li key={client.id}>
          <div><strong>{client.label}</strong><span className="life-security-state">{client.state}</span>
            <small>{client.scopes.map(scope => scopeLabels[scope] ?? scope).join(' · ') || 'No active permissions'}</small>
            {client.lastUse && <small>Last used <time dateTime={client.lastUse}>{new Date(client.lastUse).toLocaleString()}</time></small>}
          </div>
          {client.state !== 'revoked' && <div className="life-security-actions">
            <Button aria-label={(client.state === 'active' ? 'Suspend ' : 'Resume ') + client.label}
              onClick={() => openConfirm({client, action: client.state === 'active' ? 'suspend' : 'resume'})}>
              {client.state === 'active' ? 'Suspend' : 'Resume'}</Button>
            <Button aria-label={'Revoke ' + client.label} onClick={() => openConfirm({client, action: 'revoke'})}>Revoke</Button>
          </div>}
        </li>)}
      </ul> : <p>No AI connections.</p>)}
      <Link to="/settings?section=integrations">Manage integrations</Link>
    </section>
    <nav className="life-security-panel" aria-labelledby="life-rules-heading">
      <h2 id="life-rules-heading">Rules</h2>
      <ul>
        {[['browser-safety', 'Browser safety'], ['rules', 'Site rules'], ['blocked', 'Blocked for AI'], ['audit', 'What it saw']].map(([target, label]) =>
          <li key={target}><Link className="life-security-link" to={securityHref + '&view=' + target}>{label}<ChevronRight aria-hidden="true"/></Link></li>)}
      </ul>
    </nav>
    <section className="life-security-panel" aria-labelledby="life-phone-heading">
      <h2 id="life-phone-heading">This phone</h2>
      <p>{port.android ? <Smartphone aria-hidden="true"/> : <Monitor aria-hidden="true"/>}
        {port.android ? ' Rules approvals use your Android screen lock.' : ' Open the Android app to approve a looser rule.'}</p>
      {snapshot && (snapshot.phones.length ? <ul>{snapshot.phones.map(phone => <li key={phone.id}>
        {phone.label} <span className="life-security-state">{phone.revokedAt ? 'Revoked' :
          phone.reachable ? 'Reachable' : 'No recent activity'}</span>
        {!phone.revokedAt && snapshot.sessions.some(session => session.deviceId === phone.id) &&
          <span className="life-security-state">In session</span>}
      </li>)}</ul> : <p>No Android phone is registered.</p>)}
    </section>
    <Button variant="danger" className="life-security-stop" disabled={demo || !port.canConfirm} onClick={() => openConfirm('stop')}>Stop all AI access</Button>
    {!port.canConfirm && <p>Update the app to stop access.</p>}
    {message && <p role="status">{message}</p>}
    {confirm && <Sheet open title={title} onClose={() => openConfirm(null)}>
      <form className="life-security-confirm" onSubmit={event => void perform(event)}>
        <p>{confirm === 'stop' ? 'End running sessions and revoke all Life permissions.' : confirm.client.label}</p>
        {confirm === 'stop' && needsWebPin() && <Field label="App lock PIN" type="password" inputMode="numeric"
          autoComplete="off" value={pin} onChange={event => setPin(event.target.value)} required/>}
        {lockError && <p role="alert">{lockError}</p>}
        {action.isError && <p role="alert">Could not change AI access. Try again.</p>}
        <div className="life-security-actions">
          <Button type="button" onClick={() => openConfirm(null)}>Cancel</Button>
          <Button type="submit" variant={confirm === 'stop' ? 'danger' : 'primary'} loading={action.isPending}>
            {confirm === 'stop' ? 'Confirm Stop' : title}</Button>
        </div>
      </form>
    </Sheet>}
  </div>;
}
