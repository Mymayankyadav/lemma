import type {ReactNode} from 'react';
import {ShieldCheck} from 'lucide-react';
import {Banner, Skeleton} from '../../ui/v8/Feedback';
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

function Grants({client, grants, controls}: {client: Connection; grants: LifeGrant[]; controls: ReactNode}) {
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
      {controls}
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
      revoke="Revoke ends this chat’s access. Undo is available before the revocation is sent."
    />
  </article>;
}

export function ConnectionGrants({overview, permissions, revocation, demo}: Props) {
  const grantsByClient = new Map<string, LifeGrant[]>();
  const connections = overview.data?.connections ?? [];
  let expiring = 0;
  let count = 0;
  const soon = Date.now() + 48 * 60 * 60_000;

  for (const client of connections) {
    if (client.state !== 'active') continue;
    const grants = permissions.data?.grants.filter(grant => grant.client_id === client.id && client.scopes.includes(grant.scope)) ?? [];
    if (!grants.length) continue;
    count += grants.length;
    expiring += grants.filter(grant => Date.parse(grant.expires_at) <= soon).length;
    grantsByClient.set(client.id, grants);
  }

  const past = connections.filter(client => !grantsByClient.has(client.id));
  const loading = overview.isPending || permissions.isPending;
  const loaded = !!overview.data && !!permissions.data;
  const disabled = demo || !loaded || overview.isError || permissions.isError;

  function revokeControls(client: Connection) {
    const revoking = revocation.isRevoking(client.id);
    return <>
      <button type="button" className="v8-control v8-action-button v8-security-danger"
        disabled={disabled || !revocation.revokeReady || revocation.isPending(client.id)}
        aria-label={revoking ? `Revoking ${client.label}…` : `Revoke ${client.label}`}
        onClick={() => {if (permissions.data) revocation.revoke(client, permissions.data);}}>{revoking ? 'Revoking…' : 'Revoke'}</button>
      {revocation.canUndo(client.id) && <button type="button" className="v8-control v8-action-button"
        aria-label={`Undo revoke ${client.label}`} onClick={() => revocation.undo(client.id)}>Undo</button>}
    </>;
  }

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
      return grants && <Grants key={client.id} client={client} grants={grants} controls={revokeControls(client)}/>;
    })}
    {loaded && past.length > 0 && <section className="v8-security-card" aria-label="Other chat connections">
      <h3>Other chat connections</h3>
      <ul className="v8-security-records">{past.map(client => <li key={client.id} className="v8-security-row" data-setting-id={`connection-${client.id}`}>
        <div><strong><bdi>{client.label}</bdi></strong><p>{client.state === 'revoked' ? 'Revoked' :
          client.state === 'suspended' ? 'Suspended' : 'No active permissions'}</p></div>
        {client.state === 'suspended' && <button type="button" className="v8-control v8-action-button"
          disabled={disabled || revocation.isPending(client.id)}
          aria-label={`Resume ${client.label}`} onClick={() => void revocation.reviewSuspended(client)}>Resume</button>}
        {(client.state !== 'revoked' || revocation.isRevoking(client.id)) && revokeControls(client)}
      </li>)}</ul>
    </section>}
    {count > 0 && <div className="v8-security-links"><SecurityLink to={securityView('audit')} title="What Claude saw" status="Review recent chat activity"/></div>}
    {revocation.restoreReview && <ConnectionRestore review={revocation.restoreReview}
      pending={revocation.isWorking(revocation.restoreReview.connection.id)}
      confirm={() => void revocation.confirmRestore()} cancel={revocation.cancelRestore}/>}
  </section>;
}
