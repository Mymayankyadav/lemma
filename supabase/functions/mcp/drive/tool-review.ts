import {lifeCallerArgs,type LifeDatabase} from '../life-gateway.ts';
import type {LifeCallResult,OAuthCaller} from '../life-profile.ts';
import {isObject,type JsonObject} from '../life-schema.ts';
import {driveContext,denied,updatePhone} from './tool-context.ts';
import {driveCaller,driveRpc,DrivePhoneUnavailable} from './records.ts';
import {taskFiles} from './tool-workspace.ts';
import {driveSecurity} from './security-appointment.ts';
import {driveRef} from './refs.ts';

export async function driveReview(db:LifeDatabase,caller:OAuthCaller,_key:string,args:JsonObject,
  signal:AbortSignal):Promise<LifeCallResult> {
  try {
    const {task,member,base,service}=await driveContext(db,caller,'drive_review',args,signal,['security','workspace','reviewer']);
    if (member.role==='security') {
      const security=driveSecurity(service,caller,signal);
      if (args.op==='next') return {value:await security.next(task)};
      if (args.op!=='assess') return denied;
      const {ref,revision,assessment,fact}=args;
      return {value:await security.assess(task,{kind:'assess',ref,revision,assessment,...(fact!==undefined && {fact})})};
    }
    if (args.op!=='next' && args.op!=='decide') return denied;
    const decide=args.op==='decide';
    const item=await driveRpc(service,'drive_chat_file_check',{...base,p_ref:decide?args.ref:null,
      p_revision:decide?args.revision:null,p_digest:decide?args.digest:null,p_decision:decide?args.decision:null},signal);
    if (!decide && item===null) return {value:{status:'empty'}};
    const stage=member.role==='workspace'?'admission':'review';
    if (!isObject(item) || item.stage!==stage || typeof item.digest!=='string' || !/^[a-f0-9]{64}$/.test(item.digest) ||
        !Number.isSafeInteger(item.revision)) return denied;
    const ref=driveRef(item.ref);
    const {revision,digest}=item;
    if (!decide) return {value:{stage,ref,revision,digest,file:driveRef(item.file)}};
    if (item.decision!==args.decision || args.ref!==ref || args.revision!==revision || args.digest!==digest) return denied;
    if (stage==='admission' && item.decision==='accept') {
      await taskFiles(service,caller,signal).admit(task,ref);
    }
    return {value:{stage,ref,revision,decision:item.decision}};
  } catch (error) {
    signal.throwIfAborted();
    if (error instanceof DrivePhoneUnavailable && args.op==='assess' && args.assessment==='need_fact') return updatePhone;
    return error instanceof Error && error.message==='Assessment conflict'?
      {code:'refused',details:{reason:'conflict'}}:denied;
  }
}

// Called only after the normal participant check failed. The read-only
// function cannot accept a new assessment or return case content.
export async function completedAssessment(db:LifeDatabase,caller:OAuthCaller,key:string,args:JsonObject,
  signal:AbortSignal):Promise<LifeCallResult> {
  try {
    const {p_task}=driveCaller(caller,driveRef(args.task_ref));
    const {ref,revision,assessment,fact}=args;
    const receipt=await driveRpc(db,'drive_chat_assessment_receipt',{...lifeCallerArgs(caller),
      p_request_key:key,p_task,p_generation:args.generation,
      p_answer:{kind:'assess',ref,revision,assessment,...(fact!==undefined && {fact})}},signal);
    if (!isObject(receipt)) return denied;
    if (receipt.conflict===true) return {code:'refused',details:{reason:'conflict'}};
    return {value:{receipt_ref:driveRef(receipt.receipt_ref)}};
  } catch {
    signal.throwIfAborted();
    return denied;
  }
}
