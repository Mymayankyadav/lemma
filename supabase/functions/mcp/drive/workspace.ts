import type {OAuthCaller} from '../life-profile.ts';
import type {LifeDatabase} from '../life-gateway.ts';
import {isObject, type JsonObject} from '../life-schema.ts';
import {driveCaller,driveRpc,requireDriveMember,type DrivePurpose} from './records.ts';
import {driveRef} from './refs.ts';
import {mintWorkspaceUpload, type WorkspaceUploadConfig} from './workspace-upload.ts';

export const DRIVE_WORKSPACE_BUCKET = 'drive-workspace';
const maxBytes = 20 * 1024 * 1024;
const types = ['application/pdf','image/jpeg','image/png','image/webp','text/plain'];
/** The caller holds a grant, but a workflow input still waits for the owner. */
export class ReadHeld extends Error {}
export const readHeldReason = 'The owner has not allowed reading this file yet. They can allow it in the workflow’s inputs.';
type StorageResult<T> = PromiseLike<{data:T | null;error:unknown}>;
export interface DriveStorage {
  from(bucket: string): {
    createSignedUrl(path: string, seconds: number): StorageResult<{signedUrl:string}>;
    download(path: string): StorageResult<Blob>;
    upload(path: string, bytes: Blob, options: {upsert: false;contentType:string}): StorageResult<unknown>;
  };
}
type FileOffer = {name:string;sha256:string;size:number;mime:string;purpose:DrivePurpose;file?:string};
type FileVersion = {kind:'file_version';ref:string;task:string;file:string;name:string;version:number;
  sha256:string;size:number;mime:string;purpose:DrivePurpose;staged:string;expires:string;delete_attempts:number;
  admitted?:string;admitted_by?:string;seconds_left:number};
function pathFor(value: unknown, kind: 'staging' | 'admitted'): string {
  if (typeof value !== 'string' || !value.startsWith(kind+'/') ||
      !value.split('/').slice(1).every(part=>/^[A-Za-z0-9_-]{8,96}$/.test(part)) ||
      value.split('/').length!==4) throw new Error('Invalid workspace path');
  return value;
}
function date(value: unknown): string {
  if (typeof value !== 'string' || !Number.isFinite(Date.parse(value))) throw new Error('Invalid workspace expiry');
  return value;
}
function fileInfo(value: JsonObject): {sha256:string;size:number;mime:string} {
  if (typeof value.sha256!=='string' || !/^[a-f0-9]{64}$/.test(value.sha256) ||
      typeof value.size!=='number' || !Number.isSafeInteger(value.size) || value.size<1 || value.size>maxBytes ||
      typeof value.mime!=='string' || !types.includes(value.mime)) throw new Error('Invalid workspace file');
  return {sha256:value.sha256,size:value.size,mime:value.mime};
}
async function stored<T>(result: StorageResult<T>): Promise<T> {
  const {data,error} = await result;
  if (error || data===null) throw new Error('Workspace storage unavailable');
  return data;
}

export function driveWorkspace(db: LifeDatabase, storage: DriveStorage, caller: OAuthCaller, signal: AbortSignal, uploadConfig?: WorkspaceUploadConfig) {
  const rpc = (name: string,task: string,args: JsonObject={}) =>
    driveRpc(db,name,{...driveCaller(caller,task),...args},signal);
  const bucket = () => storage.from(DRIVE_WORKSPACE_BUCKET);
  return {
    async offer(task: string,input: FileOffer) {
      await requireDriveMember(db,caller,task,signal);
      const info = fileInfo(input);
      const row = await rpc('drive_file_offer',task,{p_name:input.name,p_hash:info.sha256,p_size:info.size,p_mime:info.mime,p_purpose:input.purpose,p_file:input.file===undefined?null:driveRef(input.file)});
      if (!isObject(row)) throw new Error('Workspace offer refused');
      const file = driveRef(row.file), version = driveRef(row.version), expires = date(row.expires);
      if (input.file!==undefined && file!==input.file) throw new Error('Workspace offer refused');
      const path = pathFor(row.path,'staging');
      const target = await driveRpc(db,'drive_file_upload_target',{p_version:version},signal);
      if (!isObject(target) || target.path!==path) throw new Error('Workspace offer refused');
      const expiry = Math.min(Date.parse(expires),Date.parse(date(row.authorization_expires)),
        Date.parse(date(target.expires)),caller.expiresAt*1000);
      const config = uploadConfig ?? (typeof Deno==='undefined' ? undefined : {
        baseUrl:Deno.env.get('SUPABASE_URL') ?? '', secret:Deno.env.get('PUSH_SHARED_SECRET') ?? '',
      });
      if (!config) throw new Error('Workspace upload signer unavailable');
      const upload = await mintWorkspaceUpload(config,version,expiry);
      const latest = await driveRpc(db,'drive_file_upload_target',{p_version:version},signal);
      if (!isObject(latest) || latest.path!==path || Date.parse(date(latest.expires))<upload.deadline*1000 ||
          Date.now()>=upload.deadline*1000) throw new Error('Workspace offer refused');
      return {file,version,expires,upload_url:upload.url,expires_in:Math.floor((upload.deadline*1000-Date.now())/1000)};
    },
    async admit(task: string,version: string) {
      await requireDriveMember(db,caller,task,signal,['workspace']);
      const candidate = await rpc('drive_file_admission_candidate',task,{p_version:driveRef(version)});
      if (!isObject(candidate)) throw new Error('Workspace offer unavailable');
      const info = fileInfo(candidate);
      const staging = pathFor(candidate.staging_path,'staging'), admitted = pathFor(candidate.object_path,'admitted');
      const verify = async (bytes: Blob) => {
        if (bytes.size!==info.size || bytes.type!==info.mime) throw new Error('Workspace object does not match offer');
        const digest = new Uint8Array(await crypto.subtle.digest('SHA-256',await bytes.arrayBuffer()));
        const hash = Array.from(digest,b=>b.toString(16).padStart(2,'0')).join('');
        if (hash!==info.sha256) throw new Error('Workspace object does not match offer');
        return hash;
      };
      const recheck = async () => {
        await requireDriveMember(db,caller,task,signal,['workspace']);
        const current = await rpc('drive_file_admission_candidate',task,{p_version:version});
        if (!isObject(current) || current.staging_path!==staging || current.object_path!==admitted ||
            current.sha256!==info.sha256 || current.size!==info.size || current.mime!==info.mime) throw new Error('Workspace offer unavailable');
        return current;
      };
      let bytes: Blob;
      let existing = candidate.already_admitted===true;
      if (existing) {
        bytes = await stored(bucket().download(admitted));
      } else {
        // If staging is already gone, only a matching immutable object can recover the offer.
        try { bytes = await stored(bucket().download(staging)); }
        catch { bytes = await stored(bucket().download(admitted)); existing = true; }
      }
      let hash = await verify(bytes);
      const current = await recheck();
      if (!existing && current.already_admitted!==true) {
        // A previous upload may have succeeded before its database step failed.
        // Never upsert; an upload error is recoverable only after reading and hashing the actual object.
        try { await stored(bucket().upload(admitted,bytes,{upsert:false,contentType:info.mime})); }
        catch {
          bytes = await stored(bucket().download(admitted));
          hash = await verify(bytes);
        }
      } else if (!existing) {
        bytes = await stored(bucket().download(admitted));
        hash = await verify(bytes);
      }
      await recheck();
      if (await rpc('drive_file_admit',task,{p_version:version,p_hash:hash,p_size:bytes.size})!==true) throw new Error('Workspace admission refused');
      return {version,admitted:true as const};
    },
    async read(task: string,version: string) {
      await requireDriveMember(db,caller,task,signal);
      const args = {p_version:driveRef(version)};
      const row = await rpc('drive_file_read',task,args);
      if (!isObject(row)) {
        // An admitted version is listed only for a current read grant.
        const listed = await rpc('drive_file_list',task);
        if (Array.isArray(listed) && listed.some(item=>isObject(item) && item.ref===version && item.admitted!==undefined))
          throw new ReadHeld();
        throw new Error('Workspace read refused');
      }
      const path = pathFor(row.path,'admitted'), expiry = Date.parse(date(row.expires));
      const deadline = Math.min(expiry,caller.expiresAt*1000);
      const ttl = Math.min(60,Math.floor((deadline-Date.now())/1000)-1);
      if (ttl<1) throw new Error('Workspace read expired');
      const {signedUrl} = await stored(bucket().createSignedUrl(path,ttl));
      const latest = await rpc('drive_file_read',task,args);
      if (!isObject(latest) || latest.path!==path || latest.expires!==row.expires ||
          Date.now()+ttl*1000>deadline || typeof signedUrl!=='string') throw new Error('Workspace read refused');
      return {version,url:signedUrl,expires_in:ttl};
    },
    async list(task: string): Promise<FileVersion[]> {
      await requireDriveMember(db,caller,task,signal);
      const rows = await rpc('drive_file_list',task);
      if (!Array.isArray(rows)) throw new Error('Workspace list unavailable');
      return rows.map(row=>{
        if (!isObject(row) || row.kind!=='file_version' || row.task!==task ||
            typeof row.name!=='string' || typeof row.version!=='number' || !Number.isSafeInteger(row.version) ||
            typeof row.delete_attempts!=='number' || !Number.isSafeInteger(row.delete_attempts) ||
            typeof row.purpose!=='string' || !['source','derived','checkpoint','export'].includes(row.purpose)) throw new Error('Invalid workspace record');
        const expires = date(row.expires);
        return {kind:'file_version',ref:driveRef(row.ref),task:driveRef(task),file:driveRef(row.file),
          name:row.name,version:row.version,...fileInfo(row),purpose:row.purpose as DrivePurpose,
          staged:date(row.staged),expires,delete_attempts:row.delete_attempts,
          ...(row.admitted===undefined?{}:{admitted:date(row.admitted),admitted_by:driveRef(row.admitted_by)}),
          seconds_left:Math.max(0,Math.floor((Date.parse(expires)-Date.now())/1000))};
      });
    },
  };
}
