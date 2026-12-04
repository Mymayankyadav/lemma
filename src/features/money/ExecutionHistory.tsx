import { ArrowUpRight, Clock3, FileCheck2, Shield, TriangleAlert } from 'lucide-react';
import { useQuery } from '@tanstack/react-query';
import { useState } from 'react';
import { authOwner } from '../../data/authBoundary';
import { getMoneyApi } from '../../data/money';
import type { MoneySnapshot } from '../../data/money/contract';
import type { ExecutionRecord } from '../../data/money/execution-record';
import { makeMoneyCommand } from '../../data/money/value';
import { Button, Sheet } from '../../ui/v7/components';
import { useOnline } from '../../ui/v7/savedCopy';
import { Amount, Grade, MoneyEmpty, MoneyError, MoneyLink, MoneyLoading, MoneyRow, MoneySection, PrivateText, ShowAmounts, useMoneyPrivacy } from './components';
import { useMoneyAction } from './actions';
import { moneyClock, moneyDate } from './format';
import { handoffId, useHandoffSession, useHandoffStatus } from './handoffStatus';

const channel: Record<ExecutionRecord['channel'], string> = { upi_intent: 'UPI handoff', kite_basket: 'Kite basket', manual: 'Manual handoff' };
const statuses: Record<ExecutionRecord['status'], string> = {
  prepared: 'Prepared', handed_off: 'Awaiting evidence', awaiting_evidence: 'Awaiting evidence', observed: 'Evidence observed',
  partial: 'Partially filled', reconciled: 'Reconciled', mismatch: 'Evidence mismatch', expired: 'Expired', cancelled: 'Cancelled',
};
const effectiveStatus = (row: ExecutionRecord) => row.status === 'prepared' && row.expiresAt && Date.parse(row.expiresAt) <= Date.now() ? 'expired' : row.status;
const title = (row: ExecutionRecord) => row.title || channel[row.channel];
const mismatchTitle: Record<string, string> = {
  amountMinor: 'Reported amount differs', quantity: 'Filled quantity differs', basketLegs: 'Broker orders differ from the accepted plan',
  payee: 'Reported payee differs', payeeLabel: 'Reported payee differs', currency: 'Reported currency differs',
  bankEvidence: 'Bank confirmation needs review', reference: 'Multiple bank records match this reference',
};
const stamp = (value: string) => `${moneyDate(value)} · ${moneyClock(value)}`;

function useExecutionHistory(snapshot: MoneySnapshot) {
  return useQuery({ queryKey: ['money', authOwner(), 'execution-history'], enabled: snapshot.mode === 'live',
    queryFn: () => getMoneyApi().executionHistory?.() ?? Promise.resolve(snapshot.executions ?? []), retry: false });
}

export function ExecutionHistory({ snapshot }: { snapshot: MoneySnapshot }) {
  const read = useExecutionHistory(snapshot);
  const records = [...(read.data ?? snapshot.executions ?? [])].sort((a, b) => b.createdAt.localeCompare(a.createdAt));
  return <div className="money-stack"><ShowAmounts/>
    {records.length ? <MoneySection title="Recent handoffs"><div className="v7-card money-list">
      {records.map(row => <MoneyRow key={row.id} leading={row.status === 'mismatch' ? <TriangleAlert/> : <ArrowUpRight/>}
        title={<PrivateText>{title(row)}</PrivateText>} meta={`${statuses[effectiveStatus(row)]} · ${moneyDate(row.createdAt)}`}
        to={`/money/executions/${row.id}`} trailing={<Amount minor={row.amountMinor}/>}/>)}
    </div></MoneySection> : read.isPending ? <MoneyLoading/> : read.isError ? <MoneyError retry={() => void read.refetch()}>Handoff history could not be loaded.</MoneyError>
      : <MoneyEmpty title="No handoffs yet">When you prepare a payment or a Kite basket, its status appears here.</MoneyEmpty>}
  </div>;
}

export function ExecutionDetail({ snapshot, id }: { snapshot: MoneySnapshot; id: string }) {
  const read = useExecutionHistory(snapshot);
  const online = useOnline();
  const lookup = snapshot.mode === 'live' && handoffId.test(id) ? { executionId: id } : null;
  const detail = useHandoffStatus(useHandoffSession(), lookup, online);
  const recent = (read.data ?? snapshot.executions)?.find(item => item.id === id);
  const exact = detail.data;
  const row = exact && (!recent || exact.version > recent.version)
    ? { ...exact, observations: recent?.observations ?? exact.observations } : recent;
  const action = useMoneyAction();
  const { hidden } = useMoneyPrivacy();
  const [confirm, setConfirm] = useState<'cancel' | 'report' | null>(null);
  if (!row && (read.isPending || Boolean(lookup && online && detail.isPending))) return <MoneyLoading/>;
  if (!row && (read.isError || detail.isError)) return <MoneyError retry={() => { void read.refetch(); if (lookup) void detail.refetch(); }}>Handoff evidence could not be loaded.</MoneyError>;
  if (!row) return <MoneyEmpty title="Handoff unavailable" action={<MoneyLink to="/money/executions">See handoffs</MoneyLink>}/>;
  const status = effectiveStatus(row);
  async function record() {
    if (!row || !confirm || !online) return;
    const operation = confirm === 'cancel' ? 'cancel' : 'report_failed';
    const result = await action.doCommand(makeMoneyCommand('money_executions', operation, {}, row.id, row.version),
      { label: confirm === 'cancel' ? 'Preparation cancelled' : 'Your report was recorded' });
    if (result) setConfirm(null);
  }
  return <div className="money-stack"><ShowAmounts/>
    <MoneySection title={channel[row.channel]}><div className="v7-card money-list">
      <MoneyRow leading={<Shield/>} title={<PrivateText>{title(row)}</PrivateText>} meta={statuses[status]} trailing={<Amount minor={row.amountMinor} detail/>}/>
      <MoneyRow leading={<Clock3/>} title="Prepared" meta={stamp(row.createdAt)}/>
      {row.handedOffAt && <MoneyRow leading={<ArrowUpRight/>} title="Handoff recorded" meta={stamp(row.handedOffAt)}/>}
      {row.observedAt && <MoneyRow leading={<FileCheck2/>} title="Evidence received" meta={stamp(row.observedAt)}/>}
      {row.reconciledAt && <MoneyRow leading={<FileCheck2/>} title="Reconciled" meta={stamp(row.reconciledAt)} trailing={<Grade grade="confirmed"/>}/>}
      {row.reference && <MoneyRow title="Reference" meta={hidden ? 'Hidden' : row.reference}/>}
      {row.mismatch && <MoneyRow leading={<TriangleAlert/>} title={mismatchTitle[row.mismatch.field] ?? 'Matching evidence needs review'}
        meta={row.mismatch.field === 'amountMinor' ? <>Expected <Amount minor={row.mismatch.expected} detail/> · Observed <Amount minor={row.mismatch.observed} detail/></>
          : row.mismatch.field === 'quantity' && (row.mismatch.expected != null || row.mismatch.observed != null)
            ? hidden ? 'Quantities hidden' : `Expected ${row.mismatch.expected ?? '—'} units · Observed ${row.mismatch.observed ?? '—'} units`
            : undefined}/>}
      {row.reportedOutcome && <MoneyRow title="You reported the provider did not complete" meta="A report is kept with any evidence that arrives later." trailing={<Grade grade="reported"/>}/>}
    </div></MoneySection>
    {Boolean(row.observations?.length) && <MoneySection title="Handoff evidence"><div className="v7-card money-list">
      {row.observations!.map(observation => <MoneyRow key={observation.id} leading={<FileCheck2/>}
        title={<PrivateText>{observation.label ?? (observation.kind === 'trade' ? 'Broker fill' : observation.kind === 'payment' ? 'Payment evidence' : 'Your report')}</PrivateText>}
        meta={<PrivateText>{`${observation.source} · ${stamp(observation.on)}${!hidden && observation.units != null ? ` · ${observation.units} units` : ''}`}</PrivateText>}
        trailing={<><Amount minor={observation.amountMinor} detail/><Grade grade={observation.grade}/></>}/>)}
    </div></MoneySection>}
    {(status === 'handed_off' || status === 'awaiting_evidence' || status === 'partial') && <p className="money-meta">Check the provider’s history. Lemma keeps checking for matching bank or broker evidence.</p>}
    <div className="money-actions">
      {status === 'prepared' && <Button disabled={!online || action.busy} onClick={() => { action.setError(null); setConfirm('cancel'); }}>Cancel preparation</Button>}
      {['handed_off', 'awaiting_evidence', 'observed', 'expired'].includes(status) && !!row.handedOffAt && !row.reportedOutcome &&
        <Button disabled={!online || action.busy} onClick={() => { action.setError(null); setConfirm('report'); }}>Report it did not go through</Button>}
      {row.planId ? <MoneyLink to={`/money/invest/plans/${row.planId}`}>Review order plan</MoneyLink> :
        row.decisionId && <MoneyLink to={`/money/d/${row.decisionId}`}>Review decision</MoneyLink>}
      <MoneyLink to="/money/executions">See all handoffs</MoneyLink>
    </div>
    {confirm && <Sheet open title={confirm === 'cancel' ? 'Cancel this preparation?' : 'Report this handoff outcome?'} onClose={() => { if (!action.busy) setConfirm(null); }} className="money-sheet">
      <div className="money-stack"><p>{confirm === 'cancel' ? 'This closes the preparation within Lemma.' : 'Lemma records what you saw and continues checking for any bank or broker evidence.'}</p>
        {action.error && <MoneyError>{action.error}</MoneyError>}
        <div className="money-actions"><Button onClick={() => setConfirm(null)}>Back</Button><Button variant="primary" loading={action.busy} onClick={() => void record()}>
          {confirm === 'cancel' ? 'Cancel preparation' : 'Save my report'}</Button></div>
      </div>
    </Sheet>}
  </div>;
}
