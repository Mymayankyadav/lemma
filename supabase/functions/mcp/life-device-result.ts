import lookupCommand from '../../../contracts/v2/device-lookup-command.schema.json' with {type:'json'};
import {verifyEnrolledP256} from '../../../src/features/security/rules/signature.ts';
import {validBrowserV3Result} from './browser-v3.ts';
import {verifySiteGrant} from './browser-site-grant.ts';
import {verifySiteSnapshot} from './browser-site-sync.ts';
import {isSiteAccessKind,phonePayload,resultForBrowserCommand,resultForSiteAccessCommand,validDeviceCommand} from './browser-wire.ts';
import {deviceStatementFrame,hasUniqueJsonMembers,postgresBytes} from './life-device-signature.ts';
import {isObject,uuid,type JsonObject} from './life-schema.ts';

export const validLookupCommand = phonePayload(lookupCommand,lookupCommand.$id);
export const validLookupDeviceResult = phonePayload(lookupCommand.$defs.Result,lookupCommand.$id);
const encoder = new TextEncoder();

// SQL supplies this reduced witness only after an enrolled phone claimed
// a validated v3 act and its relay timed out. The original typed arguments
// have been erased. The result still needs the normal exact-byte signature.
async function retainedActResult(command:JsonObject,witness:unknown,wire:JsonObject):Promise<boolean> {
  if (command.kind!=='act' || command.protocol_version!==3 || 'args' in command ||
      ![command.command_id,command.device_id,command.session_id,command.correlation_id]
        .every(id=>typeof id==='string' && uuid.test(id)) ||
      !isObject(witness) || typeof witness.count!=='number' || !Number.isInteger(witness.count) ||
      witness.count<1 || witness.count>5 || !Array.isArray(witness.targets) || witness.targets.length>witness.count ||
      !witness.targets.every(hash=>typeof hash==='string' && /^[0-9a-f]{64}$/.test(hash)) ||
      !validBrowserV3Result(wire) || !isObject(wire.payload)) return false;
  const payload=wire.payload;
  if (payload.kind==='steps' && Array.isArray(payload.results))
    return payload.results.length<=witness.count && (wire.outcome!=='done' || payload.results.length===witness.count);
  if (wire.outcome==='stale_ref' && typeof payload.target_ref==='string') {
    const digest=await crypto.subtle.digest('SHA-256',encoder.encode(payload.target_ref));
    return witness.targets.includes(postgresBytes(new Uint8Array(digest)).slice(2));
  }
  return wire.outcome==='refused' && typeof payload.code==='string';
}

/** The signed context comes from the queued command, and the digest covers the exact supplied bytes. */
export async function verifyPhoneResult(owner: string, authority: unknown, exactJson: string, signature: string) {
  if (!isObject(authority) || !isObject(authority.command) || !exactJson.isWellFormed() ||
      typeof authority.publicKey !== 'string' || typeof authority.keyId !== 'string') return null;
  const exact = encoder.encode(exactJson);
  if (exact.length > (authority.command.kind === 'screenshot' ? 1_500_000 : 1024*1024)) return null;
  let body: unknown;
  try {body = JSON.parse(exactJson);} catch {return null;}
  const command = authority.command;
  const siteAccess = isSiteAccessKind(command.kind);
  if (!isObject(body) || typeof command.device_id !== 'string' || typeof command.command_id !== 'string' || !uuid.test(owner) ||
      body.command_id !== command.command_id || body.protocol_version !== command.protocol_version ||
      typeof body.completed_at !== 'string') return null;
  let outcome: unknown, payload: unknown;
  if ('retained' in authority) {
    if (authority.tab_profiles!==true || !await retainedActResult(command,authority.retained,body)) return null;
    outcome = body.outcome;
    payload = body.payload;
  } else if (siteAccess) {
    const siteResult = resultForSiteAccessCommand(command,body);
    if (!siteResult) return null;
    outcome = siteResult.status === 'refused' ? 'refused' : 'done';
    payload = siteResult;
  } else if (command.protocol_version === 2 && command.kind !== 'media_info') {
    if (!validLookupCommand(command) || !validLookupDeviceResult(body) || !isObject(body.result)) return null;
    outcome = body.result.outcome;
    payload = body.result;
  } else {
    const screenshot = command.protocol_version === 3 && command.kind === 'screenshot' && body.outcome === 'done';
    const {image_base64,...metadata} = body;
    if (screenshot !== Object.hasOwn(body,'image_base64') || (screenshot && typeof image_base64 !== 'string') ||
        !validDeviceCommand(command) || !resultForBrowserCommand(command,metadata)) return null;
    outcome = body.outcome;
    payload = body.payload;
  }
  if (typeof outcome !== 'string' || !isObject(payload) || !hasUniqueJsonMembers(exactJson,
    command.protocol_version === 3 || siteAccess || command.kind === 'media_info' || payload.kind === 'steps' || 'site_refusal' in payload)) return null;
  const session = typeof command.session_id === 'string' ? command.session_id : null;
  const digest = new Uint8Array(await crypto.subtle.digest('SHA-256',exact));
  const frame = deviceStatementFrame('lemma.device-result.v1\0',owner,command.device_id,command.command_id,session,digest);
  if (!await verifyEnrolledP256(authority.publicKey,authority.keyId,signature,frame)) return null;
  let storedPayload: JsonObject = payload;
  if (command.kind === 'site-access-request' && payload.status === 'granted') {
    const pin = await verifySiteGrant(owner,command,payload,body.completed_at,authority.siteGrant);
    if (!pin) return null;
    storedPayload = {...payload,_site_grant_authority:pin};
  } else if (command.kind === 'site-access-list') {
    const snapshot = await verifySiteSnapshot(owner,authority,payload,body.completed_at);
    if (!snapshot) return null;
    storedPayload = snapshot;
  }
  const der = Uint8Array.from(atob(signature),byte => byte.charCodeAt(0));
  return {outcome,payload:storedPayload,completedAt:body.completed_at,key:authority.keyId,
    resultDigest:postgresBytes(digest),signature:postgresBytes(der)};
}
