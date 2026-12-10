import {useSyncExternalStore} from 'react';
import {useQuery} from '@tanstack/react-query';
import {authOwner} from '../../data/authBoundary';
import {subscribeDeviceSession} from '../../data/deviceSession';
import type {MoneyConnection} from '../../data/money/contract';
import {moneySessionKey} from '../../data/money/session';
import {hiddenAmount, maskMoney} from '../money/format';
import {activeMoneyGrant} from './moneyGrantRevocation';
import {currentSecurityOwner} from './queries';

type MoneyGrant = Pick<MoneyConnection, 'id' | 'version' | 'label' | 'scopes' | 'purposes' | 'expiresAt'>;
export type MoneyGrantsSnapshot = {grants: MoneyGrant[]; zone: string};

export function assertMoneyGrantSession(generation: number, session: string | null) {
  currentSecurityOwner(generation);
  if (!session || moneySessionKey() !== session) throw new Error('The Money session changed.');
}

export async function readMoneyGrantSnapshot(generation: number, session: string | null) {
  const {getMoneyApi} = await import('../../data/money');
  assertMoneyGrantSession(generation, session);
  const api = getMoneyApi();
  if (api.mode !== 'live') throw new Error('Sign in to manage Money chat grants.');
  const snapshot = await api.snapshot();
  assertMoneyGrantSession(generation, session);
  return {api, snapshot};
}

export const moneyGrantSettingId = (id: string) => `money-grant-${id}`;

export function useActiveMoneyGrants(generation: number, enabled: boolean) {
  const owner = authOwner();
  const session = useSyncExternalStore(subscribeDeviceSession, moneySessionKey, moneySessionKey);
  const queryKey = ['money', owner, 'security-grants', enabled ? session : null] as const;
  const query = useQuery({queryKey, enabled: enabled && !!session, gcTime: 0,
    async queryFn(): Promise<MoneyGrantsSnapshot> {
      const {snapshot} = await readMoneyGrantSnapshot(generation, session);
      // Keep Money amounts and unmasked labels out of the Security query cache.
      const grants = snapshot.connections.filter(activeMoneyGrant).map(({id, version, label, scopes, purposes, expiresAt}) =>
        ({id, version, label: maskMoney(label).replaceAll(hiddenAmount, 'hidden amount'), scopes, purposes, expiresAt}));
      return {grants, zone: snapshot.settings.timeZone};
    },
  });
  return {query, queryKey, owner, session};
}
