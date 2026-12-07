import {adminClient} from './db.ts';
import {mcpCorsHeaders} from './http-cors.ts';
import {readLifeRequest} from './life-profile.ts';
import {isObject, uuid} from './life-schema.ts';
import {lifeOwner} from './life-owner.ts';
import {decisions, ruleActions, type RuleChange, type RuleProof} from '../../../src/features/security/rules/model.ts';
import {verifyRuleEdit, type RulesAuthority} from '../../../src/features/security/rules/signature.ts';

export async function serveLifeRules(req: Request) {
  const headers = {...mcpCorsHeaders, 'Cache-Control': 'no-store'};
  if (req.method === 'OPTIONS') return new Response(null, {status: 204, headers});
  if (req.method !== 'POST') return new Response(null, {status: 405, headers});
  const base = (Deno.env.get('LIFE_MCP_PUBLIC_SUPABASE_URL') ?? Deno.env.get('SUPABASE_URL'))?.replace(/\/$/, '');
  if (!base) return new Response(null, {status: 503, headers});
  const db = adminClient();
  const caller = await lifeOwner(req,db,base + '/auth/v1');
  if (!caller) return new Response(null, {status: 401, headers});
  const body = await readLifeRequest(req.body).catch(() => null);
  if (!isObject(body) || body.expectedOwner !== caller.p_owner || !isObject(body.change) || !isObject(body.proof)) {
    return new Response(null, {status: 400, headers});
  }
  const change = body.change as RuleChange;
  const proof = body.proof as RuleProof;
  if (Object.keys(change).length !== 7 || (change.targetKind !== 'site' && change.targetKind !== 'group') ||
    typeof change.target !== 'string' || change.target.length > 300 || typeof change.action !== 'string' ||
    !Object.hasOwn(ruleActions,change.action) || !decisions.includes(change.decision) ||
    typeof change.revision !== 'string' || !/^[0-9a-f]{64}$/.test(change.revision) ||
    (change.scope === 'session' ? typeof change.sessionId !== 'string' || !uuid.test(change.sessionId) :
      change.scope !== 'permanent' || change.sessionId !== null) || Object.keys(proof).length !== 2 ||
    typeof proof.statement !== 'string' || proof.statement.length > 1024 ||
    typeof proof.signature !== 'string' || proof.signature.length > 128) return new Response(null, {status: 400, headers});
  const [,key='',,,phoneRevision=''] = proof.statement.split('\n',5);
  let verified = false;
  if (/^[a-f0-9]{64}$/.test(key) && /^[a-f0-9]{64}$/.test(phoneRevision)) {
    const authority = await db.rpc('life_rule_authority', {...caller,p_key:key,p_change:change,p_phone_revision:phoneRevision});
    if (authority.error) return new Response(null, {status: 503, headers});
    if (authority.data) verified = await verifyRuleEdit(proof,change,authority.data as RulesAuthority);
  }
  const saved = await db.rpc('life_rule_record', {...caller,p_key:verified ? key : null,p_change:change,p_proof:proof});
  if (saved.error) return new Response(null, {status: 503, headers});
  return Response.json(saved.data, {headers,status:saved.data?.applied ? 200 : 409});
}
