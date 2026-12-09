import {useState} from 'react';
import {useQueryClient} from '@tanstack/react-query';
import {WalletCards} from 'lucide-react';
import {moneySessionKey} from '../../data/money/session';
import {makeMoneyCommand} from '../../data/money/value';
import {formatDateTime} from '../../lib/format';
import {Banner, Skeleton} from '../../ui/v8';
import {useMoneyLocked} from '../money/appLock';
import {connectionPermissions} from '../money/connectionAccess';
import {ConsentDetails} from '../oauth-consent/ConsentDetails';
import {assertMoneyGrantSession, moneyGrantSettingId, readMoneyGrantSnapshot, useActiveMoneyGrants, type MoneyGrantsSnapshot} from './activeMoneyGrants';
import {matchingMoneyGrantVersion, moneyGrantSignature, moneyRevocationResult} from './moneyGrantRevocation';
import type {MoneyRevocationOperation} from './revocationWorkerMessage';
import {SecurityLink} from './SecurityLink';
import type {DeferredRevocations} from './useDeferredRevocations';

const revokeError = 'Could not confirm revocation. Check the grant’s current status and try again.';
type GrantControls = {generation: number; revocations: DeferredRevocations};

async function revokeIfUnchanged(generation: number, session: string, operation: MoneyRevocationOperation) {
  const {api, snapshot} = await readMoneyGrantSnapshot(generation, session);
  const version = matchingMoneyGrantVersion(snapshot.connections, operation);
  if (version === null) return 'changed';
  const command = makeMoneyCommand('money_grants', 'revoke', {}, operation.id, version);
  const receipt = await api.command(command);
  assertMoneyGrantSession(generation, session);
  const outcome = moneyRevocationResult(receipt, command);
  if (outcome === 'failed') throw new Error(revokeError);
  return outcome;
}

function ActiveMoneyGrants({generation, revocations}: GrantControls) {
  const cache = useQueryClient();
  const {query, queryKey, session, owner} = useActiveMoneyGrants(generation, true);
  const [failures, setFailures] = useState<string[]>([]);

  function schedule(grant: MoneyGrantsSnapshot['grants'][number]) {
    if (!session) return;
    const key = `money:${grant.id}`;
    const operation: MoneyRevocationOperation = {kind: 'money-grant', id: grant.id, signature: moneyGrantSignature(grant)};
    setFailures(current => current.filter(failure => failure !== key));
    revocations.schedule({
      key,
      operation,
      commit: () => revokeIfUnchanged(generation, session, operation),
      revokedMessage: 'Money grant revoked',
      changedMessage: 'Money grant changed. Review the current grant before revoking.',
      errorMessage: revokeError,
      async settled(outcome) {
        if (outcome === 'revoked') await cache.cancelQueries({queryKey});
        if (moneySessionKey() !== session) return;
        if (outcome === 'revoked') cache.setQueryData<MoneyGrantsSnapshot>(queryKey, current => current &&
          {...current, grants: current.grants.filter(row => row.id !== grant.id)});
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
      return <article className="v8-security-card" key={key} data-setting-id={moneyGrantSettingId(grant.id)}>
        <div className="v8-security-row">
          <h3><bdi>{grant.label}</bdi></h3>
          <div className="v8-security-row">
            <button type="button" className="v8-control v8-action-button v8-security-danger" disabled={!revocations.ready || !!pending || query.isError}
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
