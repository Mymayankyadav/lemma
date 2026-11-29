import { Filter, Plus, ReceiptText } from 'lucide-react';
import { useState, type FormEvent } from 'react';
import { useQuery } from '@tanstack/react-query';
import { Link, useLocation, useNavigate } from 'react-router';
import { authOwner } from '../../data/authBoundary';
import { getMoneyApi } from '../../data/money';
import { parseMoneyCapture, takeMoneyCaptureText } from '../../data/money/capture';
import type { Entry, EntryQuery, MoneySnapshot } from '../../data/money/contract';
import { makeMoneyCommand } from '../../data/money/value';
import { Button, Field, Segmented, Sheet } from '../../ui/v7/components';
import { Amount, Grade, MoneyEmpty, MoneyError, MoneyFigure, MoneyLink, MoneyLoading, MoneyRow, MoneySection, PrivateText, ShowAmounts, useMoneyPrivacy } from './components';
import { accountName } from './Accounts';
import { useMoneyAction } from './actions';
import { formText, SelectField, TextareaField } from './forms';
import { indiaToday, maskMoney, moneyClock, moneyDate, parseRupees } from './format';

const dateFor = (snapshot: MoneySnapshot) => snapshot.mode === 'demo' ? snapshot.asOf.slice(0, 10) : indiaToday();
const entryName = (entry: Entry) => entry.kind === 'transfer' ? 'Transfer' : entry.merchantText || (entry.kind === 'reversal' ? 'Reversal' : 'Entry');
const categoryName = (snapshot: MoneySnapshot, id: string | null) => snapshot.categories.find(row => row.id === id)?.label ?? 'Uncategorised';
const kindNames: Record<Entry['kind'], string> = { expense: 'Spent', income: 'Received', transfer: 'Transfer', opening: 'Opening balance', reversal: 'Reversal' };

export function EntryRow({ row, snapshot }: { row: Entry; snapshot: MoneySnapshot }) {
  const account = snapshot.accounts.find(account => account.id === row.accountId);
  const other = row.kind === 'transfer' ? row.postings.find(posting => posting.accountId && posting.accountId !== row.accountId) : undefined;
  const target = other ? snapshot.accounts.find(account => account.id === other.accountId) : undefined;
  const details = [accountName(account), target ? `→ ${accountName(target)}` : categoryName(snapshot, row.categoryId),
    row.status === 'reversed' ? 'Reversed' : row.status === 'draft' ? 'Pending' : null].filter(Boolean).join(' · ');
  return <MoneyRow leading={<ReceiptText/>} title={<PrivateText>{entryName(row)}</PrivateText>} meta={<PrivateText>{details}</PrivateText>}
    to={`/money/spend/e/${row.id}`} trailing={<><Amount minor={row.amountMinor} signed/><Grade grade={row.grade} asOf={row.createdAt}/></>}/>;
}

export function Entries({ snapshot }: { snapshot: MoneySnapshot }) {
  const today = dateFor(snapshot);
  const [query, setQuery] = useState<EntryQuery>({ fromOn: `${today.slice(0, 7)}-01` });
  const [cursors, setCursors] = useState<(string | undefined)[]>([undefined]);
  const [filters, setFilters] = useState(false);
  const [validation, setValidation] = useState('');
  const cursor = cursors[cursors.length - 1];
  const read = useQuery({ queryKey: ['money', snapshot.mode === 'live' ? authOwner() : 'demo', 'entries', query, cursor],
    queryFn: () => getMoneyApi().listEntries({ ...query, cursor, limit: 50 }), retry: false });
  const days = new Map<string, Entry[]>();
  for (const row of read.data?.items ?? []) {
    const day = days.get(row.valueOn) ?? [];
    day.push(row);
    days.set(row.valueOn, day);
  }
  function filter(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const fields = new FormData(event.currentTarget);
    const fromOn = formText(fields, 'fromOn'), toOn = formText(fields, 'toOn');
    if (fromOn && toOn && (fromOn > toOn || Date.parse(toOn) - Date.parse(fromOn) > 400 * 86_400_000)) { setValidation('Choose dates in order, within 400 days.'); return; }
    setQuery({ fromOn: fromOn || undefined, toOn: toOn || undefined, accountId: formText(fields, 'accountId') || undefined,
      categoryId: formText(fields, 'categoryId') || undefined, kind: (formText(fields, 'kind') || undefined) as Entry['kind'] | undefined, text: formText(fields, 'text') || undefined });
    setCursors([undefined]); setFilters(false);
  }
  return <div className="money-stack">
    <div className="money-between"><ShowAmounts/><div className="money-wrap"><Button onClick={() => { setValidation(''); setFilters(true); }}><Filter size={17} aria-hidden="true"/> Filters</Button>
      <MoneyLink to="/money/log"><Plus aria-hidden="true"/>Log spend</MoneyLink></div></div>
    {read.isPending ? <MoneyLoading/> : read.error ? <MoneyError retry={() => void read.refetch()}>Entries could not be loaded.</MoneyError> : read.data && <>
      <p className="money-meta">{read.data.total} {read.data.total === 1 ? 'entry' : 'entries'} · <Amount minor={-Math.abs(read.data.totals.debitMinor)} signed/> spent · <Amount minor={Math.abs(read.data.totals.creditMinor)} signed/> received</p>
      {!days.size && <MoneyEmpty title="No entries in this view">Change the filters or log a spend.</MoneyEmpty>}
      {[...days].map(([day, rows]) => <MoneySection key={day} title={moneyDate(day)}><div className="v7-card money-list">{rows.map(row => <EntryRow key={row.id} row={row} snapshot={snapshot}/>)}</div></MoneySection>)}
      {Boolean(read.data.nextCursor || cursors.length > 1) && <div className="money-actions">
        <Button disabled={cursors.length < 2} onClick={() => { setCursors(old => old.slice(0, -1)); window.scrollTo({ top: 0 }); }}>Previous entries</Button>
        <Button disabled={!read.data.nextCursor} onClick={() => { setCursors(old => [...old, read.data!.nextCursor ?? undefined]); window.scrollTo({ top: 0 }); }}>More entries</Button>
      </div>}
    </>}
    {filters && <Sheet open title="Filter entries" onClose={() => setFilters(false)} className="money-sheet">
      <form className="money-form" onSubmit={filter}>
        <Field label="Merchant or note" name="text" defaultValue={query.text} maxLength={120} autoFocus/>
        <div className="money-form-columns"><Field label="From" name="fromOn" type="date" defaultValue={query.fromOn}/><Field label="To" name="toOn" type="date" defaultValue={query.toOn}/></div>
        <div className="money-form-columns"><SelectField name="accountId" label="Account" defaultValue={query.accountId ?? ''}><option value="">All accounts</option>
          {snapshot.accounts.map(account => <option key={account.id} value={account.id}>{accountName(account)}</option>)}
        </SelectField><SelectField name="categoryId" label="Category" defaultValue={query.categoryId ?? ''}><option value="">All categories</option>
          {snapshot.categories.map(category => <option key={category.id} value={category.id}>{category.label}</option>)}
        </SelectField></div>
        <SelectField name="kind" label="Entry type" defaultValue={query.kind ?? ''}><option value="">Every type</option>{Object.entries(kindNames).filter(([key]) => key !== 'opening').map(([key, label]) => <option key={key} value={key}>{label}</option>)}</SelectField>
        {validation && <MoneyError>{validation}</MoneyError>}
        <div className="money-actions"><Button onClick={() => { setQuery({}); setCursors([undefined]); setFilters(false); }}>Clear filters</Button><Button variant="primary" type="submit">Apply filters</Button></div>
      </form>
    </Sheet>}
  </div>;
}

export function LogSpend({ snapshot, replace }: { snapshot: MoneySnapshot; replace?: Entry }) {
  const { state } = useLocation(), navigate = useNavigate();
  const { hidden } = useMoneyPrivacy();
  const action = useMoneyAction();
  const [text, setText] = useState(() => replace ? '' : takeMoneyCaptureText() || (typeof state?.text === 'string' ? state.text : ''));
  const [formVersion, setFormVersion] = useState(0);
  const initial = parseMoneyCapture(text, snapshot.accounts, snapshot.categories, dateFor(snapshot));
  const accounts = snapshot.accounts.filter(account => !account.archived);
  const [type, setType] = useState(replace ? kindNames[replace.kind] : initial.income ? 'Received' : 'Spent');
  async function save(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const fields = new FormData(event.currentTarget);
    const input = parseRupees(formText(fields, 'amount'));
    const accountId = formText(fields, 'accountId'), valueOn = formText(fields, 'valueOn');
    if (input === null || input <= 0 || !accountId || !valueOn) { action.setError('Enter a positive amount, an account and an entry date.'); return; }
    const amountMinor = type === 'Received' ? input : -input;
    const raw = { accountId, valueOn, amountMinor, currency: 'INR', merchantText: formText(fields, 'merchantText'), noteText: formText(fields, 'noteText'), categoryId: formText(fields, 'categoryId') || null };
    const toAccountId = formText(fields, 'toAccountId');
    const reasonText = formText(fields, 'reasonText');
    if (type === 'Transfer' && (!toAccountId || accountId === toAccountId)) { action.setError('Choose two different accounts.'); return; }
    if (replace && !reasonText) { action.setError('Enter a reason for the replacement.'); return; }
    const command = replace ? makeMoneyCommand('money_entries', 'replace', { ...raw, reasonText }, replace.id, replace.version)
      : type === 'Transfer' ? makeMoneyCommand('money_entries', 'create_transfer', { fromAccountId: accountId, toAccountId, amountMinor: input, valueOn, noteText: raw.noteText })
      : makeMoneyCommand('money_entries', 'create_manual', raw);
    const receipt = await action.doCommand(command, { label: replace ? 'Entry replaced' : type === 'Transfer' ? 'Transfer added' : type === 'Received' ? 'Money received' : 'Spend logged',
      ...(!replace ? { undo: () => makeMoneyCommand('money_entries', 'reverse', { reasonText: 'Undo entry' }, command.target.id, 1) } : {}) });
    if (receipt) navigate('/money/spend', { replace: true });
  }
  if (!accounts.length) return <MoneyEmpty title="Add an account to log money" action={<MoneyLink to="/money/accounts/new" primary>Add account</MoneyLink>}>Choose the account where this entry belongs.</MoneyEmpty>;
  const defaultAmount = replace ? hidden ? '' : String(Math.abs(replace.amountMinor) / 100) : initial.amountMinor !== null ? String(Math.abs(initial.amountMinor) / 100) : '';
  return <div className="money-stack">
    {!replace && <div className="v7-card money-form"><Field value={text} onChange={event => setText(event.target.value)} label="Quick entry" placeholder="₹120 chai cash" maxLength={500}/>
      <Button onClick={() => { setType(initial.income ? 'Received' : 'Spent'); setFormVersion(old => old + 1); }} disabled={!text.trim()}>Use these details</Button></div>}
    <form className="v7-card money-form" onSubmit={save} key={formVersion}>
      <Segmented label="Entry type" options={replace ? ['Spent', 'Received'] : ['Spent', 'Received', 'Transfer']} value={type} onChange={setType}/>
      {replace && hidden && <ShowAmounts>Show original amount</ShowAmounts>}
      <div className="money-form-columns"><Field key={replace ? `replace-${hidden}` : 'amount'} name="amount" label="Amount (₹)" inputMode="decimal" required defaultValue={defaultAmount}/>
        <Field name="valueOn" type="date" label="Date" required defaultValue={replace?.valueOn ?? initial.valueOn}/></div>
      <div className="money-form-columns"><SelectField name="accountId" label={type === 'Transfer' ? 'From account' : 'Account'} required defaultValue={replace?.accountId ?? initial.accountId ?? (accounts.length === 1 ? accounts[0].id : '')}>
        <option value="">Choose account</option>{accounts.map(account => <option key={account.id} value={account.id}>{accountName(account)}</option>)}
      </SelectField>{type === 'Transfer' ? <SelectField name="toAccountId" label="To account" required><option value="">Choose account</option>{accounts.map(account => <option key={account.id} value={account.id}>{accountName(account)}</option>)}</SelectField>
        : <SelectField name="categoryId" label="Category" defaultValue={replace?.categoryId ?? initial.categoryId ?? ''}><option value="">Uncategorised</option>{snapshot.categories.map(category => <option key={category.id} value={category.id}>{category.label}</option>)}</SelectField>}</div>
      {type !== 'Transfer' && <Field label={type === 'Received' ? 'From' : 'Merchant or item'} name="merchantText" maxLength={120}
        defaultValue={replace ? (hidden ? maskMoney(replace.merchantText) : replace.merchantText) : initial.noteText} optional/>}
      <TextareaField label="Note" name="noteText" maxLength={2000} defaultValue={replace && !hidden ? replace.noteText : ''}/>
      {replace && <Field name="reasonText" label="Reason for replacement" maxLength={600} required/>}
      {action.error && <MoneyError>{action.error}</MoneyError>}
      <Button type="submit" variant="primary" loading={action.busy}>{replace ? 'Replace entry' : type === 'Received' ? 'Record money received' : type === 'Transfer' ? 'Record transfer' : 'Add spend'}</Button>
    </form>
  </div>;
}

export function EntryDetail({ snapshot, id, replace = false }: { snapshot: MoneySnapshot; id: string; replace?: boolean }) {
  const saved = snapshot.entries.find(entry => entry.id === id);
  const read = useQuery({ queryKey: ['money', snapshot.mode === 'live' ? authOwner() : 'demo', 'entry', id], queryFn: () => getMoneyApi().getEntry(id),
    enabled: !saved, retry: false });
  const row = saved ?? read.data;
  if (!row && read.isPending) return <MoneyLoading/>;
  if (!row) return <MoneyEmpty title="Entry unavailable" action={<MoneyLink to="/money/spend">See entries</MoneyLink>}/>;
  if (replace) return <LogSpend snapshot={snapshot} replace={row}/>;
  return <EntryContent snapshot={snapshot} row={row}/>;
}

function EntryContent({ snapshot, row }: { snapshot: MoneySnapshot; row: Entry }) {
  const [editor, setEditor] = useState<'category' | 'reverse' | null>(null), navigate = useNavigate();
  const action = useMoneyAction();
  const account = snapshot.accounts.find(account => account.id === row.accountId);
  const editable = row.status === 'posted' && row.kind !== 'opening';
  async function classify(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const categoryId = formText(new FormData(event.currentTarget), 'categoryId') || null;
    const result = await action.doCommand(makeMoneyCommand('money_entries', 'classify', { categoryId }, row.id, row.version), { label: 'Category updated' });
    if (result) setEditor(null);
  }
  async function reverse(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const reasonText = formText(new FormData(event.currentTarget), 'reasonText');
    if (!reasonText) { action.setError('Enter a reason for reversing the entry.'); return; }
    const result = await action.doCommand(makeMoneyCommand('money_entries', 'reverse', { reasonText }, row.id, row.version), { label: 'Reversed', undo: receipt => {
      const reversal = receipt.changed.find(change => change.resource === 'money_entries' && change.id !== row.id);
      return reversal ? makeMoneyCommand('money_entries', 'reverse', { reasonText: 'Undo reversal' }, reversal.id, reversal.version) : null;
    } });
    if (result) { setEditor(null); navigate('/money/spend', { replace: true }); }
  }
  return <div className="money-stack">
    <MoneyFigure hero label={kindNames[row.kind]} fact={{ value: row.amountMinor, unit: 'INR_minor', grade: row.grade,
      asOf: row.createdAt, basis: [row.importBatchId ? 'Statement import' : row.grade === 'reported' ? 'Entry you recorded' : 'Linked source evidence'] }} detail/>
    <p className="money-row-title"><PrivateText>{entryName(row)}</PrivateText> · {categoryName(snapshot, row.categoryId)}</p>
    <p className="money-meta">{moneyDate(row.valueOn)} · {moneyClock(row.createdAt)} · <PrivateText>{accountName(account)}</PrivateText></p>
    <MoneySection title="Evidence"><div className="v7-card money-list">
      <MoneyRow title={row.importBatchId ? 'Statement import' : row.grade === 'reported' ? 'Recorded in Lemma' : 'Source evidence'} meta={`${moneyDate(row.createdAt)} · ${moneyClock(row.createdAt)}`} trailing={<Grade grade={row.grade} asOf={row.createdAt}/>}/>
      {row.reversesEntryId && <MoneyRow title="Original entry" to={`/money/spend/e/${row.reversesEntryId}`}/>}
      {row.importBatchId && <MoneyRow title="Statement proof" to={`/money/import/${row.importBatchId}`}/>}
    </div></MoneySection>
    <div className="v7-card money-list">
      <MoneyRow title="Category" meta={categoryName(snapshot, row.categoryId)} onClick={editable && row.kind !== 'transfer' && row.kind !== 'reversal' ? () => { action.setError(null); setEditor('category'); } : undefined}/>
      {!!row.splits.length && <MoneyRow title="Split" meta={row.splits.map(split => categoryName(snapshot, split.categoryId)).join(' · ')}/>}
      {row.noteText && <MoneyRow title="Note" meta={<PrivateText>{row.noteText}</PrivateText>}/>}
    </div>
    {editable && <div className="money-actions"><Button onClick={() => { action.setError(null); setEditor('reverse'); }}>Reverse…</Button>
      {row.kind !== 'transfer' && row.kind !== 'reversal' && <MoneyLink to={`/money/spend/e/${row.id}/replace`}>Replace…</MoneyLink>}</div>}
    {editor === 'category' && <Sheet open title="Change category" onClose={() => { if (!action.busy) setEditor(null); }} className="money-sheet">
      <form className="money-form" onSubmit={classify}><SelectField label="Category" name="categoryId" defaultValue={row.categoryId ?? ''}><option value="">Uncategorised</option>
        {snapshot.categories.map(category => <option key={category.id} value={category.id}>{category.label}</option>)}</SelectField>
        {action.error && <MoneyError>{action.error}</MoneyError>}<Button type="submit" variant="primary" loading={action.busy}>Save category</Button>
      </form>
    </Sheet>}
    {editor === 'reverse' && <Sheet open title="Reverse this entry?" onClose={() => { if (!action.busy) setEditor(null); }} className="money-sheet" surfaceRole="S5">
      <form className="money-form" onSubmit={reverse}><p>The original and its reversal will both stay in your ledger.</p>
        <Field name="reasonText" label="Reason" autoFocus maxLength={600} required/>{action.error && <MoneyError>{action.error}</MoneyError>}
        <Button type="submit" variant="primary" destructive loading={action.busy}>Reverse entry</Button>
      </form>
    </Sheet>}
    <Link to="/money/spend" className="money-action">Back to entries</Link>
  </div>;
}

export function MoneyReview({ snapshot }: { snapshot: MoneySnapshot }) {
  const pending = snapshot.entries.filter(row => row.status === 'draft' || row.status === 'posted' && row.kind === 'expense' && (!row.categoryId || categoryName(snapshot, row.categoryId) === 'Uncategorised')).slice(0, 5);
  const recent = snapshot.wishlist.filter(row => row.status === 'waiting' && row.checkOn <= dateFor(snapshot)).slice(0, 5 - pending.length);
  return <div className="money-stack"><div className="money-between"><p className="money-meta">{pending.length + recent.length} of 5 to review</p><ShowAmounts/></div>
    {pending.length === 0 && recent.length === 0 ? <MoneyEmpty title="You’re caught up">New evidence and decisions that need you will appear here.</MoneyEmpty>
      : <><div className="v7-card money-list">{pending.map(row => <EntryRow key={row.id} row={row} snapshot={snapshot}/>)}
        {recent.map(row => <MoneyRow key={row.id} title={<PrivateText>{row.title}</PrivateText>} meta="Still want it?" to="/money/wishlist" trailing={<Amount minor={row.amountMinor}/>}/>)}</div></>}
  </div>;
}
