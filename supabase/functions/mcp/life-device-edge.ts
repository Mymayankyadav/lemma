import {adminClient} from './db.ts';
import {storeSignedPhoneResult} from './browser-result-store.ts';
import {mcpCorsHeaders} from './http-cors.ts';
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
  if (typeof envelope.upload_json === 'string') {
    const uploaded = await storeSignedCobrowseUpload(db,caller,envelope.upload_json,envelope.signature_der_base64,req.signal);
    return uploaded.status === 200 ? Response.json({turn:uploaded.turn},{headers}) : reply(uploaded.status);
  }
  if (typeof envelope.result_json !== 'string') return reply(400);
  return reply(await storeSignedPhoneResult(db,caller,envelope.result_json,envelope.signature_der_base64,req.signal));
}
