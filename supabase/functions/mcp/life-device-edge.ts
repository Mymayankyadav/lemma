import {applyCapabilities} from './drive/capabilities.ts';
import {applyDriveStatement} from './drive/owner-statements.ts';
import {adminClient} from './db.ts';
import {storeSignedPhoneResult} from './browser-result-store.ts';
import {mcpCorsHeaders} from './http-cors.ts';
import {signedPrivateAnswer} from './life-device-cobrowse.ts';
import {storeSignedCobrowseUpload} from './life-device-cobrowse.ts';
import {lifeOwner} from './life-owner.ts';
import {readLifeRequest} from './life-profile.ts';
import {isObject} from './life-schema.ts';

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
      typeof envelope.signature_der_base64 !== 'string') return reply(400);
  if (typeof envelope.capabilities_json === 'string') {
    try {
      const state=await applyCapabilities(db,caller,envelope.capabilities_json,envelope.signature_der_base64,req.signal);
      return state ? Response.json(state,{headers}) : reply(400);
    } catch {return reply(409);}
  }
  const approval = typeof envelope.statement_json === 'string';
  const drive = approval ? envelope.statement_json : envelope.drive_json;
  if (typeof drive === 'string') {
    try {
      const value = await applyDriveStatement({db,storage:db.storage,caller,json:drive,signature:envelope.signature_der_base64,
        signal:req.signal},approval,{baseUrl:base,secret:Deno.env.get('PUSH_SHARED_SECRET') ?? ''});
      return value === null ? reply(400) : Response.json({value},{headers});
    } catch {return reply(409);}
  }
  if (typeof envelope.upload_json === 'string') {
    const poll=await signedPrivateAnswer(db,caller,envelope.upload_json,envelope.signature_der_base64,req.signal);
    if (poll) return poll.status===200 ? Response.json(poll.privateAnswer,{headers}) : reply(poll.status);
    const uploaded = await storeSignedCobrowseUpload(db,caller,envelope.upload_json,envelope.signature_der_base64,req.signal);
    return uploaded.status === 200 ? Response.json({turn:uploaded.turn},{headers}) : reply(uploaded.status);
  }
  if (typeof envelope.result_json !== 'string') return reply(400);
  return reply(await storeSignedPhoneResult(db,caller,envelope.result_json,envelope.signature_der_base64,req.signal));
}
