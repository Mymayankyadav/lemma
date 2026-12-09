import { useSyncExternalStore } from 'react';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { addDays } from '../../../supabase/functions/_shared/money/stats';
import { subscribeDeviceSession } from '../../data/deviceSession';
import { normalizeMoneySnapshot } from '../../data/money/api';
import type { MoneySnapshot } from '../../data/money/contract';
import { getMoneyOwnerSession, moneySessionKey } from '../../data/money/session';
import { minor } from '../../data/money/value';
import { groupBillCommitments, type PendingBill } from './commitmentsPresentation';
import { moneyViewDate } from './format';

const pageSize = 200;
const obligationColumns = 'id,version,label,kind,amount_minor,due_on,account_id,series_id,entry_id,status,autopay,grade,statement_on,minimum_due_minor,unbilled_minor,unbilled_on';
const seriesColumns = 'id,version,label,kind,amount_minor,cadence,next_on,account_id,status,timing_model';

type PageRow = { id: string };
async function readPages(load: (after: string) => PromiseLike<{ data: PageRow[] | null; error: unknown }>, assertCurrent: () => void) {
  const rows: PageRow[] = [];
  let after = '';
  for (;;) {
    assertCurrent();
    const { data, error } = await load(after);
    assertCurrent();
    if (error || !data) throw new Error('Could not load current commitments.');
    rows.push(...data);
    if (data.length < pageSize) return rows;
    after = data[data.length - 1].id;
  }
}

async function readBillCommitments(binding: string, today: string, through: string, signal: AbortSignal) {
  const session = await getMoneyOwnerSession();
  function assertCurrent() {
    session.assertCurrent();
    if (binding !== moneySessionKey()) throw new Error('The signed-in account changed.');
  }
  const [obligations, series] = await Promise.all([
    readPages(after => {
      // Paid and skipped rows for the week also matter: they suppress inferred occurrences.
      const request = session.client.from('money_obligations').select(obligationColumns).eq('user_id', session.owner)
        .or(`status.eq.scheduled,and(due_on.gte.${today},due_on.lte.${through})`).order('id').limit(pageSize).abortSignal(signal);
      return after ? request.gt('id', after) : request;
    }, assertCurrent),
    readPages(after => {
      const request = session.client.from('money_series').select(seriesColumns).eq('user_id', session.owner)
        .neq('status', 'ended').order('id').limit(pageSize).abortSignal(signal);
      return after ? request.gt('id', after) : request;
    }, assertCurrent),
  ]);
  assertCurrent();
  const decoded = normalizeMoneySnapshot({ obligations, series });
  return { obligations: decoded.obligations, series: decoded.series.map(row => ({ ...row, amountMinor: minor(row.amountMinor) })) };
}

function mergeProjection<T extends { id: string; version: number }>(
  fresh: readonly T[], snapshot: readonly T[], inScope: (row: T) => boolean,
) {
  const rows = new Map(fresh.map(row => [row.id, row]));
  for (const row of snapshot) {
    const current = rows.get(row.id);
    if (current ? row.version > current.version : !inScope(row)) rows.set(row.id, row);
  }
  return [...rows.values()];
}

export function useBillCommitments(snapshot: MoneySnapshot, pending?: PendingBill) {
  const client = useQueryClient();
  const binding = useSyncExternalStore(subscribeDeviceSession, moneySessionKey, () => null);
  const today = moneyViewDate(snapshot);
  const through = addDays(today, 7);
  const enabled = snapshot.mode === 'live' && binding !== null;
  const queryKey = ['money', binding, 'bill-commitments', today] as const;
  const query = useQuery({
    queryKey, enabled, staleTime: 15_000, gcTime: 60_000, retry: false,
    queryFn: ({ signal }) => readBillCommitments(binding!, today, through, signal),
  });
  const {isFetching, isStale} = query;
  // Explicit invalidation means the cached status may predate a settled write.
  const invalidated = enabled && isStale && client.getQueryState(queryKey)?.isInvalidated === true;
  // The bounded snapshot is still useful for older completed commitments.
  const current = enabled ? query.data : undefined;
  const obligations = current ? mergeProjection(current.obligations, snapshot.obligations,
    row => row.status === 'scheduled' || (row.dueOn >= today && row.dueOn <= through)) : snapshot.obligations;
  const series = (current ? mergeProjection(current.series, snapshot.series, row => row.status !== 'ended') : snapshot.series)
    .filter(row => row.status !== 'ended');
  const visibleSeries = invalidated ? [] : series;
  return {
    ...groupBillCommitments(invalidated ? [] : obligations, today, visibleSeries, snapshot.mode, pending),
    today, series: visibleSeries, invalidated,
    loading: enabled && (query.isPending || invalidated && isFetching) && !query.isPaused,
    incomplete: enabled && (!current || invalidated),
    error: enabled && query.isError,
    retry: () => { void query.refetch(); },
  };
}
