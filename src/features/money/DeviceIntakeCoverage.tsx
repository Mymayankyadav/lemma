import { useQuery, useQueryClient } from '@tanstack/react-query';
import { useEffect } from 'react';
import { authGeneration, authOwner } from '../../data/authBoundary';
import type { NativeMoneyIntakeStatus } from '../../platform/bridge';
import { MONEY_CHANGED, MONEY_INTAKE_CHANGED, moneyIntakeStatus } from '../../platform/money';
import { isNative } from '../../platform/native';
import { MoneyLink } from './components';

export function useDeviceIntakeStatus(enabled: boolean) {
  const client = useQueryClient();
  const owner = authOwner(), generation = authGeneration();
  useEffect(() => {
    if (!enabled || !owner) return;
    const refresh = () => { void client.invalidateQueries({ queryKey: ['money', owner, 'intake-status', generation] }); };
    const foreground = () => { if (document.visibilityState === 'visible') refresh(); };
    document.addEventListener('visibilitychange', foreground);
    window.addEventListener(MONEY_INTAKE_CHANGED, refresh);
    window.addEventListener(MONEY_CHANGED, refresh);
    return () => {
      document.removeEventListener('visibilitychange', foreground);
      window.removeEventListener(MONEY_INTAKE_CHANGED, refresh);
      window.removeEventListener(MONEY_CHANGED, refresh);
    };
  }, [client, enabled, generation, owner]);
  return useQuery({
    queryKey: ['money', owner, 'intake-status', generation], enabled: enabled && Boolean(owner),
    queryFn: moneyIntakeStatus, retry: false, networkMode: 'always',
  });
}

export function IntakeCoverageMessage({ status }: { status: NativeMoneyIntakeStatus }) {
  return <div role="status" className="money-stack">
    <strong>Device alert coverage is incomplete</strong>
    {status.overflow && <p>The device alert limit was reached. Some alerts may be missing.</p>}
    {status.storageError && <p>Android could not read or save the encrypted alert queue. Some alerts may be missing.</p>}
    {status.expired && <p>Some device alerts aged out before they synced.</p>}
    {status.signOutLoss && <p>Some unsynced alerts were cleared when you signed out or switched accounts.</p>}
    {status.consentLoss && <p>Turning off alert intake cleared some unsynced alerts from this device.</p>}
    <p>Reconcile the affected period against bank or card statements.</p>
    <MoneyLink to="/money/import">Import a statement</MoneyLink>
  </div>;
}

export function hasIncompleteIntakeCoverage(status: NativeMoneyIntakeStatus) {
  return status.overflow || status.storageError || status.expired || status.signOutLoss || status.consentLoss;
}

export function DeviceIntakeCoverage({ live }: { live: boolean }) {
  const read = useDeviceIntakeStatus(live && isNative());
  const status = read.data;
  if (!live || !isNative() || !status?.available || !hasIncompleteIntakeCoverage(status)) return null;
  return <section className="v7-card money-stack">
    <IntakeCoverageMessage status={status}/>
    <MoneyLink to="/money/settings">Manage Android alert coverage</MoneyLink>
  </section>;
}
