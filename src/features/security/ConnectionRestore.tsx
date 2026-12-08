import {Sheet} from '../../ui/v8/Sheet';
import {ConsentDetails} from '../oauth-consent/ConsentDetails';
import {lifeBrowserDescription, lifeCannot, lifePermission, lifeReadScopes} from '../oauth-consent/permissionCopy';
import type {ConnectionRestoreReview} from './connectionRevocation';

export function ConnectionRestore({review, pending, confirm, cancel}: {
  review: ConnectionRestoreReview; pending: boolean; confirm: () => void; cancel: () => void;
}) {
  const {connection, grants} = review;
  const browser = grants.some(grant => grant.scope === 'life.browser');
  const propose = grants.some(grant => grant.scope === 'life.propose');
  const reads = grants.filter(grant => lifeReadScopes.has(grant.scope)).map(grant => lifePermission(grant.scope)?.label ?? grant.scope);
  if (browser) reads.push('Browser pages permitted by your site rules.');
  return <Sheet open title="Restore connection access?" onClose={cancel}
    primary={{label: pending ? 'Restoring…' : 'Restore existing access', disabled: pending, onClick: confirm}}
    cancelLabel="Keep access stopped">
    <p>Restore the existing permissions for <strong><bdi>{connection.label}</bdi></strong>?</p>
    <p>This is a new decision to resume this connection. Another device may have stopped it after your original action.
      {review.job ? ' Closing this review keeps access stopped and completes the revocation.' : ' Closing this review leaves the connection suspended.'}</p>
    <ConsentDetails
      canRead={reads.length ? reads.join(' · ') : 'No read permission.'}
      canPropose={<>{propose && 'Send Inbox proposals for your review.'}{browser && <span>{propose ? ' ' : ''}{lifeBrowserDescription}</span>}
        {!propose && !browser && 'No proposals.'}</>}
      cannot={lifeCannot}
      expires={grants.length ? <ul>{grants.map(grant => <li key={grant.id}>
        {lifePermission(grant.scope)?.label ?? grant.scope} · <time dateTime={grant.expires_at}>
          {new Date(grant.expires_at).toLocaleString(undefined, {dateStyle: 'medium', timeStyle: 'short'})}
        </time>
      </li>)}</ul> : 'No unexpired permissions. Resuming the connection does not create a grant.'}
      revoke="Revoke this connection here in Security at any time. Restoration adds no permissions and does not extend expiration."
    />
    <p>{review.job ? 'If you do not confirm within one minute, access stays stopped and the connection is revoked.' :
      'This review expires in one minute. You can review the connection again without changing its permissions.'}</p>
  </Sheet>;
}
