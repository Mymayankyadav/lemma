import { Filter, Plus, ReceiptText } from 'lucide-react';
import { useRef, useState, type FormEvent } from 'react';
import { useQuery } from '@tanstack/react-query';
import { Link, useLocation, useNavigate } from 'react-router';
import { purchaseWhatIf } from '../../../supabase/functions/_shared/money/forecast';
import { authGeneration, authOwner } from '../../data/authBoundary';
import { getMoneyApi } from '../../data/money';
import { parseMoneyCapture } from '../../data/money/capture';
import type { Entry, EntryQuery, EvidenceGrade, MoneyCommand, MoneySnapshot } from '../../data/money/contract';
import { canQueueMoneyCommand, queueMoneyCommand } from '../../data/money/outbox';
import { makeMoneyCommand, merchantLookupName } from '../../data/money/value';
import { Button, Field, Segmented, Sheet } from '../../ui/v7/components';
import { useOnline } from '../../ui/v7/savedCopy';
import { useToast } from '../../ui/Toast';
import { Amount, Grade, MoneyEmpty, MoneyError, MoneyFigure, MoneyLink, MoneyLoading, MoneyRow, MoneySection, PrivateText, ShowAmounts, useMoneyPrivacy } from './components';
import { accountName } from './Accounts';
import { useMoneyAction } from './actions';
import { InsightReview, useInsightReview } from './InsightReview';
import { OfflineEntries } from './OfflineEntries';
import { formText, SelectField, TextareaField, useMoneyCaptureDraft } from './forms';
import { indiaToday, moneyClock, moneyDate, parseRupees } from './format';

const dateFor = (snapshot: MoneySnapshot) => snapshot.mode === 'demo' ? snapshot.asOf.slice(0, 10) : indiaToday();
const entryName = (entry: Entry) => entry.kind === 'transfer' ? 'Transfer' : entry.merchantText || (entry.kind === 'reversal' ? 'Reversal' : 'Entry');
const categoryName = (snapshot: MoneySnapshot, id: string | null) => snapshot.categories.find(row => row.id === id)?.label ?? 'Uncategorised';
const kindNames: Record<Entry['kind'], string> = { expense: 'Spent', income: 'Received', transfer: 'Transfer', opening: 'Opening balance', reversal: 'Reversal' };
const grades: Record<EvidenceGrade, string> = { confirmed: 'Confirmed', derived: 'Derived', alert: 'Bank alert', reported: 'You said', estimated: 'Estimated', stale: 'Stale', missing: 'Missing' };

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
  const location = useLocation();
  const [query, setQuery] = useState<EntryQuery>(() => {
    const id = new URLSearchParams(location.search).get('merchant');
    const merchant = merchantLookupName(snapshot.entries.find(row => row.id === id)?.merchantText);
    const month = today.slice(0, 7), savedOn: unknown = location.state?.moneyEntryOn;
    if (typeof savedOn === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(savedOn) && !savedOn.startsWith(month)) {
      const fromOn = `${savedOn.slice(0, 7)}-01`;
      const monthEnd = new Date(`${fromOn}T12:00:00Z`);
      if (Number.isFinite(monthEnd.getTime())) {
        monthEnd.setUTCMonth(monthEnd.getUTCMonth() + 1, 0);
        return { fromOn, toOn: monthEnd.toISOString().slice(0, 10), merchantName: merchant ?? undefined };
      }
    }
    return { fromOn: `${month}-01`, merchantName: merchant ?? undefined };
  });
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
    setQuery({ fromOn: fromOn || undefined, toOn: toOn || undefined, merchantName: query.merchantName, accountId: formText(fields, 'accountId') || undefined,
      categoryId: formText(fields, 'categoryId') || undefined, kind: (formText(fields, 'kind') || undefined) as Entry['kind'] | undefined,
      grade: (formText(fields, 'grade') || undefined) as EvidenceGrade | undefined, text: formText(fields, 'text') || undefined });
    setCursors([undefined]); setFilters(false);
  }
  return <div className="money-stack">
    <div className="money-between"><ShowAmounts/><div className="money-wrap"><Button onClick={() => { setValidation(''); setFilters(true); }}><Filter size={17} aria-hidden="true"/> Filters</Button>
      <MoneyLink to="/money/log"><Plus aria-hidden="true"/>Log spend</MoneyLink></div></div>
    {query.merchantName && <div className="money-wrap"><p className="money-meta">Merchant · <PrivateText>{query.merchantName}</PrivateText></p>
      <Button variant="ghost" onClick={() => { setQuery(old => ({ ...old, merchantName: undefined })); setCursors([undefined]); }}>Clear merchant filter</Button></div>}
    {snapshot.mode === 'live' && <OfflineEntries key={authOwner() ?? 'anonymous'}/>}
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
          {snapshot.accounts.map(account => <option key={account.id} value={account.id}><PrivateText>{accountName(account)}</PrivateText></option>)}
        </SelectField><SelectField name="categoryId" label="Category" defaultValue={query.categoryId ?? ''}><option value="">All categories</option>
          {snapshot.categories.map(category => <option key={category.id} value={category.id}><PrivateText>{category.label}</PrivateText></option>)}
        </SelectField></div>
        <div className="money-form-columns"><SelectField name="kind" label="Entry type" defaultValue={query.kind ?? ''}><option value="">Every type</option>{Object.entries(kindNames).filter(([key]) => key !== 'opening').map(([key, label]) => <option key={key} value={key}>{label}</option>)}</SelectField>
          <SelectField name="grade" label="Evidence grade" defaultValue={query.grade ?? ''}><option value="">Every grade</option>{Object.entries(grades).map(([key, label]) => <option key={key} value={key}>{label}</option>)}</SelectField></div>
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
  const online = useOnline();
  const toast = useToast();
  const attempt = useRef<{ patch: string; command: MoneyCommand } | null>(null);
  const submitting = useRef(false);
  const [savingOffline, setSavingOffline] = useState(false);
  const captureDraft = useMoneyCaptureDraft(replace ? null : '/money/log');
  const [text, setText] = useState(() => replace ? '' : captureDraft || (typeof state?.text === 'string' ? state.text : ''));
  const [formVersion, setFormVersion] = useState(0);
  const initial = parseMoneyCapture(text, snapshot.accounts, snapshot.categories, dateFor(snapshot));
  const accounts = snapshot.accounts.filter(account => !account.archived);
  const [type, setType] = useState(replace ? kindNames[replace.kind] : initial.income ? 'Received' : 'Spent');
  const [amountText, setAmountText] = useState(() => initial.amountMinor !== null ? String(Math.abs(initial.amountMinor) / 100) : '');
  const amountDraft = parseRupees(amountText), safeToday = snapshot.todayAllowance?.value;
  const impact = !replace && type === 'Spent' && amountDraft !== null && amountDraft > 0 && typeof safeToday === 'number'
    ? purchaseWhatIf({ safeToSpendMinor: safeToday, amountMinor: amountDraft }) : null;
  async function save(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (submitting.current) return;
    const fields = new FormData(event.currentTarget);
    const input = parseRupees(formText(fields, 'amount'));
    const accountId = formText(fields, 'accountId'), valueOn = formText(fields, 'valueOn');
    if (input === null || input <= 0 || !accountId || !valueOn) { action.setError('Enter a positive amount, an account and an entry date.'); return; }
    const amountMinor = type === 'Received' ? input : -input;
    const raw = { accountId, valueOn, amountMinor, currency: 'INR', merchantText: formText(fields, 'merchantText') || (replace && hidden ? replace.merchantText : ''),
      noteText: formText(fields, 'noteText') || (replace && hidden ? replace.noteText : ''), categoryId: formText(fields, 'categoryId') || null };
    const toAccountId = formText(fields, 'toAccountId');
    const reasonText = formText(fields, 'reasonText');
    if (type === 'Transfer' && (!toAccountId || accountId === toAccountId)) { action.setError('Choose two different accounts.'); return; }
    if (replace && !reasonText) { action.setError('Enter a reason for the replacement.'); return; }
    const draft = replace ? makeMoneyCommand('money_entries', 'replace', { ...raw, reasonText }, replace.id, replace.version)
      : type === 'Transfer' ? makeMoneyCommand('money_entries', 'create_transfer', { fromAccountId: accountId, toAccountId, amountMinor: input, valueOn, noteText: raw.noteText })
      : makeMoneyCommand('money_entries', 'create_manual', raw);
    const patch = JSON.stringify([draft.operation, draft.expectedVersion, draft.patch]);
    const command = attempt.current?.patch === patch ? attempt.current.command : draft;
    attempt.current = { patch, command };
    const generation = authGeneration();
    const canQueue = snapshot.mode === 'live' && canQueueMoneyCommand(command);
    submitting.current = true;
    const showEntryMonth = () => navigate('/money/spend', { replace: true, state: { moneyEntryOn: valueOn } });
    async function saveOffline() {
      if (!canQueue) { action.setError('Connect to save this entry.'); return; }
      if (generation !== authGeneration()) return;
      setSavingOffline(true);
      action.setError(null);
      try {
        await queueMoneyCommand(command);
        if (generation !== authGeneration()) return;
        toast('Entry queued on this device');
        showEntryMonth();
      } catch { action.setError('Could not queue this entry. Keep the details here and try again when connected.'); }
      finally { setSavingOffline(false); }
    }
    try {
      if (snapshot.mode === 'live' && !navigator.onLine) { await saveOffline(); return; }
      const receipt = await action.doCommand(command, { label: replace ? 'Entry replaced' : type === 'Transfer' ? 'Transfer added' : type === 'Received' ? 'Money received' : 'Spend logged',
        ...(!replace ? { undo: () => makeMoneyCommand('money_entries', 'reverse', { reasonText: 'Undo entry' }, command.target.id, 1) } : {}) });
      if (generation !== authGeneration()) return;
      if (receipt) showEntryMonth();
      else if (canQueue && !navigator.onLine) await saveOffline();
    } finally { submitting.current = false; }
  }
  if (!accounts.length) return <MoneyEmpty title="Add an account to log money" action={<MoneyLink to="/money/accounts/new" primary>Add account</MoneyLink>}>Choose the account where this entry belongs.</MoneyEmpty>;
  const defaultAmount = replace ? hidden ? '' : String(Math.abs(replace.amountMinor) / 100) : initial.amountMinor !== null ? String(Math.abs(initial.amountMinor) / 100) : '';
  return <div className="money-stack">
    {!replace && <div className="v7-card money-form"><Field value={text} onChange={event => setText(event.target.value)} label="Quick entry" placeholder="₹120 chai cash" maxLength={500}/>
      <Button onClick={() => { setType(initial.income ? 'Received' : 'Spent'); setAmountText(initial.amountMinor !== null ? String(Math.abs(initial.amountMinor) / 100) : ''); setFormVersion(old => old + 1); }} disabled={!text.trim()}>Use these details</Button></div>}
    <form className="v7-card money-form" onSubmit={save} key={formVersion}>
      <Segmented label="Entry type" options={replace ? ['Spent', 'Received'] : ['Spent', 'Received', 'Transfer']} value={type} onChange={setType}/>
      {replace && hidden && <ShowAmounts>Show original amount</ShowAmounts>}
      <div className="money-form-columns"><Field key={replace ? `replace-${hidden}` : 'amount'} name="amount" label="Amount (₹)" inputMode="decimal" required
        {...(replace ? { defaultValue: defaultAmount } : { value: amountText, onChange: (event: React.ChangeEvent<HTMLInputElement>) => setAmountText(event.target.value) })}/>
        <Field name="valueOn" type="date" label="Date" required defaultValue={replace?.valueOn ?? initial.valueOn}/></div>
      <div className="money-form-columns"><SelectField name="accountId" label={type === 'Transfer' ? 'From account' : 'Account'} required defaultValue={replace?.accountId ?? initial.accountId ?? (accounts.length === 1 ? accounts[0].id : '')}>
        <option value="">Choose account</option>{accounts.map(account => <option key={account.id} value={account.id}><PrivateText>{accountName(account)}</PrivateText></option>)}
      </SelectField>{type === 'Transfer' ? <SelectField name="toAccountId" label="To account" required><option value="">Choose account</option>{accounts.map(account => <option key={account.id} value={account.id}><PrivateText>{accountName(account)}</PrivateText></option>)}</SelectField>
        : <SelectField name="categoryId" label="Category" defaultValue={replace?.categoryId ?? initial.categoryId ?? ''}><option value="">Uncategorised</option>{snapshot.categories.map(category => <option key={category.id} value={category.id}><PrivateText>{category.label}</PrivateText></option>)}</SelectField>}</div>
      {type !== 'Transfer' && <Field label={type === 'Received' ? 'From' : 'Merchant or item'} name="merchantText" maxLength={120}
        defaultValue={replace ? (hidden ? '' : replace.merchantText) : initial.noteText} optional/>}
      <TextareaField label="Note" name="noteText" maxLength={2000} defaultValue={replace && !hidden ? replace.noteText : ''}/>
      {replace && <Field name="reasonText" label="Reason for replacement" maxLength={600} required/>}
      {impact && <><p className="money-wrap money-meta" aria-live="polite">Safe today after this <Amount minor={impact.afterMinor}/><Grade grade="estimated"/></p>{hidden && <ShowAmounts/>}</>}
      {action.error && <MoneyError>{action.error}</MoneyError>}
      {snapshot.mode === 'live' && !online && <p className="money-meta">{replace || type === 'Transfer' ? 'Connect to save this change.' : 'This entry will stay on this device until it can sync.'}</p>}
      <Button type="submit" variant="primary" loading={action.busy || savingOffline} disabled={snapshot.mode === 'live' && !online && (!!replace || type === 'Transfer')}>
        {replace ? 'Replace entry' : type === 'Received' ? 'Record money received' : type === 'Transfer' ? 'Record transfer' : 'Add spend'}
      </Button>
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

function updateCategory(row: Entry, patch: Record<string, unknown>, version = row.version) {
  return makeMoneyCommand('money_entries', 'classify', patch, row.id, version);
}

function restoreCategory(row: Entry, receipt: { changed: { resource: string; id: string; version: number }[] }) {
  const version = receipt.changed.find(change => change.id === row.id && change.resource === 'money_entries')?.version;
  return version ? updateCategory(row, row.splits.length ? { splits: row.splits } : { categoryId: row.categoryId }, version) : null;
}

function EntryContent({ snapshot, row }: { snapshot: MoneySnapshot; row: Entry }) {
  const [editor, setEditor] = useState<'category' | 'note' | 'split' | 'reverse' | null>(null), navigate = useNavigate();
  const action = useMoneyAction();
  const { hidden } = useMoneyPrivacy();
  const account = snapshot.accounts.find(account => account.id === row.accountId);
  const editable = row.status === 'posted' && row.kind !== 'opening';
  const categorisable = editable && row.kind !== 'transfer' && row.kind !== 'reversal';
  function edit(kind: NonNullable<typeof editor>) { action.setError(null); setEditor(kind); }
  async function classify(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const categoryId = formText(new FormData(event.currentTarget), 'categoryId') || null;
    const result = await action.doCommand(updateCategory(row, { categoryId }), { label: 'Category updated', undo: receipt => restoreCategory(row, receipt) });
    if (result) setEditor(null);
  }
  async function note(event: FormEvent<HTMLFormElement>) {
    event.preventDefault(); const noteText = formText(new FormData(event.currentTarget), 'noteText');
    const command = makeMoneyCommand('money_entries', 'add_note', { noteText }, row.id, row.version);
    const result = await action.doCommand(command, { label: 'Note saved', undo: receipt => {
      const version = receipt.changed.find(change => change.id === row.id && change.resource === 'money_entries')?.version;
      return version ? makeMoneyCommand('money_entries', 'add_note', { noteText: row.noteText }, row.id, version) : null;
    } });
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
      <MoneyRow title="Category" meta={categoryName(snapshot, row.categoryId)} onClick={categorisable ? () => edit('category') : undefined}/>
      {categorisable && <MoneyRow title="Split" meta={row.splits.length > 1 ? row.splits.map(split => categoryName(snapshot, split.categoryId)).join(' · ') : 'Split across categories'} onClick={() => edit('split')}/>}
      {(row.noteText || categorisable) && <MoneyRow title="Note" meta={row.noteText ? <PrivateText>{row.noteText}</PrivateText> : undefined} onClick={categorisable ? () => edit('note') : undefined}/>}
    </div>
    {editable && <div className="money-actions"><Button onClick={() => edit('reverse')}>Reverse…</Button>
      {row.kind !== 'transfer' && row.kind !== 'reversal' && <MoneyLink to={`/money/spend/e/${row.id}/replace`}>Replace…</MoneyLink>}</div>}
    {row.kind === 'expense' && row.status === 'posted' && <MoneyLink to="/money/receipt" state={{ entryId: row.id }}>Attach receipt</MoneyLink>}
    {editor === 'category' && <Sheet open title="Change category" onClose={() => { if (!action.busy) setEditor(null); }} className="money-sheet">
      <form className="money-form" onSubmit={classify}><SelectField label="Category" name="categoryId" defaultValue={row.categoryId ?? ''}><option value="">Uncategorised</option>
        {snapshot.categories.map(category => <option key={category.id} value={category.id}><PrivateText>{category.label}</PrivateText></option>)}</SelectField>
        {action.error && <MoneyError>{action.error}</MoneyError>}<Button type="submit" variant="primary" loading={action.busy}>Save category</Button>
      </form>
    </Sheet>}
    {editor === 'note' && <Sheet open title="Edit note" onClose={() => { if (!action.busy) setEditor(null); }} className="money-sheet">
      <form className="money-form" onSubmit={note}><TextareaField key={String(hidden)} name="noteText" label="Note" defaultValue={hidden ? '' : row.noteText} maxLength={2000}/>
        {hidden && row.noteText && <ShowAmounts>Show current note</ShowAmounts>}
        {action.error && <MoneyError>{action.error}</MoneyError>}<Button type="submit" variant="primary" loading={action.busy}>Save note</Button>
      </form>
    </Sheet>}
    {editor === 'split' && <SplitEditor row={row} snapshot={snapshot} close={() => setEditor(null)}/>}
    {editor === 'reverse' && <Sheet open title="Reverse this entry?" onClose={() => { if (!action.busy) setEditor(null); }} className="money-sheet" surfaceRole="S5">
      <form className="money-form" onSubmit={reverse}><p>The original and its reversal will both stay in your ledger.</p>
        <Field name="reasonText" label="Reason" autoFocus maxLength={600} required/>{action.error && <MoneyError>{action.error}</MoneyError>}
        <Button type="submit" variant="primary" destructive loading={action.busy}>Reverse entry</Button>
      </form>
    </Sheet>}
    <Link to="/money/spend" className="money-action">Back to entries</Link>
  </div>;
}

function SplitEditor({ row, snapshot, close }: { row: Entry; snapshot: MoneySnapshot; close: () => void }) {
  const nextId = useRef(row.splits.length + 2);
  const [parts, setParts] = useState(() => row.splits.length > 1
    ? row.splits.map((split, id) => ({ ...split, id })) : [{ id: 0, categoryId: row.categoryId ?? '', amountMinor: 0 }, { id: 1, categoryId: '', amountMinor: 0 }]);
  const { hidden } = useMoneyPrivacy();
  const action = useMoneyAction();
  async function save(event: FormEvent<HTMLFormElement>) {
    event.preventDefault(); const fields = new FormData(event.currentTarget);
    const amounts = parts.map(part => ({ categoryId: formText(fields, `category-${part.id}`), amountMinor: parseRupees(formText(fields, `amount-${part.id}`)) ?? 0 }));
    if (amounts.some(split => !split.categoryId || split.amountMinor <= 0) || amounts.reduce((sum, split) => sum + split.amountMinor, 0) !== Math.abs(row.amountMinor)) {
      action.setError('Choose a category for each part and make the amounts equal the entry total.'); return;
    }
    const splits = amounts.map(split => ({ ...split, amountMinor: (row.amountMinor > 0 ? -1 : 1) * split.amountMinor }));
    const result = await action.doCommand(updateCategory(row, { splits }), { label: 'Split saved', undo: receipt => restoreCategory(row, receipt) });
    if (result) close();
  }
  return <Sheet open title="Split this entry" onClose={() => { if (!action.busy) close(); }} className="money-sheet">
    <form className="money-form" onSubmit={save}><p>Entry total <Amount minor={Math.abs(row.amountMinor)} detail/></p>{hidden && <ShowAmounts/>}
      {parts.map((part, index) => <div key={part.id} className="money-form-columns">
        <SelectField name={`category-${part.id}`} label={`Category ${index + 1}`} defaultValue={part.categoryId} required><option value="">Choose category</option>{snapshot.categories.map(category => <option key={category.id} value={category.id}><PrivateText>{category.label}</PrivateText></option>)}</SelectField>
        <Field key={String(hidden)} name={`amount-${part.id}`} label={`Amount ${index + 1} (₹)`} inputMode="decimal" defaultValue={!hidden && part.amountMinor ? String(Math.abs(part.amountMinor) / 100) : ''} required/>
        {parts.length > 2 && <Button variant="ghost" onClick={() => setParts(old => old.filter(item => item.id !== part.id))}>Remove part {index + 1}</Button>}
      </div>)}
      <Button onClick={() => { const part = { id: nextId.current++, categoryId: '', amountMinor: 0 }; setParts(old => [...old, part]); }} disabled={parts.length >= 50}>Add a split</Button>
      {action.error && <MoneyError>{action.error}</MoneyError>}<Button type="submit" variant="primary" loading={action.busy}>Save split</Button>
    </form>
  </Sheet>;
}

export function MoneyReview({ snapshot }: { snapshot: MoneySnapshot }) {
  const read = useInsightReview(snapshot);
  const started = useRef(false);
  if (read.data?.length) started.current = true;
  if (snapshot.mode === 'live' && (started.current || read.isPending || read.isError)) return <InsightReview snapshot={snapshot} read={read}/>;
  return <ManualReview snapshot={snapshot}/>;
}

function ManualReview({ snapshot }: { snapshot: MoneySnapshot }) {
  const action = useMoneyAction();
  const pending = snapshot.entries.filter(row => row.status === 'draft' || row.status === 'posted' && row.kind === 'expense' && (!row.categoryId || categoryName(snapshot, row.categoryId) === 'Uncategorised'));
  const recent = snapshot.wishlist.filter(row => row.status === 'waiting' && row.checkOn <= dateFor(snapshot));
  const [queue] = useState(() => [...pending, ...recent].slice(0, 5).map(row => row.id));
  const [later, setLater] = useState<string[]>([]);
  const next = queue.find(id => !later.includes(id) && (pending.some(row => row.id === id) || recent.some(row => row.id === id)));
  const entry = pending.find(row => row.id === next);
  const wish = recent.find(row => row.id === next);
  const left = queue.filter(id => !later.includes(id) && (pending.some(row => row.id === id) || recent.some(row => row.id === id))).length;
  async function answerEntry(event: FormEvent<HTMLFormElement>, row: Entry) {
    event.preventDefault();
    const categoryId = formText(new FormData(event.currentTarget), 'categoryId');
    if (!categoryId) return;
    await action.doCommand(updateCategory(row, { categoryId }), { label: 'Category saved', undo: receipt => restoreCategory(row, receipt) });
  }
  async function answerWishlist(id: string, version: number, answer: 'still_want' | 'drop') {
    await action.doCommand(makeMoneyCommand('money_wishlist', answer === 'drop' ? 'drop' : 'answer_check', { ...(answer === 'still_want' ? { answer: 'yes' } : {}) }, id, version), { label: answer === 'drop' ? 'Item dropped' : 'Wishlist updated' });
  }
  return <div className="money-stack"><div className="money-between"><p className="money-meta">{left} of {queue.length || 5} to review</p><ShowAmounts/></div>
    {entry ? <article className="v7-card money-stack" key={entry.id}><h2 className="money-proof-headline">{entry.status === 'draft' ? 'Check this evidence' : 'What was this for?'}</h2>
      <div className="money-list"><EntryRow row={entry} snapshot={snapshot}/></div>
      {entry.status === 'posted' ? <form className="money-form" onSubmit={event => void answerEntry(event, entry)}>
        <SelectField label="Category" name="categoryId" required><option value="">Choose category</option>{snapshot.categories.filter(row => row.label !== 'Uncategorised').map(row => <option key={row.id} value={row.id}><PrivateText>{row.label}</PrivateText></option>)}</SelectField>
        {action.error && <MoneyError>{action.error}</MoneyError>}
        <div className="money-actions"><Button onClick={() => { action.setError(null); setLater(old => [...old, entry.id]); }}>Later</Button><Button type="submit" variant="primary" loading={action.busy}>Save category</Button></div>
      </form> : <div className="money-actions"><Button onClick={() => setLater(old => [...old, entry.id])}>Later</Button><MoneyLink primary to={`/money/spend/e/${entry.id}`}>See evidence</MoneyLink></div>}
    </article> : wish ? <article className="v7-card money-stack" key={wish.id}><h2 className="money-proof-headline">Still want it?</h2><p><PrivateText>{wish.title}</PrivateText> · <Amount minor={wish.amountMinor}/></p>
      {action.error && <MoneyError>{action.error}</MoneyError>}
      <div className="money-actions"><Button disabled={action.busy} onClick={() => void answerWishlist(wish.id, wish.version, 'drop')}>No</Button><Button variant="ghost" disabled={action.busy} onClick={() => setLater(old => [...old, wish.id])}>Later</Button>
        <Button loading={action.busy} variant="primary" onClick={() => void answerWishlist(wish.id, wish.version, 'still_want')}>Yes</Button></div>
    </article> : <MoneyEmpty title="You’re caught up">New evidence and decisions that need you will appear here.</MoneyEmpty>}
    {snapshot.notices.some(notice => notice.href.includes('import')) && <MoneyLink to="/money/import">Review statement rows</MoneyLink>}
  </div>;
}
