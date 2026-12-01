import { useEffect, useState, useSyncExternalStore } from 'react';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { authOwner, authSignedOut, onAccountChange } from '../authBoundary';
import { readDeviceSession, subscribeDeviceSession } from '../deviceSession';
import { getMode, getDemoProfile } from '../mode';
import { isFlagOn } from '../../flags';
import { getMoneyApi } from './api';
function moneyOwner(): string | null {
  return getMode() === 'demo' ? `demo:${getDemoProfile()}` : authSignedOut() ? null : authOwner() ?? readDeviceSession()?.ownerId ?? null;
}
export function useMoneySnapshot(enabled = true) {
  const client = useQueryClient();
  const owner = useSyncExternalStore(subscribeDeviceSession, moneyOwner, moneyOwner);
  useEffect(() => onAccountChange(() => client.removeQueries({ queryKey: ['money'] })), [client]);
  useEffect(() => {
    const changed = () => { void client.invalidateQueries({ queryKey: ['money'] }); void client.invalidateQueries({ queryKey: ['home'] }); };
    window.addEventListener('lemma:money-changed', changed);
    return () => window.removeEventListener('lemma:money-changed', changed);
  }, [client]);
  return useQuery({ queryKey: ['money', owner, 'snapshot'], enabled: enabled && isFlagOn('money') && !!owner,
    staleTime: 15_000, gcTime: 60_000, retry: false, queryFn: () => getMoneyApi().snapshot() });
}
export function useRefreshMoney() {
  const client = useQueryClient();
  return async () => { await Promise.all(['money', 'home', 'proposals', 'calendar'].map(key => client.invalidateQueries({ queryKey: [key] }))); };
}

export function useMoneySupplyHistory(itemId: string) {
  const [owner, setOwner] = useState(moneyOwner);
  useEffect(() => onAccountChange(() => setOwner(moneyOwner())), []);
  return useQuery({ queryKey: ['money', owner, 'supply-history', itemId], enabled: isFlagOn('moneySupplies') && !!owner && !!itemId,
    staleTime: 15_000, gcTime: 60_000, retry: false, queryFn: () => getMoneyApi().supplyHistory?.(itemId) ?? Promise.resolve([]) });
}
