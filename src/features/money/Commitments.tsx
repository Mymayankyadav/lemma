import { CalendarClock, Plus, Repeat, Scale, Shield } from 'lucide-react';
import { useEffect, useRef, useState, type FormEvent, type ReactNode } from 'react';
import { useLocation, useNavigate } from 'react-router';
import { lineOn } from '../../ui/line/flag';
import type { Envelope, MoneyPolicy, MoneySnapshot, Obligation, RecurringSeries } from '../../data/money/contract';
import { makeMoneyCommand } from '../../data/money/value';
import { isFlagOn } from '../../flags';
import { v12On } from '../../ui/v12/flag';
import { Button, Sheet } from '../../ui/v7/components';
import { Checkbox, ListRow, Sheet as V8Sheet, Switch, type SheetProps } from '../../ui/v8';
import { useOnline } from '../../ui/v7/savedCopy';
import { MoneyField as Field } from './MoneyField';
import { Amount, MoneyEmpty, MoneyError, MoneyLink, MoneyRow, MoneySection, PrivateText, ShowAmounts, useMoneyPrivacy } from './components';
import { CategoryRules } from './CategoryRules';
import { accountName } from './Accounts';
import { setMoneyRuleEnabled, updateMoneyToggle, useMoneyAction } from './actions';
import { MoneyDateChoices, formText, SelectField } from './forms';
import { moneyViewDate, moneyDate, parseRupees } from './format';
import { ObligationRow } from './Overview';
import { BillsOverview, useBillActions } from './BillsOverview';
import { envelopeTiming } from './commitmentsPresentation';

function CommitmentSheet({ v8, title, onClose, primary, children }: {
  v8: boolean; title: ReactNode; onClose: () => void; primary?: SheetProps['primary']; children: ReactNode;
}) {
  return v8 ? <V8Sheet open title={title} onClose={onClose} initialDetent={primary ? 'full' : 'half'} primary={primary}>{children}</V8Sheet> :
    <Sheet open title={title} onClose={onClose} className="money-sheet">{children}</Sheet>;
}

function EnvelopeBar({ row, date, elapsed }: { row: Envelope; date: string; elapsed?: number }) {
  const { hidden } = useMoneyPrivacy();
  if (hidden) return null;
  const [year, month] = row.period.split('-').map(Number);
  const days = new Date(Date.UTC(year, month, 0)).getUTCDate();
  const pace = elapsed ?? (date.startsWith(row.period) && Number.isFinite(days) ? Math.min(1, Number(date.slice(8, 10)) / days) : null);
  const total = Math.max(row.budgetMinor, row.spentMinor, 1);
  const used = Math.max(0, Math.min(row.spentMinor, row.budgetMinor)) / total * 100;
  const overflow = Math.max(0, row.spentMinor - row.budgetMinor) / total * 100;
  return <div className="money-envelope-track" role="img" aria-label={`Allowance used ${Math.round(row.spentMinor / Math.max(1, row.budgetMinor) * 100)}%${pace !== null ? `, calendar pace ${Math.round(pace * 100)}%` : ''}`}>
    <span className="money-envelope-fill" style={{ width: `${used}%` }}/>
    <span className="money-envelope-over" style={{ width: `${overflow}%` }}/>
    {pace !== null && <span className="money-envelope-tick" style={{ left: `${pace * row.budgetMinor / total * 100}%` }}/>} 
  </div>;
}

type BudgetPeriod = 'fixed' | 'week' | 'month' | 'year';
function budgetPeriod(period?: string): BudgetPeriod {
  return period === 'week' || period === 'month' || period === 'year' ? period : 'fixed';
}

function BudgetCards({ snapshot, edit, toggleHard, disabled }: { snapshot: MoneySnapshot; edit: (row: Envelope) => void;
  toggleHard: (row: Envelope, hard: boolean) => void; disabled: boolean }) {
  const { hidden } = useMoneyPrivacy();
  const navigate = useNavigate();
  const today = moneyViewDate(snapshot);
  if (!snapshot.envelopes.length) return <MoneyEmpty title="No envelopes yet">Set an allowance for a category you want to keep an eye on.</MoneyEmpty>;
  return <div className="money-two-columns">
    {snapshot.envelopes.map(row => {
      const timing = envelopeTiming(row.period, today);
      const spent = row.spentMinor / Math.max(1, row.budgetMinor);
      const over = row.spentMinor > row.budgetMinor;
      const ahead = timing != null && spent > timing.pace;
      const open = () => {
        void navigate('/money/spend', { state: {
          moneyEntryCategoryId: row.categoryId,
          moneyEntryRange: timing ? { fromOn: timing.fromOn, toOn: timing.toOn } : undefined,
        } });
      };
      return <article className="money-budget-card" key={row.id}>
        <ListRow title={<PrivateText>{row.label}</PrivateText>} onOpen={open}
          value={hidden ? undefined : <span className="money-budget-status" data-over={over || ahead || undefined}>
            {over ? 'Over budget' : ahead ? 'Ahead of pace' : 'On track'}
          </span>} actions={[{ label: 'View entries', onClick: open }, { label: 'Edit envelope', onClick: () => edit(row) }]}/>
        <div className="money-budget-details">
          <p><strong><Amount minor={row.spentMinor}/></strong> of <Amount minor={row.budgetMinor}/></p>
          <EnvelopeBar row={row} date={today} elapsed={timing?.pace}/>
          {!hidden && timing && <p className="money-meta">{Math.round(spent * 100)}% spent · {Math.round(timing.pace * 100)}% of period elapsed</p>}
          {!hidden && <p className="money-meta"><Amount minor={Math.abs(row.budgetMinor - row.spentMinor)}/> {over ? 'over' : 'left'}
            {timing != null && timing.daysLeft > 0 && ` · ${timing.daysLeft} ${timing.daysLeft === 1 ? 'day' : 'days'} left`}</p>}
          <Switch label="Hard limit" checked={row.hard} disabled={disabled} onChange={value => toggleHard(row, value)}/>
        </div>
      </article>;
    })}
  </div>;
}

export function Budgets({ snapshot }: { snapshot: MoneySnapshot }) {
  const [form, setForm] = useState<Envelope | 'new' | null>(null);
  const [periodKind, setPeriodKind] = useState<BudgetPeriod>('fixed');
  const [hard, setHard] = useState(false);
  const editor = useRef<HTMLFormElement>(null);
  const v8 = isFlagOn('v8Look');
  const action = useMoneyAction(), online = useOnline();
  const { hidden } = useMoneyPrivacy();
  const selected = form === 'new' ? null : form;
  function open(row: Envelope | 'new') {
    action.setError(null);
    if (v8) {
      setPeriodKind(budgetPeriod(row === 'new' ? undefined : row.period));
      setHard(row === 'new' ? false : row.hard);
    }
    setForm(row);
  }
  async function save(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const fields = new FormData(event.currentTarget);
    const label = formText(fields, 'label');
    const period = v8 && periodKind !== 'fixed' ? periodKind : formText(fields, 'period');
    const budgetMinor = parseRupees(formText(fields, 'budgetMinor'));
    if (!label || !period || budgetMinor === null || budgetMinor <= 0) { action.setError('Enter a name, month and positive allowance.'); return; }
    const result = await action.doCommand(makeMoneyCommand('money_envelopes', selected ? 'update' : 'create',
      { label, period, budgetMinor, categoryId: formText(fields, 'categoryId') || null,
        ...(!v8 || !selected ? {hard: v8 ? hard : fields.get('hard') === 'on'} : {}) }, selected?.id, selected?.version), { label: 'Allowance saved' });
    if (result) setForm(null);
  }
  return <div className={v8 ? 'money-stack money-commitments-overview' : 'money-stack'}>
    {v8 ? <div className="money-between"><h2>Budgets</h2><ShowAmounts/></div> :
      <div className="money-between"><ShowAmounts/><Button onClick={() => open('new')}><Plus size={18} aria-hidden="true"/> New envelope</Button></div>}
    {v8 ? <BudgetCards snapshot={snapshot} edit={open} disabled={!online || action.busy}
      toggleHard={(row, value) => {void updateMoneyToggle(action, 'money_envelopes', row, 'hard', value, value ? 'Hard limit turned on' : 'Hard limit turned off');}}/>
      : snapshot.envelopes.length ? <div className="money-two-columns">{snapshot.envelopes.map(row => <article className="v7-card money-stack" key={row.id}>
      <div className="money-between"><h2><PrivateText>{row.label}</PrivateText></h2><span className="money-chip">{row.hard && <Shield aria-hidden="true"/>}{row.hard ? 'Hard limit' : 'Soft allowance'}</span></div>
      <EnvelopeBar row={row} date={snapshot.asOf.slice(0, 10)}/>
      <p><Amount minor={row.spentMinor}/> of <Amount minor={row.budgetMinor}/></p>
      {row.spentMinor > row.budgetMinor && <p className="money-meta"><Amount minor={row.spentMinor - row.budgetMinor}/> over</p>}
      <Button variant="ghost" onClick={() => open(row)}>Edit envelope</Button>
    </article>)}</div> : <MoneyEmpty title="No envelopes yet">Set an allowance for a category you want to keep an eye on.</MoneyEmpty>}
    {v8 && action.error && !form && <MoneyError>{action.error}</MoneyError>}
    {!v12On() && <MoneySection title="Rules"><div className="v7-card money-list"><MoneyRow title="Money rules" meta={`${snapshot.policies.filter(row => row.enabled).length} on`} leading={<Scale/>} to="/money/rules"/></div></MoneySection>}
    {v8 && <div className="money-commitment-actions"><button type="button" className="v8-control v8-action-button v8-primary" onClick={() => open('new')}>
      <Plus size={18} aria-hidden="true"/> New envelope
    </button></div>}
    {form && <CommitmentSheet v8={v8} title={selected ? 'Edit envelope' : 'New envelope'} onClose={() => { if (!action.busy) setForm(null); }}
      primary={{ label: 'Save envelope', disabled: action.busy, onClick: () => editor.current?.requestSubmit() }}>
      <form ref={editor} className="money-form" onSubmit={save}>
        <Field label="Name" name="label" defaultValue={selected?.label} required maxLength={120} autoFocus/>
        {v8 && <SelectField label="Period" value={periodKind} onChange={event => setPeriodKind(event.currentTarget.value as BudgetPeriod)}>
          <option value="fixed">Specific month</option><option value="week">Each week</option><option value="month">Each month</option><option value="year">Each year</option>
        </SelectField>}
        <div className="money-form-columns">
          {(!v8 || periodKind === 'fixed') && <Field label="Month" name="period" type="month"
            defaultValue={selected && (!v8 || budgetPeriod(selected.period) === 'fixed') ? selected.period : snapshot.asOf.slice(0, 7)} required/>}
          <Field key={`allowance-${hidden}`} label="Allowance (₹)" name="budgetMinor" inputMode="decimal" defaultValue={selected && !hidden ? String(selected.budgetMinor / 100) : ''} required/></div>
        {selected && hidden && <ShowAmounts>Show current allowance</ShowAmounts>}
        <SelectField label="Category" name="categoryId" defaultValue={selected?.categoryId ?? ''}><option value="">All categories</option>{snapshot.categories.map(category => <option value={category.id} key={category.id}><PrivateText>{category.label}</PrivateText></option>)}</SelectField>
        {v8 ? !selected && <Checkbox label="Hard limit" checked={hard} onChange={setHard}/> :
          <label className="money-check"><input type="checkbox" name="hard" defaultChecked={selected?.hard}/> Hard limit</label>}
        {action.error && <MoneyError>{action.error}</MoneyError>}
        {!v8 && <Button type="submit" variant="primary" loading={action.busy}>Save envelope</Button>}
      </form>
    </CommitmentSheet>}
  </div>;
}

const policyLabels: Record<MoneyPolicy['kind'], string> = { reserve: 'Protected reserve', category_cap: 'Category allowance', purchase_cap: 'Purchase limit', cooldown: 'Wait before buying' };
export function Rules({ snapshot }: { snapshot: MoneySnapshot }) {
  const [editing, setEditing] = useState<MoneyPolicy | 'new' | null>(null);
  const selected = editing === 'new' ? null : editing;
  const [kind, setKind] = useState<MoneyPolicy['kind']>('purchase_cap');
  const action = useMoneyAction();
  const v8 = isFlagOn('v8Look'), online = useOnline();
  const { hidden } = useMoneyPrivacy();
  function edit(policy: MoneyPolicy | 'new') { action.setError(null); setKind(policy === 'new' ? 'purchase_cap' : policy.kind); setEditing(policy); }
  async function save(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const form = new FormData(event.currentTarget);
    const label = formText(form, 'label'), limitMinor = parseRupees(formText(form, 'limitMinor')), days = Number(formText(form, 'days'));
    if (!label || (kind === 'cooldown' ? !Number.isInteger(days) || days < 1 : limitMinor == null || limitMinor < 0)) { action.setError('Enter the rule and its limit.'); return; }
    const result = await action.doCommand(makeMoneyCommand('money_policies', selected ? 'update' : 'create', { label, kind,
      effect: formText(form, 'effect'), ...(!v8 || !selected ? {enabled: form.get('enabled') === 'on'} : {}),
      limitMinor: kind === 'cooldown' ? null : limitMinor,
      categoryId: formText(form, 'categoryId') || null, days: kind === 'cooldown' ? days : null }, selected?.id, selected?.version), { label: 'Rule saved' });
    if (result) setEditing(null);
  }
  return <div className="money-stack">
    <div className="money-between"><ShowAmounts/><Button onClick={() => edit('new')}><Plus size={18} aria-hidden="true"/> New rule</Button></div>
    {snapshot.policies.length ? <div className="v7-card money-list">{snapshot.policies.map(row => {
      const editable = Object.hasOwn(policyLabels, row.kind);
      const control = <MoneyRow key={row.id} leading={row.effect === 'block' ? <Shield/> : <Scale/>}
        title={<PrivateText>{row.label}</PrivateText>} meta={[
          policyLabels[row.kind] ?? row.kind.replaceAll('_', ' '), row.effect === 'block' ? 'Blocks in Lemma' : 'Advice',
          !v8 || !editable ? row.enabled ? 'On' : 'Off' : null,
        ].filter(Boolean).join(' · ')}
        onClick={editable ? () => edit(row) : undefined}
        trailing={row.limitMinor != null ? <Amount minor={row.limitMinor}/> : row.days ? `${row.days} days` : undefined}/>;
      return v8 && editable ? <div className="money-rule-control" key={row.id}>{control}
        <Switch label="Rule active" checked={row.enabled} disabled={!online || action.busy}
          onChange={enabled => {void setMoneyRuleEnabled(action, 'money_policies', row, enabled);}}/>
      </div> : control;
    })}</div>
      : <MoneyEmpty title="No rules yet">Set a spending limit or give a purchase a few days.</MoneyEmpty>}
    {v8 && action.error && !editing && <MoneyError>{action.error}</MoneyError>}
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
        {(!v8 || !selected) && <label className="money-check"><input type="checkbox" name="enabled" defaultChecked={selected?.enabled ?? true}/> Rule on</label>}
        {action.error && <MoneyError>{action.error}</MoneyError>}<Button variant="primary" type="submit" loading={action.busy}>Save rule</Button>
      </form>
    </Sheet>}
  </div>;
}

export function Bills({ snapshot }: { snapshot: MoneySnapshot }) {
  return isFlagOn('v8Look') ? <BillsV8 snapshot={snapshot}/> : <BillsView snapshot={snapshot}/>;
}

function BillsV8({ snapshot }: { snapshot: MoneySnapshot }) {
  const actions = useBillActions(snapshot);
  return <BillsView snapshot={snapshot} staged={actions}/>;
}

// The bar passes only an id. Resolve it against the current owner's snapshot, then consume the request even if the row has gone.
function OpenBillFromLine({ rows, open }: { rows: readonly Obligation[]; open: (row: Obligation) => void }) {
  const location = useLocation();
  const navigate = useNavigate();
  const handled = useRef<string | null>(null);
  useEffect(() => {
    if (handled.current === location.key || typeof location.state?.lineBillId !== 'string') return;
    handled.current = location.key;
    const { lineBillId, ...state } = location.state;
    const bill = rows.find(row => row.id === lineBillId);
    void navigate({ pathname: location.pathname, search: location.search, hash: location.hash }, { replace: true, state });
    if (bill) open(bill);
  }, [location, navigate, rows, open]);
  return null;
}

function BillsView({ snapshot, staged }: { snapshot: MoneySnapshot; staged?: ReturnType<typeof useBillActions> }) {
  const [selected, setSelected] = useState<Obligation | 'new' | null>(null);
  const [selectedSeries, setSelectedSeries] = useState<RecurringSeries | null>(null);
  const [autopay, setAutopay] = useState(false);
  const editor = useRef<HTMLFormElement>(null);
  const action = useMoneyAction();
  const { hidden } = useMoneyPrivacy();
  const bill = selected === 'new' ? null : selected;
  const billPending = !!staged?.pending && staged.pending.id === bill?.id;
  const rows = staged ? [] : [...snapshot.obligations].sort((a, b) => a.dueOn.localeCompare(b.dueOn));
  const series = snapshot.series.filter(row => row.status !== 'ended');
  function openBill(row: Obligation | 'new') {
    action.setError(null);
    if (staged) setAutopay(row !== 'new' && row.autopay);
    setSelected(row);
  }
  function openSeries(row: RecurringSeries) {
    action.setError(null);
    setSelectedSeries(row);
  }
  async function save(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (billPending) return;
    const form = new FormData(event.currentTarget);
    const label = formText(form, 'label'), dueOn = formText(form, 'dueOn'), amount = parseRupees(formText(form, 'amountMinor'));
    const kind = formText(form, 'kind');
    if (!label || !dueOn || amount == null || amount <= 0) { action.setError('Enter a name, date and positive amount.'); return; }
    const result = await action.doCommand(makeMoneyCommand('money_obligations', bill ? 'update' : 'create', { label, dueOn, kind,
      amountMinor: amount, accountId: formText(form, 'accountId') || null,
      ...(!staged || !bill ? {autopay: staged ? autopay : form.get('autopay') === 'on'} : {}) }, bill?.id, bill?.version), { label: 'Commitment saved' });
    if (result) setSelected(null);
  }
  async function changeBill(operation: 'skip' | 'mark_paid') {
    if (!bill) return;
    if (staged) {
      if (staged.change(bill, operation)) setSelected(null);
      return;
    }
    const result = await action.doCommand(makeMoneyCommand('money_obligations', operation, {}, bill.id, bill.version), { label: operation === 'skip' ? 'Commitment skipped' : 'Marked paid' });
    if (result) setSelected(null);
  }
  async function changeSeries(operation: 'confirm' | 'pause' | 'end') {
    if (!selectedSeries) return;
    const result = await action.doCommand(makeMoneyCommand('money_series', operation, {}, selectedSeries.id, selectedSeries.version), { label: 'Recurring payment updated' });
    if (result) setSelectedSeries(null);
  }
  return <div className="money-stack">
    {lineOn() && <OpenBillFromLine rows={snapshot.obligations} open={openBill}/>}
    {staged ? <BillsOverview actions={staged} edit={openBill} openSeries={openSeries} create={() => openBill('new')}
      toggleDisabled={action.busy} toggleAutopay={(row, value) => {void updateMoneyToggle(action, 'money_obligations', row, 'autopay', value,
        value ? 'Automatic payment recorded' : 'Manual payment recorded');}}/> : <>
      <div className="money-between"><ShowAmounts/><Button onClick={() => openBill('new')}><Plus size={18} aria-hidden="true"/> Add commitment</Button></div>
      <div className="money-two-columns">
        <MoneySection title="Commitments">{rows.length ? <div className="v7-card money-list">{rows.slice(0, 40).map(row => <ObligationRow key={row.id} row={row} onClick={() => openBill(row)}/>)}</div>
          : <MoneyEmpty title="No upcoming commitments">Add a bill or expected income.</MoneyEmpty>}</MoneySection>
        <MoneySection title="Recurring payments">{series.length ? <div className="v7-card money-list">{series.map(row => <MoneyRow key={row.id} leading={<Repeat/>}
          title={<PrivateText>{row.label}</PrivateText>} trailing={<Amount minor={Math.abs(row.amountMinor) * (row.kind === 'income' ? 1 : -1)} signed/>} meta={`${row.cadence} · ${moneyDate(row.nextOn)} · ${row.status}`}
          onClick={() => openSeries(row)}/>)}</div> : <MoneyEmpty title="No recurring payments">Confirmed series will show here.</MoneyEmpty>}</MoneySection>
      </div>
    </>}
    {staged && action.error && !selected && !selectedSeries && <MoneyError>{action.error}</MoneyError>}
    {selected && <CommitmentSheet v8={!!staged} title={bill ? <PrivateText>{bill.label}</PrivateText> : 'Add commitment'}
      onClose={() => { if (!action.busy) setSelected(null); }}
      primary={{ label: 'Save commitment', disabled: action.busy || billPending, onClick: () => editor.current?.requestSubmit() }}>
      <form ref={editor} className="money-form" onSubmit={save}>
        <Field label="Name" name="label" maxLength={120} defaultValue={bill?.label} required autoFocus/>
        <div className="money-form-columns"><SelectField label="Type" name="kind" defaultValue={bill?.kind ?? 'bill'}><option value="bill">Bill</option><option value="income">Income</option><option value="sip">SIP</option><option value="card_due">Card due</option></SelectField>
          <MoneyDateChoices v8={!!staged} today={moneyViewDate(snapshot)} label="Due date" name="dueOn" required defaultValue={bill?.dueOn ?? snapshot.asOf.slice(0, 10)}/></div>
        <div className="money-form-columns"><Field key={`bill-${hidden}`} label="Amount (₹)" name="amountMinor" inputMode="decimal" required defaultValue={bill && !hidden ? String(Math.abs(bill.amountMinor) / 100) : ''}/>
          <SelectField label="Account" name="accountId" defaultValue={bill?.accountId ?? ''}><option value="">Choose later</option>{snapshot.accounts.filter(row => !row.archived).map(row => <option key={row.id} value={row.id}><PrivateText>{accountName(row)}</PrivateText></option>)}</SelectField></div>
        {bill && hidden && <ShowAmounts>Show current amount</ShowAmounts>}
        {staged ? !bill && <Checkbox label="Pays automatically" checked={autopay} onChange={setAutopay}/> :
          <label className="money-check"><input type="checkbox" name="autopay" defaultChecked={bill?.autopay}/> Pays automatically</label>}
        {action.error && <MoneyError>{action.error}</MoneyError>}
        {!staged && <Button type="submit" variant="primary" loading={action.busy}>Save commitment</Button>}
        {bill?.status === 'scheduled' && <div className="money-actions"><Button disabled={action.busy || staged?.disabled} onClick={() => void changeBill('mark_paid')}>{staged && bill.kind === 'income' ? 'Mark received' : 'Mark paid'}</Button>
          <Button disabled={action.busy || staged?.disabled} variant="ghost" onClick={() => void changeBill('skip')}>Skip</Button></div>}
      </form>
    </CommitmentSheet>}
    {selectedSeries && <CommitmentSheet v8={!!staged} title={<PrivateText>{selectedSeries.label}</PrivateText>} onClose={() => { if (!action.busy) setSelectedSeries(null); }}>
      <div className="money-stack"><MoneyRow title="Next payment" leading={<CalendarClock/>} meta={moneyDate(selectedSeries.nextOn)} trailing={<Amount minor={selectedSeries.amountMinor}/>}/>
        <p className="money-meta">Manage automatic payments in your bank, card or UPI app.</p>{action.error && <MoneyError>{action.error}</MoneyError>}
        <div className="money-actions">{selectedSeries.status === 'active' ? <Button disabled={action.busy} onClick={() => void changeSeries('pause')}>Pause reminders</Button>
          : <Button disabled={action.busy} onClick={() => void changeSeries('confirm')}>Confirm series</Button>}
          <Button disabled={action.busy} variant="ghost" onClick={() => void changeSeries('end')}>End series</Button></div>
      </div>
    </CommitmentSheet>}
  </div>;
}
