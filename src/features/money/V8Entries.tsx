import {ChevronDown, Filter, Pencil, Search, Split, Trash2, X} from 'lucide-react';
import {useEffect, useRef, useState, type FormEvent, type ReactNode} from 'react';
import {skipToken, useQuery, useQueryClient} from '@tanstack/react-query';
import {useLocation, useNavigate} from 'react-router';
import {authGeneration} from '../../data/authBoundary';
import {getMoneyApi} from '../../data/money';
import type {Entry, EvidenceGrade, MoneySnapshot} from '../../data/money/contract';
import {moneySessionKey} from '../../data/money/session';
import {getDemoProfile} from '../../data/mode';
import {useOnline} from '../../ui/v7/savedCopy';
import {Chip, IconButton, Sheet, useSnackbar, type MenuAction} from '../../ui/v8';
import {accountName} from './Accounts';
import {Amount, MoneyEmpty, MoneyError, MoneyLink, MoneyLoading, PrivateText} from './components';
import {deleteEntryCommand, entryRange, groupLedgerDays, initialLedgerScope, ledgerEntries, ledgerWindow, monthRange, readLedgerWindow, type LedgerEntry, type LedgerScope} from './entryLedgerModel';
import {entrySearchFilters, type EntrySource} from './entrySearchAdapter';
import {v12On} from '../../ui/v12/flag';
import {useMoneyReviewQueue} from './ReviewQueue';
import {reviewEntryIds} from './reviewQueueModel';
import {formText, MoneyDateChoices, SelectField, shiftMoneyDay} from './forms';
import {moneyDate, moneyViewDate} from './format';
import {OfflineEntries} from './OfflineEntries';
import {announcePendingMoneyChange, stageMoneyChange, useAppliedEntryDeletions, usePendingMoneyChanges} from './pendingMoneyChanges';
import {categoryName, EntryRow, grades, kindNames, LogSpend, periodLabel, SplitEditor} from './Spend';
import './v8-entries.css';

type FilterKind = 'period' | 'account' | 'category' | 'more';
const titles: Record<FilterKind, string> = {period: 'Entry period', account: 'Filter by account', category: 'Filter by category', more: 'More entry filters'};
const classButton = 'v8-control v8-action-button';
const pageSize = 50;

function deleteScope(mode: MoneySnapshot['mode']) {
  return mode === 'demo' ? `demo:${getDemoProfile()}` : moneySessionKey();
}

function SwipeEntry({actions, revealed, reveal, close, children}: {
  actions: readonly MenuAction[]; revealed: boolean; reveal: () => void; close: () => void; children: ReactNode;
}) {
  const start = useRef<{id: number; x: number; y: number} | null>(null);
  const blockClick = useRef(false);
  return <div className="money-dense-entry" data-swipe={actions.length > 0 || undefined} onPointerDown={event => {
    if (!actions.length || event.button !== 0 || !event.isPrimary || !(event.target instanceof Element) || !event.target.closest('.v8-list-main')) return;
    start.current = {id: event.pointerId, x: event.clientX, y: event.clientY};
    blockClick.current = false;
  }} onPointerMove={event => {
    const pointer = start.current;
    if (!pointer || event.pointerId !== pointer.id) return;
    const dx = event.clientX - pointer.x, dy = event.clientY - pointer.y;
    if (Math.abs(dx) > 12 && Math.abs(dx) > 1.5 * Math.abs(dy)) event.currentTarget.setPointerCapture?.(event.pointerId);
  }} onPointerUp={event => {
    const pointer = start.current;
    start.current = null;
    if (!pointer || event.pointerId !== pointer.id) return;
    const dx = event.clientX - pointer.x, dy = event.clientY - pointer.y;
    if (Math.abs(dx) < 60 || Math.abs(dx) <= 1.5 * Math.abs(dy)) return;
    blockClick.current = true;
    if (revealed) close(); else reveal();
  }} onPointerCancel={() => { start.current = null; }} onLostPointerCapture={() => { start.current = null; }} onClickCapture={event => {
    if (!blockClick.current) return;
    blockClick.current = false;
    if (event.detail && event.target instanceof Element && event.target.closest('.v8-list-main')) {
      event.preventDefault();
      event.stopPropagation();
    }
  }} onKeyDown={event => {
    if (revealed && event.key === 'Escape') { event.stopPropagation(); close(); }
  }}>
    {children}
    {revealed && !!actions.length && <div className="money-entry-swipe-actions" role="group" aria-label="Swipe actions">
      {actions.map(action => <button className={classButton} key={action.label} type="button" disabled={action.disabled}
        data-destructive={action.destructive || undefined} onClick={() => {close(); action.onClick();}}>{action.icon}{action.label}</button>)}
    </div>}
  </div>;
}

export function V8Entries({snapshot, searchOpen = false, onCloseSearch, contextState}: {snapshot: MoneySnapshot; searchOpen?: boolean; onCloseSearch?: () => void;
  contextState?: Parameters<typeof initialLedgerScope>[2]}) {
  const location = useLocation();
  const navigate = useNavigate();
  const today = moneyViewDate(snapshot);
  const currentMonth = {fromOn: monthRange(today).fromOn, toOn: today};
  const lastMonth = monthRange(shiftMoneyDay(currentMonth.fromOn, -1));
  const [scope, setScope] = useState(() => initialLedgerScope(snapshot, location.search, contextState ?? location.state));
  const [query, setQuery] = useState('');
  const [toCheck, setToCheck] = useState(false);
  const redesigned = v12On();
  const review = useMoneyReviewQueue(snapshot, redesigned);
  const [visible, setVisible] = useState(pageSize);
  const [filter, setFilter] = useState<FilterKind | null>(null);
  const [range, setRange] = useState({fromOn: scope.fromOn, toOn: scope.toOn});
  const [validation, setValidation] = useState('');
  const [swipeId, setSwipeId] = useState<string | null>(null);
  const [editor, setEditor] = useState<{kind: 'edit' | 'split'; row: Entry} | null>(null);
  const searchField = useRef<HTMLInputElement>(null);
  const dateForm = useRef<HTMLFormElement>(null);
  const online = useOnline();
  const {show} = useSnackbar();
  const client = useQueryClient();
  const deleteBinding = deleteScope(snapshot.mode);
  const deleteKey = ['money', deleteBinding, 'entry-deletions'] as const;
  const {data: removed} = useQuery({queryKey: deleteKey, queryFn: skipToken, initialData: () => new Set<string>()});
  const applied = useAppliedEntryDeletions();
  const pendingChanges = usePendingMoneyChanges().filter(row => row.kind === 'entry');
  const removedIds = new Set([...(removed ?? []), ...(applied ?? []),
    ...pendingChanges.filter(row => row.status !== 'conflict').map(row => row.commands[0].target.id)]);
  const loadedRange = ledgerWindow(today, scope);
  const read = useQuery({
    queryKey: ['money', deleteBinding, 'entry-window', loadedRange],
    queryFn: ({signal}) => readLedgerWindow(getMoneyApi(), loadedRange, signal),
    enabled: snapshot.mode === 'live' && online && Boolean(deleteBinding),
    retry: false,
  });
  const parsed = entrySearchFilters(query, snapshot);
  const periodRange = {
    fromOn: scope.periodSelected ? scope.fromOn : parsed.fromOn ?? scope.fromOn,
    toOn: scope.periodSelected ? scope.toOn : parsed.toOn ?? scope.toOn,
  };
  const ledger = snapshot.mode === 'live' ? read.data ?? snapshot.entries : snapshot.entries;
  const checkIds = reviewEntryIds(review.items, ledger.filter(row => !removedIds.has(row.id)));
  const entries = ledgerEntries(ledger, scope, parsed, snapshot.mode, removedIds).filter(row => !redesigned || !toCheck || checkIds.has(row.id));
  const {days, totals} = groupLedgerDays(entries);
  const visibleIds = new Set(entries.slice(0, visible).map(row => row.id));
  const canWrite = Boolean(deleteBinding && (online || snapshot.mode === 'demo'));

  useEffect(() => {
    if (searchOpen) {
      searchField.current?.focus();
      onCloseSearch?.();
    }
  }, [searchOpen, onCloseSearch]);

  function apply(next: Partial<LedgerScope>) {
    setScope(old => ({...old, ...next}));
    setFilter(null);
    setVisible(pageSize);
    setSwipeId(null);
  }

  function startFilter(next: FilterKind) {
    setRange(periodRange);
    setValidation('');
    setFilter(next);
  }

  function applyDates(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const valid = entryRange(range.fromOn, range.toOn);
    if (valid) apply({...valid, periodSelected: true});
    else setValidation('Choose a start and end date within 400 days.');
  }

  function search(text: string) {
    setQuery(text);
    if (scope.merchantName) setScope(old => ({...old, merchantName: undefined}));
    setSwipeId(null);
    setVisible(pageSize);
  }

  function remove(row: Entry) {
    const pending = client.getQueryData<Set<string>>(deleteKey);
    if (!canWrite || pending?.has(row.id)) return;
    const generation = authGeneration();
    const command = deleteEntryCommand(row);
    const current = () => generation === authGeneration() && deleteBinding === deleteScope(snapshot.mode);
    client.setQueryData(deleteKey, new Set([...(pending ?? []), row.id]));
    setSwipeId(null);
    const restore = () => {
      const previous = client.getQueryData<Set<string>>(deleteKey);
      if (!previous?.has(row.id)) return;
      const next = new Set(previous);
      next.delete(row.id);
      client.setQueryData(deleteKey, next);
    };
    void stageMoneyChange({commands: [command], kind: 'entry', refs: [`entry:${row.id}:${row.version}`],
      message: 'Entry deletion saved on this device.'}).then(staged => {
      restore(); // The durable record now owns optimistic hiding, including after a reload.
      if (current()) announcePendingMoneyChange(staged, show, 'Entry deletion saved on this device.', current);
    }).catch(() => {
      restore();
      if (current()) show({message: 'Could not delete the entry. Try again.'});
    });
  }

  function entryActions(row: LedgerEntry): MenuAction[] {
    if (row.status !== 'posted' || row.kind === 'reversal' || row.restoresEntryId) return [];
    const edit = (kind: 'edit' | 'split') => {setSwipeId(null); setEditor({kind, row});};
    const changes = row.kind === 'transfer' ? [] : [
      {label: 'Edit', icon: <Pencil size={16}/>, onClick: () => edit('edit')},
      {label: 'Split', icon: <Split size={16}/>, onClick: () => edit('split')},
    ];
    return [...changes, {label: 'Delete', icon: <Trash2 size={16}/>, destructive: true, disabled: !canWrite, onClick: () => remove(row)}];
  }

  const account = snapshot.accounts.find(row => row.id === scope.accountId);
  const period = periodLabel(periodRange.fromOn, periodRange.toOn, today);
  const dateChanged = periodRange.fromOn !== currentMonth.fromOn || periodRange.toOn !== currentMonth.toOn;
  const searchOutsideWindow = snapshot.mode === 'live' &&
    (parsed.fromOn && parsed.fromOn < loadedRange.fromOn || parsed.toOn && parsed.toOn > loadedRange.toOn);
  const closeEditor = () => setEditor(null);

  return <div className="money-dense-ledger">
    {redesigned && <div className="money-stack">
      {checkIds.size > 0 && <MoneyLink to="/money/to-review">{checkIds.size} {checkIds.size === 1 ? "entry" : "entries"} to check · Review</MoneyLink>}
      {review.pending && <MoneyLoading/>}{review.error && <MoneyError retry={review.retry}>Could not load entries to check.</MoneyError>}
    </div>}
    <div className="money-entry-search" role="search" aria-label="Entries">
      <Search aria-hidden="true" size={20}/>
      <input ref={searchField} type="search" className="v8-control" aria-label="Search entries" placeholder="Search entries"
        autoComplete="off" spellCheck={false} maxLength={120} value={query} onChange={event => search(event.target.value)}/>
      {query && <IconButton label="Clear search" onClick={() => {search(''); searchField.current?.focus();}}><X aria-hidden="true" size={18}/></IconButton>}
    </div>
    <div className="money-dense-filters" role="group" aria-label="Entry filters">
      <Chip selected={dateChanged || Boolean(parsed.fromOn || parsed.toOn)} aria-haspopup="dialog" onClick={() => startFilter('period')}>{period}<ChevronDown size={14} aria-hidden="true"/></Chip>
      <Chip selected={Boolean(account)} aria-haspopup="dialog" onClick={() => startFilter('account')}><PrivateText>{account ? accountName(account) : 'All accounts'}</PrivateText><ChevronDown size={14} aria-hidden="true"/></Chip>
      <Chip selected={Boolean(scope.categoryId)} aria-haspopup="dialog" onClick={() => startFilter('category')}><PrivateText>{scope.categoryId ? categoryName(snapshot, scope.categoryId) : 'All categories'}</PrivateText><ChevronDown size={14} aria-hidden="true"/></Chip>
      {redesigned && <Chip selected={toCheck} onClick={() => {setToCheck(old => !old); setVisible(pageSize); setSwipeId(null);}}>To check</Chip>}
      <IconButton label="More entry filters" pressed={Boolean(scope.kind || scope.grade || scope.source)} aria-haspopup="dialog" onClick={() => startFilter('more')}><Filter size={18} aria-hidden="true"/></IconButton>
    </div>
    {scope.merchantName && <button className={classButton} type="button" onClick={() => apply({merchantName: undefined})}>Clear merchant filter <PrivateText>{scope.merchantName}</PrivateText></button>}
    {searchOutsideWindow && <p className="money-meta">Choose the date range to load older entries before searching them.</p>}
    <section className="money-dense-summary" aria-label="Spending summary" aria-live="polite">
      <span>{entries.length} {entries.length === 1 ? 'entry' : 'entries'}</span>
      <span><Amount minor={totals.debitMinor} detail={totals.debitMinor % 100 !== 0}/> spent</span>
      {totals.creditMinor > 0 && <span><Amount minor={totals.creditMinor} detail={totals.creditMinor % 100 !== 0}/> received</span>}
    </section>
    {snapshot.mode === 'live' && <OfflineEntries snapshot={snapshot}/>}
    {read.isFetching && !read.data && <MoneyLoading/>}
    {read.isError && <MoneyError retry={() => void read.refetch()}>Could not load all entries in this period.</MoneyError>}
    {!entries.length && !read.isFetching && <MoneyEmpty title="No entries in this view" action={!query && <MoneyLink to="/money/log" primary>Log money</MoneyLink>}>Change the filters or search again.</MoneyEmpty>}
    {!!entries.length && <div className="money-dense-days">
      {days.map(day => {
        const rows = day.rows.filter(row => visibleIds.has(row.id));
        if (!rows.length) return null;
        const total = day.creditMinor - day.debitMinor;
        return <section key={day.on} className="money-dense-day" aria-labelledby={`ledger-${day.on}`}>
          <h2 id={`ledger-${day.on}`} className="money-dense-day-heading"><time dateTime={day.on}>{moneyDate(day.on)}</time>
            <span className={total > 0 ? 'money-entry-income' : undefined}><span className="v7-sr-only">Daily total </span><Amount minor={total} signed detail={total % 100 !== 0}/></span></h2>
          {rows.map(row => {
            const actions = entryActions(row);
            return <SwipeEntry key={row.id} actions={actions} revealed={swipeId === row.id} reveal={() => setSwipeId(row.id)} close={() => setSwipeId(null)}>
              <EntryRow row={row} snapshot={snapshot} dense={{actions, restored: !!row.restoresEntryId, open: () => void navigate(`/money/spend/e/${row.id}`)}}/>
            </SwipeEntry>;
          })}
        </section>;
      })}
    </div>}
    {entries.length > visible && <button type="button" className={classButton} onClick={() => setVisible(old => old + pageSize)}>More entries</button>}
    {filter && <Sheet open title={titles[filter]} onClose={() => setFilter(null)}
      primary={filter === 'period' ? {label: 'Apply date range', onClick: () => dateForm.current?.requestSubmit()} : undefined}>
      {filter === 'period' && <form ref={dateForm} className="money-form" onSubmit={applyDates}>
        <div className="money-choices"><Chip selected={range.fromOn === currentMonth.fromOn && range.toOn === currentMonth.toOn} onClick={() => apply({...currentMonth, periodSelected: true})}>This month</Chip>
          <Chip selected={range.fromOn === lastMonth.fromOn && range.toOn === lastMonth.toOn} onClick={() => apply({...lastMonth, periodSelected: true})}>Last month</Chip></div>
        <MoneyDateChoices v8 label="From" name="fromOn" today={today} value={range.fromOn} onChange={fromOn => setRange(old => ({...old, fromOn}))}/>
        <MoneyDateChoices v8 label="To" name="toOn" today={today} value={range.toOn} onChange={toOn => setRange(old => ({...old, toOn}))}/>
        {validation && <MoneyError>{validation}</MoneyError>}
      </form>}
      {filter === 'account' && <div className="money-choices"><Chip selected={!scope.accountId} onClick={() => apply({accountId: undefined})}>All accounts</Chip>
        {snapshot.accounts.map(row => <Chip key={row.id} selected={scope.accountId === row.id} onClick={() => apply({accountId: row.id})}><PrivateText>{accountName(row)}</PrivateText></Chip>)}</div>}
      {filter === 'category' && <div className="money-choices"><Chip selected={!scope.categoryId} onClick={() => apply({categoryId: undefined})}>All categories</Chip>
        {snapshot.categories.map(row => <Chip key={row.id} selected={scope.categoryId === row.id} onClick={() => apply({categoryId: row.id})}><PrivateText>{row.label}</PrivateText></Chip>)}</div>}
      {filter === 'more' && <form className="money-form" onSubmit={event => {
        event.preventDefault();
        const fields = new FormData(event.currentTarget);
        apply({kind: (formText(fields, 'kind') || undefined) as Entry['kind'] | undefined, grade: (formText(fields, 'grade') || undefined) as EvidenceGrade | undefined,
          source: redesigned ? (formText(fields, 'source') || undefined) as EntrySource | undefined : undefined});
      }}>
        <SelectField name="kind" label="Entry type" defaultValue={scope.kind ?? ''}><option value="">Every type</option>{Object.entries(kindNames).filter(([kind]) => kind !== 'opening').map(([kind, label]) => <option key={kind} value={kind}>{label}</option>)}</SelectField>
        <SelectField name="grade" label="Evidence grade" defaultValue={scope.grade ?? ''}><option value="">Every grade</option>{Object.entries(grades).map(([grade, label]) => <option key={grade} value={grade}>{label}</option>)}</SelectField>
        {redesigned && <SelectField name="source" label="Source" defaultValue={scope.source ?? ""}><option value="">Every source</option><option value="statement">Statement</option><option value="alert">Bank alert</option><option value="reported">Entered by you</option><option value="ledger">Ledger</option></SelectField>}
        <div className="money-actions"><button type="button" className={classButton} onClick={() => {search(''); setToCheck(false); apply({...currentMonth, periodSelected: false, kind: undefined, grade: undefined, source: undefined, accountId: undefined, categoryId: undefined, merchantName: undefined});}}>Clear filters</button>
          <button type="submit" className={`${classButton} v8-primary`}>Apply filters</button></div>
      </form>}
    </Sheet>}
    {editor?.kind === 'edit' && <LogSpend key={editor.row.id} snapshot={snapshot} replace={editor.row} sheet onClose={closeEditor} onSaved={closeEditor}/>}
    {editor?.kind === 'split' && <SplitEditor key={editor.row.id} row={editor.row} snapshot={snapshot} close={closeEditor} sheet/>}
  </div>;
}
