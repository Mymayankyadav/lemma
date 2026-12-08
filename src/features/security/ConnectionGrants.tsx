import {useState} from 'react';
import {ShieldCheck} from 'lucide-react';
import {Banner, Skeleton} from '../../ui/v8/Feedback';
import {Sheet} from '../../ui/v8/Sheet';
import {ConsentDetails} from '../oauth-consent/ConsentDetails';
import {lifeBrowserDescription, lifeCannot, lifePermission, lifeReadScopes} from '../oauth-consent/permissionCopy';
import type {Connection} from './data';
import type {useConnectionRevocation} from './connectionRevocation';
import type {LifeGrant, useLifeGrants, useSecurityOverview} from './queries';
import {securityView} from './routes';
import {SecurityLink} from './SecurityLink';
import {ConnectionRestore} from './ConnectionRestore';

type Props = {
  overview: ReturnType<typeof useSecurityOverview>;
  permissions: ReturnType<typeof useLifeGrants>;
  revocation: ReturnType<typeof useConnectionRevocation>;
  demo: boolean;
};

const amount = (count: number, word: string) => `${count} ${word}${count === 1 ? '' : 's'}`;
const permissionName = (scope: string) => lifePermission(scope)?.label ?? scope;
const date = (value: string) => <time dateTime={value}>{new Date(value).toLocaleString(undefined, {dateStyle: 'medium', timeStyle: 'short'})}</time>;

function Grants({client, grants, busy, revoke}: {client: Connection; grants: LifeGrant[]; busy: boolean; revoke: () => void}) {
  const browser = grants.some(grant => grant.scope === 'life.browser');
  const propose = grants.some(grant => grant.scope === 'life.propose');
  const reads = [...new Set(grants.filter(grant => lifeReadScopes.has(grant.scope)).map(grant => permissionName(grant.scope)))];
  if (browser) reads.push('Browser pages permitted by your site rules.');
  return <article className="v8-security-card" data-setting-id={`connection-${client.id}`}>
    <div className="v8-security-row">
      <div>
        <h3><bdi>{client.label}</bdi></h3>
        {client.lastUse && <p>Last used {date(client.lastUse)}</p>}
      </div>
      <button type="button" className="v8-control v8-action-button v8-security-danger" disabled={busy}
        aria-label={`Revoke ${client.label}`} onClick={revoke}>{busy ? 'Revoking…' : 'Revoke'}</button>
    </div>
    <ConsentDetails
      canRead={reads.length ? reads.join(' · ') : 'No read permission.'}
      canPropose={<>
        {propose && 'Send Inbox proposals for your review.'}
        {browser && <span>{propose ? ' ' : ''}{lifeBrowserDescription}</span>}
        {!propose && !browser && 'No proposals.'}
      </>}
      cannot={lifeCannot}
      expires={<ul>{grants.map(grant => <li key={grant.id}>{permissionName(grant.scope)} · {date(grant.expires_at)}</li>)}</ul>}
      revoke="Revoke stops this chat’s active permissions."
    />
  </article>;
}

export function ConnectionGrants({overview, permissions, revocation, demo}: Props) {
  const [confirm, setConfirm] = useState<Connection | null>(null);
  const grantsByClient = new Map<string, LifeGrant[]>();
  const connections = overview.data?.connections ?? [];
  let expiring = 0;
  let count = 0;
  const soon = Date.now() + 48 * 60 * 60_000;

  for (const client of connections) {
    if (client.state !== 'active' || revocation.isPending(client.id)) continue;
    const grants = permissions.data?.grants.filter(grant => grant.client_id === client.id && client.scopes.includes(grant.scope)) ?? [];
    if (!grants.length) continue;
    count += grants.length;
    expiring += grants.filter(grant => Date.parse(grant.expires_at) <= soon).length;
    grantsByClient.set(client.id, grants);
  }

  const past = connections.filter(client => !grantsByClient.has(client.id));
  const loading = overview.isPending || permissions.isPending;
  const loaded = !!overview.data && !!permissions.data;

  return <section className="v8-security-panel" aria-labelledby="v8-security-grants" data-setting-id="connections" id="connection-grants">
    <div className="v8-security-row">
      <h2 id="v8-security-grants">Active Life chat grants</h2>
      {count > 0 && <p>{amount(count, 'grant')}{expiring > 0 && ` · ${expiring} expiring within 2 days`}</p>}
    </div>
    {loading && <Skeleton label="Loading active grants…"/>}
    {(overview.isError || permissions.isError) && <Banner kind="error" title="Could not load active grants"
      onRetry={() => {void overview.refetch(); void permissions.refetch();}}/>}
    {revocation.error && <p className="v8-security-error" role="alert">{revocation.error}</p>}
    {loaded && count === 0 && <div className="v8-security-card v8-security-empty">
      <ShieldCheck aria-hidden="true"/>
      <h3>No active Life chat grants</h3>
      <p>When a Life chat has access, its permissions and expiration appear here.</p>
    </div>}
    {connections.map(client => {
      const grants = grantsByClient.get(client.id);
      return grants && <Grants key={client.id} client={client} grants={grants} busy={demo || revocation.isPending(client.id)}
        revoke={() => void revocation.revoke(client)}/>;
    })}
    {loaded && past.length > 0 && <section className="v8-security-card" aria-label="Other chat connections">
      <h3>Other chat connections</h3>
      <ul className="v8-security-records">{past.map(client => <li key={client.id} className="v8-security-row" data-setting-id={`connection-${client.id}`}>
        <div><strong><bdi>{client.label}</bdi></strong><p>{revocation.isPending(client.id) ? 'Revocation in progress' :
          client.state === 'revoked' ? 'Revoked' : client.state === 'suspended' ? 'Suspended' : 'No active permissions'}</p></div>
        {client.state === 'suspended' && <button type="button" className="v8-control v8-action-button"
          disabled={demo || revocation.isPending(client.id) || overview.isError || permissions.isError}
          aria-label={`Resume ${client.label}`} onClick={() => void revocation.reviewSuspended(client)}>Resume</button>}
        {client.state !== 'revoked' && <button type="button" className="v8-control v8-action-button v8-security-danger"
          disabled={demo || revocation.isPending(client.id) || overview.isError || permissions.isError}
          aria-label={`Revoke ${client.label}`} onClick={() => setConfirm(client)}>Revoke</button>}
      </li>)}</ul>
    </section>}
    {count > 0 && <div className="v8-security-links"><SecurityLink to={securityView('audit')} title="What Claude saw" status="Review recent chat activity"/></div>}
    {confirm && <Sheet open title="Revoke connection" onClose={() => setConfirm(null)}
      primary={{label: 'Confirm revoke', onClick: () => {void revocation.revokePermanently(confirm); setConfirm(null);}}}>
      <p>Disconnect <strong><bdi>{confirm.label}</bdi></strong>. A new authorization is required to reconnect.</p>
    </Sheet>}
    {revocation.restoreReview && <ConnectionRestore review={revocation.restoreReview}
      pending={revocation.isWorking(revocation.restoreReview.connection.id)}
      confirm={() => void revocation.confirmRestore()} cancel={revocation.cancelRestore}/>}
  </section>;
}
