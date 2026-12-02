import { Shield, Smartphone } from 'lucide-react';
import { useEffect, useRef, useState, type FormEvent } from 'react';
import { authGeneration, onAccountChange } from '../../data/authBoundary';
import type { MoneyReceipt, MoneySnapshot, ProofCard } from '../../data/money/contract';
import { moneySessionKey } from '../../data/money/session';
import { makeMoneyCommand } from '../../data/money/value';
import { openMoneyUpi, unlockMoney } from '../../platform/money';
import { isNative } from '../../platform/native';
import { Button, Field } from '../../ui/v7/components';
import { useOnline } from '../../ui/v7/savedCopy';
import { Amount, MoneyEmpty, MoneyError, MoneyLink, MoneyLoading, MoneyRow, MoneySection, PrivateText, ShowAmounts, useMoneyPrivacy } from './components';
import { useMoneyAction } from './actions';
import { formText, SelectField } from './forms';
import { handoffId, handoffUnlockMs, RecordedHandoff, UnknownHandoff, useHandoffSession, useHandoffStatus } from './handoffStatus';

const upiAddress = /^[a-z0-9][a-z0-9._-]{0,127}@[a-z][a-z0-9.-]{1,63}$/i;
const capMinor = 1_000_000;

type QrDetector = new (options: { formats: ['qr_code'] }) => {
  detect(source: ImageBitmap): Promise<{ rawValue: string }[]>;
};
function readUpiPayee(value: string) {
  const url = new URL(value.trim());
  const label = url.searchParams.get('pn')?.trim(), vpa = url.searchParams.get('pa')?.trim().toLowerCase();
  if (url.protocol !== 'upi:' || url.hostname !== 'pay' || url.pathname || url.username || url.password || url.hash ||
    url.searchParams.getAll('pa').length !== 1 || url.searchParams.getAll('pn').length !== 1 ||
    !label || label.length > 120 || !vpa || !upiAddress.test(vpa)) throw new Error('Invalid UPI QR');
  return { label, vpa };
}

function handoffUri(receipt: MoneyReceipt, proof: ProofCard) {
  const result = receipt.result;
  if (result?.channel !== 'upi_intent' || typeof result.vpa !== 'string' || !upiAddress.test(result.vpa) ||
      typeof result.payeeLabel !== 'string' || typeof result.reference !== 'string' || !/^[\w-]{1,128}$/.test(result.reference) ||
      typeof result.amountMinor !== 'number' || !Number.isSafeInteger(result.amountMinor) || result.amountMinor !== proof.amountMinor || result.amountMinor <= 0 || result.amountMinor > capMinor) return null;
  const args = new URLSearchParams({ pa: result.vpa, pn: result.payeeLabel,
    am: (result.amountMinor / 100).toFixed(2), cu: 'INR', tr: result.reference });
  if (typeof result.noteText === 'string' && result.noteText) args.set('tn', result.noteText.slice(0, 80));
  return `upi://pay?${args.toString()}`;
}

export function Payees({ snapshot }: { snapshot: MoneySnapshot }) {
  const action = useMoneyAction(), online = useOnline();
  const [scanning, setScanning] = useState(false);
  const [scanned, setScanned] = useState<{ label: string; vpa: string } | null>(null);
  const [label, setLabel] = useState(''), [address, setAddress] = useState('');
  const detector = (globalThis as typeof globalThis & { BarcodeDetector?: QrDetector }).BarcodeDetector;
  async function scan(file?: File) {
    if (!file || !detector || scanning) return;
    const generation = authGeneration();
    setScanning(true); action.setError(null);
    try {
      if (file.size > 10 * 1024 * 1024 || !file.type.startsWith('image/')) throw new Error('Use a QR image');
      const bitmap = await createImageBitmap(file);
      try {
        const codes = await new detector({ formats: ['qr_code'] }).detect(bitmap);
        if (codes.length !== 1) throw new Error('Scan a single UPI QR');
        const payee = readUpiPayee(codes[0].rawValue);
        if (generation === authGeneration()) { setScanned(payee); setLabel(payee.label); setAddress(payee.vpa); }
      } finally { bitmap.close(); }
    } catch { if (generation === authGeneration()) action.setError('Use a clear image with one valid UPI QR code.'); }
    finally { setScanning(false); }
  }
  useEffect(() => onAccountChange(() => { setScanned(null); setLabel(''); setAddress(''); }), []);
  async function save(event: FormEvent<HTMLFormElement>) {
    event.preventDefault(); const form = event.currentTarget, fields = new FormData(form);
    const name = formText(fields, 'label'), vpa = formText(fields, 'vpa').toLowerCase();
    if (!name || !upiAddress.test(vpa)) { action.setError('Enter a payee name and a valid UPI address.'); return; }
    const result = await action.doCommand(makeMoneyCommand('money_payees', 'create', { label: name, vpa, source: scanned?.vpa === vpa ? 'scanned_qr' : 'saved' }), { label: 'Payee saved' });
    if (result) { form.reset(); setScanned(null); setLabel(''); setAddress(''); }
  }
  if (!isNative() || snapshot.mode !== 'live') return <MoneyEmpty title="Payees are available in the signed-in Android app"/>;
  return <div className="money-stack">
    {!!snapshot.payees?.length && <MoneySection title="Saved payees"><div className="v7-card money-list">{snapshot.payees.map(payee => <MoneyRow key={payee.id} leading={<Shield/>} title={<PrivateText>{payee.label}</PrivateText>} meta={payee.source === 'scanned_qr' ? 'Scanned QR' : 'Saved by you'}/>)}</div></MoneySection>}
    <MoneySection title="Add a payee"><form className="v7-card money-form" onSubmit={save}>
      {detector && <Field label="Scan a UPI QR image" type="file" accept="image/*" capture="environment" disabled={scanning || action.busy}
        onChange={event => { const file = event.target.files?.[0]; event.currentTarget.value = ''; void scan(file); }}/>}
      <Field label="Name" name="label" value={label} onChange={event => setLabel(event.target.value)} maxLength={120} required autoFocus/>
      <Field label="UPI address" name="vpa" value={address} onChange={event => setAddress(event.target.value)} maxLength={180} autoComplete="off" spellCheck={false} required/>
      <p className="money-meta">Check the UPI address against a source you trust before saving.</p>
      {action.error && <MoneyError>{action.error}</MoneyError>}<Button type="submit" variant="primary" loading={action.busy || scanning} disabled={!online}>Save payee</Button>
    </form></MoneySection>
  </div>;
}

export function PaymentHandoff(props: { snapshot: MoneySnapshot; id: string }) {
  const sessionKey = useHandoffSession();
  return <BoundPaymentHandoff key={sessionKey} sessionKey={sessionKey} {...props}/>;
}

function BoundPaymentHandoff({ snapshot, id, sessionKey }: { snapshot: MoneySnapshot; id: string; sessionKey: string | null }) {
  const action = useMoneyAction(), online = useOnline(), { hidden } = useMoneyPrivacy();
  const [openedId, setOpenedId] = useState<string | null>(null), [opening, setOpening] = useState(false);
  const [checking, setChecking] = useState(false), [error, setError] = useState('');
  const attempted = useRef(false);
  const mounted = useRef(false);
  useEffect(() => {
    mounted.current = true;
    return () => { mounted.current = false; };
  }, []);
  const proof = snapshot.decisions.find(row => row.code === id || row.id === id);
  const decisionId = proof?.id ?? id;
  const lookup = snapshot.mode === 'live' && handoffId.test(decisionId) ? { decisionId } : null;
  const read = useHandoffStatus(sessionKey, lookup, online);
  const status = read.data, prepared = status?.status === 'prepared' ? status : null;
  const ready = read.isSuccess && !read.isFetching && !checking;
  const payees = snapshot.payees ?? [];
  const safe = snapshot.safeToSpend?.value;
  const allowed = proof && isNative() && snapshot.mode === 'live' && proof.kind === 'purchase' && proof.status === 'chosen' && proof.chosenKey === 'buy' &&
    Date.parse(proof.expiresAt) > Date.now() && proof.watermark === snapshot.watermark && proof.amountMinor > 0 && proof.amountMinor <= Math.min(capMinor, snapshot.settings.upiHandoffCapMinor ?? capMinor) &&
    typeof safe === 'number' && proof.amountMinor <= safe && !proof.rules.some(rule => rule.hard && !rule.passed);
  const current = () => mounted.current && sessionKey !== null && sessionKey === moneySessionKey();
  async function checkStatus(preparedRequest = false) {
    if (!current()) return;
    setChecking(true);
    const next = await read.refetch();
    if (current() && next.isSuccess) {
      setChecking(false);
      if (next.data?.handedOffAt || preparedRequest && next.data?.status === 'prepared') action.setError(null);
    }
  }
  async function prepare(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!allowed || !proof || hidden || !online || !ready || status || !current()) return;
    const fields = new FormData(event.currentTarget);
    const payee = payees.find(row => row.id === formText(fields, 'payeeId'));
    if (!payee) { setError('Choose a saved payee.'); return; }
    setError('');
    const command = makeMoneyCommand('money_executions', 'prepare', { decisionId: proof.id, channel: 'upi_intent', payeeId: payee.id, noteText: formText(fields, 'note') });
    const result = await action.doCommand(command);
    if (!result) await checkStatus(true);
  }
  async function handoff() {
    if (!allowed || !proof || hidden || !ready || !prepared || !prepared.expiresAt || openedId || attempted.current || !online || !current()) return;
    const expiresAt = Math.min(Date.parse(proof.expiresAt), Date.parse(prepared.expiresAt));
    if (!(Date.now() < expiresAt)) { void checkStatus(); return; }
    attempted.current = true; setOpening(true); setError('');
    try {
      await unlockMoney();
    } catch {
      if (current()) setError('Confirm with your device screen lock to continue.');
      attempted.current = false; setOpening(false);
      return;
    }
    try {
      if (!current()) return;
      if (!(Date.now() < expiresAt)) { await checkStatus(); return; }
      const unlockExpiresAt = Date.now() + handoffUnlockMs;
      const result = await action.doCommand(makeMoneyCommand('money_executions', 'handoff', {}, prepared.id, prepared.version));
      if (!current()) return;
      const uri = result?.status === 'applied' ? handoffUri(result, proof) : null;
      const launchExpiresAt = Math.min(expiresAt, unlockExpiresAt);
      if (uri && Date.now() < launchExpiresAt) {
        const launch = await openMoneyUpi(uri, { alreadyUnlocked: true, expiresAt: launchExpiresAt });
        if (!current()) return;
        if (launch.opened) { setOpenedId(prepared.id); return; }
      }
      await checkStatus();
    } catch {
      await checkStatus();
    }
    finally { attempted.current = false; setOpening(false); }
  }
  async function cancel() {
    if (!prepared || opening || !online || !current()) return;
    const result = await action.doCommand(makeMoneyCommand('money_executions', 'cancel', {}, prepared.id, prepared.version), { label: 'Handoff cancelled' });
    if (!result) await checkStatus();
  }
  if (!openedId && status && (status.handedOffAt || !allowed) && !opening) return <RecordedHandoff execution={status} provider="UPI"/>;
  if (lookup && !openedId && !opening && (read.isError || checking || (!online && !status)))
    return <UnknownHandoff online={online} retry={() => void checkStatus()}/>;
  if (lookup && read.isPending) return <MoneyLoading/>;
  if (!proof || (!allowed && !openedId)) return <MoneyEmpty title="Prepare a new purchase proof first" action={<MoneyLink to="/money/ask">Ask Lemma</MoneyLink>}>The purchase needs a current decision, enough safe-to-spend and an amount within the handoff cap.</MoneyEmpty>;
  return <div className="money-stack"><ShowAmounts/>
    <MoneySection title="Payment details"><div className="v7-card money-list"><MoneyRow title={<PrivateText>{proof.title}</PrivateText>} leading={<Smartphone/>} trailing={<Amount minor={proof.amountMinor} detail/>}/></div></MoneySection>
    {openedId ? <MoneyEmpty title="Opened the UPI app" action={<MoneyLink to={`/money/executions/${openedId}`}>See handoff status</MoneyLink>}>
      Confirm in your UPI app. Lemma waits for matching bank evidence.</MoneyEmpty>
      : opening || prepared ? <div className="v7-card money-stack"><p>Open your UPI app to review the payee and amount, then confirm there if you choose.</p>
        <Button variant="primary" onClick={() => void handoff()} loading={opening || action.busy} disabled={hidden || !online || !ready}>Confirm on this device and open UPI</Button>
        <Button variant="ghost" disabled={opening || action.busy || !online} onClick={() => void cancel()}>Cancel handoff</Button></div>
        : payees.length ? <form className="v7-card money-form" onSubmit={prepare}>
          <SelectField name="payeeId" label="Saved payee" required><option value="">Choose saved payee</option>{payees.map(payee => <option key={payee.id} value={payee.id}><PrivateText>{payee.label}</PrivateText></option>)}</SelectField>
          <Field name="note" label="Payment note" maxLength={80} optional/><Button type="submit" variant="primary" loading={action.busy} disabled={hidden || !online || !ready}>Prepare payment</Button>
        </form> : <MoneyEmpty title="Save a payee first" action={<MoneyLink to="/money/payees">Manage payees</MoneyLink>}/>}
    {(error || action.error) && <MoneyError>{error || action.error}</MoneyError>}
    <MoneyLink to="/money/executions">Handoff history</MoneyLink>
  </div>;
}
