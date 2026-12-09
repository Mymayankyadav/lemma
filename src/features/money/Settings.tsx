import { Clock3, Download, Link2, Shield } from 'lucide-react';
import { useEffect, useState, type FormEvent } from 'react';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { authGeneration, authOwner } from '../../data/authBoundary';
import { getDemoProfile, getMode } from '../../data/mode';
import { getMoneyApi } from '../../data/money';
import { encryptMoneyBackup } from '../../data/money/backup';
import type { MoneySettings, MoneySnapshot } from '../../data/money/contract';
import { makeMoneyCommand } from '../../data/money/value';
import { isFlagOn } from '../../flags';
import type { NativeMoneyIntakeSource } from '../../platform/bridge';
import { backfillMoneyIntake, reconcileMoneyIntake, setMoneyIntake, unlockMoney } from '../../platform/money';
import { isNative } from '../../platform/native';
import { Button, Sheet, Switch } from '../../ui/v7/components';
import { MoneyField as Field } from './MoneyField';
import { useOnline } from '../../ui/v7/savedCopy';
import { Amount, Grade, MoneyError, MoneyLink, MoneyRow, MoneySection, PrivateText, ShowAmounts, useMoneyPrivacy } from './components';
import { hasIncompleteIntakeCoverage, IntakeCoverageMessage, useDeviceIntakeStatus } from './DeviceIntakeCoverage';
import { hasMoneyWebPin, moneyDeviceLock, setMoneyDeviceLock, setMoneyWebPin } from './appLock';
import { amountCheckName, amountPasskeySupport, confirmAmountPasskey, hasAmountPasskey, probeAmountPasskey, removeAmountPasskey, setUpAmountPasskey } from './amountReveal';
import { useMoneyAction } from './actions';
import { formText, SelectField } from './forms';
import { moneyDate, parseRupees } from './format';
import { PreferenceOrder } from './PreferenceOrder';
import { ShoppingSitesSettings } from './PriceCheck';

function DeviceIntake() {
  const read = useDeviceIntakeStatus(true), status = read.data;
  const [busy, setBusy] = useState(false), [error, setError] = useState('');
  const [guide, setGuide] = useState<NativeMoneyIntakeSource | null>(null);
  const [confirmReconciliation, setConfirmReconciliation] = useState<string | null>(null);
  const [locked, setLocked] = useState(moneyDeviceLock);
  function refresh() { void read.refetch(); }
  async function set(source: NativeMoneyIntakeSource, enabled: boolean) {
    if (!status || busy) return;
    setBusy(true); setError('');
    try {
      await setMoneyIntake(source, enabled);
      setGuide(null); refresh();
    } catch { setError('Android could not update this permission. Check the device settings and try again.'); refresh(); }
    finally { setBusy(false); }
  }
  async function updateLock(enabled: boolean) {
    setBusy(true); setError('');
    try { await setMoneyDeviceLock(enabled, unlockMoney); setLocked(enabled); }
    catch { setError('Confirm using your Android screen lock to change this setting.'); }
    finally { setBusy(false); }
  }
  async function backfill() {
    setBusy(true); setError('');
    try { await backfillMoneyIntake(90); refresh(); }
    catch { setError('The last 90 days of alerts could not be read. Check your SMS permission.'); refresh(); }
    finally { setBusy(false); }
  }
  async function reconcile() {
    if (!confirmReconciliation || busy) return;
    setBusy(true); setError('');
    try { await reconcileMoneyIntake(confirmReconciliation); }
    catch { setError('Android could not record reconciliation. Review the current alert coverage and try again.'); }
    finally { setConfirmReconciliation(null); refresh(); setBusy(false); }
  }
  return <MoneySection title="Android"><div className="v7-card money-stack">
    <Switch label="App lock" checked={locked} disabled={busy} onChange={value => void updateLock(value)} info="Use your Android screen lock to open Money after it has been in the background."/>
    {status && <><Switch label="Bank SMS alerts" checked={status.smsEnabled} disabled={busy} onChange={value => { if (value) setGuide('sms'); else void set('sms', false); }}/>
      <Switch label="Payment notifications" checked={status.notificationsEnabled} disabled={busy} onChange={value => { if (value) setGuide('notification'); else void set('notification', false); }}/>
      {status.notificationsEnabled && !status.notificationAccess && <p className="money-meta">Notification access is awaiting permission in Android settings.</p>}
      {status.pending != null && status.pending > 0 && <p className="money-meta">{status.pending} device alerts waiting to sync.</p>}
      {hasIncompleteIntakeCoverage(status) && <IntakeCoverageMessage status={status}/>}
      {status.reconciliationId && <Button disabled={busy} onClick={() => setConfirmReconciliation(status.reconciliationId)}>Record statement reconciliation</Button>}
      {status.smsEnabled && status.smsPermission === 'granted' && <Button disabled={busy} onClick={() => void backfill()}>Read the last 90 days of alerts</Button>}</>}
    {error && <MoneyError>{error}</MoneyError>}
    {read.isError && <MoneyError retry={refresh}>Android alert coverage could not be checked.</MoneyError>}
  </div>{guide && <Sheet open title={guide === 'sms' ? 'Read bank SMS alerts?' : 'Read payment notifications?'} onClose={() => { if (!busy) setGuide(null); }} className="money-sheet">
    <div className="money-stack"><p>Lemma checks supported bank or payment alerts on this device. It sends structured amount, time and account hints for review.</p>
      <p className="money-meta">Android may ask you to grant access in Settings. You can turn this off here at any time.</p>
      <Button variant="primary" loading={busy} onClick={() => void set(guide, true)}>Continue to permission</Button></div>
  </Sheet>}
  {confirmReconciliation && <Sheet open title="Have you checked the affected statements?" onClose={() => { if (!busy) setConfirmReconciliation(null); }} className="money-sheet">
    <div className="money-stack"><p>Compare the affected period with your bank or card statements and account for any missing entries before confirming.</p>
      {status?.storageError && <p>If the device still can’t read its encrypted alert queue, confirming clears that local copy so future alerts can be saved.</p>}
      <Button variant="primary" loading={busy} onClick={() => void reconcile()}>I reconciled my statements</Button></div>
  </Sheet>}</MoneySection>;
}

function PreferenceLearning({ mode, online }: { mode: MoneySnapshot['mode']; online: boolean }) {
  const queryClient = useQueryClient();
  const profile = getDemoProfile();
  const owner = mode === 'live' ? authOwner() : `demo:${profile}`;
  const key = ['money', owner, 'preferences'];
  const read = useQuery({ queryKey: key, queryFn: () => getMoneyApi().preferences(), enabled: online, retry: false });
  const preferences = read.data;
  const [busy, setBusy] = useState(false), [error, setError] = useState('');
  const [confirm, setConfirm] = useState(false);
  async function update(enabled: boolean) {
    if (!online || busy || !read.data) return;
    const generation = authGeneration();
    const current = () => generation === authGeneration() && getMode() === mode && (mode !== 'demo' || getDemoProfile() === profile);
    setBusy(true); setError('');
    try {
      const result = await getMoneyApi().preferences(enabled);
      if (current()) { queryClient.setQueryData(key, result); setConfirm(false); await queryClient.invalidateQueries({ queryKey: ['money'] }); }
    } catch { if (current()) setError('Could not update preference learning. Try again.'); }
    finally { if (current()) setBusy(false); }
  }
  async function updateOrder(kind: 'meal' | 'transport', order: number[]) {
    if (!online || busy || !read.data) return;
    const generation = authGeneration();
    const current = () => generation === authGeneration() && getMode() === mode && (mode !== 'demo' || getDemoProfile() === profile);
    setBusy(true); setError('');
    try {
      const result = await getMoneyApi().setPreferenceOrder(kind, order);
      if (current()) {
        queryClient.setQueryData(key, result);
        await queryClient.invalidateQueries({ queryKey: ['money'] });
      }
    } catch { if (current()) setError('Could not save your priorities. Try again.'); }
    finally { if (current()) setBusy(false); }
  }
  return <MoneySection title="Preference learning"><div className="v7-card money-stack">
    <Switch label="Learn from my meal and transport choices" checked={read.data?.enabled === true} disabled={!online || !read.data || busy}
      onChange={enabled => { if (enabled) setConfirm(true); else void update(false); }}/>
    <p className="money-meta">The estimate reflects trade-offs you accepted between price and time. Your reserve and hard money rules still apply.</p>
    {!online ? <p className="money-meta">Connect to manage learning.</p> : read.isError &&
      <MoneyError retry={() => void read.refetch()}>Learning settings could not be loaded.</MoneyError>}
    {preferences && <details className="money-proof-details"><summary>Set initial decision priorities</summary>
      <div className="money-stack"><p className="money-meta">These are preferences you state explicitly. Learning from future choices is optional. Your reserve, deadline and other hard rules always apply.</p>
        {(['meal', 'transport'] as const).map(kind => {
          const saved = preferences.statedOrder?.[kind] ?? [];
          return <PreferenceOrder key={`${owner}:${kind}:${saved.join(',')}`} kind={kind} saved={saved} disabled={!online} busy={busy} onSave={updateOrder}/>;
        })}
      </div>
    </details>}
    {preferences?.enabled && (['meal', 'transport'] as const).map((kind) => {
      const state = preferences[kind];
      return <MoneyRow key={kind} title={kind === 'meal' ? 'Meals' : 'Transport'}
        meta={`${state.observations} opted-in ${state.observations === 1 ? 'choice' : 'choices'}`}
        trailing={state.revealedMinorPerMinute == null ? <span className="money-meta">Learning</span> :
          <span><Amount minor={state.revealedMinorPerMinute} detail/> / min</span>}/>;
    })}
    {read.data?.enabled && <ShowAmounts>Show learned amounts</ShowAmounts>}
    {error && <MoneyError>{error}</MoneyError>}
  </div>{confirm && <Sheet open title="Learn from these choices?" onClose={() => { if (!busy) setConfirm(false); }} className="money-sheet">
    <div className="money-stack"><p>Lemma can use your future meal and transport decisions to estimate what saved time is worth to you.</p>
      <p className="money-meta">You can turn learning off here.</p>
      {error && <MoneyError>{error}</MoneyError>}
      <Button variant="primary" loading={busy} onClick={() => void update(true)}>Turn on learning</Button>
    </div>
  </Sheet>}</MoneySection>;
}

/** N302 (Owner): the passkey (or, in the Android app, the screen lock) that Show amounts asks for. */
function AmountPasskey() {
  const [supported, setSupported] = useState(amountPasskeySupport);
  const [saved, setSaved] = useState(hasAmountPasskey);
  const [busy, setBusy] = useState(false), [error, setError] = useState('');
  useEffect(() => {
    let live = true;
    void probeAmountPasskey().then(value => { if (live) setSupported(value); });
    return () => { live = false; };
  }, []);
  if (!supported && !saved) return null;
  const name = amountCheckName();
  async function change(enabled: boolean) {
    if (busy) return;
    setBusy(true); setError('');
    try {
      // Turning the check off needs the check itself, so it cannot be removed just to see amounts.
      if (enabled ? await setUpAmountPasskey() : await confirmAmountPasskey()) {
        if (!enabled) removeAmountPasskey();
        setSaved(enabled);
      } else setError(`The ${name} was not confirmed.`);
    } catch (failure) {
      setError(failure instanceof DOMException && failure.name === 'NotAllowedError' ? `The ${name} check was cancelled.` : `This device could not use a ${name}.`);
    } finally { setBusy(false); }
  }
  return <>
    <Switch label={name === 'passkey' ? 'Passkey to show amounts' : 'Screen lock to show amounts'} checked={saved} disabled={busy}
      onChange={value => void change(value)} info="Once confirmed, amounts stay shown on every Money screen until you leave the app."/>
    {error && <MoneyError>{error}</MoneyError>}
  </>;
}

function WebLock() {
  const [enabled, setEnabled] = useState(hasMoneyWebPin);
  const [mode, setMode] = useState<'set' | 'remove' | null>(null);
  const [busy, setBusy] = useState(false), [error, setError] = useState('');
  async function save(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (busy || !mode) return;
    const form = event.currentTarget, fields = new FormData(form);
    const pin = mode === 'remove' ? null : formText(fields, 'pin');
    if (pin !== null && (!/^\d{6,12}$/.test(pin) || pin !== formText(fields, 'confirm'))) { setError('Use 6 to 12 digits and enter the same PIN twice.'); return; }
    const previous = formText(fields, 'previous');
    setBusy(true); setError('');
    form.reset();
    try {
      if (!await setMoneyWebPin(pin, previous)) { setError('Check your current PIN. If there were several attempts, wait before trying again.'); return; }
      setEnabled(pin !== null); setMode(null);
    } catch { setError('This browser could not change the Money PIN.'); }
    finally { setBusy(false); }
  }
  return <MoneySection title="Browser app lock"><div className="v7-card money-stack">
    <p className="money-meta">{enabled ? 'Money asks for your PIN when you return after two minutes away.' : 'Set a Money PIN for this browser.'}</p>
    <div className="money-actions"><Button onClick={() => { setError(''); setMode('set'); }}>{enabled ? 'Change PIN' : 'Set PIN'}</Button>
      {enabled && <Button variant="ghost" onClick={() => { setError(''); setMode('remove'); }}>Remove PIN</Button>}</div>
  </div>{mode && <Sheet open title={mode === 'remove' ? 'Remove Money PIN?' : enabled ? 'Change Money PIN' : 'Set Money PIN'}
    onClose={() => { if (!busy) setMode(null); }} className="money-sheet">
    <form className="money-form" onSubmit={save}>
      {enabled && <Field name="previous" label="Current PIN" type="password" inputMode="numeric" autoComplete="current-password" minLength={6} maxLength={12} required/>}
      {mode === 'set' && <><Field name="pin" label="New PIN" type="password" inputMode="numeric" autoComplete="new-password" minLength={6} maxLength={12} required/>
        <Field name="confirm" label="Confirm PIN" type="password" inputMode="numeric" autoComplete="new-password" minLength={6} maxLength={12} required/></>}
      {error && <MoneyError>{error}</MoneyError>}
      <Button type="submit" variant="primary" loading={busy}>{mode === 'remove' ? 'Remove PIN' : 'Save PIN'}</Button>
    </form>
  </Sheet>}</MoneySection>;
}

export function MoneySettingsPage({ snapshot }: { snapshot: MoneySnapshot }) {
  const settings = snapshot.settings;
  const { hidden } = useMoneyPrivacy();
  const action = useMoneyAction();
  const online = useOnline();
  const [exporting, setExporting] = useState(false), [exportError, setExportError] = useState('');
  const [confirmExport, setConfirmExport] = useState(false);
  const advanced = isFlagOn('moneyAdvanced');
  async function update(patch: Partial<MoneySettings>) {
    return action.doCommand(makeMoneyCommand('money_settings', 'update', patch, undefined, settings.version), { label: 'Money settings saved' });
  }
  async function save(event: FormEvent<HTMLFormElement>) {
    event.preventDefault(); const form = new FormData(event.currentTarget);
    const reserve = formText(form, 'reserve'), reserveMinor = reserve ? parseRupees(reserve) : settings.reserveMinor;
    const certainty = Number(formText(form, 'certainty')) as MoneySettings['certainty'];
    const horizonDays = Number(formText(form, 'horizonDays')), retentionYears = Number(formText(form, 'retentionYears'));
    if (reserveMinor == null || reserveMinor < 0 || ![90, 95, 99].includes(certainty) || !Number.isInteger(horizonDays) || horizonDays < 1 || horizonDays > 400 || !Number.isInteger(retentionYears) || retentionYears < 1 || retentionYears > 10) {
      action.setError('Check the reserve, forecast horizon and evidence retention.'); return;
    }
    await update({ reserveMinor, certainty, horizonDays, retentionYears });
  }
  async function savePaymentCaps(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const form = new FormData(event.currentTarget);
    const single = formText(form, 'handoffCap'), day = formText(form, 'dailyCap');
    const upiHandoffCapMinor = single ? parseRupees(single) : settings.upiHandoffCapMinor ?? 1_000_000;
    const upiDailyCapMinor = day ? parseRupees(day) : settings.upiDailyCapMinor ?? 2_500_000;
    if (upiHandoffCapMinor == null || upiHandoffCapMinor < 1 || upiHandoffCapMinor > 1_000_000 ||
      upiDailyCapMinor == null || upiDailyCapMinor < upiHandoffCapMinor || upiDailyCapMinor > 10_000_000) {
      action.setError('Enter a payment cap up to ₹10,000 and a daily cap between that amount and ₹1,00,000.'); return;
    }
    await update({ upiHandoffCapMinor, upiDailyCapMinor });
  }
  async function download(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (exporting) return;
    const form = event.currentTarget;
    const fields = new FormData(form), password = String(fields.get('password') ?? '');
    if (password.length < 12 || password !== fields.get('confirmation')) { setExportError('Use at least 12 characters and enter the same password twice.'); return; }
    form.reset();
    const generation = authGeneration();
    setExporting(true); setExportError('');
    try {
      const json = await getMoneyApi().exportAll();
      if (generation !== authGeneration()) return;
      const encrypted = await encryptMoneyBackup(json, password);
      if (generation !== authGeneration()) return;
      const href = URL.createObjectURL(new Blob([encrypted], { type: 'application/json' }));
      try { const link = document.createElement('a'); link.href = href; link.download = `lemma-money-${snapshot.asOf.slice(0, 10)}.lemma-money`; link.click(); }
      finally { window.setTimeout(() => URL.revokeObjectURL(href), 1_000); }
      setConfirmExport(false);
    } catch { setExportError('Could not encrypt and download your data. Try again.'); }
    finally { setExporting(false); }
  }
  return <div className="money-stack">
    {action.error && <MoneyError>{action.error}</MoneyError>}
    <div className="money-two-columns">
      <MoneySection title="Safety"><form className="v7-card money-form" onSubmit={save}>
        <div className="money-form-columns"><Field name="reserve" key={`reserve-${hidden}-${settings.reserveMinor}`} label="Protected reserve (₹)" inputMode="decimal" defaultValue={hidden ? '' : String(settings.reserveMinor / 100)}/>
          <SelectField label="Confidence" name="certainty" key={settings.certainty} defaultValue={settings.certainty}><option value={90}>Relaxed 90%</option><option value={95}>Careful 95%</option><option value={99}>Strict 99%</option></SelectField></div>
        {hidden && <ShowAmounts>Show current reserve</ShowAmounts>}
        <div className="money-form-columns"><Field name="horizonDays" key={settings.horizonDays} label="Forecast days" type="number" min={1} max={400} required defaultValue={settings.horizonDays}/>
          <Field name="retentionYears" key={settings.retentionYears} label="Evidence retention (years)" type="number" min={1} max={10} required defaultValue={settings.retentionYears}/></div>
        <Button variant="primary" type="submit" loading={action.busy}>Save settings</Button>
      </form></MoneySection>
      <MoneySection title="Privacy"><div className="v7-card money-stack">
        <Switch label="Blur amounts on open" checked={settings.blurAmounts} onChange={value => void update({ blurAmounts: value })} disabled={action.busy}/>
        <AmountPasskey/>
        <Switch label="Hide Money on Today" checked={settings.hideOnToday} onChange={value => void update({ hideOnToday: value })} disabled={action.busy}/>
        <Switch label="Count expected income" checked={settings.countExpectedIncome} onChange={value => void update({ countExpectedIncome: value })} disabled={action.busy} info="Income expected during your forecast horizon can affect safe to spend."/>
      </div></MoneySection>
    </div>
    <ShoppingSitesSettings mode={snapshot.mode}/>
    <MoneySection title="Engine"><div className="v7-card money-list">
      <MoneyRow title={`Served engine · ${settings.engine === 'advanced' ? 'Advanced' : 'Simple'}`} leading={<Shield/>}
        meta={<PrivateText>{isFlagOn('v8Look') && snapshot.mode === 'demo' ? 'The cash forecast uses simulated spending and salary dates.' :
          snapshot.forecast?.calibration.note ?? 'A cash forecast is awaiting current account balances and commitments.'}</PrivateText>}/>
      {advanced && <Switch label="Use Advanced when calibrated" checked={settings.engine === 'advanced'} disabled={action.busy || (settings.engine !== 'advanced' && snapshot.forecast?.calibration.status !== 'calibrated')}
        onChange={value => void update({ engine: value ? 'advanced' : 'simple' })}/>}
      {isFlagOn('moneyChat') && <MoneyRow title="Chat connections" leading={<Link2/>} to="/money/connections"/>}
    </div></MoneySection>
    {isFlagOn('moneyExecute') && snapshot.mode === 'live' && <MoneySection title="UPI handoff limits">
      <form className="v7-card money-form" onSubmit={savePaymentCaps}><div className="money-form-columns">
        <Field name="handoffCap" key={`single-${hidden}-${settings.upiHandoffCapMinor}`} label="Per payment (₹)" inputMode="decimal"
          defaultValue={hidden ? '' : String((settings.upiHandoffCapMinor ?? 1_000_000) / 100)}/>
        <Field name="dailyCap" key={`daily-${hidden}-${settings.upiDailyCapMinor}`} label="Per day (₹)" inputMode="decimal"
          defaultValue={hidden ? '' : String((settings.upiDailyCapMinor ?? 2_500_000) / 100)}/>
      </div>{hidden && <ShowAmounts>Show payment limits</ShowAmounts>}
        <Button type="submit" loading={action.busy} disabled={!online}>Save payment limits</Button>
      </form>
    </MoneySection>}
    <MoneySection title="Reminders"><div className="v7-card money-stack">
      <Switch label="Money reminders" checked={settings.remindersEnabled === true} disabled={action.busy || !online}
        onChange={value => void update({ remindersEnabled: value })}
        info="Use your Lemma notification settings for upcoming bills, reserve alerts, wishlist checks and statement reminders."/>
      {settings.remindersEnabled && <div className="money-form"><SelectField name="reviewDay" label="Monthly review" value={settings.reviewDay ?? ''} disabled={action.busy || !online}
        onChange={event => void update({ reviewDay: event.target.value ? Number(event.target.value) : null })}>
        <option value="">No monthly reminder</option>
        {Array.from({ length: 31 }, (_, index) => index + 1).map(day => <option key={day} value={day}>Day {day} of each month</option>)}
      </SelectField></div>}
      {!online && <p className="money-meta">Connect to change reminders.</p>}
    </div></MoneySection>
    <PreferenceLearning key={snapshot.mode === 'demo' ? `demo:${getDemoProfile()}` : authOwner()} mode={snapshot.mode} online={online}/>
    {snapshot.mode === 'live' && (isNative() ? <DeviceIntake/> : <WebLock/>)}
    <MoneySection title="Data health"><div className="v7-card money-list">
      {snapshot.accounts.filter(account => !account.archived).map(account => <MoneyRow key={account.id} leading={<Clock3/>} title={<PrivateText>{account.label}</PrivateText>}
        meta={`As of ${moneyDate(account.asOf)}`} to={`/money/accounts/${account.id}`} trailing={<Grade grade={account.grade} asOf={account.asOf}/>}/>)}
      {!snapshot.accounts.length && <MoneyRow title="No sources connected"/>}
      <MoneyRow title="Money data export" meta={online ? 'Download a password-protected backup' : 'Connect to export your money data'} leading={<Download/>} onClick={online ? () => { setExportError(''); setConfirmExport(true); } : undefined}/>
    </div></MoneySection>
    {confirmExport && <Sheet open title="Export Money data?" onClose={() => { if (!exporting) setConfirmExport(false); }} className="money-sheet">
      <form className="money-form" onSubmit={download}><p>Keep the password with your backup. You’ll need it to open your financial records.</p>
        <Field label="Backup password" name="password" type="password" autoComplete="new-password" minLength={12} maxLength={120} required autoFocus/>
        <Field label="Confirm backup password" name="confirmation" type="password" autoComplete="new-password" minLength={12} maxLength={120} required/>
        {exportError && <MoneyError>{exportError}</MoneyError>}
        <Button variant="primary" type="submit" loading={exporting}>Download export</Button>
      </form>
    </Sheet>}
    <MoneyLink to="/money/accounts">Manage accounts</MoneyLink>
  </div>;
}
