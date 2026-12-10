import {authGeneration, authOwner} from '../../data/authBoundary';
import {liveClient} from '../../data/live/client';

export type Connection = {
  id: string;
  label: string;
  state: 'active' | 'suspended' | 'revoked';
  scopes: string[];
  lastUse: string | null;
};
export type Phone = {id: string; label: string; createdAt: string; revokedAt: string | null; reachable: boolean};
export type LiveSession = {id: string; mode: 'drive' | 'watch' | 'lookup'; expiresAt: string; deviceId: string; device: string};
export type BrowserAuditEvent = 'code_filled' | 'password_filled' | 'approved_with_passkey' | 'paid_in_upi_app';
export type AuditLine = {
  id: string;
  at: string;
  client: string | null;
  tool: string;
  operation: string | null;
  outcome: string;
  session: string | null;
  event?: BrowserAuditEvent;
  origin?: string;
  site_access?: {origin: string; source: string; level?: string; duration?: string};
};
export type SecuritySnapshot = {
  stopped: boolean;
  sessions: LiveSession[];
  connections: Connection[];
  phones: Phone[];
};
export type AuditFilters = {day: string; client: string; kind: string};
export type ConnectionAction = 'suspend' | 'resume' | 'revoke';

export const emptySnapshot: SecuritySnapshot = {stopped: false, sessions: [], connections: [], phones: []};

export function phoneStatus(phone: Phone, sessions: readonly LiveSession[]): string {
  if (phone.revokedAt) return 'Revoked';
  if (sessions.some(session => session.deviceId === phone.id)) return 'In session';
  return phone.reachable ? 'Reachable' : 'No recent activity';
}

export async function securityRpc<T>(name: string, args: Record<string, unknown>, signal?: AbortSignal): Promise<T> {
  const owner = authOwner();
  const generation = authGeneration();
  if (!owner) throw new Error('Sign in to manage Life access.');
  const request = liveClient().rpc(name, {p_expected_owner: owner, ...args});
  const {data, error} = await (signal ? request.abortSignal(signal) : request);
  if (generation !== authGeneration()) throw new Error('The signed-in account changed.');
  if (error || data === null) throw new Error('Could not update Life security. Try again.');
  return data as T;
}
