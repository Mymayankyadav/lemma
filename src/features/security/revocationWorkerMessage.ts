import type {SupabaseClient} from '@supabase/supabase-js';
import type {SiteAccessEntry} from '../../contracts';
import type {RevocationSession} from './revocationSession';
import type {ScopedTutorGrant} from './tutorGrants';

export type LifeRevocationOperation = {kind: 'life-connection'; clientId: string; signature: string; grantDigest?: string};
export type MoneyRevocationOperation = {kind: 'money-grant'; id: string; signature: string};
export type TutorRevocationOperation = {kind: 'tutor-grant'; grant: Pick<ScopedTutorGrant,
  'kind' | 'id' | 'turnId' | 'version' | 'targetId' | 'pathSlug' | 'expiresAt'>};
export type SiteRevocationOperation = {kind: 'site-access'; site: SiteAccessEntry; from: 'web' | 'ipad'};
export type SecurityRevocationOperation = LifeRevocationOperation | MoneyRevocationOperation | TutorRevocationOperation | SiteRevocationOperation;

export type RevocationWorkerRequest = RevocationSession & {
  kind: 'revoke-security-grant';
  operation: SecurityRevocationOperation;
  accessToken: string;
};

export type RevocationWorkerContext = {
  db: SupabaseClient;
  ownerId: string;
  signal: AbortSignal;
  sessionIsCurrent: () => Promise<boolean>;
};

export type RevocationWorkerResult = 'revoked' | 'changed' | 'failed';

export const revocationRequestTimeout = 20_000;
