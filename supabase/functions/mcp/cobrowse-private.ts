import {validCobrowseTimestamp,validOwnerMessage,validPrivateCapture,validPrivateHandoffUpload,
  type PrivateCapture} from './browser-cobrowse-wire.ts';
import {completeCaptureJpeg} from './browser-capture-jpeg.ts';
import {postgresBytes} from './life-device-signature.ts';
import type {LifeDatabase} from './life-gateway.ts';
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
  const {protocol_version,sent,private:privacy,session_id:sessionId,device_id:deviceId,
    generation,attachment_version:attachmentVersion,tab_ref:tabRef,sent_at,site_domain,kind,...data} = wire;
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

function imageBytes(upload: PrivateUpload): Uint8Array<ArrayBuffer> | null {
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

/** Only called after the original exact-byte P256 authority check. No storage
 * client is available here; errors (including missing RPCs) never fall back. */
export async function storePrivateUpload(db: LifeDatabase, signed: JsonObject, upload: PrivateUpload,
  signal: AbortSignal): Promise<204 | 400 | 409> {
  const bytes = upload.capture?.image ? imageBytes(upload) : null;
  if (upload.capture?.image && !bytes) return 400;
  try {
    signal.throwIfAborted();
    const close = upload.kind === 'private_close';
    const request = close
      ? db.rpc('private_companion_close',{...signed,p_tab_ref:upload.tabRef})
      : db.rpc('private_companion_put',{...signed,p_tab_ref:upload.tabRef,p_id:upload.id,p_kind:upload.kind,
        p_payload:upload.payload,p_image:bytes ? postgresBytes(bytes) : null});
    const {data,error} = await (request.abortSignal?.(signal) ?? request);
    signal.throwIfAborted();
    if (error) return 409;
    return (close ? typeof data === 'number' && Number.isSafeInteger(data) && data >= 0 : data === true) ? 204 : 409;
  } catch {return 409;}
}
