import {Suspense, useRef, useState, type FormEvent} from 'react';
import {useQuery, useQueryClient} from '@tanstack/react-query';
import {ClipboardList, Globe, KeyRound, Link2, LockKeyhole, Monitor, ShieldCheck, Smartphone, WalletCards} from 'lucide-react';
import {Link} from 'react-router';
import {retryNamed} from '../../app/lazyModule';
import {authGeneration} from '../../data/authBoundary';
import {getMode} from '../../data/mode';
import {isFlagOn} from '../../flags';
import {Banner, Skeleton} from '../../ui/v8/Feedback';
import {ListRow} from '../../ui/v8/ListRow';
import {Sheet} from '../../ui/v8/Sheet';
import {useSnackbar} from '../../ui/v8/Snackbar';
import {hasMoneyWebPin, unlockMoneyWeb} from '../money/appLock';
import {TutorConnector} from '../settings/v8/TutorConnector';
import {BrowserSafety} from './BrowserSafety';
import {ConnectionGrants} from './ConnectionGrants';
import {Passkeys} from './Passkeys';
import {SecurityLink} from './SecurityLink';
import {TutorGrants} from './TutorGrants';
import {WhatItSaw} from './WhatItSaw';
import {useConnectionRevocation} from './connectionRevocation';
import {securityRpc, type SecuritySnapshot} from './data';
import type {securityPlatform} from './platform';
import {currentSecurityOwner, useLifeGrants, useSecurityOverview} from './queries';
import {securityHref, securityView} from './routes';
import {SiteAccess} from './rules/SiteAccess';
import {SiteRules} from './rules/SiteRules';
import {revokeAllScopedTutorGrants, scopedTutorGrantsQuery} from './tutorGrants';
import './security-v8.css';

const LifeIntegrationGrants = retryNamed(() => import('../settings/v7/LifeIntegrations'), module => module.LifeIntegrationGrants);

type Props = {view: string | null; generation: number; port: ReturnType<typeof securityPlatform>};

function RevokeAll({generation, demo, port, life, stopped}: Omit<Props, 'view'> & {demo: boolean; life: boolean; stopped: boolean}) {
  const cache = useQueryClient();
  const {show} = useSnackbar();
  const tutorOptions = scopedTutorGrantsQuery(generation, demo);
  const tutor = useQuery(tutorOptions);
  const [open, setOpen] = useState(false);
  const [pin, setPin] = useState('');
  const [error, setError] = useState('');
  const [pending, setPending] = useState(false);
  const busy = useRef(false);
  const needsPin = () => life && !demo && !port.android && hasMoneyWebPin();
  const label = life ? 'Revoke all Life and Tutor grants' : 'Revoke all Tutor grants';
  const disabled = demo || (life && !port.canConfirm) || ((!life || stopped) && !tutor.isError && tutor.data?.length === 0);

  function close() {
    if (busy.current) return;
    setPin('');
    setError('');
    setOpen(false);
  }

  async function stop() {
    if (demo || busy.current) return;
    busy.current = true;
    setPending(true);
    setError('');
    try {
      currentSecurityOwner(generation);
      const allowed = !life || (needsPin() ? await unlockMoneyWeb(pin) : await port.confirm());
      setPin('');
      currentSecurityOwner(generation);
      if (!allowed) {
        setError(port.canConfirm ? 'Unlock the app to revoke access.' : 'Update the app to revoke access.');
        return;
      }
      const [lifeResult, tutorResult] = await Promise.allSettled([
        life ? securityRpc('life_security_stop', {}) : Promise.resolve(null),
        revokeAllScopedTutorGrants(generation),
      ]);
      currentSecurityOwner(generation);
      const refreshLife = ['life-security', 'life-security-grants', 'life-security-audit'].map(key =>
        cache.invalidateQueries({queryKey: [key, generation]}));
      void Promise.all([...refreshLife, cache.invalidateQueries({queryKey: tutorOptions.queryKey})]);
      const remaining = tutorResult.status === 'fulfilled' ? tutorResult.value : null;
      const lifeConfirmed = lifeResult.status === 'fulfilled';
      if (lifeConfirmed && remaining === 0) {
        setOpen(false);
        show({message: life ? 'Life and Tutor grants revoked' : 'Tutor grants revoked'});
        return;
      }
      const lifeStatus = !life ? '' : lifeConfirmed ? 'Life chat grants revoked. ' : 'Could not confirm revocation of Life chat grants. ';
      const tutorStatus = remaining === null ? 'Could not verify the remaining Tutor grants.' : remaining === 0 ? 'Tutor grants revoked.' :
        remaining === 1 ? '1 Tutor grant remains.' : `${remaining} Tutor grants remain.`;
      setError(`${lifeStatus}${tutorStatus} Check current access and retry.`);
    } catch {
      if (generation === authGeneration()) setError('Could not revoke all access. Try again.');
    } finally {
      setPending(false);
      busy.current = false;
    }
  }

  function submit(event: FormEvent) {
    event.preventDefault();
    void stop();
  }

  return <div className="v8-security-row">
    <button type="button" className="v8-control v8-action-button v8-security-danger" data-setting-id="revoke-all" disabled={disabled}
      onClick={() => setOpen(true)}>{label}</button>
    {life && !port.canConfirm && <p>Update the app to revoke Life grants.</p>}
    {open && <Sheet open title={`${label}?`} onClose={close} cancelLabel={error ? 'Close' : 'Cancel'}
      primary={{label: pending ? 'Revoking…' : label, disabled: pending, onClick: () => void stop()}}>
      <form className="v8-security-panel" onSubmit={submit}>
        <p>{life ? 'This ends running Life sessions and revokes Life chat permissions and active checkpoint and exam Tutor grants.' :
          'This revokes active checkpoint and exam Tutor grants.'} Restoring access requires a new authorization.</p>
        <p>Manage the private MCP connector address, Money chat grants, site access, and data integrations through their own controls.</p>
        {needsPin() && <label>App lock PIN
          <input className="v8-security-input" type="password" inputMode="numeric" autoComplete="off" value={pin}
            onChange={event => setPin(event.currentTarget.value)} required/>
        </label>}
        {error && <p role="alert">{error}</p>}
      </form>
    </Sheet>}
  </div>;
}

function Sessions({snapshot, pending}: {snapshot?: SecuritySnapshot; pending: boolean}) {
  return <section className="v8-security-card" aria-label="Live sessions" data-setting-id="live-sessions">
    <h2>Live sessions</h2>
    {pending && <Skeleton rows={1} label="Checking for live sessions…"/>}
    {snapshot && (snapshot.sessions.length ? <ul className="v8-security-records">{snapshot.sessions.map(session => <li key={session.id}>
      <ListRow title={session.mode === 'drive' ? 'Drive' : session.mode === 'watch' ? 'Watch' : 'Lookup'} leading={<Monitor/>}
        subtitle={<><bdi>{session.device}</bdi> · Ends <time dateTime={session.expiresAt}>{new Date(session.expiresAt).toLocaleTimeString(undefined, {timeStyle: 'short'})}</time></>}/>
    </li>)}</ul> : <p>{snapshot.stopped ? 'Life chat access is stopped.' : 'No session is active.'}</p>)}
  </section>;
}

function Devices({overview, android}: {overview: ReturnType<typeof useSecurityOverview>; android: boolean}) {
  const snapshot = overview.data;
  return <section className="v8-security-card" aria-label="Devices" data-setting-id="devices">
    <h2>Registered phones</h2>
    {overview.isPending && <Skeleton label="Loading phones…"/>}
    {overview.isError && <Banner kind="error" title="Could not load phones" onRetry={() => void overview.refetch()}/>}
    {snapshot?.phones.length === 0 && <p>No Android phone is registered.</p>}
    {!!snapshot?.phones.length && <ul className="v8-security-records">{snapshot.phones.map(phone => <li key={phone.id} data-setting-id={`security-device-${phone.id}`}>
      <ListRow title={<bdi>{phone.label}</bdi>} leading={<Smartphone/>}
        subtitle={phone.revokedAt ? 'Revoked' : snapshot.sessions.some(session => session.deviceId === phone.id) ? 'In session' :
          phone.reachable ? 'Reachable' : 'No recent activity'}/>
    </li>)}</ul>}
    <p>{android ? 'Site approvals use your Android screen lock.' : 'Use the Android app and its lock to approve broader site access.'}</p>
  </section>;
}

function Blocked() {
  return <section className="v8-security-card" aria-label="Blocked for AI" data-setting-id="blocked-for-ai">
    <ListRow title="Sensitive fields" leading={<LockKeyhole/>} subtitle="Claude never sees or types passwords, codes, PINs or card details."/>
    <ListRow title="Payments" leading={<LockKeyhole/>} subtitle="You start and complete payments in your UPI app."/>
  </section>;
}

const lifeUnavailable = <p>Life access is off on this device.</p>;

export function SecurityV8({view, generation, port}: Props) {
  const demo = getMode() === 'demo';
  const life = isFlagOn('life');
  const overview = useSecurityOverview(generation, demo, life);
  const permissions = useLifeGrants(generation, demo, life && (!view || view === 'connections'));
  const revocation = useConnectionRevocation(generation, life && !demo);
  const siteProps = {demo, generation, back: securityHref};
  const moneyChat = isFlagOn('money') && isFlagOn('moneyChat');

  if (life && view === 'rules') return <SiteRules {...siteProps}/>;
  if (life && view === 'browser-safety') return <BrowserSafety {...siteProps}/>;

  const grants = life ? <ConnectionGrants overview={overview} permissions={permissions} revocation={revocation} demo={demo}/> : lifeUnavailable;
  const revokeAll = <RevokeAll generation={generation} port={port} demo={demo} life={life} stopped={!!overview.data?.stopped}/>;
  const tutorGrants = <TutorGrants generation={generation} demo={demo}/>;
  const moneyGrants = moneyChat && <div className="v8-security-links">
    <SecurityLink to="/money/connections" title="Money chat grants" icon={<WalletCards/>} settingId="money-chat-grants"
      status="Review Money scopes and expiry or disconnect a chat in Money"/>
  </div>;

  return <div className="v7-settings-body v8-security">
    {view === 'connections' ? <>
      {grants}
      {revokeAll}
      {tutorGrants}
      <TutorConnector/>
      {life && <Suspense fallback={<Skeleton label="Loading data integrations…"/>}><LifeIntegrationGrants/></Suspense>}
      {moneyGrants}
    </> : view === 'passkeys' ? <Passkeys generation={generation} demo={demo}/>
      : view === 'devices' ? life ? <Devices overview={overview} android={port.android}/> : lifeUnavailable
      : view === 'sites' ? life ? <SiteAccess generation={generation} demo={demo}/> : lifeUnavailable
      : view === 'audit' ? life ? <WhatItSaw connections={overview.data?.connections ?? []} generation={generation} demo={demo}/> : lifeUnavailable
      : view === 'blocked' ? <Blocked/>
      : view === 'rules' || view === 'browser-safety' ? lifeUnavailable : <>
        {grants}
        {revokeAll}
        {tutorGrants}
        {moneyGrants}
        {life && <Sessions snapshot={overview.data} pending={overview.isPending}/>}
        <section className="v8-security-panel" aria-label="Security controls">
          <h2>Access controls</h2>
          <div className="v8-security-links">
            <SecurityLink to={securityView('connections')} title="Connections" icon={<Link2/>} status="Chat permissions, tutor and integrations"/>
            {life && <>
              <SecurityLink to={securityView('sites')} title="Sites Claude may use" icon={<Globe/>} status="See or revoke site permissions"/>
              <SecurityLink to={securityView('devices')} title="Devices" icon={<Smartphone/>} status="Registered Android phones"/>
              <SecurityLink to={securityView('rules')} title="Site rules" icon={<ShieldCheck/>} status="Saved and session rules"/>
              <SecurityLink to={securityView('browser-safety')} title="Browser safety" icon={<LockKeyhole/>} status="Screen lock and sensitive actions"/>
              <SecurityLink to={securityView('audit')} title="Audit log" icon={<ClipboardList/>} status="What Claude saw and did"/>
            </>}
            <SecurityLink to={securityView('passkeys')} title="Passkeys" icon={<KeyRound/>} status="Protection on this device"/>
            <SecurityLink to={securityView('blocked')} title="Blocked for AI" icon={<LockKeyhole/>} status="Sensitive fields and payments"/>
          </div>
        </section>
        {!life && <Link to="/settings?section=advanced">Open Beta settings</Link>}
      </>}
  </div>;
}
