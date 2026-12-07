import lookupCommand from '../../../contracts/v2/device-lookup-command.schema.json' with {type:'json'};
import {verifyEnrolledP256} from '../../../src/features/security/rules/signature.ts';
import {verifySiteGrant} from './browser-site-grant.ts';
import {verifySiteSnapshot} from './browser-site-sync.ts';
import {isSiteAccessKind,phonePayload,resultForBrowserCommand,resultForSiteAccessCommand,validDeviceCommand} from './browser-wire.ts';
import {isObject,uuid,type JsonObject} from './life-schema.ts';

export const validLookupCommand = phonePayload(lookupCommand,lookupCommand.$id);
export const validLookupDeviceResult = phonePayload(lookupCommand.$defs.Result,lookupCommand.$id);
const encoder = new TextEncoder();
const frameDomain = encoder.encode('lemma.a5.local\0');
const resultDomain = encoder.encode('lemma.device-result.v1\0');

const uuidBytes = (id: string) => {
  const hex = id.replaceAll('-','');
  return Uint8Array.from({length:16},(_,index) => Number.parseInt(hex.slice(index*2,index*2+2),16));
};

function resultFrame(owner: string, device: string, command: string, session: string | null, digest: Uint8Array<ArrayBuffer>) {
  const parts = [
    resultDomain,uuidBytes(owner),uuidBytes(device),uuidBytes(command),Uint8Array.of(session ? 1 : 0),
    ...(session ? [uuidBytes(session)] : []),digest,
  ];
  const length = parts.reduce((total,part) => total+part.length,0);
  const frame = new Uint8Array(frameDomain.length+6+length);
  frame.set(frameDomain);
  frame.set([1,1],frameDomain.length);
  new DataView(frame.buffer).setUint32(frameDomain.length+2,length);
  let offset = frameDomain.length+6;
  for (const part of parts) {
    frame.set(part,offset);
    offset += part.length;
  }
  return frame;
}

function postgresBytes(bytes: Uint8Array): string {
  return '\\x' + Array.from(bytes,byte => byte.toString(16).padStart(2,'0')).join('');
}

// Check the signed JSON before using its parsed projection. Site access also
// rejects duplicate members inside its nested answer and grant proof.
function hasUniqueResultMembers(json: string, nested: boolean): boolean {
  const objects: (Set<string> | null)[] = [];
  for (let index = 0; index < json.length; index++) {
    const token = json[index];
    if (token === '{') objects.push(nested || objects.length === 0 ? new Set() : null);
    else if (token === '[') objects.push(null);
    else if (token === '}' || token === ']') objects.pop();
    else if (token === '"') {
      let end = index + 1;
      while (json[end] !== '"') end += json[end] === '\\' ? 2 : 1;
      const names = objects.at(-1);
      if (names) {
        let next = end + 1;
        while (/\s/.test(json[next] ?? '')) next++;
        if (json[next] === ':') {
          const name: string = JSON.parse(json.slice(index,end + 1));
          if (names.has(name)) return false;
          names.add(name);
        }
      }
      index = end;
    }
  }
  return true;
}

/** The signed context comes from the queued command, and the digest covers the exact supplied bytes. */
export async function verifyPhoneResult(owner: string, authority: unknown, exactJson: string, signature: string) {
  if (!isObject(authority) || !isObject(authority.command) || !exactJson.isWellFormed() ||
      typeof authority.publicKey !== 'string' || typeof authority.keyId !== 'string') return null;
  const exact = encoder.encode(exactJson);
  if (exact.length > 1024*1024) return null;
  let body: unknown;
  try {body = JSON.parse(exactJson);} catch {return null;}
  const command = authority.command;
  const siteAccess = isSiteAccessKind(command.kind);
  if (!isObject(body) || typeof command.device_id !== 'string' || typeof command.command_id !== 'string' || !uuid.test(owner) ||
      body.command_id !== command.command_id || body.protocol_version !== command.protocol_version ||
      typeof body.completed_at !== 'string') return null;
  let outcome: unknown, payload: unknown;
  if (siteAccess) {
    const siteResult = resultForSiteAccessCommand(command,body);
    if (!siteResult) return null;
    outcome = siteResult.status === 'refused' ? 'refused' : 'done';
    payload = siteResult;
  } else if (command.protocol_version === 2) {
    if (!validLookupCommand(command) || !validLookupDeviceResult(body) || !isObject(body.result)) return null;
    outcome = body.result.outcome;
    payload = body.result;
  } else {
    if (!validDeviceCommand(command) || !resultForBrowserCommand(command,body)) return null;
    outcome = body.outcome;
    payload = body.payload;
  }
  if (typeof outcome !== 'string' || !isObject(payload) || !hasUniqueResultMembers(exactJson,siteAccess || 'site_refusal' in payload)) return null;
  const session = typeof command.session_id === 'string' ? command.session_id : null;
  const digest = new Uint8Array(await crypto.subtle.digest('SHA-256',exact));
  const frame = resultFrame(owner,command.device_id,command.command_id,session,digest);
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
