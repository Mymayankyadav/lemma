import { v12On } from '../../ui/v12/flag';
import { CalendarDays, Landmark, Plus, Repeat } from 'lucide-react';
import { useState, useSyncExternalStore } from 'react';
import { dayNumber } from '../../../supabase/functions/_shared/money/stats';
import { authGeneration, authOwner } from '../../data/authBoundary';
import { readDeviceSession } from '../../data/deviceSession';
import { getDemoProfile, getMode } from '../../data/mode';
import type { MoneySnapshot, Obligation, RecurringSeries } from '../../data/money/contract';
import { makeMoneyCommand } from '../../data/money/value';
import { useOnline } from '../../ui/v7/savedCopy';
import { ListRow, Switch, useSnackbar } from '../../ui/v8';
import { Amount, MoneyEmpty, MoneyError, MoneyLink, MoneyLoading, MoneySection, PrivateText, useMoneyPrivacy } from './components';
import { useBillCommitments } from './billCommitments';
import type { PendingBill } from './commitmentsPresentation';
import { maskMoney, moneyDate } from './format';
import { announcePendingMoneyChange, stageMoneyChange, usePendingMoneyChanges } from './pendingMoneyChanges';
import { SupplyRowGesture } from './SupplyRowGesture';
import './v8-commitments.css';

type BillOperation = 'mark_paid' | 'skip';
const pendingBills = new Map<string, PendingBill>();
const subscribers = new Set<() => void>();

function subscribe(listener: () => void) {
  subscribers.add(listener);
  return () => { subscribers.delete(listener); };
}

function billScope(mode: MoneySnapshot['mode']) {
  return mode === 'demo' ? `demo:${getDemoProfile()}` : `live:${authOwner() ?? readDeviceSession()?.ownerId ?? ''}:${authGeneration()}`;
}

export function usePendingBill(mode: MoneySnapshot['mode']) {
  const scope = billScope(mode);
  const preparing = useSyncExternalStore(subscribe, () => pendingBills.get(scope), () => undefined);
  const durable = usePendingMoneyChanges().find(row => row.kind === 'bill' && row.status !== 'conflict');
  const saved = durable?.commands[0];
  return preparing ?? (saved ? { id: saved.target.id, version: saved.expectedVersion,
    status: durable?.commands.at(-1)?.operation === 'skip' ? 'skipped' as const : 'paid' as const } : undefined);
}

export function useBillActions(snapshot: MoneySnapshot) {
  const { show } = useSnackbar();
  const online = useOnline();
  const scope = billScope(snapshot.mode);
  const pending = usePendingBill(snapshot.mode);
  const commitments = useBillCommitments(snapshot, pending);
  const offline = snapshot.mode === 'live' && !online;
  const disabled = Boolean(pending) || offline || commitments.incomplete;

  function change(row: Obligation, operation: BillOperation) {
    if (disabled || pendingBills.has(scope) || row.status !== 'scheduled') return false;
    const currentBill = commitments.needs.find(item => item.id === row.id) ?? commitments.other.find(item => item.id === row.id);
    if (currentBill?.status !== 'scheduled' || currentBill.version !== row.version) return false;
    const generation = authGeneration();
    const current = () => generation === authGeneration() && scope === billScope(getMode());
    if (!current()) return false;
    const inferred = row.version === 0;
    const action = makeMoneyCommand('money_obligations', operation, {}, row.id, inferred ? 1 : row.version);
    // The durable sender records each successful command before starting the
    // next one. A failed status write can resume against the same commitment.
    const commands = inferred ? [makeMoneyCommand('money_obligations', 'create', {
      label: row.label, dueOn: row.dueOn, amountMinor: row.amountMinor, accountId: row.accountId, kind: row.kind, autopay: row.autopay,
      ...(snapshot.mode === 'live' ? { seriesId: row.seriesId } : {}),
    }, row.id), action] : [action];
    pendingBills.set(scope, { id: row.id, version: row.version, status: operation === 'skip' ? 'skipped' : 'paid' });
    subscribers.forEach(listener => listener());

    const finish = () => {
      pendingBills.delete(scope);
      subscribers.forEach(listener => listener());
    };
    // There is no server transition back to scheduled. Persist the exact command
    // before showing success, so closing the tab cannot discard this decision.
    void stageMoneyChange({ commands, kind: 'bill', refs: [`bill:${row.id}:${row.version}`],
      message: 'Commitment change saved on this device.' }).then(staged => {
      finish();
      if (!current()) return;
      announcePendingMoneyChange(staged, show, 'Commitment change saved on this device.', current);
    }).catch(() => {
      finish();
      if (current()) show({ message: 'Could not save this commitment. Try again.' });
    });
    return true;
  }
  return { pending, disabled, commitments, change };
}

export function BillsOverview({ actions, edit, openSeries, create, toggleDisabled, toggleAutopay }: {
  actions: ReturnType<typeof useBillActions>;
  edit: (row: Obligation) => void; openSeries: (row: RecurringSeries) => void; create: () => void;
  toggleDisabled: boolean; toggleAutopay: (row: Obligation, value: boolean) => void;
}) {
  const { disabled, change, commitments } = actions;
  const { needs, other, today, series, through, inMinor, outMinor, loading, incomplete, error, retry } = commitments;
  const { hidden } = useMoneyPrivacy();
  const [search, setSearch] = useState('');
  const searchable = needs.length + other.length + series.length > 6;
  const term = searchable ? search.trim().toLocaleLowerCase() : '';
  const matches = ({label}: {label: string}) => !term || (hidden ? maskMoney(label) : label).toLocaleLowerCase().includes(term);
  const matchingNeeds = needs.filter(matches);
  const matchingOther = other.filter(matches);
  const upcoming = [...matchingNeeds, ...matchingOther.filter(row => row.status === 'scheduled')].sort((a, b) => a.dueOn.localeCompare(b.dueOn));
  const paid = matchingOther.filter(row => row.status === 'paid').sort((a, b) => b.dueOn.localeCompare(a.dueOn));
  const skipped = matchingOther.filter(row => row.status === 'skipped');
  const matchingSeries = series.filter(matches);

  function listRow(row: Obligation, needsAttention = false) {
    const scheduled = row.status === 'scheduled';
    const canChangeStatus = scheduled && !incomplete;
    const income = row.kind === 'income';
    const paidLabel = income ? 'Mark received' : 'Mark paid';
    const status = row.status === 'paid' ? income ? 'Received' : 'Paid' : row.status === 'skipped' ? 'Skipped' : income ? 'Expected' : row.autopay ? 'Autopay' : 'Manual';
    const due = dayNumber(row.dueOn) - dayNumber(today);
    const timing = !needsAttention ? null : due < 0 ? 'Overdue' : due === 0 ? 'Due today' : `Due in ${due} ${due === 1 ? 'day' : 'days'}`;
    const name = <PrivateText>{row.label}</PrivateText>;
    const recurring = row.version === 0 ? series.find(item => item.id === row.seriesId) : undefined;
    const open = () => { if (recurring) openSeries(recurring); else edit(row); };
    const main = <ListRow title={name} leading={income ? <Landmark/> : <CalendarDays/>}
      subtitle={`${moneyDate(row.dueOn)} · ${timing ?? status}`} onOpen={open}
      value={<span className={income ? 'money-commitment-in' : undefined}><Amount minor={Math.abs(row.amountMinor) * (income ? 1 : -1)} signed/></span>}
      actions={canChangeStatus ? [
        ...(!needsAttention ? [{ label: paidLabel, disabled, onClick: () => change(row, 'mark_paid') }] : []),
        { label: 'Skip this commitment', disabled, onClick: () => change(row, 'skip') },
        { label: recurring ? 'View recurring payment' : 'Edit commitment', onClick: open },
      ] : []}/>;
    return <div className="money-commitment-item" key={row.id} data-needs-action={needsAttention || undefined}>
      {canChangeStatus ? <SupplyRowGesture allowButtons onHold={open} onBought={() => change(row, 'mark_paid')}
        onFinished={() => change(row, 'skip')}>{main}</SupplyRowGesture> : main}
      {needsAttention && canChangeStatus && <button type="button" className="v8-control v8-action-button money-commitment-paid"
        onClick={() => change(row, 'mark_paid')} disabled={disabled}>{paidLabel}</button>}
      {row.version > 0 && <Switch label="Pays automatically" checked={row.autopay}
        disabled={disabled || toggleDisabled} onChange={value => toggleAutopay(row, value)}/>}
    </div>;
  }

  const redesigned = v12On();
  return <div className="money-stack money-commitments-overview">
    {!redesigned && <h2>Bills &amp; income</h2>}
    {searchable && <input type="search" className="v7-field v8-list-search" aria-label="Search commitments" placeholder="Search commitments"
      autoComplete="off" maxLength={160} value={search} onChange={event => setSearch(event.currentTarget.value)}/>}
    {term && !incomplete && !matchingNeeds.length && !matchingOther.length && !matchingSeries.length &&
      <MoneyEmpty title="No matching commitments" action={<button type="button" className="v8-control v8-action-button"
        onClick={() => setSearch('')}>Clear search</button>}/>}
    {redesigned ? <>
      <MoneySection title="Upcoming">
        {loading && <MoneyLoading/>}{error && <MoneyError retry={retry}>Could not load current bills.</MoneyError>}
        {upcoming.length ? <div className="money-commitment-list">{upcoming.map(row => listRow(row, matchingNeeds.some(item => item.id === row.id)))}</div> : !incomplete && <p className="money-meta">No upcoming commitments.</p>}
      </MoneySection>
      <MoneySection title="Paid">{paid.length ? <div className="money-commitment-list">{paid.map(row => listRow(row))}</div> : !incomplete && <p className="money-meta">No paid commitments.</p>}</MoneySection>
      {!!skipped.length && <MoneySection title="Skipped"><div className="money-commitment-list">{skipped.map(row => listRow(row))}</div></MoneySection>}
    </> : (!term || incomplete || matchingNeeds.length > 0) && <MoneySection title="Needs you">
      {loading && <MoneyLoading/>}
      {error && <MoneyError retry={retry}>Could not load current bills.</MoneyError>}
      {matchingNeeds.length ? <div className="money-commitment-list">{matchingNeeds.map(row => listRow(row, true))}</div> :
        !incomplete && <p className="money-meta">No manual bills due in the next seven days.</p>}
    </MoneySection>}
    <section className="money-commitment-summary" aria-label="Next seven days">
      <div className="money-between"><h3>Next seven days</h3><span className="money-meta">Through {moneyDate(through)}</span></div>
      <dl>
        <div><dt>In</dt><dd className="money-commitment-in"><Amount minor={incomplete ? null : inMinor} signed/></dd></div>
        <div><dt>Out</dt><dd><Amount minor={incomplete ? null : -outMinor}/></dd></div>
      </dl>
      <MoneyLink to={redesigned ? "/money/forecast" : "/money"}>Cash forecast</MoneyLink>
    </section>
    {(!term || matchingOther.length > 0 || matchingSeries.length > 0) && <div className="money-two-columns">
      {!redesigned && (!term || matchingOther.length > 0) && <MoneySection title="Other commitments">
        {matchingOther.length ? <div className="money-commitment-list">{matchingOther.map(row => listRow(row))}</div> :
          !incomplete && <MoneyEmpty title="No other commitments">Add a bill or expected income.</MoneyEmpty>}
      </MoneySection>}
      {(!term || matchingSeries.length > 0) && <MoneySection title="Recurring payments">
        {matchingSeries.length ? <div className="money-commitment-list">{matchingSeries.map(row => <ListRow key={row.id} leading={<Repeat/>}
          title={<PrivateText>{row.label}</PrivateText>} subtitle={`${row.cadence} · ${moneyDate(row.nextOn)} · ${row.status}`}
          value={<Amount minor={Math.abs(row.amountMinor) * (row.kind === 'income' ? 1 : -1)} signed/>} onOpen={() => openSeries(row)}/>)}</div> :
          !incomplete && <MoneyEmpty title="No recurring payments">Confirmed series will show here.</MoneyEmpty>}
      </MoneySection>}
    </div>}
    <div className="money-commitment-actions"><button type="button" className="v8-control v8-action-button v8-primary" onClick={create}>
      <Plus size={18} aria-hidden="true"/> Add commitment
    </button></div>
  </div>;
}
