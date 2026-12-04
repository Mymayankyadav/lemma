import { useQuery } from '@tanstack/react-query';
import { useSyncExternalStore } from 'react';
import { authOwner } from '../../data/authBoundary';
import { subscribeDeviceSession } from '../../data/deviceSession';
import { getMoneyApi } from '../../data/money';
import type { ExecutionLookup, ExecutionRecord } from '../../data/money/execution-record';
import { moneySessionKey } from '../../data/money/session';
import { MoneyEmpty, MoneyError, MoneyLink } from './components';

export const handoffId = /^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/i;
export const handoffUnlockMs = 30_000;

export function useHandoffSession() {
  return useSyncExternalStore(subscribeDeviceSession, moneySessionKey, () => null);
}

export function useHandoffStatus(sessionKey: string | null, lookup: ExecutionLookup | null, online: boolean) {
  return useQuery({
    queryKey: ['money', authOwner(), 'execution-status', sessionKey, lookup],
    enabled: Boolean(lookup && sessionKey) && online, retry: false, networkMode: 'always',
    queryFn: async () => {
      const api = getMoneyApi();
      if (!lookup || !sessionKey || sessionKey !== moneySessionKey() || !api.executionStatus) throw new Error('Handoff status is unavailable.');
      return api.executionStatus(lookup);
    },
  });
}

export function RecordedHandoff({ execution, provider }: { execution: ExecutionRecord; provider: 'UPI' | 'Kite' }) {
  return <MoneyEmpty title={execution.handedOffAt ? 'Handoff already recorded' : 'Preparation already exists'}
    action={<MoneyLink to={`/money/executions/${execution.id}`}>See handoff status</MoneyLink>}>
    {execution.handedOffAt
      ? `Check ${provider === 'UPI' ? 'your UPI app or bank' : 'your Kite order history'}. You can record what happened in handoff status while Lemma checks for matching evidence.`
      : 'Open handoff status to review or cancel the existing preparation.'}
  </MoneyEmpty>;
}

export function UnknownHandoff({ online, retry }: { online: boolean; retry: () => void }) {
  return <MoneyError retry={online ? retry : undefined}>
    {online ? 'Could not confirm the handoff status. Check its status before continuing.'
      : 'Connect to check the handoff status before continuing.'}
  </MoneyError>;
}
