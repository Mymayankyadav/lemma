import { Shield, Smartphone } from 'lucide-react';
import { useRef, useState, type FormEvent } from 'react';
import { authGeneration } from '../../data/authBoundary';
import type { MoneyReceipt, MoneySnapshot, ProofCard } from '../../data/money/contract';
import { makeMoneyCommand } from '../../data/money/value';
import { openMoneyUpi, unlockMoney } from '../../platform/money';
import { isNative } from '../../platform/native';
import { Button, Field } from '../../ui/v7/components';
import { useOnline } from '../../ui/v7/savedCopy';
import { Amount, MoneyEmpty, MoneyError, MoneyLink, MoneyRow, MoneySection, PrivateText, ShowAmounts, useMoneyPrivacy } from './components';
import { useMoneyAction } from './actions';
import { formText, SelectField } from './forms';

const upiAddress = /^[a-z0-9][a-z0-9._-]{0,127}@[a-z][a-z0-9.-]{1,63}$/i;
const capMinor = 500_000;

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
  async function save(event: FormEvent<HTMLFormElement>) {
    event.preventDefault(); const form = event.currentTarget, fields = new FormData(form);
    const label = formText(fields, 'label'), vpa = formText(fields, 'vpa').toLowerCase();
    if (!label || !upiAddress.test(vpa)) { action.setError('Enter a payee name and a valid UPI address.'); return; }
    const result = await action.doCommand(makeMoneyCommand('money_payees', 'create', { label, vpa, source: 'saved' }), { label: 'Payee saved' });
    if (result) form.reset();
  }
  if (!isNative() || snapshot.mode !== 'live') return <MoneyEmpty title="Payees are available in the signed-in Android app"/>;
  return <div className="money-stack">
    {!!snapshot.payees?.length && <MoneySection title="Saved payees"><div className="v7-card money-list">{snapshot.payees.map(payee => <MoneyRow key={payee.id} leading={<Shield/>} title={<PrivateText>{payee.label}</PrivateText>} meta={payee.source === 'scanned_qr' ? 'Scanned QR' : 'Saved by you'}/>)}</div></MoneySection>}
    <MoneySection title="Add a payee"><form className="v7-card money-form" onSubmit={save}>
      <Field label="Name" name="label" maxLength={120} required autoFocus/><Field label="UPI address" name="vpa" maxLength={180} autoComplete="off" spellCheck={false} required/>
      <p className="money-meta">Check the UPI address against a source you trust before saving.</p>
      {action.error && <MoneyError>{action.error}</MoneyError>}<Button type="submit" variant="primary" loading={action.busy} disabled={!online}>Save payee</Button>
    </form></MoneySection>
  </div>;
}

export function PaymentHandoff({ snapshot, id }: { snapshot: MoneySnapshot; id: string }) {
  const action = useMoneyAction(), online = useOnline(), { hidden } = useMoneyPrivacy();
  const [prepared, setPrepared] = useState<{ id: string; version: number } | null>(null);
  const [receiptUri, setReceiptUri] = useState<string | null>(null);
  const [opened, setOpened] = useState(false), [opening, setOpening] = useState(false);
  const attempted = useRef(false);
  const [error, setError] = useState('');
  const proof = snapshot.decisions.find(row => row.code === id || row.id === id);
  const payees = snapshot.payees ?? [];
  const safe = snapshot.safeToSpend?.value;
  const allowed = proof && isNative() && snapshot.mode === 'live' && proof.kind === 'purchase' && proof.status === 'chosen' && proof.chosenKey === 'buy' &&
    Date.parse(proof.expiresAt) > Date.now() && proof.watermark === snapshot.watermark && proof.amountMinor > 0 && proof.amountMinor <= capMinor &&
    typeof safe === 'number' && proof.amountMinor <= safe && !proof.rules.some(rule => rule.hard && !rule.passed);
  async function prepare(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!allowed || !proof || hidden || !online || prepared) return;
    const fields = new FormData(event.currentTarget);
    const payee = payees.find(row => row.id === formText(fields, 'payeeId'));
    if (!payee) { setError('Choose a saved payee.'); return; }
    setError('');
    const command = makeMoneyCommand('money_executions', 'prepare', { decisionId: proof.id, channel: 'upi_intent', payeeId: payee.id, noteText: formText(fields, 'note') });
    const result = await action.doCommand(command);
    if (result) {
      const change = result.changed.find(item => item.resource === 'money_executions' && item.id === command.target.id);
      if (change) setPrepared({ id: change.id, version: change.version });
      else setError('The payment could not be prepared.');
    }
  }
  async function handoff() {
    if (!allowed || !proof || hidden || !prepared || opened || attempted.current || !online) return;
    attempted.current = true; setOpening(true); setError('');
    const generation = authGeneration();
    try {
      await unlockMoney();
      if (generation !== authGeneration()) return;
      let uri = receiptUri;
      if (!uri) {
        const result = await action.doCommand(makeMoneyCommand('money_executions', 'handoff', {}, prepared.id, prepared.version));
        if (!result) return;
        uri = handoffUri(result, proof);
        if (!uri) { setError('The payment details could not be verified.'); return; }
        const change = result.changed.find(item => item.resource === 'money_executions' && item.id === prepared.id);
        if (change) setPrepared({ id: change.id, version: change.version });
        setReceiptUri(uri);
      }
      if (generation !== authGeneration()) return;
      const status = await openMoneyUpi(uri, { alreadyUnlocked: true });
      if (status.opened) { setOpened(true); setReceiptUri(null); }
      else setError('A UPI app could not open on this device.');
    } catch { setError('The UPI handoff was cancelled or unavailable.'); }
    finally { attempted.current = false; setOpening(false); }
  }
  async function cancel() {
    if (!prepared || opening || !online) return;
    const result = await action.doCommand(makeMoneyCommand('money_executions', 'cancel', {}, prepared.id, prepared.version), { label: 'Handoff cancelled' });
    if (result) { setPrepared(null); setReceiptUri(null); }
  }
  if (!proof || (!allowed && !opened)) return <MoneyEmpty title="Prepare a new purchase proof first" action={<MoneyLink to="/money/ask">Ask Lemma</MoneyLink>}>The purchase needs a current decision, enough safe-to-spend and an amount within the handoff cap.</MoneyEmpty>;
  return <div className="money-stack"><ShowAmounts/>
    <MoneySection title="Payment details"><div className="v7-card money-list"><MoneyRow title={<PrivateText>{proof.title}</PrivateText>} leading={<Smartphone/>} trailing={<Amount minor={proof.amountMinor} detail/>}/></div></MoneySection>
    {opened ? <MoneyEmpty title="Opened the UPI app">Confirm directly in your UPI app. The ledger will reflect payment after matching evidence arrives.</MoneyEmpty>
      : prepared ? <div className="v7-card money-stack"><p>Open your UPI app to review the payee and amount, then confirm there if you choose.</p>
        <Button variant="primary" onClick={() => void handoff()} loading={opening || action.busy} disabled={hidden || !online}>Confirm on this device and open UPI</Button>
        <Button variant="ghost" disabled={opening || action.busy || !online} onClick={() => void cancel()}>Cancel handoff</Button></div>
        : payees.length ? <form className="v7-card money-form" onSubmit={prepare}>
          <SelectField name="payeeId" label="Saved payee" required><option value="">Choose saved payee</option>{payees.map(payee => <option key={payee.id} value={payee.id}>{payee.label}</option>)}</SelectField>
          <Field name="note" label="Payment note" maxLength={80} optional/><Button type="submit" variant="primary" loading={action.busy} disabled={hidden || !online}>Prepare payment</Button>
        </form> : <MoneyEmpty title="Save a payee first" action={<MoneyLink to="/money/payees">Manage payees</MoneyLink>}/>}
    {(error || action.error) && <MoneyError>{error || action.error}</MoneyError>}
  </div>;
}
