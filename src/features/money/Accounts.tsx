import { Banknote, ChevronRight, CreditCard, FileUp, Landmark, LockKeyhole, Plus, Wallet } from 'lucide-react';
import { useState, type FormEvent } from 'react';
import { Link, useLocation, useNavigate } from 'react-router';
import { activeCardDue, cardStatementIssue } from '../../data/money/card-statements';
import type { Account, MoneySnapshot, Obligation } from '../../data/money/contract';
import { makeMoneyCommand } from '../../data/money/value';
import { Button, Sheet } from '../../ui/v7/components';
import { MoneyField as Field } from './MoneyField';
import { ProofEnd } from '../../ui/v7/ProofEnd';
import { Amount, MoneyEmpty, MoneyError, MoneyLink, MoneyRow, MoneySection, PrivateText, ShowAmounts, useMoneyPrivacy } from './components';
import { formText, MoneyDateChoices, SelectField } from './forms';
import { moneyViewDate, moneyClock, moneyDate, parseRupees } from './format';
import { useMoneyAction } from './actions';
import { Interest } from './Interest';
import { ProductDraft } from './terms/CheckTerms';
import { isFlagOn } from '../../flags';
import { accountAmount, accountProvenance, accountsSummary, configuredCardDate, liabilityKind as isLiability } from './accountView';
import './assets.css';

export const accountKindLabels: Record<Account['kind'], string> = {
  bank: 'Bank account', cash: 'Cash', upi_lite: 'UPI Lite', credit_card: 'Credit card', wallet: 'Wallet', investment: 'Investment', loan: 'Loan',
  fd: 'Fixed deposit', rd: 'Recurring deposit', ppf: 'PPF', epf: 'EPF', nps: 'NPS', sgb: 'Sovereign Gold Bond',
  gold_physical: 'Physical gold', receivable: 'Money owed to you', payable: 'Money you owe', property: 'Property', other_asset: 'Other asset', bnpl: 'Buy now, pay later',
};
const accountIcons = { cash: Banknote, upi_lite: Wallet, credit_card: CreditCard, wallet: Wallet, bnpl: CreditCard } as const;
const liability = (account: Account) => isLiability(account.kind);
const defaultLiquidity = (kind: Account['kind']) => ['fd', 'rd', 'ppf', 'epf', 'nps', 'property', 'sgb'].includes(kind) ? 'locked' : ['gold_physical', 'receivable', 'other_asset'].includes(kind) ? 'delayed' : 'instant';
export function accountName(account?: Account) {
  if (!account) return 'Account unavailable';
  const mask = account.mask?.replace(/[^\dA-Za-z]/g, '').slice(-4);
  return account.label + (mask ? ` ••${mask}` : '');
}

function BalanceAmount({ minor }: { minor?: number | null }) {
  return <Amount minor={minor} detail={minor != null && minor % 100 !== 0}/>;
}

function CardPayment({ account, row, today }: { account: Account; row?: Obligation; today: string }) {
  if (!row) {
    const usualOn = configuredCardDate(today, account.dueDay);
    return <span className="money-account-lines">{usualOn && <span>Usual payment date {moneyDate(usualOn)}</span>}<span>Statement payment details unavailable</span></span>;
  }
  const days = (Date.parse(row.dueOn) - Date.parse(today)) / 86_400_000;
  return <span className="money-account-lines">
    <span className={days < 3 ? 'money-account-warning' : undefined}>{days < 0 ? 'Overdue since' : 'Due'} {moneyDate(row.dueOn)} · {row.minimumDueMinor == null
      ? 'Minimum not recorded' : <>Min <BalanceAmount minor={row.minimumDueMinor}/></>}</span>
    <span>{row.statementOn ? <>Billed <BalanceAmount minor={row.amountMinor}/></> : <>Scheduled payment <BalanceAmount minor={row.amountMinor}/></>}
      {row.unbilledMinor != null && row.unbilledOn && <> · Unbilled <BalanceAmount minor={row.unbilledMinor}/> as of {moneyDate(row.unbilledOn)}</>}</span>
  </span>;
}

function AccountLine({ account, snapshot, today }: { account: Account; snapshot: MoneySnapshot; today: string }) {
  const Icon = accountIcons[account.kind as keyof typeof accountIcons] ?? (account.liquidity === 'locked' ? LockKeyhole : Landmark);
  const source = accountProvenance(account, snapshot.settings.timeZone, today);
  const amount = accountAmount(account);
  const isDebt = liability(account);
  const card = account.kind === 'credit_card';
  const due = card ? activeCardDue(snapshot.obligations, account.id, today) : undefined;
  const usual = card && !due ? configuredCardDate(today, account.dueDay) : null;
  const dueSoon = due && (Date.parse(due.dueOn) - Date.parse(today)) / 86_400_000 < 3;
  return <MoneyRow title={<PrivateText>{accountName(account)}</PrivateText>} leading={<span className="money-entry-icon"><Icon/></span>} to={`/money/accounts/${account.id}`}
    meta={<span className={`money-account-lines${card ? ' money-account-card-summary' : ''}`}><span className={source.stale ? 'money-account-warning' : undefined}>{source.label}{source.stale && ' · Update'}</span>
      {due && <span className={dueSoon ? 'money-account-warning' : undefined}>{due.dueOn < today ? 'Overdue since' : 'Due'} {moneyDate(due.dueOn)}</span>}
      {usual && <span>Usual payment date {moneyDate(usual)}</span>}</span>}
    trailing={<span className="money-account-ending"><span><BalanceAmount minor={isDebt && amount !== null ? Math.abs(amount) : amount}/>
      {isDebt && amount !== null && amount > 0 && <span className="money-meta">Credit</span>}</span><ChevronRight className="money-row-end" aria-hidden="true"/></span>}/>;
}

export function Accounts({ snapshot }: { snapshot: MoneySnapshot }) {
  const accounts = snapshot.accounts.filter(account => !account.archived);
  const today = moneyViewDate(snapshot);
  const totals = accountsSummary(snapshot, accounts);
  const sections = [
    { label: 'Can use now', items: totals.usable, total: totals.usableMinor },
    { label: 'You owe', items: totals.debts, total: totals.owedMinor },
    { label: 'Other balances', items: accounts.filter(account => !liability(account) && !totals.usable.includes(account)) },
  ];
  return <div className="money-stack money-accounts">
    <div className="money-actions money-account-actions"><MoneyLink to="/money/accounts/new"><Plus aria-hidden="true"/>Add account</MoneyLink>
      <MoneyLink to="/money/import"><FileUp aria-hidden="true"/>Import</MoneyLink></div>
    {isFlagOn('money') && isFlagOn('moneyTerms') && <ProductDraft snapshot={snapshot}/>}
    {!accounts.length ? <MoneyEmpty title="No accounts yet">Add a cash, bank or card account to start your ledger.</MoneyEmpty> : <>
      {sections.filter(section => section.items.length).map(section => <section className="money-section" key={section.label}>
        <h2 className="v7-subhead v7-editorial-subhead money-section-title">{section.label}</h2>
        <div className="v7-card money-list">{section.items.map(account => <AccountLine key={account.id} account={account} snapshot={snapshot} today={today}/>)}
          {section.total !== undefined && <div className="money-account-total"><span>Total</span><strong><BalanceAmount minor={section.total}/></strong></div>}</div>
      </section>)}
      <section className="v7-card money-stack"><div className="money-between"><h2 className="v7-card-title">Available now</h2><strong><BalanceAmount minor={totals.availableMinor}/></strong></div>
        {totals.reconciles ? <p className="money-meta"><BalanceAmount minor={totals.usableMinor}/> usable{Boolean(totals.cardMinor) && <> − <BalanceAmount minor={totals.cardMinor}/> card balances</>}
          {totals.heldMinor > 0 && <> − <BalanceAmount minor={totals.heldMinor}/> reserved</>}</p> : <p className="money-meta">Balances from eligible accounts, after card balances and active reservations.</p>}
      </section>
    </>}
  </div>;
}

export function AccountEditor({ snapshot, account, close }: { snapshot: MoneySnapshot; account?: Account; close?: () => void }) {
  const { state } = useLocation();
  const preferred = typeof state?.kind === 'string' && Object.hasOwn(accountKindLabels, state.kind) ? state.kind as Account['kind'] : 'bank';
  const [kind, setKind] = useState<Account['kind']>(account?.kind ?? preferred);
  const action = useMoneyAction(), navigate = useNavigate();
  const due = kind === 'credit_card';
  async function save(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const form = new FormData(event.currentTarget);
    const balance = formText(form, 'balance') ? parseRupees(formText(form, 'balance')) : 0;
    const label = formText(form, 'label'), mask = formText(form, 'mask');
    if (!label || balance === null) { action.setError('Enter a name and an opening balance with up to two decimal places.'); return; }
    const fields = { label, mask: mask || null, ...(due ? { statementDay: Number(formText(form, 'statementDay')) || null, dueDay: Number(formText(form, 'dueDay')) || null } : {}) };
    const liquidity = String(form.get('liquidity') ?? defaultLiquidity(kind));
    const command = account ? makeMoneyCommand('money_accounts', 'update', fields, account.id, account.version)
      : makeMoneyCommand('money_accounts', 'create', { ...fields, kind, currency: 'INR', openingBalanceMinor: isLiability(kind) ? -Math.abs(balance) : balance,
        openingOn: formText(form, 'openingOn') || moneyViewDate(snapshot), liquidity, includeInAvailable: liquidity === 'instant' && (kind !== 'investment' && kind !== 'loan' && kind !== 'payable') });
    const receipt = await action.doCommand(command, { label: account ? 'Account updated' : 'Account added' });
    if (receipt) { if (close) close(); else navigate(`/money/accounts/${command.target.id}`, { replace: true }); }
  }
  return <form onSubmit={save} className={`money-form${account ? '' : ' v7-card'}`}>
    <Field name="label" label="Account name" defaultValue={account?.label} maxLength={120} placeholder="e.g. Cash" required autoFocus/>
    <div className="money-form-columns">
      {!account && <SelectField name="kind" label="Account type" value={kind} onChange={event => setKind(event.target.value as Account['kind'])}>
        {Object.entries(accountKindLabels).map(([key, label]) => <option key={key} value={key}>{label}</option>)}
      </SelectField>}
      {kind !== 'cash' && kind !== 'upi_lite' && <Field name="mask" label="Last four digits" inputMode="numeric" maxLength={4} minLength={4} pattern="[0-9]{4}" defaultValue={account?.mask?.replace(/\D/g, '').slice(-4)} optional/>}
    </div>
    {!account && <div className="money-form-columns"><Field name="balance" inputMode="decimal" label={isLiability(kind) ? 'Opening amount owed (₹)' : 'Opening balance (₹)'} placeholder="0.00"/>
      <MoneyDateChoices today={moneyViewDate(snapshot)} name="openingOn" label="Balance date" defaultValue={moneyViewDate(snapshot)} required/></div>}
    {!account && kind === 'investment' && <SelectField name="liquidity" label="When you can use it" defaultValue="instant"><option value="instant">Available to sell</option><option value="locked">Locked</option><option value="delayed">Takes time</option></SelectField>}
    {due && <div className="money-form-columns"><Field name="statementDay" label="Statement day" type="number" min={1} max={31} defaultValue={account?.statementDay ?? ''} optional/>
      <Field name="dueDay" label="Payment day" type="number" min={1} max={31} defaultValue={account?.dueDay ?? ''} optional/></div>}
    {action.error && <MoneyError>{action.error}</MoneyError>}
    <Button type="submit" variant="primary" loading={action.busy}>{account ? 'Save account' : 'Add account'}</Button>
  </form>;
}

function CardStatementEditor({ account, snapshot, existing, close }: { account: Account; snapshot: MoneySnapshot; existing?: Obligation; close: () => void }) {
  const { hidden } = useMoneyPrivacy();
  const action = useMoneyAction();
  const today = moneyViewDate(snapshot);
  const [statementOn, setStatementOn] = useState(existing?.statementOn ?? '');
  const [dueOn, setDueOn] = useState(existing?.dueOn ?? '');
  const [unbilledOn, setUnbilledOn] = useState(existing?.unbilledOn ?? today);
  const [useUnbilled, setUseUnbilled] = useState(existing?.unbilledMinor != null);
  const concealed = Boolean(existing && hidden);
  const initial = (value?: number | null) => concealed || value == null ? '' : String(value / 100);
  async function save(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (concealed) return;
    const fields = new FormData(event.currentTarget);
    const billed = parseRupees(formText(fields, 'billed'));
    const minimum = formText(fields, 'minimum');
    const minimumDueMinor = minimum ? parseRupees(minimum) : null;
    const unbilledMinor = useUnbilled ? parseRupees(formText(fields, 'unbilled')) : null;
    if (!statementOn || !dueOn || billed == null || (minimum && minimumDueMinor === null) || (useUnbilled && unbilledMinor === null)) {
      action.setError('Enter the statement dates and any recorded amounts in rupees.'); return;
    }
    const patch = { kind: 'card_due' as const, accountId: account.id, label: existing?.label ?? `${account.label.slice(0, 107)} payment`, amountMinor: billed,
      statementOn, dueOn, minimumDueMinor, unbilledMinor, unbilledOn: useUnbilled ? unbilledOn : null };
    const issue = cardStatementIssue(patch, account, today);
    if (issue) { action.setError(issue); return; }
    if (snapshot.obligations.some(row => row.accountId === account.id && row.statementOn === statementOn && row.id !== existing?.id)) {
      action.setError('This card already has a payment for that statement date.'); return;
    }
    const receipt = await action.doCommand(makeMoneyCommand('money_obligations', existing ? 'update' : 'create', patch, existing?.id, existing?.version),
      { label: 'Card statement details saved' });
    if (receipt) close();
  }
  return <Sheet open title={existing?.statementOn ? 'Edit card statement' : 'Record card statement'} onClose={() => { if (!action.busy) close(); }} className="money-sheet">
    <form className="money-form" onSubmit={save}>
      <p className="money-meta">Use the dates and amounts shown on your card statement. This adds a payment reminder.</p>
      <MoneyDateChoices label="Statement date" name="statementOn" today={today} max={today} value={statementOn} onChange={setStatementOn} required/>
      <MoneyDateChoices label="Payment due date" name="dueOn" today={today} min={statementOn || undefined} value={dueOn} onChange={setDueOn} required/>
      {concealed && <ShowAmounts>Show existing amounts</ShowAmounts>}
      <div className="money-form-columns">
        <Field key={`billed-${concealed}`} name="billed" label="Total billed (₹)" inputMode="decimal" defaultValue={initial(existing?.amountMinor)} required disabled={concealed}/>
        <Field key={`minimum-${concealed}`} name="minimum" label="Minimum due (₹)" inputMode="decimal" defaultValue={initial(existing?.minimumDueMinor)} optional disabled={concealed}/>
      </div>
      <label className="money-check"><input type="checkbox" checked={useUnbilled} onChange={event => setUseUnbilled(event.target.checked)}/> I have a separate unbilled balance</label>
      {useUnbilled && <>
        <Field key={`unbilled-${concealed}`} name="unbilled" label="Unbilled balance (₹)" inputMode="decimal" defaultValue={initial(existing?.unbilledMinor)} required disabled={concealed}/>
        <MoneyDateChoices label="Unbilled balance date" name="unbilledOn" today={today} min={statementOn || undefined} max={today} value={unbilledOn} onChange={setUnbilledOn} required/>
      </>}
      {action.error && <MoneyError>{action.error}</MoneyError>}
      <Button type="submit" variant="primary" loading={action.busy} disabled={concealed}>Save statement details</Button>
    </form>
  </Sheet>;
}

export function AccountDetail({ account, snapshot }: { account: Account; snapshot: MoneySnapshot }) {
  const [editor, setEditor] = useState<'edit' | 'archive' | 'observe' | null>(null);
  const [statementEditor, setStatementEditor] = useState<{ existing?: Obligation } | null>(null);
  const action = useMoneyAction(), navigate = useNavigate();
  const imports = snapshot.imports.filter(batch => batch.accountId === account.id && batch.status === 'committed');
  const evidence = snapshot.evidence.filter(row => row.accountId === account.id).sort((a, b) => b.asOf.localeCompare(a.asOf));
  const today = moneyViewDate(snapshot);
  const source = accountProvenance(account, snapshot.settings.timeZone, today);
  const cardDue = account.kind === 'credit_card' ? activeCardDue(snapshot.obligations, account.id, today) : undefined;
  async function archive() {
    const result = await action.doCommand(makeMoneyCommand('money_accounts', 'archive', {}, account.id, account.version), { label: 'Account archived' });
    if (result) navigate('/money/accounts', { replace: true });
  }
  async function observe(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const amount = parseRupees(formText(new FormData(event.currentTarget), 'amount'));
    if (amount === null) { action.setError('Enter a balance with up to two decimal places.'); return; }
    const receipt = await action.doCommand(makeMoneyCommand('money_accounts', 'observe_balance', {
      ledgerMinor: liability(account) ? -Math.abs(amount) : amount, asOf: new Date().toISOString(), source: 'manual',
    }, account.id, account.version), { label: 'Balance recorded' });
    if (receipt) setEditor(null);
  }
  return <div className="money-stack money-accounts">
    <div className="v7-card money-stack"><h2 className="v7-card-title"><PrivateText>{accountName(account)}</PrivateText></h2>
      <strong className="money-figure-value"><Amount minor={accountAmount(account)} detail/></strong>
      <p className="money-meta">{accountKindLabels[account.kind]} · <span className={source.stale ? 'money-account-warning' : undefined}>{source.label}</span></p>
    </div>
    <div className="money-actions"><Button onClick={() => { action.setError(null); setEditor('observe'); }}>Type balance</Button><MoneyLink to="/money/import" state={{ accountId: account.id }}>Import statement</MoneyLink></div>
    {account.kind === 'credit_card' && <MoneySection title="Card payment"><div className="v7-card money-stack">
      <CardPayment account={account} row={cardDue} today={today}/>
      {cardDue?.statementOn && <p className="money-meta">From your {moneyDate(cardDue.statementOn)} statement details</p>}
      {!account.archived && <div className="money-actions">
        <Button onClick={() => setStatementEditor({ existing: cardDue })}>{cardDue?.statementOn ? 'Edit statement details' : 'Record statement details'}</Button>
        {cardDue?.statementOn && <Button onClick={() => setStatementEditor({})}>Record next statement</Button>}
      </div>}
      {cardDue && <Link className="money-action" to="/money/bills">Manage payment reminders</Link>}
    </div></MoneySection>}
    <div className="money-two-columns">
      <MoneySection title="Evidence"><div className="v7-card money-list">
        {evidence.length ? evidence.slice(0, 12).map(row => <MoneyRow key={row.id} title={<PrivateText>{row.label}</PrivateText>} meta={`${moneyDate(row.asOf)} · ${moneyClock(row.asOf)}`}/>)
          : <p className="money-meta money-card-note">Your entries and balance updates are the evidence for this account.</p>}
      </div></MoneySection>
      <MoneySection title="Reconciliation"><div className="v7-card money-list">
        {imports.length ? imports.map(batch => <MoneyRow key={batch.id} title={`${moneyDate(batch.fromOn)} to ${moneyDate(batch.toOn)}`} to={`/money/import/${batch.id}`}
          meta={<><Amount minor={batch.closingMinor} detail/> closing</>} trailing={batch.proofs.length >= 4 && batch.proofs.every(proof => proof.passed) && !batch.summary?.ignoredCount ? <>Balanced <ProofEnd/></> : undefined}/>)
          : <p className="money-meta money-card-note">A committed statement will show its balance proof here.</p>}
      </div></MoneySection>
    </div>
    <Interest account={account} snapshot={snapshot}/>
    <div className="money-actions"><Button onClick={() => setEditor('edit')}>Edit account</Button>{account.grade !== 'missing' && account.balanceMinor === 0 && !account.archived && <Button variant="ghost" onClick={() => { action.setError(null); setEditor('archive'); }}>Archive account</Button>}</div>
    {editor === 'edit' && <Sheet title="Edit account" open onClose={() => setEditor(null)} className="money-sheet"><AccountEditor snapshot={snapshot} account={account} close={() => setEditor(null)}/></Sheet>}
    {statementEditor && <CardStatementEditor account={account} snapshot={snapshot} existing={statementEditor.existing} close={() => setStatementEditor(null)}/>}
    {editor === 'observe' && <Sheet title="Type balance" open onClose={() => { if (!action.busy) setEditor(null); }} className="money-sheet">
      <form className="money-form" onSubmit={observe}><Field name="amount" label={liability(account) ? 'Amount owed (₹)' : 'Balance now (₹)'} inputMode="decimal" required autoFocus/>
        {action.error && <MoneyError>{action.error}</MoneyError>}<Button variant="primary" type="submit" loading={action.busy}>Record balance</Button>
      </form>
    </Sheet>}
    {editor === 'archive' && <Sheet title="Archive account?" open onClose={() => { if (!action.busy) setEditor(null); }} className="money-sheet" surfaceRole="S5">
      <div className="money-stack"><p>Past entries remain in your ledger.</p>{action.error && <MoneyError>{action.error}</MoneyError>}
        <div className="money-actions"><Button onClick={() => setEditor(null)}>Keep account</Button><Button destructive variant="primary" loading={action.busy} onClick={() => void archive()}>Archive</Button></div>
      </div>
    </Sheet>}
    <Link to="/money/spend" className="money-action">See entries</Link>
  </div>;
}
