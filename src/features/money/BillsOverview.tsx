import { CalendarDays, Landmark, Plus, Repeat } from 'lucide-react';
import { useSyncExternalStore } from 'react';
import { dayNumber } from '../../../supabase/functions/_shared/money/stats';
import { authGeneration, authOwner } from '../../data/authBoundary';
import { readDeviceSession } from '../../data/deviceSession';
import { getDemoProfile, getMode } from '../../data/mode';
import type { MoneySnapshot, Obligation, RecurringSeries } from '../../data/money/contract';
import { makeMoneyCommand } from '../../data/money/value';
import { useOnline } from '../../ui/v7/savedCopy';
import { ListRow, useSnackbar } from '../../ui/v8';
import { Amount, MoneyEmpty, MoneyLink, MoneySection, PrivateText } from './components';
import { groupBillCommitments } from './commitmentsPresentation';
import { moneyDate, moneyViewDate } from './format';
import { reviewUndoMs } from './reviewQueueModel';
import { cancelPendingMoneyChange, stageMoneyChange, usePendingMoneyChanges } from './pendingMoneyChanges';
import { SupplyRowGesture } from './SupplyRowGesture';
import './v8-commitments.css';

type BillOperation = 'mark_paid' | 'skip';
type PendingBill = { id: string; version: number; status: 'paid' | 'skipped' };
const pendingBills = new Map<string, PendingBill>();
const subscribers = new Set<() => void>();

function subscribe(listener: () => void) {
  subscribers.add(listener);
  return () => { subscribers.delete(listener); };
}

function billScope(mode: MoneySnapshot['mode']) {
  return mode === 'demo' ? `demo:${getDemoProfile()}` : `live:${authOwner() ?? readDeviceSession()?.ownerId ?? ''}:${authGeneration()}`;
}

export function useBillActions(snapshot: MoneySnapshot) {
  const { show } = useSnackbar();
  const online = useOnline();
  const scope = billScope(snapshot.mode);
  const preparing = useSyncExternalStore(subscribe, () => pendingBills.get(scope), () => undefined);
  const durable = usePendingMoneyChanges().find(row => row.kind === 'bill' && row.status !== 'conflict');
  const saved = durable?.commands[0];
  const pending = preparing ?? (saved ? { id: saved.target.id, version: saved.expectedVersion,
    status: saved.operation === 'skip' ? 'skipped' as const : 'paid' as const } : undefined);
  const offline = snapshot.mode === 'live' && !online;

  function change(row: Obligation, operation: BillOperation) {
    if (pending || pendingBills.has(scope) || row.status !== 'scheduled' || offline) return false;
    const generation = authGeneration();
    const current = () => generation === authGeneration() && scope === billScope(getMode());
    const action = makeMoneyCommand('money_obligations', operation, {}, row.id, row.version);
    pendingBills.set(scope, { id: row.id, version: row.version, status: operation === 'skip' ? 'skipped' : 'paid' });
    subscribers.forEach(listener => listener());

    const finish = () => {
      pendingBills.delete(scope);
      subscribers.forEach(listener => listener());
    };
    // There is no server transition back to scheduled. Persist the exact command
    // before showing success, so closing the tab cannot discard this decision.
    void stageMoneyChange({ commands: [action], kind: 'bill', refs: [`bill:${row.id}:${row.version}`],
      message: 'Commitment change saved on this device.' }).then(staged => {
      finish();
      if (!current()) return;
      show({ message: operation === 'skip' ? 'Commitment skipped' : row.kind === 'income' ? 'Income marked received' : 'Marked paid',
        durationMs: reviewUndoMs, action: { label: 'Undo', onClick: async () => {
          if (current()) await cancelPendingMoneyChange(staged.id);
        } } });
    }).catch(() => {
      finish();
      if (current()) show({ message: 'Could not save this commitment. Try again.' });
    });
    return true;
  }
  return { pending, disabled: Boolean(pending) || offline, change };
}

export function BillsOverview({ snapshot, series, actions, edit, openSeries, create }: {
  snapshot: MoneySnapshot; series: RecurringSeries[]; actions: ReturnType<typeof useBillActions>;
  edit: (row: Obligation) => void; openSeries: (row: RecurringSeries) => void; create: () => void;
}) {
  const today = moneyViewDate(snapshot);
  const { pending, disabled, change } = actions;
  const rows = pending ? snapshot.obligations.map(row => row.id === pending.id && row.version === pending.version
    ? { ...row, status: pending.status } : row) : snapshot.obligations;
  const { needs, other, through, inMinor, outMinor } = groupBillCommitments(rows, today, series);

  function listRow(row: Obligation, needsAttention = false) {
    const scheduled = row.status === 'scheduled';
    const income = row.kind === 'income';
    const paidLabel = income ? 'Mark received' : 'Mark paid';
    const status = row.status === 'paid' ? income ? 'Received' : 'Paid' : row.status === 'skipped' ? 'Skipped' : income ? 'Expected' : row.autopay ? 'Autopay' : 'Manual';
    const due = dayNumber(row.dueOn) - dayNumber(today);
    const timing = !needsAttention ? null : due < 0 ? 'Overdue' : due === 0 ? 'Due today' : `Due in ${due} ${due === 1 ? 'day' : 'days'}`;
    const name = <PrivateText>{row.label}</PrivateText>;
    const main = <ListRow title={name} leading={income ? <Landmark/> : <CalendarDays/>}
      subtitle={`${moneyDate(row.dueOn)} · ${timing ?? status}`} onOpen={() => edit(row)}
      value={<span className={income ? 'money-commitment-in' : undefined}><Amount minor={Math.abs(row.amountMinor) * (income ? 1 : -1)} signed/></span>}
      actions={scheduled ? [
        ...(!needsAttention ? [{ label: paidLabel, disabled, onClick: () => change(row, 'mark_paid') }] : []),
        { label: 'Skip this commitment', disabled, onClick: () => change(row, 'skip') },
        { label: 'Edit commitment', onClick: () => edit(row) },
      ] : []}/>;
    return <div className="money-commitment-item" key={row.id} data-needs-action={needsAttention || undefined}>
      {scheduled ? <SupplyRowGesture allowButtons onHold={() => edit(row)} onBought={() => change(row, 'mark_paid')}
        onFinished={() => change(row, 'skip')}>{main}</SupplyRowGesture> : main}
      {needsAttention && <button type="button" className="v8-control v8-action-button money-commitment-paid"
        onClick={() => change(row, 'mark_paid')} disabled={disabled}>{paidLabel}</button>}
    </div>;
  }

  return <div className="money-stack money-commitments-overview">
    <h2>Bills &amp; income</h2>
    <MoneySection title="Needs you">
      {needs.length ? <div className="money-commitment-list">{needs.map(row => listRow(row, true))}</div> :
        <p className="money-meta">No manual bills due in the next seven days.</p>}
    </MoneySection>
    <section className="money-commitment-summary" aria-label="Next seven days">
      <div className="money-between"><h3>Next seven days</h3><span className="money-meta">Through {moneyDate(through)}</span></div>
      <dl>
        <div><dt>In</dt><dd className="money-commitment-in"><Amount minor={inMinor} signed/></dd></div>
        <div><dt>Out</dt><dd><Amount minor={-outMinor}/></dd></div>
      </dl>
      <MoneyLink to="/money">Cash forecast</MoneyLink>
    </section>
    <div className="money-two-columns">
      <MoneySection title="Other commitments">
        {other.length ? <div className="money-commitment-list">{other.map(row => listRow(row))}</div> :
          <MoneyEmpty title="No other commitments">Add a bill or expected income.</MoneyEmpty>}
      </MoneySection>
      <MoneySection title="Recurring payments">
        {series.length ? <div className="money-commitment-list">{series.map(row => <ListRow key={row.id} leading={<Repeat/>}
          title={<PrivateText>{row.label}</PrivateText>} subtitle={`${row.cadence} · ${moneyDate(row.nextOn)} · ${row.status}`}
          value={<Amount minor={Math.abs(row.amountMinor) * (row.kind === 'income' ? 1 : -1)} signed/>} onOpen={() => openSeries(row)}/>)}</div> :
          <MoneyEmpty title="No recurring payments">Confirmed series will show here.</MoneyEmpty>}
      </MoneySection>
    </div>
    <div className="money-commitment-actions"><button type="button" className="v8-control v8-action-button v8-primary" onClick={create}>
      <Plus size={18} aria-hidden="true"/> Add commitment
    </button></div>
  </div>;
}
