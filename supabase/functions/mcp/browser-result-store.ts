import {decodeScreenshot,storeBrowserScreenshot,validScreenshotPayload} from './browser-screenshot.ts';
import {queuedApprovalFrame,checkedApprovalEvidence} from './browser-approval.ts';
import {isBrowserPaymentCompletion,isBrowserSafetyResult} from './browser-wire.ts';
import {verifyPhoneResult} from './life-device-result.ts';
import {lifeRpc,type LifeDatabase} from './life-gateway.ts';
import {isObject,uuid,type JsonObject} from './life-schema.ts';

type OwnerSession = {p_owner:string;p_auth_session:string};

async function approvalAuditForStorage(db: LifeDatabase, owner: string, command: unknown, wire: unknown, signal: AbortSignal) {
  if (!isBrowserSafetyResult(wire) || !wire.payload.audit || !isObject(command) || command.kind !== 'act' ||
      typeof command.correlation_id !== 'string' || !uuid.test(command.correlation_id) ||
      !isObject(command.args) || !Array.isArray(command.args.steps)) return null;
  const authorities = new Map<string,JsonObject>();
  const audit = [];
  for (const marker of wire.payload.audit) {
    if (marker.event !== 'approved_with_passkey') {
      audit.push(marker);
      continue;
    }
    const proof = marker.approval;
    if (!proof) return null;
    const frame = queuedApprovalFrame(proof,marker.origin,command,marker.step_index,wire.completed_at,marker.performed_at);
    if (!frame) return null;
    let authority = authorities.get(proof.enrollment_id);
    if (!authority) {
      authority = await lifeRpc(db,'life_browser_approval_authority',{
        p_owner:owner,p_request_key:command.correlation_id,p_enrollment:proof.enrollment_id,
      },signal);
      authorities.set(proof.enrollment_id,authority);
    }
    const approval = await checkedApprovalEvidence(proof,frame,authority);
    if (!approval) return null;
    audit.push({...marker,approval});
  }
  return audit;
}

/** Verify the received A5 bytes before redacting any B23 or B25 frame or storing the result. */
export async function storeSignedPhoneResult(db: LifeDatabase, caller: OwnerSession, exactJson: string, signature: string,
  signal: AbortSignal): Promise<204 | 400 | 409 | 503> {
  let wire: unknown;
  try {wire = JSON.parse(exactJson);} catch {return 400;}
  if (!isObject(wire) || typeof wire.command_id !== 'string' || !uuid.test(wire.command_id)) return 400;
  const args = {...caller,p_command:wire.command_id};
  const payment = isObject(wire.payload) && wire.payload.kind === 'payment_completion';
  if (payment && !isBrowserPaymentCompletion(wire)) return 400;
  const authorityRpc = payment ? 'life_browser_payment_authority' : 'life_phone_result_authority';
  try {
    const request = db.rpc(authorityRpc,args);
    const {data:authority,error} = await (request.abortSignal?.(signal) ?? request);
    if (error) return 503;
    if (!isObject(authority) || typeof authority.version !== 'number' || !Number.isSafeInteger(authority.version)) return 409;
    const verified = await verifyPhoneResult(caller.p_owner,authority,exactJson,signature);
    if (!verified) return 400;
    let payload = verified.payload;
    let storeRpc = payment ? 'life_browser_record_payment' : 'life_record_phone_result';
    if (wire.protocol_version === 3) storeRpc = 'life_record_browser_v3_result';
    if (payload.kind === 'screenshot') {
      if (!isObject(authority.command) || typeof authority.command.session_id !== 'string' ||
          !validScreenshotPayload(payload) || !decodeScreenshot(payload,wire.image_base64)) return 400;
      if (!('storage' in db) || !await storeBrowserScreenshot(db as LifeDatabase & Parameters<typeof storeBrowserScreenshot>[0],
        caller.p_owner,authority.command.session_id,wire.command_id,payload,wire.image_base64,signal,
        authority.tab_profiles===true && payload.page?.profile!=='personal')) return 503;
    }
    if (!payment && isBrowserSafetyResult(wire)) {
      if (wire.payload.audit) {
        const audit = await approvalAuditForStorage(db,caller.p_owner,authority.command,wire,signal);
        if (!audit) return 400;
        payload = {...payload,audit};
      }
      storeRpc = 'life_browser_record_safety_result';
    }
    const save = db.rpc(storeRpc,{
      ...args,p_key:verified.key,p_completed_at:verified.completedAt,p_outcome:verified.outcome,p_payload:payload,
      p_version:authority.version,p_result_sha256:verified.resultDigest,p_signature:verified.signature,
    });
    const saved = await (save.abortSignal?.(signal) ?? save);
    return saved.error ? 503 : saved.data === true ? 204 : 409;
  } catch {
    return 503;
  }
}
