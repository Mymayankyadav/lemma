import { ArrowLeftRight, ArrowUpRight, ChevronDown, Coffee, Filter, HeartPulse, House, IndianRupee, Notebook, ShoppingBag, ShoppingBasket, Train, TriangleAlert, Zap } from 'lucide-react';
import { useLayoutEffect, useRef, useState, type FormEvent } from 'react';
import { useQuery } from '@tanstack/react-query';
import { Link, useLocation, useNavigate } from 'react-router';
import { purchaseWhatIf } from '../../../supabase/functions/_shared/money/forecast';
import { authGeneration, authOwner } from '../../data/authBoundary';
import { getMoneyApi } from '../../data/money';
import { parseMoneyCapture } from '../../data/money/capture';
import type { Entry, EntryPage, EntryQuery, EvidenceGrade, MoneyCommand, MoneyReceipt, MoneySnapshot } from '../../data/money/contract';
import { canQueueMoneyCommand, queueMoneyCommand } from '../../data/money/outbox';
import { civilDate, makeMoneyCommand, merchantLookupName } from '../../data/money/value';
import { isFlagOn } from '../../flags';
import { Button, Field, Segmented, Sheet } from '../../ui/v7/components';
import { useOnline } from '../../ui/v7/savedCopy';
import { Chip, ListRow, Segmented as V8Segmented, Sheet as V8Sheet, type ListRowAction } from '../../ui/v8';
import { Amount, Grade, MoneyEmpty, MoneyError, MoneyFigure, MoneyLink, MoneyLoading, MoneyRow, MoneySection, PrivateText, ShowAmounts, useMoneyPrivacy } from './components';
import { accountName } from './Accounts';
import { useMoneyAction, useMoneyNotice, useOptionalMoneySnackbar } from './actions';
import { InsightReview, useInsightReview } from './InsightReview';
import { OfflineEntries } from './OfflineEntries';
import { formText, MoneyAmountField, MoneyChoice, MoneyDateChoices, MoneyTaskAction, SelectField, shiftMoneyDay, TextareaField, useMoneyCaptureDraft } from './forms';
import { moneyClock, moneyDate, moneyText, moneyViewDate, parseRupees } from './format';
import { ForecastCeiling } from './ForecastCeiling';
import { monthRange } from './entryLedgerModel';
import { editedSplitClassification, makeClassificationCommand, readCompleteReviewClassification, readReplacementEntryNote, replacementClassification,
  replaceReviewCategory, restoreClassificationCommand, uncategorisedCategoryId, undoClassificationCommand } from './reviewClassification';
import { announcePendingMoneyChange, pendingMoneyScope, stageMoneyChange } from './pendingMoneyChanges';

export const categoryName = (snapshot: MoneySnapshot, id: string | null) => snapshot.categories.find(row => row.id === id)?.label ?? 'Uncategorised';
export const kindNames: Record<Entry['kind'], string> = { expense: 'Spent', income: 'Received', transfer: 'Transfer', opening: 'Opening balance', reversal: 'Reversal' };
export const grades: Record<EvidenceGrade, string> = { confirmed: 'Confirmed', derived: 'Calculated', alert: 'Bank alert', reported: 'Entered by you', estimated: 'Estimated', stale: 'Stale', missing: 'Missing' };
const entryName = (entry: Entry, snapshot: MoneySnapshot) => entry.kind === 'transfer' ? kindNames.transfer : entry.merchantText
  || (entry.kind === 'expense' || entry.kind === 'income' ? categoryName(snapshot, entry.categoryId) : kindNames[entry.kind]);
const categoryIcons = [
  [/chai|coffee|eating out/i, Coffee], [/grocer|food/i, ShoppingBasket], [/stationery|study/i, Notebook],
  [/transport|metro|train|fuel/i, Train], [/rent|housing/i, House], [/utilit/i, Zap], [/health/i, HeartPulse], [/shopping/i, ShoppingBag],
] as const;

function entrySource(row: Entry) {
  if (row.importBatchId) return 'From statement';
  if (row.grade === 'alert') return 'Bank alert';
  if (row.grade === 'estimated') return 'Estimated';
  if (row.grade === 'stale' || row.grade === 'missing') return grades[row.grade];
  return undefined;
}

export function EntryRow({ row, snapshot, dense }: { row: Entry; snapshot: MoneySnapshot;
  dense?: {open: () => void; actions: readonly ListRowAction[]; restored?: boolean} }) {
  const account = snapshot.accounts.find(account => account.id === row.accountId);
  const other = row.kind === 'transfer' ? row.postings.find(posting => posting.accountId && posting.accountId !== row.accountId) : undefined;
  const target = other ? snapshot.accounts.find(account => account.id === other.accountId) : undefined;
  const title = entryName(row, snapshot), category = categoryName(snapshot, row.categoryId);
  const Icon = row.kind === 'transfer' ? ArrowLeftRight : row.kind === 'income' ? ArrowUpRight : categoryIcons.find(([pattern]) => pattern.test(category))?.[1];
  const source = entrySource(row);
  const received = row.amountMinor > 0 && row.kind !== 'transfer' && row.kind !== 'opening';
  const categoryInTitle = title.toLocaleLowerCase('en-IN').includes(category.toLocaleLowerCase('en-IN'));
  const showCategory = row.categoryId && !categoryInTitle && (!Icon || row.kind === 'income');
  const details = [target ? `${accountName(account)} → ${accountName(target)}` : accountName(account),
    showCategory ? category : null, row.kind === 'reversal' && title !== kindNames.reversal ? 'Reversal' : null].filter(Boolean).join(' · ');
  if (dense) {
    const subtitle = [moneyDate(row.valueOn), target ? `${accountName(account)} → ${accountName(target)}` : accountName(account),
      row.categoryId && !categoryInTitle ? category : undefined, source,
      row.status === 'draft' ? 'Pending' : row.status === 'reversed' ? 'Reversed' : dense.restored ? 'Restored' : undefined].filter(Boolean).join(' · ');
    return <ListRow title={<PrivateText>{title}</PrivateText>} subtitle={<PrivateText>{subtitle}</PrivateText>}
      leading={<span className="money-entry-icon">{Icon ? <Icon/> : [...title][0]?.toLocaleUpperCase('en-IN')}</span>}
      value={<span className={received ? 'money-entry-income' : undefined}><Amount minor={row.amountMinor} signed detail={row.amountMinor % 100 !== 0}/></span>}
      onOpen={dense.open} actions={dense.actions} menuLabel="Entry actions"/>;
  }
  return <MoneyRow leading={<span className="money-entry-icon" title={row.categoryId ? category : undefined}>{Icon ? <Icon/> : [...title][0]?.toLocaleUpperCase('en-IN')}</span>}
    title={<><span><PrivateText>{title}</PrivateText></span>{row.categoryId && !showCategory && !categoryInTitle && <span className="v7-sr-only"> · <PrivateText>{category}</PrivateText></span>}</>}
    meta={<><PrivateText>{details}</PrivateText>{source && <span className="money-entry-notice"> · {source}</span>}</>}
    to={`/money/spend/e/${row.id}`} trailing={<><span className={`money-entry-amount${received ? ' money-entry-income' : ''}`}>
      <Amount minor={Math.abs(row.amountMinor)} signed={received} detail={row.amountMinor % 100 !== 0}/></span>
      {row.status !== 'posted' && <span className="money-chip" data-tone="warning"><TriangleAlert aria-hidden="true"/>{row.status === 'reversed' ? 'Reversed' : 'Pending'}</span>}</>}/>;
}

export function periodLabel(from: string, to: string, today: string, summary = false) {
  const current = monthRange(today), range = monthRange(from);
  const month = new Intl.DateTimeFormat('en-IN', { month: summary ? 'long' : 'short', ...(from.slice(0, 4) !== today.slice(0, 4) ? { year: 'numeric' } : {}), timeZone: 'UTC' })
    .format(new Date(`${from}T12:00:00Z`));
  if (from === current.fromOn && to === today) return summary ? `${month} so far` : 'This month';
  if (from === range.fromOn && to === range.toOn) return month;
  return from === to ? moneyDate(from) : `${moneyDate(from)} – ${moneyDate(to)}`;
}

function LedgerDay({ day, rows, snapshot, query, continued }: { day: string; rows: Entry[]; snapshot: MoneySnapshot; query: EntryQuery; continued: boolean }) {
  // A cursor can divide one day across pages. Read that day's full totals independently of its visible rows.
  const filters = { ...query, fromOn: day, toOn: day };
  const daily = useQuery({ queryKey: ['money', snapshot.mode === 'live' ? authOwner() : 'demo', 'entries', 'day', filters],
    queryFn: () => getMoneyApi().listEntries({ ...filters, limit: 1 }), enabled: continued, retry: false });
  const totals = continued ? daily.data?.totals : rows.reduce((sum, row) => {
    if (row.kind === 'transfer' || row.kind === 'opening') return sum;
    return { debitMinor: sum.debitMinor + Math.max(0, -row.amountMinor), creditMinor: sum.creditMinor + Math.max(0, row.amountMinor) };
  }, { debitMinor: 0, creditMinor: 0 });
  const balance = totals ? totals.creditMinor - totals.debitMinor : null;
  const net = Boolean(totals?.creditMinor && totals?.debitMinor);
  const amount = net || balance === null ? balance : Math.abs(balance);
  const multi = continued ? (daily.data?.total ?? rows.length) > 1 : rows.length > 1;
  return <section className="money-ledger-day">
    <h2 className="money-ledger-heading"><time dateTime={day}>{moneyDate(day)}</time>
      {multi && amount !== null && <span className={balance !== null && balance > 0 ? 'money-entry-income' : undefined}>
        <span className="v7-sr-only">{net ? 'Net for the day ' : balance !== null && balance < 0 ? 'Spent ' : balance ? 'Received ' : 'Total '}</span>
        <Amount minor={amount} signed={net || Boolean(balance && balance > 0)} detail={amount % 100 !== 0}/>
      </span>}
    </h2>
    {rows.map(row => <EntryRow key={row.id} row={row} snapshot={snapshot}/>)}</section>;
}

type EntryFilter = 'period' | 'account' | 'category' | 'more';
type LedgerQuery = EntryQuery & { fromOn: string; toOn: string };

type SpendSplit = Map<string, number>;

function addSpendSplit(split: SpendSplit, rows: Entry[]) {
  const add = (id: string, amount: number) => split.set(id, (split.get(id) ?? 0) + amount);
  for (const row of rows) {
    if (row.amountMinor >= 0 || row.kind === 'opening' || row.kind === 'transfer') continue;
    if (row.splits.length && row.splits.reduce((sum, part) => sum + Math.abs(part.amountMinor), 0) === -row.amountMinor) {
      for (const part of row.splits) add(part.categoryId, Math.abs(part.amountMinor));
    } else add(row.categoryId ?? '', -row.amountMinor);
  }
  return split;
}

function SpendSummary({ page, label, snapshot, split }: { page: EntryPage; label: string; snapshot: MoneySnapshot; split?: SpendSplit }) {
  const { hidden } = useMoneyPrivacy();
  const { debitMinor, creditMinor } = page.totals;
  const groups = split ? [...split].filter(([, amount]) => amount > 0).sort((a, b) => b[1] - a[1]) : [];
  const exact = groups.reduce((sum, [, amount]) => sum + amount, 0) === debitMinor;
  const top = groups.slice(0, 3).map(([id, amount]) => ({ label: categoryName(snapshot, id), amount }));
  const rest = groups.slice(3).reduce((sum, [, amount]) => sum + amount, 0);
  if (rest) top.push({ label: 'Other spending', amount: rest });
  return <section className="v7-card money-summary-hero money-spend-summary" aria-label="Spending summary">
    <IndianRupee className="money-summary-mark" aria-hidden="true"/>
    <h2 className="money-meta">{label}</h2>
    <div className="money-spend-figure"><strong><Amount minor={debitMinor} detail={debitMinor % 100 !== 0}/></strong>
      <span className="money-meta">spent · {page.total} {page.total === 1 ? 'entry' : 'entries'}</span></div>
    {creditMinor > 0 && <p className="money-meta"><Amount minor={creditMinor} detail={creditMinor % 100 !== 0}/> received</p>}
    {!hidden && debitMinor > 0 && exact && <>
      <div className="money-split-bar" aria-hidden="true">{top.map((part, index) => <span key={index} data-part={index} style={{ flexGrow: part.amount }}/>)}</div>
      <ul className="money-split-legend" aria-label="Spending by category">{top.map((part, index) => <li key={index}>
        <span className="money-split-swatch" data-part={index} aria-hidden="true"/>{part.label} <Amount minor={part.amount} detail={part.amount % 100 !== 0}/>
      </li>)}</ul>
    </>}
  </section>;
}

export function Entries({ snapshot, searchOpen = false, onCloseSearch }: { snapshot: MoneySnapshot; searchOpen?: boolean; onCloseSearch?: () => void }) {
  const { hidden } = useMoneyPrivacy();
  const filterRow = useRef<HTMLDivElement>(null);
  const [moreFilters, setMoreFilters] = useState(false);
  const today = moneyViewDate(snapshot);
  const location = useLocation();
  const month = monthRange(today);
  const previousMonth = monthRange(shiftMoneyDay(month.fromOn, -1));
  const [query, setQuery] = useState<LedgerQuery>(() => {
    const id = new URLSearchParams(location.search).get('merchant');
    const entry = snapshot.entries.find(row => row.id === id);
    const merchantName = merchantLookupName(entry?.merchantText) ?? undefined;
    const on = entry?.valueOn ?? location.state?.moneyEntryOn;
    if (typeof on === 'string') {
      try {
        const savedOn = civilDate(on);
        if (!savedOn.startsWith(today.slice(0, 7)) || savedOn > today) return { ...monthRange(savedOn), merchantName };
      } catch { /* An invalid handoff falls back to this month. */ }
    }
    return { fromOn: month.fromOn, toOn: today, merchantName };
  });
  const [cursors, setCursors] = useState<(string | undefined)[]>([undefined]);
  const [filter, setFilter] = useState<EntryFilter | null>(null);
  const [range, setRange] = useState(() => ({ fromOn: query.fromOn, toOn: query.toOn }));
  const [validation, setValidation] = useState('');
  const cursor = cursors[cursors.length - 1];
  const read = useQuery({ queryKey: ['money', snapshot.mode === 'live' ? authOwner() : 'demo', 'entries', query, cursor],
    queryFn: () => getMoneyApi().listEntries({ ...query, cursor, limit: 50 }), retry: false });
  const allPages = Boolean(cursor || read.data?.nextCursor);
  const spending = useQuery({ queryKey: ['money', snapshot.mode === 'live' ? authOwner() : 'demo', 'entries', 'category-split', query],
    enabled: !hidden && allPages && Boolean(read.data?.totals.debitMinor), retry: false,
    queryFn: async ({ signal }) => {
      const generation = authGeneration(), api = getMoneyApi();
      const split: SpendSplit = new Map();
      let next: string | undefined;
      do {
        signal.throwIfAborted();
        if (generation !== authGeneration()) throw new Error('The signed-in account changed.');
        const page = await api.listEntries({ ...query, cursor: next, limit: 50 });
        addSpendSplit(split, page.items);
        next = page.nextCursor ?? undefined;
      } while (next);
      if (generation !== authGeneration()) throw new Error('The signed-in account changed.');
      return split;
    },
  });
  const days = new Map<string, Entry[]>();
  for (const row of read.data?.items ?? []) {
    const day = days.get(row.valueOn) ?? [];
    day.push(row);
    days.set(row.valueOn, day);
  }
  useLayoutEffect(() => {
    const row = filterRow.current;
    if (!row) return;
    const measure = () => setMoreFilters(row.scrollLeft + row.clientWidth < row.scrollWidth - 1);
    measure();
    const observer = typeof ResizeObserver === 'undefined' ? null : new ResizeObserver(measure);
    observer?.observe(row);
    for (const chip of row.children) observer?.observe(chip);
    row.addEventListener('scroll', measure, { passive: true });
    return () => { observer?.disconnect(); row.removeEventListener('scroll', measure); };
  }, []);
  function apply(next: Partial<LedgerQuery>) {
    setQuery(old => ({ ...old, ...next }));
    setCursors([undefined]);
    setFilter(null);
  }
  function startFilter(next: EntryFilter) {
    setRange({ fromOn: query.fromOn, toOn: query.toOn });
    setValidation('');
    setFilter(next);
  }
  function applyDates(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const { fromOn, toOn } = range;
    if (!fromOn || !toOn || fromOn > toOn || Date.parse(toOn) - Date.parse(fromOn) > 399 * 86_400_000) {
      setValidation('Choose a start and end date within 400 days.'); return;
    }
    apply(range);
  }
  const selectedAccount = snapshot.accounts.find(account => account.id === query.accountId);
  const filtersTitle = { period: 'Entry period', account: 'Filter by account', category: 'Filter by category', more: 'More entry filters' };
  const name = periodLabel(query.fromOn, query.toOn, today);
  const firstSpend = !snapshot.entries.some(row => row.kind === 'expense' && row.status === 'posted');
  return <div className="money-stack">
    {read.data && <SpendSummary page={read.data} label={periodLabel(query.fromOn, query.toOn, today, true)} snapshot={snapshot}
      split={hidden ? undefined : allPages ? spending.data : addSpendSplit(new Map(), read.data.items)}/>}
    <div className="v7-card money-entry-filter-card" data-more-filters={moreFilters || undefined}><div ref={filterRow} className="money-entry-filters" aria-label="Entry filters" role="group">
      <MoneyChoice aria-haspopup="dialog" onClick={() => startFilter('period')}><span>{name}</span><ChevronDown size={14} aria-hidden="true"/></MoneyChoice>
      <MoneyChoice aria-haspopup="dialog" onClick={() => startFilter('account')}><span><PrivateText>{selectedAccount ? accountName(selectedAccount) : 'All accounts'}</PrivateText></span><ChevronDown size={14} aria-hidden="true"/></MoneyChoice>
      <MoneyChoice aria-haspopup="dialog" onClick={() => startFilter('category')}><span><PrivateText>{query.categoryId ? categoryName(snapshot, query.categoryId) : 'All categories'}</PrivateText></span><ChevronDown size={14} aria-hidden="true"/></MoneyChoice>
      <MoneyChoice aria-label="More entry filters" title="More entry filters" aria-haspopup="dialog" selected={Boolean(query.kind || query.grade)} onClick={() => startFilter('more')}><Filter size={16} aria-hidden="true"/></MoneyChoice>
    </div></div>
    {query.merchantName && <div className="v7-card money-wrap"><p className="money-meta">Merchant · <PrivateText>{query.merchantName}</PrivateText></p>
      <Button variant="ghost" onClick={() => apply({ merchantName: undefined })}>Clear merchant filter</Button></div>}
    {query.text && <div className="v7-card money-wrap"><p className="money-meta">Search · <PrivateText>{query.text}</PrivateText></p>
      <Button variant="ghost" onClick={() => apply({ text: undefined })}>Clear search</Button></div>}
    {snapshot.mode === 'live' && <OfflineEntries snapshot={snapshot}/>}
    {read.isPending ? <MoneyLoading/> : read.error ? <MoneyError retry={() => void read.refetch()}>Entries could not be loaded.</MoneyError> : read.data && <>
      {!days.size && <MoneyEmpty title="No entries in this view" action={firstSpend && <MoneyLink to="/money/log" primary>Log your first spend</MoneyLink>}>Change the filters or log money.</MoneyEmpty>}
      {!!days.size && <div className="v7-card money-list money-entry-list">{[...days].map(([day, rows], index) => <LedgerDay key={day} day={day} rows={rows} snapshot={snapshot} query={query}
        continued={(index === 0 && Boolean(cursor)) || (index === days.size - 1 && Boolean(read.data?.nextCursor))}/>)}</div>}
      {Boolean(read.data.nextCursor || cursors.length > 1) && <div className="money-actions">
        <Button disabled={cursors.length < 2} onClick={() => { setCursors(old => old.slice(0, -1)); window.scrollTo({ top: 0 }); }}>Previous entries</Button>
        <Button disabled={!read.data.nextCursor} onClick={() => { setCursors(old => [...old, read.data!.nextCursor ?? undefined]); window.scrollTo({ top: 0 }); }}>More entries</Button>
      </div>}
    </>}
    {filter && <Sheet open title={filtersTitle[filter]} onClose={() => setFilter(null)} className="money-sheet">
      {filter === 'period' && <form className="money-form" onSubmit={applyDates}>
        <div className="money-choices"><MoneyChoice selected={name === 'This month'} onClick={() => apply({ fromOn: month.fromOn, toOn: today })}>This month</MoneyChoice>
          <MoneyChoice selected={query.fromOn === previousMonth.fromOn && query.toOn === previousMonth.toOn} onClick={() => apply(previousMonth)}>Last month</MoneyChoice></div>
        <MoneyDateChoices label="From" name="fromOn" today={today} value={range.fromOn} onChange={fromOn => setRange(old => ({ ...old, fromOn }))}/>
        <MoneyDateChoices label="To" name="toOn" today={today} value={range.toOn} onChange={toOn => setRange(old => ({ ...old, toOn }))}/>
        {validation && <MoneyError>{validation}</MoneyError>}<Button variant="primary" type="submit">Apply date range</Button>
      </form>}
      {filter === 'account' && <div className="money-choices"><MoneyChoice selected={!query.accountId} onClick={() => apply({ accountId: undefined })}>All accounts</MoneyChoice>
        {snapshot.accounts.map(account => <MoneyChoice key={account.id} selected={query.accountId === account.id} onClick={() => apply({ accountId: account.id })}><PrivateText>{accountName(account)}</PrivateText></MoneyChoice>)}</div>}
      {filter === 'category' && <div className="money-choices"><MoneyChoice selected={!query.categoryId} onClick={() => apply({ categoryId: undefined })}>All categories</MoneyChoice>
        {snapshot.categories.map(category => <MoneyChoice key={category.id} selected={query.categoryId === category.id} onClick={() => apply({ categoryId: category.id })}><PrivateText>{category.label}</PrivateText></MoneyChoice>)}</div>}
      {filter === 'more' && <form className="money-form" onSubmit={event => {
        event.preventDefault(); const fields = new FormData(event.currentTarget);
        apply({ kind: (formText(fields, 'kind') || undefined) as Entry['kind'] | undefined, grade: (formText(fields, 'grade') || undefined) as EvidenceGrade | undefined });
      }}><SelectField name="kind" label="Entry type" defaultValue={query.kind ?? ''}><option value="">Every type</option>{Object.entries(kindNames).filter(([key]) => key !== 'opening').map(([key, label]) => <option key={key} value={key}>{label}</option>)}</SelectField>
        <SelectField name="grade" label="Evidence grade" defaultValue={query.grade ?? ''}><option value="">Every grade</option>{Object.entries(grades).map(([key, label]) => <option key={key} value={key}>{label}</option>)}</SelectField>
        <div className="money-actions"><Button onClick={() => apply({ fromOn: month.fromOn, toOn: today, kind: undefined, grade: undefined,
          accountId: undefined, categoryId: undefined, merchantName: undefined, text: undefined })}>Clear filters</Button><Button variant="primary" type="submit">Apply filters</Button></div>
      </form>}
    </Sheet>}
    {searchOpen && <Sheet open title="Search entries" onClose={() => onCloseSearch?.()} className="money-sheet">
      <form className="money-form" onSubmit={event => {
        event.preventDefault();
        apply({ text: formText(new FormData(event.currentTarget), 'text') || undefined, merchantName: undefined }); onCloseSearch?.();
      }}><Field label="Merchant or note" name="text" defaultValue={query.text} maxLength={120} autoFocus/>
        <Button variant="primary" type="submit">Search entries</Button></form>
    </Sheet>}
  </div>;
}

type LogMode = 'Spent' | 'Received' | 'Transfer';

function recentEntries(snapshot: MoneySnapshot) {
  return snapshot.entries.filter(row => row.status === 'posted' && row.kind !== 'opening')
    .sort((a, b) => b.createdAt.localeCompare(a.createdAt) || b.valueOn.localeCompare(a.valueOn) || b.id.localeCompare(a.id));
}

function captureMerchant(merchant: string, accountLabel: string | undefined, received: boolean) {
  const stripDate = (text: string) => text.replace(/(?:^|\s+)(?:on\s+)?(?:today|yesterday|\d{4}-\d{2}-\d{2})[\s,.]*$/i, '').trim();
  const title = stripDate(merchant);
  if (received || !accountLabel) return title;
  const known = accountLabel.toLocaleLowerCase('en-IN');
  if (title.toLocaleLowerCase('en-IN') === known) return '';
  const suffix = title.slice(-accountLabel.length).toLocaleLowerCase('en-IN');
  const remaining = title.slice(0, -accountLabel.length);
  return suffix === known && /[\s,·–—-]$/.test(remaining)
    ? stripDate(remaining.replace(/(?:[,·–—-]|\b(?:via|on|with))?\s*$/i, '')) : title;
}

function EntryChoices({ label, choices, selected, onChange, sheet = false }: {
  label: string; choices: { id: string; label: string }[]; selected: string; onChange: (value: string) => void; sheet?: boolean;
}) {
  const [more, setMore] = useState(false);
  const Choice = sheet ? Chip : MoneyChoice;
  const quick = choices.slice(0, 3);
  const current = choices.find(choice => choice.id === selected);
  if (current && !quick.some(choice => choice.id === selected)) quick[quick.length - 1] = current;
  function select(id: string) { onChange(id); setMore(false); }
  const allChoices = <div className="money-choices">
    {choices.map(choice => <Choice key={choice.id} selected={selected === choice.id} onClick={() => select(choice.id)}><PrivateText>{choice.label}</PrivateText></Choice>)}
  </div>;
  return <fieldset className="money-choice-field">
    <legend>{label}</legend>
    <div className="money-choices">
      {quick.map(choice => <Choice key={choice.id} selected={selected === choice.id} onClick={() => select(choice.id)}><PrivateText>{choice.label}</PrivateText></Choice>)}
      {choices.length > quick.length && <Choice aria-haspopup="dialog" aria-label={`More choices for ${label.toLowerCase()}`} onClick={() => setMore(true)}>More…</Choice>}
    </div>
    {more && (sheet ? <V8Sheet open title={label} onClose={() => setMore(false)}>{allChoices}</V8Sheet> :
      <Sheet open title={label} onClose={() => setMore(false)} className="money-sheet">{allChoices}</Sheet>)}
  </fieldset>;
}

function undoCreatedEntry(command: MoneyCommand, receipt: MoneyReceipt) {
  const changed = receipt.changed.find(row => row.resource === 'money_entries' && row.id === command.target.id);
  return changed ? makeMoneyCommand('money_entries', 'reverse', { reasonText: 'Undo entry' }, changed.id, changed.version) : null;
}

export function LogSpend({ snapshot, replace, sheet = false, onClose, onSaved }: {
  snapshot: MoneySnapshot; replace?: Entry; sheet?: boolean; onClose?: () => void; onSaved?: (valueOn: string) => void;
}) {
  const { state } = useLocation(), navigate = useNavigate();
  const { hidden } = useMoneyPrivacy();
  const action = useMoneyAction();
  const online = useOnline();
  const notify = useMoneyNotice();
  const snackbar = useOptionalMoneySnackbar();
  const attempt = useRef<{ patch: string; command: MoneyCommand } | null>(null);
  const submitting = useRef(false);
  const sheetForm = useRef<HTMLFormElement>(null);
  const [savingOffline, setSavingOffline] = useState(false);
  const today = moneyViewDate(snapshot);
  const captureDraft = useMoneyCaptureDraft(replace ? null : '/money/log');
  const [captureText] = useState(() => replace ? '' : captureDraft || (typeof state?.text === 'string' ? state.text : ''));
  const [capture] = useState(() => parseMoneyCapture(captureText, snapshot.accounts, snapshot.categories, today));
  const capturedDay = /\b(?:today|yesterday|\d{4}-\d{2}-\d{2})\b/i.test(captureText) ? capture.valueOn : undefined;
  const [type, setType] = useState<LogMode>(() => replace ? replace.amountMinor > 0 ? 'Received' : 'Spent'
    : state?.entryKind === 'transfer' ? 'Transfer' : state?.entryKind === 'income' || capture.income ? 'Received' : 'Spent');
  const [typedAmount, setTypedAmount] = useState<string | null>(null);
  const [typedMerchant, setTypedMerchant] = useState<string | null>(null);
  const [typedNote, setTypedNote] = useState<string | null>(null);
  const [accountOverride, setAccountOverride] = useState<Partial<Record<LogMode, string>>>({});
  const [categoryOverride, setCategoryOverride] = useState<Partial<Record<LogMode, string>>>({});
  const [toAccountId, setToAccountId] = useState('');
  const [selectedDay, setSelectedDay] = useState<string | undefined>(replace?.valueOn ?? capturedDay);
  const accounts = snapshot.accounts.filter(account => !account.archived);
  const capturedAccount = accounts.find(account => account.id === capture.accountId);
  const merchantText = typedMerchant ?? (replace ? (hidden ? '' : replace.merchantText) : captureMerchant(capture.noteText, capturedAccount?.label, capture.income));
  const noteText = typedNote ?? (replace && !hidden ? replace.noteText : '');
  const initialAmount = replace ? (hidden ? null : replace.amountMinor) : capture.amountMinor;
  const amountText = typedAmount ?? (initialAmount === null ? '' : String(Math.abs(initialAmount) / 100));
  const amountDraft = parseRupees(amountText);
  const safeToday = snapshot.todayAllowance?.value;
  const impact = !replace && type === 'Spent' && amountDraft !== null && amountDraft > 0 && typeof safeToday === 'number'
    ? purchaseWhatIf({ safeToSpendMinor: safeToday, amountMinor: amountDraft }) : null;

  const kind = type === 'Received' ? 'income' : 'expense';
  const history = recentEntries(snapshot);
  const sameKind = history.filter(row => row.kind === (type === 'Transfer' ? 'transfer' : kind));
  const categories = snapshot.categories.filter(row => !row.kind || row.kind === kind);
  const categoryIds = new Set(categories.map(category => category.id));
  const recentCategories = [...new Set(sameKind.map(row => row.categoryId).filter((id): id is string => Boolean(id && categoryIds.has(id))))];
  const guess = merchantText && parseMoneyCapture(`${type === 'Received' ? 'received ' : ''}${merchantText}`, accounts, categories, today).categoryId;
  const categoryId = categoryOverride[type] ?? (replace ? replace.categoryId ?? '' : guess || (typedMerchant === null ? capture.categoryId : null) || recentCategories[0] || '');
  const activeIds = new Set(accounts.map(account => account.id));
  const remembered = sameKind.filter(row => activeIds.has(row.accountId));
  const similar = amountDraft !== null && amountDraft > 0 ? remembered.find(row => {
    const amount = Math.abs(row.amountMinor);
    return amount >= amountDraft / 2 && amount <= amountDraft * 2;
  }) : null;
  const byCategory = type === 'Transfer' || !categoryId ? null : remembered.find(row => row.categoryId === categoryId);
  const recentAccounts = [...new Set([...remembered, ...history].map(row => row.accountId).filter(id => activeIds.has(id)))];
  const lastAccount = history.find(row => activeIds.has(row.accountId))?.accountId;
  const defaultAccount = replace ? (activeIds.has(replace.accountId) ? replace.accountId : '')
    : capturedAccount?.id ?? (captureText ? byCategory?.accountId ?? similar?.accountId : lastAccount) ?? recentAccounts[0] ?? accounts[0]?.id ?? '';
  const accountId = accountOverride[type] ?? defaultAccount;
  const accountChoices = [...new Set([...recentAccounts, ...accounts.map(account => account.id)])].map(id => ({ id, label: accountName(accounts.find(account => account.id === id)) }));
  const categoryChoices = [...new Set([...recentCategories, ...categories.map(category => category.id), ''])]
    .map(id => ({ id, label: categoryName(snapshot, id) }));
  const transferTarget = toAccountId === accountId ? '' : toAccountId;

  function closeSheet() {
    if (submitting.current) return;
    if (onClose) onClose();
    else void navigate('/money', { replace: true });
  }

  function changeType(value: LogMode) {
    setType(value);
    action.setError(null);
  }

  async function save(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (submitting.current) return;
    const fields = new FormData(event.currentTarget);
    const input = amountDraft;
    const valueOn = selectedDay ?? moneyViewDate(snapshot);
    if (input === null || input <= 0) { action.setError('Enter a positive amount.'); return; }
    if (!accountId || !valueOn) { action.setError('Choose an account and an entry date.'); return; }
    const amountMinor = type === 'Received' ? input : -input;
    const raw = { accountId, valueOn, amountMinor, currency: 'INR', merchantText: merchantText.trim() || (replace && hidden ? replace.merchantText : ''),
      noteText: noteText.trim() || (replace && hidden ? replace.noteText : ''), categoryId: categoryId || null };
    const reasonText = formText(fields, 'reasonText');
    if (type === 'Transfer' && !transferTarget) { action.setError('Choose a different destination account.'); return; }
    if (replace && !reasonText) { action.setError('Enter a reason for the replacement.'); return; }
    const generation = authGeneration();
    const preserveReplacement = sheet || isFlagOn('v8Look');
    let retainedSplits: Record<string, unknown>[] | null = preserveReplacement && replace && replace.amountMinor === raw.amountMinor && replace.categoryId === raw.categoryId ? replace.splits : null;
    if (preserveReplacement && replace && snapshot.mode === 'live') {
      submitting.current = true;
      try {
        const [classification, originalNote] = await Promise.all([
          readCompleteReviewClassification(replace), readReplacementEntryNote(replace),
        ]);
        if (generation !== authGeneration()) { submitting.current = false; return; }
        const trimmedNote = typedNote?.trim();
        const editedNote = trimmedNote !== replace.noteText.trim() ? trimmedNote : undefined;
        // Match the ledger read projection: the field edits the first split
        // note when present, and the original ledger description otherwise.
        const showsSplitNote = typeof classification.splits[0].noteText === 'string';
        raw.noteText = showsSplitNote ? originalNote : editedNote ?? originalNote;
        const targetCategoryId = raw.categoryId ?? (classification.splits.length === 1 ? await uncategorisedCategoryId(snapshot.categories, kind) : null);
        retainedSplits = replacementClassification(classification, replace, { amountMinor: raw.amountMinor,
          categoryId: targetCategoryId, noteText: showsSplitNote ? editedNote : undefined });
      } catch (error) {
        submitting.current = false;
        if (generation === authGeneration()) action.setError(error instanceof Error ? error.message : 'Could not load the complete entry.');
        return;
      }
      if (generation !== authGeneration()) { submitting.current = false; return; }
    }
    const replacement = retainedSplits?.length ? { ...raw, categoryId: snapshot.mode === 'live' ? null : raw.categoryId, splits: retainedSplits } : raw;
    const draft = replace ? makeMoneyCommand('money_entries', 'replace', { ...replacement, reasonText }, replace.id, replace.version)
      : type === 'Transfer' ? makeMoneyCommand('money_entries', 'create_transfer', { fromAccountId: accountId, toAccountId: transferTarget, amountMinor: input, valueOn, noteText: raw.noteText })
      : makeMoneyCommand('money_entries', 'create_manual', raw);
    const patch = JSON.stringify([draft.operation, draft.expectedVersion, draft.patch]);
    const command = attempt.current?.patch === patch ? attempt.current.command : draft;
    attempt.current = { patch, command };
    const canQueue = snapshot.mode === 'live' && canQueueMoneyCommand(command);
    submitting.current = true;
    const showEntryMonth = () => {
      if (sheet && onSaved) onSaved(valueOn);
      else void navigate('/money/spend', { replace: true, state: { moneyEntryOn: valueOn } });
    };
    async function saveOffline() {
      if (!canQueue) { action.setError('Connect to save this entry.'); return; }
      if (generation !== authGeneration()) return;
      setSavingOffline(true);
      action.setError(null);
      try {
        if (sheet && snackbar) {
          const message = 'Entry saved on this device.';
          const staged = await stageMoneyChange({kind: 'capture', delivery: 'outbox', refs: [`capture:${command.target.id}`], commands: [command], message});
          const current = () => generation === authGeneration() && pendingMoneyScope() === staged.scope;
          if (!current()) return;
          announcePendingMoneyChange(staged, snackbar.show, message, current);
        } else {
          await queueMoneyCommand(command);
          if (generation !== authGeneration()) return;
          notify('Entry saved on this device. Review pending entries in Spend.');
        }
        showEntryMonth();
      } catch { if (generation === authGeneration()) action.setError('Could not queue this entry. Keep the details here and try again when connected.'); }
      finally { setSavingOffline(false); }
    }
    try {
      if (snapshot.mode === 'live' && !navigator.onLine) { await saveOffline(); return; }
      const receipt = await action.doCommand(command, { label: replace ? 'Entry replaced' : type === 'Transfer' ? 'Transfer added' : type === 'Received' ? 'Money received' : 'Spend logged',
        ...(!replace ? { undo: (result: MoneyReceipt) => sheet ? undoCreatedEntry(command, result) :
          makeMoneyCommand('money_entries', 'reverse', { reasonText: 'Undo entry' }, command.target.id, 1) } : {}) });
      if (generation !== authGeneration()) return;
      if (receipt) showEntryMonth();
      else if (canQueue && !navigator.onLine) await saveOffline();
    } finally { submitting.current = false; }
  }
  const title = replace ? sheet ? 'Edit entry' : 'Replace entry' : 'Log money';
  if (!accounts.length) {
    const empty = <MoneyEmpty title="Add an account to log money" action={<MoneyLink to="/money/accounts/new" primary>Add account</MoneyLink>}>Choose the account where this entry belongs.</MoneyEmpty>;
    return sheet ? <V8Sheet open title={title} onClose={closeSheet}>{empty}</V8Sheet> : empty;
  }
  const amount = amountDraft !== null && amountDraft > 0 ? moneyText(amountDraft, { detail: amountDraft % 100 !== 0 }) : '';
  const button = replace ? 'Replace entry' : type === 'Transfer' ? (amount ? `Move ${amount}` : 'Move money')
    : `Add ${amount ? amount + ' ' : ''}${type === 'Received' ? 'income' : 'spend'}`;
  const types: LogMode[] = replace ? ['Spent', 'Received'] : ['Spent', 'Received', 'Transfer'];
  const fields = <>
    {replace && hidden && <ShowAmounts>Show original amount</ShowAmounts>}
    <MoneyAmountField name="amount" inputMode="decimal" autoComplete="off" enterKeyHint="done"
      hint={capture.warnings.find(warning => warning.startsWith('More than one amount'))}
      required autoFocus={!replace} maxLength={24} value={amountText} onChange={event => setTypedAmount(event.target.value)}/>
    {sheet ? <V8Segmented label="Entry type" options={types.map(value => ({ value, label: value }))} value={type} onChange={changeType}/> :
      <Segmented label="Entry type" options={types} value={type} onChange={value => changeType(value as LogMode)}/>}
    {type !== 'Transfer' && <EntryChoices sheet={sheet} label="Category" choices={categoryChoices} selected={categoryId}
      onChange={value => setCategoryOverride(previous => ({ ...previous, [type]: value }))}/>}
    <EntryChoices sheet={sheet} label={type === 'Transfer' ? 'From account' : 'Account'} choices={accountChoices} selected={accountId}
      onChange={value => setAccountOverride(previous => ({ ...previous, [type]: value }))}/>
    {type === 'Transfer' && <EntryChoices sheet={sheet} label="To account" choices={accountChoices.filter(choice => choice.id !== accountId)} selected={transferTarget} onChange={setToAccountId}/>}
    <MoneyDateChoices v8={sheet} label="Date" name="valueOn" today={today} value={selectedDay ?? today} onChange={setSelectedDay} required/>
    <details className="money-entry-optional" open={Boolean(replace || capture.noteText)}>
      <summary>{type === 'Transfer' ? 'Add note' : 'Add merchant or note'}</summary>
      <div className="money-form">
        {type !== 'Transfer' && <Field label={type === 'Received' ? 'From' : 'Merchant or item'} name="merchantText" maxLength={120}
          value={merchantText} onChange={event => setTypedMerchant(event.target.value)}/>}
        <TextareaField label="Note" name="noteText" maxLength={2000} value={noteText} onChange={event => setTypedNote(event.target.value)}/>
      </div>
    </details>
    {type !== 'Transfer' && !merchantText.trim() && <p className="money-meta">Shown as <PrivateText>{categoryName(snapshot, categoryId)}</PrivateText></p>}
    {replace && <Field name="reasonText" label="Reason for replacement" maxLength={600} required/>}
    {impact && <p className="money-meta">Estimated safe today after this <ForecastCeiling minor={impact.afterMinor} daily/></p>}
    {action.error && <MoneyError>{action.error}</MoneyError>}
    {snapshot.mode === 'live' && !online && <p className="money-meta">{replace || type === 'Transfer' ? 'Connect to save this change.' : 'This entry will stay on this device until it can sync.'}</p>}
  </>;
  if (sheet) return <V8Sheet open title={title} onClose={closeSheet} initialDetent="full"
    primary={{ label: replace ? 'Replace' : 'Save', onClick: () => sheetForm.current?.requestSubmit(),
      disabled: action.busy || savingOffline || !amountText.trim() }}>
    <form ref={sheetForm} className="money-form money-log-sheet money-log-fields" onSubmit={save}>{fields}</form>
  </V8Sheet>;
  return <form className="money-form money-task-form" onSubmit={save}>
    <div className="v7-card money-form money-log-fields">{fields}</div>
    <MoneyTaskAction><Button type="submit" variant="primary" loading={action.busy || savingOffline} disabled={!amountText.trim()}>{button}</Button></MoneyTaskAction>
  </form>;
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
  const [readingCategory, setReadingCategory] = useState(false);
  const categorySubmitting = useRef(false);
  const action = useMoneyAction();
  const { hidden } = useMoneyPrivacy();
  const account = snapshot.accounts.find(account => account.id === row.accountId);
  const editable = row.status === 'posted' && row.kind !== 'opening';
  const categorisable = editable && row.kind !== 'transfer' && row.kind !== 'reversal';
  const keepClassification = snapshot.mode === 'live' && isFlagOn('v8Look');
  function edit(kind: NonNullable<typeof editor>) { action.setError(null); setEditor(kind); }
  async function classify(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (categorySubmitting.current || action.busy) return;
    const categoryId = formText(new FormData(event.currentTarget), 'categoryId') || null;
    if (!keepClassification) {
      const result = await action.doCommand(updateCategory(row, { categoryId }), { label: 'Category updated', undo: receipt => restoreCategory(row, receipt) });
      if (result) setEditor(null);
      return;
    }
    const generation = authGeneration();
    categorySubmitting.current = true;
    setReadingCategory(true);
    action.setError(null);
    try {
      const original = await readCompleteReviewClassification(row);
      if (generation !== authGeneration()) return;
      const category = categoryId ?? await uncategorisedCategoryId(snapshot.categories, row.kind === 'income' ? 'income' : 'expense');
      if (generation !== authGeneration()) return;
      const command = makeClassificationCommand(original, replaceReviewCategory(original, row, category));
      const result = await action.doCommand(command, { label: 'Category updated', undo: receipt => restoreClassificationCommand(original.id, receipt) });
      if (result) setEditor(null);
    } catch (error) {
      if (generation === authGeneration()) action.setError(error instanceof Error ? error.message : 'Could not load the complete entry.');
    } finally {
      categorySubmitting.current = false;
      setReadingCategory(false);
    }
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
      asOf: row.createdAt, basis: [row.importBatchId ? 'Statement import' : row.grade === 'reported' ? 'Entered by you' : 'Linked source evidence'] }} detail/>
    <div className="v7-card money-stack"><h2 className="v7-card-title"><PrivateText>{entryName(row, snapshot)}</PrivateText></h2>
      <p className="money-meta">{moneyDate(row.valueOn)} · {moneyClock(row.createdAt)} · <PrivateText>{accountName(account)}</PrivateText></p></div>
    <MoneySection title="Evidence"><div className="v7-card money-list">
      <MoneyRow title={row.importBatchId ? 'Statement import' : row.grade === 'reported' ? 'Entered by you' : 'Source evidence'} meta={`${moneyDate(row.createdAt)} · ${moneyClock(row.createdAt)}`} trailing={<Grade grade={row.grade} asOf={row.createdAt}/>}/>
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
    {editor === 'category' && <Sheet open title="Change category" onClose={() => { if (!categorySubmitting.current && !action.busy) setEditor(null); }} className="money-sheet">
      <form className="money-form" onSubmit={classify}><SelectField label={keepClassification && row.splits.length > 1 ? 'First split category' : 'Category'}
        name="categoryId" defaultValue={row.categoryId ?? ''}><option value="">Uncategorised</option>
        {snapshot.categories.map(category => <option key={category.id} value={category.id}><PrivateText>{category.label}</PrivateText></option>)}</SelectField>
        {action.error && <MoneyError>{action.error}</MoneyError>}<Button type="submit" variant="primary" loading={readingCategory || action.busy}>Save category</Button>
      </form>
    </Sheet>}
    {editor === 'note' && <Sheet open title="Edit note" onClose={() => { if (!action.busy) setEditor(null); }} className="money-sheet">
      <form className="money-form" onSubmit={note}><TextareaField key={String(hidden)} name="noteText" label="Note" defaultValue={hidden ? '' : row.noteText} maxLength={2000}/>
        {hidden && row.noteText && <ShowAmounts>Show current note</ShowAmounts>}
        {action.error && <MoneyError>{action.error}</MoneyError>}<Button type="submit" variant="primary" loading={action.busy}>Save note</Button>
      </form>
    </Sheet>}
    {editor === 'split' && <SplitEditor row={row} snapshot={snapshot} close={() => setEditor(null)} sheet={isFlagOn('v8Look')}/>}
    {editor === 'reverse' && <Sheet open title="Reverse this entry?" onClose={() => { if (!action.busy) setEditor(null); }} className="money-sheet" surfaceRole="S5">
      <form className="money-form" onSubmit={reverse}><p>The original and its reversal will both stay in your ledger.</p>
        <Field name="reasonText" label="Reason" autoFocus maxLength={600} required/>{action.error && <MoneyError>{action.error}</MoneyError>}
        <Button type="submit" variant="primary" destructive loading={action.busy}>Reverse entry</Button>
      </form>
    </Sheet>}
    <Link to="/money/spend" className="money-action">Back to entries</Link>
  </div>;
}

export function SplitEditor({ row, snapshot, close, sheet = false }: { row: Entry; snapshot: MoneySnapshot; close: () => void; sheet?: boolean }) {
  const nextId = useRef(row.splits.length + 2);
  const formRef = useRef<HTMLFormElement>(null);
  const submitting = useRef(false);
  const [loading, setLoading] = useState(false);
  const [parts, setParts] = useState(() => row.splits.length > 1
    ? row.splits.map((split, id) => ({ ...split, id })) : [{ id: 0, categoryId: row.categoryId ?? '', amountMinor: 0 }, { id: 1, categoryId: '', amountMinor: 0 }]);
  const { hidden } = useMoneyPrivacy();
  const action = useMoneyAction();
  const saving = loading || action.busy;
  async function save(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (submitting.current || action.busy) return;
    const fields = new FormData(event.currentTarget);
    const amounts = parts.map(({id}) => ({id, categoryId: formText(fields, `category-${id}`), amountMinor: parseRupees(formText(fields, `amount-${id}`)) ?? 0}));
    if (amounts.some(split => !split.categoryId || split.amountMinor <= 0) || amounts.reduce((sum, split) => sum + split.amountMinor, 0) !== Math.abs(row.amountMinor)) {
      action.setError('Choose a category for each part and make the amounts equal the entry total.'); return;
    }
    const splits = amounts.map(split => ({ ...split, amountMinor: (row.amountMinor > 0 ? -1 : 1) * split.amountMinor }));
    if (sheet && snapshot.mode === 'live') {
      const generation = authGeneration();
      submitting.current = true;
      setLoading(true);
      action.setError(null);
      try {
        const original = await readCompleteReviewClassification(row);
        if (generation !== authGeneration()) return;
        const command = makeClassificationCommand(original, editedSplitClassification(original, row, splits));
        const result = await action.doCommand(command, {label: 'Split saved', undo: receipt => undoClassificationCommand(original, receipt)});
        if (result) close();
      } catch (error) {
        if (generation === authGeneration()) action.setError(error instanceof Error ? error.message : 'Could not load the complete entry.');
      } finally {
        submitting.current = false;
        setLoading(false);
      }
    } else {
      const result = await action.doCommand(updateCategory(row, {splits: splits.map(({categoryId, amountMinor}) => ({categoryId, amountMinor}))}),
        {label: 'Split saved', undo: receipt => restoreCategory(row, receipt)});
      if (result) close();
    }
  }
  function dismiss() { if (!submitting.current && !action.busy) close(); }
  const form = <form ref={formRef} className="money-form" onSubmit={save}><p>Entry total <Amount minor={Math.abs(row.amountMinor)} detail/></p>{hidden && <ShowAmounts/>}
      {parts.map((part, index) => <div key={part.id} className="money-form-columns">
        <SelectField name={`category-${part.id}`} label={`Category ${index + 1}`} defaultValue={part.categoryId} required><option value="">Choose category</option>{snapshot.categories.map(category => <option key={category.id} value={category.id}><PrivateText>{category.label}</PrivateText></option>)}</SelectField>
        <Field key={String(hidden)} name={`amount-${part.id}`} label={`Amount ${index + 1} (₹)`} inputMode="decimal" defaultValue={!hidden && part.amountMinor ? String(Math.abs(part.amountMinor) / 100) : ''} required/>
        {parts.length > 2 && <Button variant="ghost" onClick={() => setParts(old => old.filter(item => item.id !== part.id))}>Remove part {index + 1}</Button>}
      </div>)}
      <Button onClick={() => { const part = { id: nextId.current++, categoryId: '', amountMinor: 0 }; setParts(old => [...old, part]); }} disabled={parts.length >= 50}>Add a split</Button>
      {action.error && <MoneyError>{action.error}</MoneyError>}
      {sheet ? <button type="submit" hidden disabled={saving}/> : <Button type="submit" variant="primary" loading={saving}>Save split</Button>}
    </form>;
  return sheet ? <V8Sheet open title="Split this entry" onClose={dismiss}
    primary={{label: saving ? 'Saving…' : 'Save split', disabled: saving, onClick: () => formRef.current?.requestSubmit()}}>{form}</V8Sheet> :
    <Sheet open title="Split this entry" onClose={dismiss} className="money-sheet">{form}</Sheet>;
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
  const recent = snapshot.wishlist.filter(row => row.status === 'waiting' && row.checkOn <= moneyViewDate(snapshot));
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
  return <div className="money-stack"><div className="v7-card"><p className="money-meta">{left} of {queue.length || 5} to review</p></div>
    {entry ? <article className="v7-card money-stack" key={entry.id}><h2 className="v7-card-title">{entry.status === 'draft' ? 'Check this evidence' : 'What was this for?'}</h2>
      <div className="money-list"><EntryRow row={entry} snapshot={snapshot}/></div>
      {entry.status === 'posted' ? <form className="money-form" onSubmit={event => void answerEntry(event, entry)}>
        <SelectField label="Category" name="categoryId" required><option value="">Choose category</option>{snapshot.categories.filter(row => row.label !== 'Uncategorised').map(row => <option key={row.id} value={row.id}><PrivateText>{row.label}</PrivateText></option>)}</SelectField>
        {action.error && <MoneyError>{action.error}</MoneyError>}
        <div className="money-actions"><Button onClick={() => { action.setError(null); setLater(old => [...old, entry.id]); }}>Later</Button><Button type="submit" variant="primary" loading={action.busy}>Save category</Button></div>
      </form> : <div className="money-actions"><Button onClick={() => setLater(old => [...old, entry.id])}>Later</Button><MoneyLink primary to={`/money/spend/e/${entry.id}`}>See evidence</MoneyLink></div>}
    </article> : wish ? <article className="v7-card money-stack" key={wish.id}><h2 className="v7-card-title">Still want it?</h2><p><PrivateText>{wish.title}</PrivateText> · <Amount minor={wish.amountMinor}/></p>
      {action.error && <MoneyError>{action.error}</MoneyError>}
      <div className="money-actions"><Button disabled={action.busy} onClick={() => void answerWishlist(wish.id, wish.version, 'drop')}>No</Button><Button variant="ghost" disabled={action.busy} onClick={() => setLater(old => [...old, wish.id])}>Later</Button>
        <Button loading={action.busy} variant="primary" onClick={() => void answerWishlist(wish.id, wish.version, 'still_want')}>Yes</Button></div>
    </article> : <MoneyEmpty title="You’re caught up">New evidence and decisions that need you will appear here.</MoneyEmpty>}
    {snapshot.notices.some(notice => notice.href.includes('import')) && <MoneyLink to="/money/import">Review statement rows</MoneyLink>}
  </div>;
}
