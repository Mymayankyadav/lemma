import { useMemo, useRef } from 'react';
import type { MoneySnapshot, Obligation } from '../../data/money/contract';
import { emptyMoneySnapshot } from '../../data/money/persona';
import { useBillCommitments } from '../money/billCommitments';
import { SNAPSHOT_ROW_LIMIT } from './moneyProvider';

const none = emptyMoneySnapshot('demo');

/** A full snapshot page can leave out bills. Then read the complete list that Money uses. */
export function useSearchBills(snapshot: MoneySnapshot | undefined, locked: boolean) {
  const full = snapshot?.mode === 'live' && snapshot.obligations.length >= SNAPSHOT_ROW_LIMIT;
  const list = useBillCommitments(full && !locked ? snapshot : none);
  // Inferred dates are not recorded bills. The Bills count in Money leaves them out too.
  const rows = full && !locked && !list.incomplete ? [...list.needs, ...list.other].filter(row => row.version > 0) : undefined;
  const key = JSON.stringify(rows);
  const bills = useMemo(() => rows, [key]);
  // A lock stops new reads. The bills already read stay known.
  const known = useRef<readonly Obligation[]>(undefined);
  if (!locked) known.current = bills;
  return { bills: full ? known.current : undefined, loading: list.loading };
}
