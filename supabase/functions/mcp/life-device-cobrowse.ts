import {sameCompanionTabs} from '../../../contracts/v2/companion-turn.validate.ts';
import {verifyEnrolledP256} from '../../../src/features/security/rules/signature.ts';
import {validHandoffTurn,validHandoffUpload,validOwnerCapture,validOwnerMessage,type HandoffUpload} from './browser-cobrowse-wire.ts';
import {captureObjectPath,isCaptureObjectPath,matchesCaptureJpeg,ownerCaptureBucket,type CaptureStorageWrite} from './life-cobrowse.ts';
import {deviceStatementFrame,hasUniqueJsonMembers,postgresBytes} from './life-device-signature.ts';
import type {LifeDatabase} from './life-gateway.ts';
import {answerPoll,takePrivateAnswer,type AnswerReceipt} from './private-answer.ts';
import {readPrivateUpload,storePrivateUpload,type PrivateUpload} from './cobrowse-private.ts';
import {parseLifeJson} from './life-json.ts';
import {isObject,type JsonObject} from './life-schema.ts';
import type {HandoffTurnV2,OwnerCaptureV2,OwnerMessageV2} from '../../../src/contracts/index.ts';

type OwnerSession = {p_owner:string;p_auth_session:string};
type UploadDatabase = LifeDatabase & {storage:{from(bucket: string): CaptureStorageWrite}};
type SendContext = {sessionId:string;deviceId:string;generation:number;attachmentVersion:number | null};
type DeviceUpload = PrivateUpload | (SendContext &
  ({kind:'capture';capture:OwnerCaptureV2;encodedImage?:string} |
   {kind:'handoff_turn';turn:HandoffUpload} | {kind:'owner_message';id:string;message:OwnerMessageV2}));
type UploadReply = {status:204 | 400 | 409 | 503} | {status:200;turn:HandoffTurnV2};

const encoder = new TextEncoder();
const uuidWire = /^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}(?![\s\S])/u;
const uploadLimit = 2*1024*1024;
const cleanupBatchLimit = 100;

function readUpload(wire: unknown): DeviceUpload | null {
  if (isObject(wire) && wire.private === true) return readPrivateUpload(wire);
  if (!isObject(wire) || wire.protocol_version !== 2 || wire.sent !== true || wire.private !== false ||
      typeof wire.session_id !== 'string' || !uuidWire.test(wire.session_id) ||
      typeof wire.device_id !== 'string' || !uuidWire.test(wire.device_id)) return null;
  const {protocol_version,sent,private: _private,session_id:sessionId,device_id:deviceId,
    generation,attachment_version:attachmentVersion,kind,...data} = wire;
  if (typeof generation !== 'number' || !Number.isSafeInteger(generation) || generation < 0 ||
      (attachmentVersion !== null && (typeof attachmentVersion !== 'number' ||
      !Number.isSafeInteger(attachmentVersion) || attachmentVersion < 1))) return null;
  const context = {sessionId,deviceId,generation,attachmentVersion};
  if (kind === 'owner_message') {
    if (attachmentVersion === null || Object.keys(data).length !== 2 || typeof data.id !== 'string' ||
        !uuidWire.test(data.id) || !validOwnerMessage(data.message) ||
        encoder.encode(JSON.stringify(data.message)).length > 8192) return null;
    return {...context,kind,id:data.id,message:data.message};
  }
  if (kind === 'handoff_turn' && Object.keys(data).length === 1 && validHandoffUpload(data.turn)) {
    return {...context,kind,turn:data.turn};
  }
  if (kind !== 'capture' || !validOwnerCapture(data.capture) || data.capture.session_id !== sessionId) return null;
  const capture = data.capture;
  if (!capture.image && Object.keys(data).length === 1) return {...context,kind,capture};
  if (!capture.image || capture.image.mime !== 'image/jpeg' || Object.keys(data).length !== 2 ||
      typeof data.image_base64 !== 'string' || data.image_base64.length !== 4*Math.ceil(capture.image.bytes/3)) return null;
  return {...context,kind,capture,encodedImage:data.image_base64};
}

function decodeImage(value: string): Uint8Array<ArrayBuffer> | null {
  if (!/^[A-Za-z0-9+/]+={0,2}$/u.test(value)) return null;
  const binary = atob(value);
  return btoa(binary) === value ? Uint8Array.from(binary,byte => byte.charCodeAt(0)) : null;
}

async function rpc(db: LifeDatabase, name: string, args: JsonObject, signal: AbortSignal) {
  const request = db.rpc(name,args);
  const {data,error} = await (request.abortSignal?.(signal) ?? request);
  if (error) throw new Error('Co-browse device transaction failed');
  return data;
}

async function storeImage(storage: CaptureStorageWrite, path: string, bytes: Uint8Array<ArrayBuffer>, signal: AbortSignal) {
  const uploaded = await storage.upload(path,bytes,{contentType:'image/jpeg',upsert:false});
  signal.throwIfAborted();
  if (!uploaded.error) return true;
  // A previous attempt may have stored the bytes before the database call
  // finished. Retry only that exact object. Never overwrite an existing image.
  const {data,error} = await storage.download(path);
  if (error || !data) throw new Error('Capture image upload failed');
  if (data.size !== bytes.length) return false;
  const stored = new Uint8Array(await data.arrayBuffer());
  signal.throwIfAborted();
  return stored.every((byte,index) => byte === bytes[index]);
}

/** Recognize only the small, explicitly Private question poll. Unknown
 * envelopes still go to the original closed upload parser. */
export async function signedPrivateAnswer(db:LifeDatabase,caller:OwnerSession,exactJson:string,
  signature:string,signal:AbortSignal):Promise<AnswerReceipt|{status:400|503}|null> {
  if (exactJson.length>2048) return null;
  let wire:unknown;
  try {wire=parseLifeJson(exactJson);} catch {return null;}
  if (!isObject(wire) || wire.kind!=='private_answer') return null;
  const poll=answerPoll(wire);
  if (!poll || !exactJson.isWellFormed() || !hasUniqueJsonMembers(exactJson,true)) return {status:400};
  const args={...caller,p_session:poll.sessionId,p_device:poll.deviceId,p_generation:poll.generation,
    p_attachment_version:null};
  const proof=await signedAuthority(db,caller,poll,poll.id,args,encoder.encode(exactJson),signature,signal,true);
  if ('status' in proof) return proof;
  return takePrivateAnswer(db,proof.signed,poll,signal);
}

/** A5 signed owner Send, distinct from the queued device-result signing domain. */
export async function storeSignedCobrowseUpload(db: UploadDatabase, caller: OwnerSession, exactJson: string,
  signature: string, signal: AbortSignal): Promise<UploadReply> {
  if (exactJson.length > uploadLimit || !exactJson.isWellFormed()) return {status:400};
  const exact = encoder.encode(exactJson);
  if (exact.length > uploadLimit) return {status:400};
  let wire: unknown;
  try {wire = parseLifeJson(exactJson);} catch {return {status:400};}
  const upload = readUpload(wire);
  if (!upload || !hasUniqueJsonMembers(exactJson,true)) return {status:400};
  const id = 'privateUpload' in upload ? upload.id : upload.kind === 'capture' ? upload.capture.capture_id :
    upload.kind === 'handoff_turn' ? upload.turn.turn_id : upload.id;
  const path = captureObjectPath(caller.p_owner,id);
  if (!('privateUpload' in upload) && upload.kind === 'capture' && upload.capture.image && upload.capture.image.blob !== path) return {status:400};

  const args = {...caller,p_session:upload.sessionId,p_device:upload.deviceId,p_generation:upload.generation,
    p_attachment_version:upload.attachmentVersion};
  const proof=await signedAuthority(db,caller,upload,id,args,exact,signature,signal,
    'privateUpload' in upload || upload.kind==='owner_message');
  if ('status' in proof) return proof;
  return writeUpload(db,upload,id,path,proof.signed,signal);
}

/** The authority and the signed bytes for a question, reply poll and
 * ordinary Send cross exactly the same enrollment boundary. */
async function signedAuthority(db:LifeDatabase,caller:OwnerSession,upload:SendContext,id:string,args:JsonObject,
  exact:Uint8Array<ArrayBuffer>,signature:string,signal:AbortSignal,failClosed:boolean):
  Promise<{signed:JsonObject}|{status:400|409|503}> {
  try {
    const authority = await rpc(db,'life_cobrowse_upload_authority',args,signal);
    if (!isObject(authority) || typeof authority.publicKey !== 'string' || typeof authority.keyId !== 'string') {
      return {status:409};
    }
    const digest = new Uint8Array(await crypto.subtle.digest('SHA-256',exact));
    const frame = deviceStatementFrame('lemma.cobrowse-upload.v2\0',caller.p_owner,upload.deviceId,id,upload.sessionId,digest);
    if (!await verifyEnrolledP256(authority.publicKey,authority.keyId,signature,frame)) return {status:400};
    const signed = {...args,p_key:authority.keyId,p_result_sha256:postgresBytes(digest)};
    signal.throwIfAborted();
    return {signed};
  } catch {return {status:failClosed?409:503};}
}

async function writeUpload(db:UploadDatabase,upload:DeviceUpload,id:string,path:string,signed:JsonObject,
  signal:AbortSignal):Promise<UploadReply> {
  try {
    if ('privateUpload' in upload) return await storePrivateUpload(db,signed,upload,signal);
    if (upload.kind === 'owner_message') {
      const saved = await rpc(db,'life_cobrowse_record_owner_message',{...signed,p_id:id,p_payload:upload.message},signal);
      return {status:saved === true ? 204 : 409};
    }
    if (upload.kind === 'handoff_turn') {
      const {turn} = upload;
      const result = await rpc(db,'life_cobrowse_create_turn',{...signed,p_payload:turn},signal);
      if (result === null) return {status:409};
      if (!validHandoffTurn(result) || result.state !== 'open' || result.question !== turn.question ||
          result.url !== turn.url || result.title !== turn.title || !sameCompanionTabs(turn.tabs,result.tabs) || result.capture_ids.length !== turn.capture_ids.length ||
          !result.capture_ids.every((capture,index) => capture === turn.capture_ids[index])) return {status:503};
      return {status:200,turn:result};
    }
    const {capture,encodedImage} = upload;
    if (capture.image && encodedImage) {
      const image = decodeImage(encodedImage);
      if (!image || !matchesCaptureJpeg(image,capture.image)) return {status:400};
      if (!await storeImage(db.storage.from(ownerCaptureBucket),path,image,signal)) return {status:409};
    }
    // Recheck the signed Stop generation and attachment at commit, including
    // when the Storage upload and a Stop or reattachment overlap.
    const recorded = await rpc(db,'life_cobrowse_record_capture',{...signed,p_payload:capture},signal);
    return {status:recorded === true ? 204 : recorded === false ? 409 : 503};
  } catch {
    return {status:'privateUpload' in upload || upload.kind === 'owner_message' ? 409 : 503};
  }
}

export async function cleanExpiredCaptureObjects(db: UploadDatabase, secret: string, signal: AbortSignal): Promise<204 | 401 | 503> {
  if (secret.length !== 64 || !/^[0-9a-f]{64}$/u.test(secret)) return 401;
  try {
    const removed = new Set<string>();
    let storage: CaptureStorageWrite | undefined;
    for (;;) {
      signal.throwIfAborted();
      const receipt = await rpc(db,'life_cobrowse_cleanup',{p_secret:secret,p_finish:false},signal);
      if (receipt === null) return 401;
      if (!isObject(receipt) || !Array.isArray(receipt.paths) || receipt.paths.length > cleanupBatchLimit ||
          !receipt.paths.every(path => isCaptureObjectPath(path) ||
            typeof path === 'string' && /^browser-(?:screens|private)(?:\/[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}){3}\.jpg(?![\s\S])/u.test(path)) || new Set(receipt.paths).size !== receipt.paths.length) return 503;
      if (!receipt.paths.length) break;
      if (receipt.paths.some(path => removed.has(path))) return 503;
      signal.throwIfAborted();
      storage ??= db.storage.from(ownerCaptureBucket);
      const {error} = await storage.remove(receipt.paths);
      if (error) return 503;
      for (const path of receipt.paths) removed.add(path);
    }
    signal.throwIfAborted();
    const finished = await rpc(db,'life_cobrowse_cleanup',{p_secret:secret,p_finish:true},signal);
    return isObject(finished) && Array.isArray(finished.paths) && finished.paths.length === 0 ? 204 : 503;
  } catch {
    return 503;
  }
}
