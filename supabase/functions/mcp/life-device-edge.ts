import {adminClient} from './db.ts';
import {recordSafetyAudit} from './browser-relay.ts';
import {mcpCorsHeaders} from './http-cors.ts';
import {verifyPhoneResult} from './life-device-result.ts';
import {lifeOwner} from './life-owner.ts';
import {readLifeRequest} from './life-profile.ts';
import {isObject,uuid} from './life-schema.ts';

export async function serveLifeDeviceResult(req: Request) {
  const headers = {...mcpCorsHeaders,'Cache-Control':'no-store'};
  const reply = (status: number) => new Response(null,{status,headers});
  if (req.method === 'OPTIONS') return reply(204);
  if (req.method !== 'POST') return reply(405);
  const base = (Deno.env.get('LIFE_MCP_PUBLIC_SUPABASE_URL') ?? Deno.env.get('SUPABASE_URL'))?.replace(/\/$/,'');
  if (!base) return reply(503);
  const db = adminClient();
  const caller = await lifeOwner(req,db,base + '/auth/v1');
  if (!caller) return reply(401);
  const envelope = await readLifeRequest(req.body,2*1024*1024).catch(() => null);
  if (!isObject(envelope) || Object.keys(envelope).length !== 2 ||
      typeof envelope.result_json !== 'string' || typeof envelope.signature_der_base64 !== 'string') return reply(400);
  let body: unknown;
  try {body = JSON.parse(envelope.result_json);} catch {return reply(400);}
  if (!isObject(body) || typeof body.command_id !== 'string' || !uuid.test(body.command_id)) return reply(400);
  const args = {...caller,p_command:body.command_id};
  const authority = await db.rpc('life_phone_result_authority',args).abortSignal(req.signal);
  if (authority.error) return reply(503);
  if (!isObject(authority.data) || typeof authority.data.version !== 'number' ||
      !Number.isSafeInteger(authority.data.version)) return reply(409);
  const verified = await verifyPhoneResult(caller.p_owner,authority.data,envelope.result_json,envelope.signature_der_base64);
  if (!verified) return reply(400);
  const saved = await db.rpc('life_record_phone_result',{
    ...args,p_key:verified.key,p_completed_at:verified.completedAt,p_outcome:verified.outcome,p_payload:verified.payload,
    p_version:authority.data.version,p_result_sha256:verified.resultDigest,p_signature:verified.signature,
  }).abortSignal(req.signal);
  if (saved.error) return reply(503);
  if (saved.data !== true) return reply(409);
  // OS-L28: journal fills, passkey approvals and UPI payments for the owner now, even if the chat
  // has gone. A failed write asks the phone to resend the same signed result (both steps are idempotent).
  const audited = await recordSafetyAudit(db,caller.p_owner,caller.p_auth_session,authority.data.command,body,req.signal)
    .catch(() => false);
  return reply(audited ? 204 : 503);
}
