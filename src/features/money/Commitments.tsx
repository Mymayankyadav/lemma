import { CalendarClock, Plus, Repeat, Scale, Shield } from 'lucide-react';
import { useState, type FormEvent } from 'react';
import type { Envelope, MoneyPolicy, MoneySnapshot, Obligation, RecurringSeries } from '../../data/money/contract';
import { makeMoneyCommand } from '../../data/money/value';
import { Button, Sheet } from '../../ui/v7/components';
import { MoneyField as Field } from './MoneyField';
import { Amount, MoneyEmpty, MoneyError, MoneyLink, MoneyRow, MoneySection, PrivateText, ShowAmounts, useMoneyPrivacy } from './components';
import { CategoryRules } from './CategoryRules';
import { accountName } from './Accounts';
import { useMoneyAction } from './actions';
import { MoneyDateChoices, formText, SelectField } from './forms';
import { moneyViewDate, moneyDate, parseRupees } from './format';
import { ObligationRow } from './Overview';

function EnvelopeBar({ row, date }: { row: Envelope; date: string }) {
  const { hidden } = useMoneyPrivacy();
  if (hidden) return null;
  const [year, month] = row.period.split('-').map(Number);
  const days = new Date(Date.UTC(year, month, 0)).getUTCDate();
  const pace = date.startsWith(row.period) && Number.isFinite(days) ? Math.min(1, Number(date.slice(8, 10)) / days) : null;
  const total = Math.max(row.budgetMinor, row.spentMinor, 1);
  const used = Math.max(0, Math.min(row.spentMinor, row.budgetMinor)) / total * 100;
  const overflow = Math.max(0, row.spentMinor - row.budgetMinor) / total * 100;
  return <div className="money-envelope-track" role="img" aria-label={`Allowance used ${Math.round(row.spentMinor / Math.max(1, row.budgetMinor) * 100)}%${pace !== null ? `, calendar pace ${Math.round(pace * 100)}%` : ''}`}>
    <span className="money-envelope-fill" style={{ width: `${used}%` }}/>
    <span className="money-envelope-over" style={{ width: `${overflow}%` }}/>
    {pace !== null && <span className="money-envelope-tick" style={{ left: `${pace * row.budgetMinor / total * 100}%` }}/>} 
  </div>;
}

export function Budgets({ snapshot }: { snapshot: MoneySnapshot }) {
  const [form, setForm] = useState<Envelope | 'new' | null>(null);
  const action = useMoneyAction();
  const { hidden } = useMoneyPrivacy();
  const selected = form === 'new' ? null : form;
  async function save(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const fields = new FormData(event.currentTarget);
    const label = formText(fields, 'label'), period = formText(fields, 'period'), budgetMinor = parseRupees(formText(fields, 'budgetMinor'));
    if (!label || !period || budgetMinor === null || budgetMinor <= 0) { action.setError('Enter a name, month and positive allowance.'); return; }
    const result = await action.doCommand(makeMoneyCommand('money_envelopes', selected ? 'update' : 'create',
      { label, period, budgetMinor, categoryId: formText(fields, 'categoryId') || null, hard: fields.get('hard') === 'on' }, selected?.id, selected?.version), { label: 'Allowance saved' });
    if (result) setForm(null);
  }
  return <div className="money-stack">
    <div className="money-between"><ShowAmounts/><Button onClick={() => { action.setError(null); setForm('new'); }}><Plus size={18} aria-hidden="true"/> New envelope</Button></div>
    {snapshot.envelopes.length ? <div className="money-two-columns">{snapshot.envelopes.map(row => <article className="v7-card money-stack" key={row.id}>
      <div className="money-between"><h2><PrivateText>{row.label}</PrivateText></h2><span className="money-chip">{row.hard && <Shield aria-hidden="true"/>}{row.hard ? 'Hard limit' : 'Soft allowance'}</span></div>
      <EnvelopeBar row={row} date={snapshot.asOf.slice(0, 10)}/>
      <p><Amount minor={row.spentMinor}/> of <Amount minor={row.budgetMinor}/></p>
      {row.spentMinor > row.budgetMinor && <p className="money-meta"><Amount minor={row.spentMinor - row.budgetMinor}/> over</p>}
      <Button variant="ghost" onClick={() => { action.setError(null); setForm(row); }}>Edit envelope</Button>
    </article>)}</div> : <MoneyEmpty title="No envelopes yet">Set an allowance for a category you want to keep an eye on.</MoneyEmpty>}
    <MoneySection title="Rules"><div className="v7-card money-list"><MoneyRow title="Money rules" meta={`${snapshot.policies.filter(row => row.enabled).length} on`} leading={<Scale/>} to="/money/rules"/></div></MoneySection>
    {form && <Sheet open title={selected ? 'Edit envelope' : 'New envelope'} onClose={() => { if (!action.busy) setForm(null); }} className="money-sheet">
      <form className="money-form" onSubmit={save}>
        <Field label="Name" name="label" defaultValue={selected?.label} required maxLength={120} autoFocus/>
        <div className="money-form-columns"><Field label="Month" name="period" type="month" defaultValue={selected?.period ?? snapshot.asOf.slice(0, 7)} required/>
          <Field key={`allowance-${hidden}`} label="Allowance (₹)" name="budgetMinor" inputMode="decimal" defaultValue={selected && !hidden ? String(selected.budgetMinor / 100) : ''} required/></div>
        {selected && hidden && <ShowAmounts>Show current allowance</ShowAmounts>}
        <SelectField label="Category" name="categoryId" defaultValue={selected?.categoryId ?? ''}><option value="">All categories</option>{snapshot.categories.map(category => <option value={category.id} key={category.id}><PrivateText>{category.label}</PrivateText></option>)}</SelectField>
        <label className="money-check"><input type="checkbox" name="hard" defaultChecked={selected?.hard}/> Hard limit</label>
        {action.error && <MoneyError>{action.error}</MoneyError>}
        <Button type="submit" variant="primary" loading={action.busy}>Save envelope</Button>
      </form>
    </Sheet>}
  </div>;
}

const policyLabels: Record<MoneyPolicy['kind'], string> = { reserve: 'Protected reserve', category_cap: 'Category allowance', purchase_cap: 'Purchase limit', cooldown: 'Wait before buying' };
export function Rules({ snapshot }: { snapshot: MoneySnapshot }) {
  const [editing, setEditing] = useState<MoneyPolicy | 'new' | null>(null);
  const selected = editing === 'new' ? null : editing;
  const [kind, setKind] = useState<MoneyPolicy['kind']>('purchase_cap');
  const action = useMoneyAction();
  const { hidden } = useMoneyPrivacy();
  function edit(policy: MoneyPolicy | 'new') { action.setError(null); setKind(policy === 'new' ? 'purchase_cap' : policy.kind); setEditing(policy); }
  async function save(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const form = new FormData(event.currentTarget);
    const label = formText(form, 'label'), limitMinor = parseRupees(formText(form, 'limitMinor')), days = Number(formText(form, 'days'));
    if (!label || (kind === 'cooldown' ? !Number.isInteger(days) || days < 1 : limitMinor == null || limitMinor < 0)) { action.setError('Enter the rule and its limit.'); return; }
    const result = await action.doCommand(makeMoneyCommand('money_policies', selected ? 'update' : 'create', { label, kind,
      effect: formText(form, 'effect'), enabled: form.get('enabled') === 'on', limitMinor: kind === 'cooldown' ? null : limitMinor,
      categoryId: formText(form, 'categoryId') || null, days: kind === 'cooldown' ? days : null }, selected?.id, selected?.version), { label: 'Rule saved' });
    if (result) setEditing(null);
  }
  return <div className="money-stack">
    <div className="money-between"><ShowAmounts/><Button onClick={() => edit('new')}><Plus size={18} aria-hidden="true"/> New rule</Button></div>
    {snapshot.policies.length ? <div className="v7-card money-list">{snapshot.policies.map(row => <MoneyRow key={row.id} leading={row.effect === 'block' ? <Shield/> : <Scale/>}
      title={<PrivateText>{row.label}</PrivateText>} meta={`${policyLabels[row.kind] ?? row.kind.replaceAll('_', ' ')} · ${row.effect === 'block' ? 'Blocks in Lemma' : 'Advice'} · ${row.enabled ? 'On' : 'Off'}`}
      onClick={Object.hasOwn(policyLabels, row.kind) ? () => edit(row) : undefined}
      trailing={row.limitMinor != null ? <Amount minor={row.limitMinor}/> : row.days ? `${row.days} days` : undefined}/>)}</div>
      : <MoneyEmpty title="No rules yet">Set a spending limit or give a purchase a few days.</MoneyEmpty>}
    <CategoryRules snapshot={snapshot}/>
    {editing && <Sheet open title={selected ? 'Edit rule' : 'New rule'} onClose={() => { if (!action.busy) setEditing(null); }} className="money-sheet">
      <form className="money-form" onSubmit={save}>
        <Field label="Rule name" name="label" defaultValue={selected?.label} required maxLength={120} autoFocus/>
        <div className="money-form-columns"><SelectField name="kind" label="What it checks" value={kind} onChange={event => setKind(event.target.value as MoneyPolicy['kind'])}>
          {Object.entries(policyLabels).map(([key, label]) => <option key={key} value={key}>{label}</option>)}
        </SelectField><SelectField name="effect" label="What happens" defaultValue={selected?.effect ?? 'warn'}><option value="warn">Give advice</option><option value="block">Block in Lemma</option></SelectField></div>
        {kind === 'cooldown' ? <Field label="Days to wait" name="days" type="number" min={1} max={365} defaultValue={selected?.days ?? 3} required/>
          : <Field key={`limit-${hidden}`} label="Limit (₹)" name="limitMinor" inputMode="decimal" defaultValue={!hidden && selected?.limitMinor != null ? String(selected.limitMinor / 100) : ''} required/>}
        {kind !== 'cooldown' && hidden && selected?.limitMinor != null && <ShowAmounts>Show current limit</ShowAmounts>}
        {kind === 'category_cap' && <SelectField label="Category" name="categoryId" defaultValue={selected?.categoryId ?? ''} required><option value="">Choose category</option>{snapshot.categories.map(row => <option key={row.id} value={row.id}><PrivateText>{row.label}</PrivateText></option>)}</SelectField>}
        <label className="money-check"><input type="checkbox" name="enabled" defaultChecked={selected?.enabled ?? true}/> Rule on</label>
        {action.error && <MoneyError>{action.error}</MoneyError>}<Button variant="primary" type="submit" loading={action.busy}>Save rule</Button>
      </form>
    </Sheet>}
  </div>;
}

export function Bills({ snapshot }: { snapshot: MoneySnapshot }) {
  const [selected, setSelected] = useState<Obligation | 'new' | null>(null);
  const [selectedSeries, setSelectedSeries] = useState<RecurringSeries | null>(null);
  const action = useMoneyAction();
  const { hidden } = useMoneyPrivacy();
  const bill = selected === 'new' ? null : selected;
  const rows = [...snapshot.obligations].sort((a, b) => a.dueOn.localeCompare(b.dueOn));
  const series = snapshot.series.filter(row => row.status !== 'ended');
  async function save(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const form = new FormData(event.currentTarget);
    const label = formText(form, 'label'), dueOn = formText(form, 'dueOn'), amount = parseRupees(formText(form, 'amountMinor'));
    const kind = formText(form, 'kind');
    if (!label || !dueOn || amount == null || amount <= 0) { action.setError('Enter a name, date and positive amount.'); return; }
    const result = await action.doCommand(makeMoneyCommand('money_obligations', bill ? 'update' : 'create', { label, dueOn, kind,
      amountMinor: amount, accountId: formText(form, 'accountId') || null, autopay: form.get('autopay') === 'on' }, bill?.id, bill?.version), { label: 'Commitment saved' });
    if (result) setSelected(null);
  }
  async function changeBill(operation: 'skip' | 'mark_paid') {
    if (!bill) return;
    const result = await action.doCommand(makeMoneyCommand('money_obligations', operation, {}, bill.id, bill.version), { label: operation === 'skip' ? 'Commitment skipped' : 'Marked paid' });
    if (result) setSelected(null);
  }
  async function changeSeries(operation: 'confirm' | 'pause' | 'end') {
    if (!selectedSeries) return;
    const result = await action.doCommand(makeMoneyCommand('money_series', operation, {}, selectedSeries.id, selectedSeries.version), { label: 'Recurring payment updated' });
    if (result) setSelectedSeries(null);
  }
  return <div className="money-stack"><div className="money-between"><ShowAmounts/><Button onClick={() => { action.setError(null); setSelected('new'); }}><Plus size={18} aria-hidden="true"/> Add commitment</Button></div>
    <div className="money-two-columns">
      <MoneySection title="Commitments">{rows.length ? <div className="v7-card money-list">{rows.slice(0, 40).map(row => <ObligationRow key={row.id} row={row} onClick={() => { action.setError(null); setSelected(row); }}/>)}</div>
        : <MoneyEmpty title="No upcoming commitments">Add a bill or expected income.</MoneyEmpty>}</MoneySection>
      <MoneySection title="Recurring payments">{series.length ? <div className="v7-card money-list">{series.map(row => <MoneyRow key={row.id} leading={<Repeat/>}
        title={<PrivateText>{row.label}</PrivateText>} trailing={<Amount minor={Math.abs(row.amountMinor) * (row.kind === 'income' ? 1 : -1)} signed/>} meta={`${row.cadence} · ${moneyDate(row.nextOn)} · ${row.status}`}
        onClick={() => { action.setError(null); setSelectedSeries(row); }}/>)}</div> : <MoneyEmpty title="No recurring payments">Confirmed series will show here.</MoneyEmpty>}</MoneySection>
    </div>
    {selected && <Sheet open title={bill ? <PrivateText>{bill.label}</PrivateText> : 'Add commitment'} onClose={() => { if (!action.busy) setSelected(null); }} className="money-sheet">
      <form className="money-form" onSubmit={save}>
        <Field label="Name" name="label" maxLength={120} defaultValue={bill?.label} required autoFocus/>
        <div className="money-form-columns"><SelectField label="Type" name="kind" defaultValue={bill?.kind ?? 'bill'}><option value="bill">Bill</option><option value="income">Income</option><option value="sip">SIP</option><option value="card_due">Card due</option></SelectField>
          <MoneyDateChoices today={moneyViewDate(snapshot)} label="Due date" name="dueOn" required defaultValue={bill?.dueOn ?? snapshot.asOf.slice(0, 10)}/></div>
        <div className="money-form-columns"><Field key={`bill-${hidden}`} label="Amount (₹)" name="amountMinor" inputMode="decimal" required defaultValue={bill && !hidden ? String(Math.abs(bill.amountMinor) / 100) : ''}/>
          <SelectField label="Account" name="accountId" defaultValue={bill?.accountId ?? ''}><option value="">Choose later</option>{snapshot.accounts.filter(row => !row.archived).map(row => <option key={row.id} value={row.id}><PrivateText>{accountName(row)}</PrivateText></option>)}</SelectField></div>
        {bill && hidden && <ShowAmounts>Show current amount</ShowAmounts>}
        <label className="money-check"><input type="checkbox" name="autopay" defaultChecked={bill?.autopay}/> Pays automatically</label>
        {action.error && <MoneyError>{action.error}</MoneyError>}
        <Button type="submit" variant="primary" loading={action.busy}>Save commitment</Button>
        {bill?.status === 'scheduled' && <div className="money-actions"><Button disabled={action.busy} onClick={() => void changeBill('mark_paid')}>Mark paid</Button><Button disabled={action.busy} variant="ghost" onClick={() => void changeBill('skip')}>Skip</Button></div>}
      </form>
    </Sheet>}
    {selectedSeries && <Sheet open title={<PrivateText>{selectedSeries.label}</PrivateText>} onClose={() => { if (!action.busy) setSelectedSeries(null); }} className="money-sheet">
      <div className="money-stack"><MoneyRow title="Next payment" leading={<CalendarClock/>} meta={moneyDate(selectedSeries.nextOn)} trailing={<Amount minor={selectedSeries.amountMinor}/>}/>
        <p className="money-meta">Manage automatic payments in your bank, card or UPI app.</p>{action.error && <MoneyError>{action.error}</MoneyError>}
        <div className="money-actions">{selectedSeries.status === 'active' ? <Button disabled={action.busy} onClick={() => void changeSeries('pause')}>Pause reminders</Button>
          : <Button disabled={action.busy} onClick={() => void changeSeries('confirm')}>Confirm series</Button>}
          <Button disabled={action.busy} variant="ghost" onClick={() => void changeSeries('end')}>End series</Button></div>
      </div>
    </Sheet>}
  </div>;
}
