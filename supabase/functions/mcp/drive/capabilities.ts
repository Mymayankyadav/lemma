import schema from '../../../../contracts/v3/device-capabilities.schema.json' with {type:'json'};
import {verifyEnrolledP256} from '../../../../src/features/security/rules/signature.ts';
import type {LifeDatabase} from '../life-gateway.ts';
import {deviceStatementFrame,hasUniqueJsonMembers} from '../life-device-signature.ts';
import {isObject,matchesInput,uuid,type InputSchema} from '../life-schema.ts';
import {driveRpc} from './records.ts';

// Reporting support never enables a feature or grants a device permission.
// The reply separately reflects the owner's current flag, including false.
export async function applyCapabilities(db:LifeDatabase,caller:{p_owner:string;p_auth_session:string},
  json:string,signature:string,signal:AbortSignal) {
  if (!uuid.test(caller.p_owner) || !uuid.test(caller.p_auth_session) || json.length>1024 || !json.isWellFormed()) return null;
  let report:unknown;
  try {report=JSON.parse(json);} catch {return null;}
  if (!hasUniqueJsonMembers(json,true) || !isObject(report) || !matchesInput(schema as InputSchema,report) ||
      typeof report.device_id!=='string' || typeof report.request_id!=='string' ||
      typeof report.reported_at!=='string' || Math.abs(Date.parse(report.reported_at)-Date.now())>300_000) return null;
  const args={...caller,p_device:report.device_id};
  const authority=await driveRpc(db,'drive_capability_authority',args,signal);
  if (!isObject(authority) || typeof authority.publicKey!=='string' || typeof authority.keyId!=='string' ||
      typeof authority.enrollment!=='string' || !uuid.test(authority.enrollment)) return null;
  const digest=new Uint8Array(await crypto.subtle.digest('SHA-256',new TextEncoder().encode(json)));
  const frame=deviceStatementFrame('lemma.device-capabilities.v1\0',caller.p_owner,report.device_id,report.request_id,null,digest);
  if (!await verifyEnrolledP256(authority.publicKey,authority.keyId,signature,frame)) return null;
  const result=await driveRpc(db,'drive_report_capabilities',{...args,p_key:authority.enrollment,
    p_reported_at:report.reported_at,p_request:report.request_id,p_capabilities:report.capabilities},signal);
  return typeof result==='boolean'?{driveTasks:result}:null;
}
