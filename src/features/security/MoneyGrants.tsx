import {useState, useSyncExternalStore} from 'react';
import {useQuery, useQueryClient} from '@tanstack/react-query';
import {WalletCards} from 'lucide-react';
import {authOwner} from '../../data/authBoundary';
import {subscribeDeviceSession} from '../../data/deviceSession';
import type {MoneyConnection} from '../../data/money/contract';
import {moneySessionKey} from '../../data/money/session';
import {makeMoneyCommand} from '../../data/money/value';
import {formatDateTime} from '../../lib/format';
import {Banner, Skeleton} from '../../ui/v8';
import {useMoneyLocked} from '../money/appLock';
import {connectionPermissions} from '../money/connectionAccess';
import {hiddenAmount, maskMoney} from '../money/format';
import {ConsentDetails} from '../oauth-consent/ConsentDetails';
import {currentSecurityOwner} from './queries';
import {SecurityLink} from './SecurityLink';
import type {DeferredRevocations} from './useDeferredRevocations';

type MoneyGrant = Pick<MoneyConnection, 'id' | 'version' | 'label' | 'scopes' | 'purposes' | 'expiresAt'>;
type MoneyGrantsSnapshot = {grants: MoneyGrant[]; zone: string};
const revokeError = 'Could not confirm revocation. Check the grant’s current status and try again.';
type GrantControls = {generation: number; revocations: DeferredRevocations};

function assertSession(generation: number, session: string | null) {
  currentSecurityOwner(generation);
  if (!session || moneySessionKey() !== session) throw new Error('The Money session changed.');
}

function activeGrant(grant: MoneyConnection) {
  return !grant.revokedAt && Date.parse(grant.expiresAt) > Date.now();
}

function authorization(grant: MoneyGrant) {
  return JSON.stringify([grant.version, grant.expiresAt, [...grant.scopes].sort(), [...grant.purposes].sort()]);
}

async function readSnapshot(generation: number, session: string | null) {
  const {getMoneyApi} = await import('../../data/money');
  assertSession(generation, session);
  const api = getMoneyApi();
  if (api.mode !== 'live') throw new Error('Sign in to manage Money chat grants.');
  const snapshot = await api.snapshot();
  assertSession(generation, session);
  return {api, snapshot};
}

async function revokeIfUnchanged(generation: number, session: string, grant: MoneyGrant) {
  const {commandApplied} = await import('../money/actions');
  const {api, snapshot} = await readSnapshot(generation, session);
  const current = snapshot.connections.find(row => row.id === grant.id);
  if (!current || !activeGrant(current) || authorization(current) !== authorization(grant)) return 'changed';
  const command = makeMoneyCommand('money_grants', 'revoke', {}, current.id, current.version);
  const receipt = await api.command(command);
  assertSession(generation, session);
  if (receipt?.operationId === command.operationId && receipt.status === 'conflict') return 'changed';
  if (receipt?.operationId !== command.operationId || !commandApplied(receipt) ||
      !receipt.changed?.some(row => row.resource === 'money_grants' && row.id === current.id && row.version > current.version)) {
    throw new Error(revokeError);
  }
  return 'revoked';
}

function ActiveMoneyGrants({generation, revocations}: GrantControls) {
  const cache = useQueryClient();
  const owner = authOwner();
  const session = useSyncExternalStore(subscribeDeviceSession, moneySessionKey, moneySessionKey);
  const [failures, setFailures] = useState<string[]>([]);
  const queryKey = ['money', owner, 'security-grants', session] as const;
  const query = useQuery({queryKey, enabled: !!session, gcTime: 0,
    async queryFn(): Promise<MoneyGrantsSnapshot> {
      const {snapshot} = await readSnapshot(generation, session);
      // Keep Money amounts and unmasked labels out of the Security query cache.
      const grants = snapshot.connections.filter(activeGrant).map(({id, version, label, scopes, purposes, expiresAt}) =>
        ({id, version, label: maskMoney(label).replaceAll(hiddenAmount, 'hidden amount'), scopes, purposes, expiresAt}));
      return {grants, zone: snapshot.settings.timeZone};
    },
  });

  function schedule(grant: MoneyGrant) {
    if (!session) return;
    const key = `money:${grant.id}`;
    setFailures(current => current.filter(failure => failure !== key));
    revocations.schedule({
      key,
      async commit() {
        const outcome = await revokeIfUnchanged(generation, session, grant);
        if (outcome === 'revoked') {
          await cache.cancelQueries({queryKey});
          assertSession(generation, session);
          cache.setQueryData<MoneyGrantsSnapshot>(queryKey, current => current &&
            {...current, grants: current.grants.filter(row => row.id !== grant.id)});
        }
        return outcome;
      },
      revokedMessage: 'Money grant revoked',
      changedMessage: 'Money grant changed. Review the current grant before revoking.',
      errorMessage: revokeError,
      settled(outcome) {
        if (outcome === 'failed') setFailures(current => [...current, key]);
        void cache.invalidateQueries({queryKey: ['money', owner]});
      },
    });
  }

  return <>
    {query.isPending && <Skeleton label="Loading Money chat grants…"/>}
    {query.isError && <Banner kind="error" title="Could not load Money chat grants" onRetry={() => void query.refetch()}/>}
    {query.data?.grants.length === 0 && <p>No active Money chat grants.</p>}
    {query.data?.grants.map(grant => {
      const key = `money:${grant.id}`;
      const pending = revocations.status(key);
      const permissions = connectionPermissions.filter(permission => grant.scopes.includes(permission.id));
      const read = permissions.filter(permission => !permission.write).map(permission => permission.label);
      const write = permissions.filter(permission => permission.write).map(permission => permission.label);
      const custom = permissions.length < grant.scopes.length;
      return <article className="v8-security-card" key={key}>
        <div className="v8-security-row">
          <h3><bdi>{grant.label}</bdi></h3>
          <div className="v8-security-row">
            <button type="button" className="v8-control v8-action-button v8-security-danger" disabled={!!pending || query.isError}
              aria-label={`${pending ? 'Revoking' : 'Revoke'} Money grant for ${grant.label}`}
              onClick={() => schedule(grant)}>{pending ? 'Revoking…' : 'Revoke'}</button>
            {pending === 'waiting' && <button type="button" className="v8-control v8-action-button"
              aria-label={`Undo revoke Money grant for ${grant.label}`} onClick={() => revocations.undo(key)}>Undo</button>}
          </div>
        </div>
        <ConsentDetails
          canRead={custom ? 'Review the full list of permissions in Money.' : read.join(' · ') || 'No read permission.'}
          canPropose={custom ? 'Review the full list of permissions in Money.' : write.join(' · ') || 'No Money changes or proposals.'}
          cannot="Use this grant outside its Money permissions and topics."
          expires={<time dateTime={grant.expiresAt}>{formatDateTime(grant.expiresAt, {zone: query.data?.zone})}</time>}
          revoke="Revoke ends this chat’s access to Money. To share again, connect a chat in Money."
        />
        {failures.includes(key) && <p role="alert">{revokeError}</p>}
      </article>;
    })}
  </>;
}

export function MoneyGrants({generation, demo, revocations}: GrantControls & {demo: boolean}) {
  const locked = useMoneyLocked();
  return <section className="v8-security-panel" aria-labelledby="security-money-grants" data-setting-id="money-chat-grants">
    <h2 id="security-money-grants">Money chat grants</h2>
    {demo ? <p>Sign in to manage Money chat grants.</p> : locked ? <p>Unlock Money to review its chat grants.</p>
      : <ActiveMoneyGrants generation={generation} revocations={revocations}/>}
    <div className="v8-security-links"><SecurityLink to="/money/connections" title="Manage Money chats" icon={<WalletCards/>}
      status={locked ? undefined : 'Connect a chat or view activity'}/></div>
  </section>;
}
