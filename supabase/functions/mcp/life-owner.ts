import type {adminClient} from './db.ts';
import {uuid} from './life-schema.ts';

export async function lifeOwner(req: Request, db: ReturnType<typeof adminClient>, issuer: string) {
  const token = /^Bearer ([A-Za-z0-9_-]+\.[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+)$/i.exec(req.headers.get('Authorization') ?? '')?.[1];
  if (!token) return null;
  const {data,error} = await db.auth.getClaims(token);
  const claims = data?.claims;
  if (error || !claims || claims.iss !== issuer || claims.aud !== 'authenticated' ||
      claims.role !== 'authenticated' || claims.is_anonymous !== false || Object.hasOwn(claims,'client_id') ||
      typeof claims.sub !== 'string' || !uuid.test(claims.sub) ||
      typeof claims.session_id !== 'string' || !uuid.test(claims.session_id)) return null;
  return {p_owner:claims.sub,p_auth_session:claims.session_id};
}
