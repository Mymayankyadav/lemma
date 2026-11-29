import { Banknote, CreditCard, Landmark, LockKeyhole, Plus, Wallet } from 'lucide-react';
import { useState, type FormEvent } from 'react';
import { Link, useLocation, useNavigate } from 'react-router';
import type { Account, MoneySnapshot } from '../../data/money/contract';
import { makeMoneyCommand } from '../../data/money/value';
import { Button, Field, Sheet } from '../../ui/v7/components';
import { ProofEnd } from '../../ui/v7/ProofEnd';
import { Amount, Grade, MoneyEmpty, MoneyError, MoneyFigure, MoneyLink, MoneyRow, MoneySection, PrivateText, ShowAmounts } from './components';
import { formText, SelectField } from './forms';
import { indiaToday, moneyClock, moneyDate, parseRupees } from './format';
import { useMoneyAction } from './actions';
import { Interest } from './Interest';

export const accountKindLabels: Record<Account['kind'], string> = {
  bank: 'Bank account', cash: 'Cash', upi_lite: 'UPI Lite', credit_card: 'Credit card', wallet: 'Wallet', investment: 'Investment', loan: 'Loan',
  fd: 'Fixed deposit', rd: 'Recurring deposit', ppf: 'PPF', epf: 'EPF', nps: 'NPS', sgb: 'Sovereign Gold Bond',
  gold_physical: 'Physical gold', receivable: 'Money owed to you', payable: 'Money you owe', property: 'Property', other_asset: 'Other asset', bnpl: 'Buy now, pay later',
};
const accountIcons = { cash: Banknote, upi_lite: Wallet, credit_card: CreditCard, wallet: Wallet, bnpl: CreditCard } as const;
const isLiability = (kind: Account['kind']) => ['credit_card', 'loan', 'bnpl', 'payable'].includes(kind);
const liability = (account: Account) => isLiability(account.kind);
const defaultLiquidity = (kind: Account['kind']) => ['fd', 'rd', 'ppf', 'epf', 'nps', 'property', 'sgb'].includes(kind) ? 'locked' : ['gold_physical', 'receivable', 'other_asset'].includes(kind) ? 'delayed' : 'instant';
export function accountName(account?: Account) {
  if (!account) return 'Account unavailable';
  const mask = account.mask?.replace(/[^\dA-Za-z]/g, '').slice(-4);
  return account.label + (mask ? ` ••${mask}` : '');
}
const coverageLabel = (label: string) => ({ manual: 'Your entries', statement: 'Statements', sms: 'Bank alerts', notification: 'Payment notifications' } as Record<string, string>)[label] ?? label;

export function Accounts({ snapshot }: { snapshot: MoneySnapshot }) {
  const accounts = snapshot.accounts.filter(account => !account.archived);
  const sections = [
    { label: 'Can use now', items: accounts.filter(account => !liability(account) && account.liquidity === 'instant' && account.kind !== 'investment') },
    { label: 'Owed', items: accounts.filter(liability) },
    { label: 'Locked', items: accounts.filter(account => !liability(account) && account.liquidity !== 'instant') },
    { label: 'Market', items: accounts.filter(account => account.kind === 'investment' && account.liquidity === 'instant') },
  ];
  return <div className="money-stack">
    <div className="money-between"><ShowAmounts/><MoneyLink to="/money/accounts/new"><Plus aria-hidden="true"/>Add account</MoneyLink></div>
    {!accounts.length && <MoneyEmpty title="No accounts yet">Add a cash, bank or card account to start your ledger.</MoneyEmpty>}
    <div className="money-two-columns">{sections.filter(section => section.items.length).map(section => <MoneySection title={section.label} key={section.label}>
      <div className="v7-card money-list">{section.items.map(account => {
        const Icon = accountIcons[account.kind as keyof typeof accountIcons] ?? (account.liquidity === 'locked' ? LockKeyhole : Landmark);
        return <MoneyRow key={account.id} title={<PrivateText>{accountName(account)}</PrivateText>} leading={<Icon/>} to={`/money/accounts/${account.id}`}
          meta={coverageLabel(account.coverage)} trailing={<><Amount minor={account.grade === 'missing' ? null : account.availableMinor ?? account.balanceMinor}/><Grade grade={account.grade} asOf={account.asOf}/></>}/>;
      })}</div>
    </MoneySection>)}</div>
    {accounts.length > 0 && <MoneyLink to="/money/import">Import a statement</MoneyLink>}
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
        openingOn: formText(form, 'openingOn') || indiaToday(), liquidity, includeInAvailable: liquidity === 'instant' && (kind !== 'investment' && kind !== 'loan' && kind !== 'payable') });
    const receipt = await action.doCommand(command, { label: account ? 'Account updated' : 'Account added' });
    if (receipt) { if (close) close(); else navigate(`/money/accounts/${command.target.id}`, { replace: true }); }
  }
  return <form onSubmit={save} className="money-form">
    <Field name="label" label="Account name" defaultValue={account?.label} maxLength={120} placeholder="e.g. Cash" required autoFocus/>
    <div className="money-form-columns">
      {!account && <SelectField name="kind" label="Account type" value={kind} onChange={event => setKind(event.target.value as Account['kind'])}>
        {Object.entries(accountKindLabels).map(([key, label]) => <option key={key} value={key}>{label}</option>)}
      </SelectField>}
      {kind !== 'cash' && kind !== 'upi_lite' && <Field name="mask" label="Last four digits" inputMode="numeric" maxLength={4} minLength={4} pattern="[0-9]{4}" defaultValue={account?.mask?.replace(/\D/g, '').slice(-4)} optional/>}
    </div>
    {!account && <div className="money-form-columns"><Field name="balance" inputMode="decimal" label={isLiability(kind) ? 'Opening amount owed (₹)' : 'Opening balance (₹)'} placeholder="0.00"/>
      <Field name="openingOn" label="Balance date" type="date" defaultValue={snapshot.mode === 'demo' ? snapshot.asOf.slice(0, 10) : indiaToday()} required/></div>}
    {!account && kind === 'investment' && <SelectField name="liquidity" label="When you can use it" defaultValue="instant"><option value="instant">Available to sell</option><option value="locked">Locked</option><option value="delayed">Takes time</option></SelectField>}
    {due && <div className="money-form-columns"><Field name="statementDay" label="Statement day" type="number" min={1} max={31} defaultValue={account?.statementDay ?? ''} optional/>
      <Field name="dueDay" label="Payment day" type="number" min={1} max={31} defaultValue={account?.dueDay ?? ''} optional/></div>}
    {action.error && <MoneyError>{action.error}</MoneyError>}
    <Button type="submit" variant="primary" loading={action.busy}>{account ? 'Save account' : 'Add account'}</Button>
  </form>;
}

export function AccountDetail({ account, snapshot }: { account: Account; snapshot: MoneySnapshot }) {
  const [editor, setEditor] = useState<'edit' | 'archive' | 'observe' | null>(null);
  const action = useMoneyAction(), navigate = useNavigate();
  const imports = snapshot.imports.filter(batch => batch.accountId === account.id && batch.status === 'committed');
  const evidence = snapshot.evidence.filter(row => row.accountId === account.id).sort((a, b) => b.asOf.localeCompare(a.asOf));
  const fact = { value: account.grade === 'missing' ? null : account.availableMinor ?? account.balanceMinor, unit: 'INR_minor', grade: account.grade,
    asOf: account.asOf, basis: evidence.slice(0, 5).map(row => row.label), note: coverageLabel(account.coverage) };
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
  return <div className="money-stack">
    <MoneyFigure hero label={accountName(account)} fact={fact} detail correction="/money/import"/>
    <p className="money-meta">{accountKindLabels[account.kind]} · {coverageLabel(account.coverage)}{account.dueDay ? ` · due on day ${account.dueDay}` : ''}</p>
    <div className="money-actions"><Button onClick={() => { action.setError(null); setEditor('observe'); }}>Type balance</Button><MoneyLink to="/money/import" state={{ accountId: account.id }}>Import statement</MoneyLink></div>
    <div className="money-two-columns">
      <MoneySection title="Evidence"><div className="v7-card money-list">
        {evidence.length ? evidence.slice(0, 12).map(row => <MoneyRow key={row.id} title={<PrivateText>{row.label}</PrivateText>} meta={`${moneyDate(row.asOf)} · ${moneyClock(row.asOf)}`} trailing={<Grade grade={row.grade} asOf={row.asOf}/>}/>)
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
