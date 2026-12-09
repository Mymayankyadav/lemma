import type {SiteAccessEntry, SiteAccessList, SiteAccessRevokeInput, SiteAccessRevokeResult} from '../../../contracts';
import type {RevocationWorkerContext, RevocationWorkerResult, SiteRevocationOperation} from '../revocationWorkerMessage';

export function revokeTarget(site: SiteAccessEntry): SiteAccessRevokeInput['target'] {
  if (site.source === 'installed') return {kind: 'installed', origin: site.origin};
  if (site.grant_id) return {kind: 'grant', grant_id: site.grant_id};
  throw new Error('The grant is unavailable.');
}

export function sameSite(left: SiteAccessEntry, right: SiteAccessEntry) {
  return left.origin === right.origin && left.source === right.source && left.grant_id === right.grant_id;
}

export function samePermission(left: SiteAccessEntry, right: SiteAccessEntry) {
  return sameSite(left, right) && left.level === right.level && left.duration === right.duration && left.since === right.since;
}

export function acceptedRevocation(value: unknown): value is SiteAccessRevokeResult {
  if (!value || typeof value !== 'object') return false;
  const receipt = value as Partial<SiteAccessRevokeResult>;
  return typeof receipt.operation_id === 'string' && (receipt.status === 'revoking' || receipt.status === 'revoked');
}

export async function revokeSiteAccessInWorker({site, from}: SiteRevocationOperation,
  {db, ownerId, signal, sessionIsCurrent}: RevocationWorkerContext): Promise<RevocationWorkerResult> {
  if (from !== 'web' && from !== 'ipad') return 'failed';
  const list = await db.rpc('life_site_access_list', {p_expected_owner: ownerId}).abortSignal(signal);
  if (list.error || !Array.isArray(list.data?.sites)) return 'failed';
  const current = (list.data as SiteAccessList).sites.find(row => row.origin === site.origin);
  if (current?.status !== 'active' || !samePermission(site, current) || !await sessionIsCurrent()) return 'changed';

  const result = await db.rpc('life_site_access_revoke', {
    p_expected_owner: ownerId, p_target: revokeTarget(current), p_from: from,
  }).abortSignal(signal);
  return !result.error && acceptedRevocation(result.data) ? 'revoked' : 'failed';
}
