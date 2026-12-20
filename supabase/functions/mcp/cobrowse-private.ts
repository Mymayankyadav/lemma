import {validCobrowseTimestamp,validHandoffTurn,validOwnerMessage,validPrivateCompanionUploadShape,validPrivateCapture,validPrivateHandoffUpload,validOwnerCapture,
  type PrivateCapture} from './browser-cobrowse-wire.ts';
import {completeCaptureJpeg} from './browser-capture-jpeg.ts';
import {postgresBytes} from './life-device-signature.ts';
import {lifeCallerArgs,type LifeDatabase} from './life-gateway.ts';
import {lifeErrors,type LifeCallResult,type LifeErrorCode,type OAuthCaller} from './life-profile.ts';
import type {HandoffTurnV2} from '../../../src/contracts/index.ts';
import {isObject,type JsonObject} from './life-schema.ts';

const encoder = new TextEncoder();
const uuid = /^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}(?![\s\S])/u;
const tab = /^[a-zA-Z0-9][a-zA-Z0-9_-]{0,63}(?![\s\S])/u;
const domain = /^(?:[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?\.)+[a-z](?:[a-z0-9-]{0,61}[a-z0-9])?(?![\s\S])/u;
const imageLimit = 1_000_000;

type Kind = 'owner_message' | 'handoff_turn' | 'capture' | 'private_close';
export type PrivateUpload = {
  privateUpload:true;kind:Kind;id:string;sessionId:string;deviceId:string;generation:number;
  attachmentVersion:number | null;tabRef:string | null;payload:JsonObject;
  capture?:PrivateCapture;encodedImage?:string;
};

function validDomain(value: unknown): value is string | null {
  return value === null || (typeof value === 'string' && value.length <= 253 && domain.test(value));
}

function matchesDomain(url: string, site: string | null): boolean {
  if (url === '') return site === null;
  if (site === null || !URL.canParse(url)) return false;
  const host = new URL(url).hostname;
  return host === site || host.endsWith('.'+site);
}

/** Never normalize a Private upload into the durable Send envelope. */
export function readPrivateUpload(wire: JsonObject): PrivateUpload | null {
  if (!validPrivateCompanionUploadShape(wire)) return null;
  const {protocol_version,sent,private:privacy,session_id:sessionId,device_id:deviceId,
    generation,attachment_version:attachmentVersion = null,tab_ref:tabRef = null,sent_at,site_domain = null,kind,...data} = wire;
  if (protocol_version !== 2 || sent !== true || privacy !== true ||
      typeof sessionId !== 'string' || !uuid.test(sessionId) ||
      typeof deviceId !== 'string' || !uuid.test(deviceId) ||
      typeof generation !== 'number' || !Number.isSafeInteger(generation) || generation < 0 ||
      (attachmentVersion !== null && (typeof attachmentVersion !== 'number' ||
      !Number.isSafeInteger(attachmentVersion) || attachmentVersion < 1)) ||
      !validCobrowseTimestamp(sent_at) || !validDomain(site_domain) ||
      (tabRef !== null && (typeof tabRef !== 'string' || !tab.test(tabRef)))) return null;
  const context = {privateUpload:true as const,sessionId,deviceId,generation,attachmentVersion,tabRef};
  const payload = (content: unknown): JsonObject => ({sent_at,site_domain,content});
  if (kind === 'private_close') {
    if (site_domain !== null || Object.keys(data).length !== 1 || typeof data.id !== 'string' || !uuid.test(data.id)) return null;
    return {...context,kind,id:data.id,payload:payload(null)};
  }
  if (tabRef === null) return null;
  if (kind === 'owner_message') {
    if (attachmentVersion === null || Object.keys(data).length !== 2 || typeof data.id !== 'string' ||
        !uuid.test(data.id) || !validOwnerMessage(data.message)) return null;
    const body = payload(data.message);
    return encoder.encode(JSON.stringify(body)).length <= 8192 ? {...context,kind,id:data.id,payload:body} : null;
  }
  if (kind === 'handoff_turn') {
    if (Object.keys(data).length !== 1 || !validPrivateHandoffUpload(data.turn) ||
        !matchesDomain(data.turn.url,site_domain) || data.turn.sent_at !== sent_at) return null;
    const body = payload(data.turn);
    return encoder.encode(JSON.stringify(body)).length <= 8192 ? {...context,kind,id:data.turn.turn_id,payload:body} : null;
  }
  if (kind !== 'capture' || !validPrivateCapture(data.capture) ||
      data.capture.session_id !== sessionId || data.capture.tab_ref !== tabRef ||
      !matchesDomain(data.capture.url,site_domain)) return null;
  const capture = data.capture;
  const body = payload(capture);
  if (encoder.encode(JSON.stringify(body)).length > 8192) return null;
  if (!capture.image && Object.keys(data).length === 1) return {...context,kind,id:capture.capture_id,payload:body,capture};
  if (!capture.image || Object.keys(data).length !== 2 || typeof data.image_base64 !== 'string' ||
      data.image_base64.length !== 4*Math.ceil(capture.image.bytes/3)) return null;
  return {...context,kind,id:capture.capture_id,payload:body,capture,encodedImage:data.image_base64};
}

function imageBytes(upload: Pick<PrivateUpload,'capture'|'encodedImage'>): Uint8Array<ArrayBuffer> | null {
  const image = upload.capture?.image;
  const value = upload.encodedImage;
  if (!image || !value || !/^[A-Za-z0-9+/]+={0,2}$/u.test(value)) return null;
  try {
    const binary = atob(value);
    if (btoa(binary) !== value || binary.length !== image.bytes || binary.length > imageLimit) return null;
    const bytes = Uint8Array.from(binary,byte => byte.charCodeAt(0));
    return completeCaptureJpeg(bytes,image.width,image.height) ? bytes : null;
  } catch {return null;}
}

// The durable turn-code alphabet excludes I/O/0/1. Reserve those prefixes
// for Private codes, keeping the existing six-character read input disjoint.
function privateCode(digest: unknown): string | null {
  if (typeof digest !== 'string' || !/^\\x[0-9a-f]{64}$/u.test(digest)) return null;
  const bytes = Array.from({length:6},(_,i)=>Number.parseInt(digest.slice(2+i*2,4+i*2),16));
  const alphabet = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
  const code = 'IO01'[bytes[0]&3] + bytes.slice(1).map(byte=>alphabet[byte&31]).join('');
  return code.slice(0,3)+'-'+code.slice(3);
}

type PrivateUploadReply = {status:204 | 400 | 409} | {status:200;turn:HandoffTurnV2};

/** Only called after the original exact-byte P256 authority check. No storage
 * client is available here; errors (including missing RPCs) never fall back. */
export async function storePrivateUpload(db: LifeDatabase, signed: JsonObject, upload: PrivateUpload,
  signal: AbortSignal): Promise<PrivateUploadReply> {
  const bytes = upload.capture?.image ? imageBytes(upload) : null;
  if (upload.capture?.image && !bytes) return {status:400};
  try {
    signal.throwIfAborted();
    const close = upload.kind === 'private_close';
    let payload = upload.payload;
    let turn: HandoffTurnV2 | undefined;
    if (upload.kind === 'handoff_turn') {
      const content = payload.content;
      const code = privateCode(signed.p_result_sha256);
      if (!code || !validPrivateHandoffUpload(content)) return {status:400};
      const {question,url,title,capture_ids,sent_at} = content;
      turn = {code,question,url,title,capture_ids,state:'open',expires_at:new Date(Date.parse(sent_at)+30*60_000).toISOString()};
      if (!validHandoffTurn(turn)) return {status:400};
      payload = {...payload,code};
    }
    const request = close
      ? db.rpc('private_companion_close',{...signed,p_tab_ref:upload.tabRef})
      : db.rpc('private_companion_put',{...signed,p_tab_ref:upload.tabRef,p_id:upload.id,p_kind:upload.kind,
        p_payload:payload,p_image:bytes ? postgresBytes(bytes) : null});
    const {data,error} = await (request.abortSignal?.(signal) ?? request);
    signal.throwIfAborted();
    if (error || !(close ? typeof data === 'number' && Number.isSafeInteger(data) && data >= 0 : data === true)) return {status:409};
    return turn ? {status:200,turn} : {status:204};
  } catch {return {status:409};}
}

const privateNotice = 'Private tab: live only. Lemma keeps none of this.';
function privateFields(value: unknown): value is JsonObject {
  return isObject(value) && value.private === true && value.live_only === true;
}
function closed(value: JsonObject, allowed: string[]) {
  return Object.keys(value).every(key=>allowed.includes(key));
}
function readCapture(value: unknown): PrivateCapture | null {
  if (!privateFields(value)) return null;
  const {live_only:_,...capture} = value;
  return validPrivateCapture(capture) ? capture : null;
}
function readMessage(value: unknown) {
  if (!privateFields(value)) return false;
  const {private:_,live_only:__,id,created_at,...content} = value;
  return typeof id === 'string' && uuid.test(id) && validCobrowseTimestamp(created_at) && validOwnerMessage(content);
}

function readListCapture(value: unknown): boolean {
  if (!isObject(value)) return false;
  if (value.gone === true) {
    return typeof value.capture_id === 'string' && uuid.test(value.capture_id) &&
      (value.private === true
        ? value.live_only === true && closed(value,['capture_id','private','live_only','gone'])
        : value.private === false && closed(value,['capture_id','private','gone']));
  }
  if (value.private === true) {
    const capture = readCapture(value);
    return capture !== null && capture.image === undefined;
  }
  return validOwnerCapture(value) && value.image === undefined;
}

export type PrivateReadResult = LifeCallResult | {personal:JsonObject} | null;

/** The SQL transaction classifies the capture before returning anything.
 * Only an explicit Personal routing receipt can use the durable read path.
 * An absent RPC is a refusal, never a fallback. */
export async function readPrivateCobrowse(db: LifeDatabase,caller: OAuthCaller,key: string,
  op: 'capture'|'captures'|'turn',args: JsonObject,signal: AbortSignal): Promise<PrivateReadResult> {
  const request = db.rpc('private_companion_read',{
    ...lifeCallerArgs(caller),p_request_key:key,p_op:op,p_args:args,
  });
  const {data,error} = await (request.abortSignal?.(signal) ?? request);
  signal.throwIfAborted();
  if (error) {
    if (isObject(error) && (error.code === 'PGRST202' || error.code === '42883')) return {code:'refused'};
    throw new Error('Private Companion transaction failed');
  }
  if (!isObject(data)) throw new Error('Invalid Private Companion receipt');
  if (data.miss === true && closed(data,['miss'])) {
    if ((op === 'turn' && typeof args.code === 'string' && /^[IO01]/u.test(args.code)) ||
        (op === 'captures' && typeof args.since === 'string' && /^9[0-9]{3}-/u.test(args.since))) return {code:'refused'};
    return null;
  }
  if (op === 'capture' && isObject(data.personal) && closed(data,['personal']) &&
      closed(data.personal,['capture','untrusted']) && data.personal.untrusted === true &&
      validOwnerCapture(data.personal.capture) && typeof args.capture_id === 'string' &&
      data.personal.capture.capture_id === args.capture_id.toLowerCase()) return {personal:data.personal};
  if (data.code === 'refused' && isObject(data.details) && data.details.gone === true &&
      closed(data.details,['gone']) && closed(data,['code','details'])) return {code:'refused',details:{gone:true}};
  if (typeof data.code === 'string' && Object.hasOwn(lifeErrors,data.code) && closed(data,['code'])) {
    return {code:data.code as LifeErrorCode};
  }
  const {value,image_base64} = data;
  if (!privateFields(value) || !closed(data,['value','image_base64'])) throw new Error('Invalid Private Companion receipt');
  const flags = {private:true,live_only:true,notice:privateNotice,untrusted:true};
  if (op === 'turn') {
    if (!closed(value,['private','live_only','turn','since']) || image_base64 !== undefined || !privateFields(value.turn) ||
        (value.since !== undefined && !validCobrowseTimestamp(value.since))) {
      throw new Error('Invalid Private turn receipt');
    }
    const {private:_,live_only:__,...turn} = value.turn;
    if (!validHandoffTurn(turn) || turn.state !== 'claimed' || turn.code !== args.code) throw new Error('Invalid Private turn');
    return {value:{...flags,turn:value.turn,...(value.since !== undefined && {since:value.since})}};
  }
  if (op === 'captures') {
    const {captures,messages,since,has_more} = value;
    if (!closed(value,['private','live_only','captures','messages','since','has_more']) || image_base64 !== undefined ||
        !Array.isArray(captures) || !Array.isArray(messages) || captures.length+messages.length > 50 ||
        !captures.every(readListCapture) ||
        !messages.every(readMessage) || (since !== undefined && !validCobrowseTimestamp(since)) || typeof has_more !== 'boolean') {
      throw new Error('Invalid Private list receipt');
    }
    return {value:{...flags,captures,messages,...(since !== undefined && {since}),has_more}};
  }
  const capture = readCapture(value.capture);
  if (!closed(value,['private','live_only','capture']) || !capture || typeof args.capture_id !== 'string' ||
      capture.capture_id !== args.capture_id.toLowerCase()) throw new Error('Invalid Private capture receipt');
  const output = {...flags,capture:value.capture};
  if (!capture.image) {
    if (image_base64 !== undefined) throw new Error('Unexpected Private image');
    return {value:output};
  }
  if (typeof image_base64 !== 'string' || image_base64.length !== 4*Math.ceil(capture.image.bytes/3)) {
    throw new Error('Invalid Private image');
  }
  const bytes = imageBytes({capture,encodedImage:image_base64});
  if (!bytes) throw new Error('Invalid Private image');
  return {value:output,image:{mimeType:'image/jpeg',data:image_base64}};
}
