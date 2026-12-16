import {lifeCallerArgs,type LifeDatabase} from '../life-gateway.ts';
import type {LifeAdmission,LifeAuditOperation,LifeCallResult,LifeTerminalDenial,OAuthCaller} from '../life-profile.ts';
import {isObject,type JsonObject} from '../life-schema.ts';
import {driveCaller,driveRpc,DrivePhoneUnavailable} from './records.ts';
import {driveRef,isDriveRef} from './refs.ts';
import {driveEvents,type DriveEventTab} from './events.ts';
import {driveSecurity} from './security-appointment.ts';
import {canRequestSecurity} from './security-route.ts';
import {validDriveInput,type DriveTool} from './inputs.ts';
import {driveContext,denied,updatePhone} from './tool-context.ts';
import {driveWorkspace} from './tool-workspace.ts';
import {completedAssessment,driveReview} from './tool-review.ts';

export async function admitDrive(db:LifeDatabase,caller:OAuthCaller,key:string,op:LifeAuditOperation,valid:boolean,
  signal:AbortSignal):Promise<LifeAdmission> {
  const result=await driveRpc(db,'drive_chat_admit',{...lifeCallerArgs(caller),p_request_key:key,p_tool:op.tool,
    p_operation:op.operation,p_valid:valid},signal);
  if (result==='allowed' || result==='invalid_arguments' || result==='denied' || result==='rate_limited') return result;
  throw new Error('Invalid admission');
}
export async function recordDriveDenial(db:LifeDatabase,caller:OAuthCaller,key:string,outcome:LifeTerminalDenial,signal:AbortSignal) {
  return await driveRpc(db,'drive_chat_finish',{p_owner:caller.owner,p_oauth_client:caller.client,p_request_key:key,p_outcome:outcome},signal)===true;
}
export async function callDrive(db:LifeDatabase,caller:OAuthCaller,key:string,tool:DriveTool,args:JsonObject,
  signal:AbortSignal):Promise<LifeCallResult> {
  const handler=tool==='drive_task'?driveTask:tool==='drive_workspace'?driveWorkspace:driveReview;
  let result=await handler(db,caller,key,args,signal);
  // A successful terminal assessment closes the one-case membership before
  // the response travels back to the caller. Recover only its opaque receipt.
  if (tool==='drive_review' && args.op==='assess' && 'code' in result && result.code==='denied' && validDriveInput(tool,args))
    result=await completedAssessment(db,caller,key,args,signal);
  const outcome='value' in result?'done':result.code;
  if (await driveRpc(db,'drive_chat_finish',{p_owner:caller.owner,p_oauth_client:caller.client,
    p_request_key:key,p_outcome:outcome},signal)!==true) return denied;
  return result;
}

export async function driveTask(db:LifeDatabase,caller:OAuthCaller,key:string,args:JsonObject,
  signal:AbortSignal):Promise<LifeCallResult> {
  try {
    // These three operations bootstrap a principal. An invitation permits a
    // reservation only. No participant, grant or task view is returned.
    if (args.op==='create' || args.op==='join' || args.op==='join_security') {
      if (!validDriveInput('drive_task',args)) return denied;
      if (args.op==='create') {
        const row=await driveRpc(db,'drive_chat_create',{...lifeCallerArgs(caller),p_request_key:key,
          p_title:args.title??null,p_goal:args.goal,p_brief:args.public_brief},signal);
        if (!isObject(row) || row.generation!==0 || row.role!=='main') return denied;
        return {value:{task_ref:driveRef(row.task_ref),generation:0,role:'main'}};
      }
      const task=driveRef(args.task_ref);
      if (args.op==='join_security') {
        const reservation=await driveSecurity(db,caller,signal).join(task,{kind:'join_security',ref:args.ref});
        if (reservation.state!=='reserved' || !isDriveRef(reservation.ref)) return denied;
      } else if (await driveRpc(db,'drive_chat_join',{...driveCaller(caller,task),p_token:args.invitation,
        p_name:args.display_name},signal)!==true) return denied;
      return {value:{status:'pending'}};
    }
    const {task,member,context,base,service}=await driveContext(db,caller,'drive_task',args,signal,['main','worker','workspace','reviewer']);
    const {op,task_ref:_task,generation:_generation,mentions,tab_ref,...fields}=args;
    if (op==='status') return {value:{task_ref:task,participant:member.ref,role:member.role,generation:context.generation,
      state:context.state,public_brief:context.public_brief,...(member.role==='main' && {goal:context.goal}),untrusted:true}};
    if (op==='events') return {value:{events:await driveEvents(service,caller,signal).read(task,Number(args.after??0)),untrusted:true}};
    if (op==='request_worker') {
      if (member.role!=='main') return denied;
      if (context.phone!==true) return updatePhone;
      const accepted=await driveRpc(service,'drive_chat_request_worker',{...base,p_role:args.role,p_inputs:args.inputs,p_output:args.output},signal);
      return accepted===true?{value:{status:'pending'}}:denied;
    }
    if (op==='request_security') {
      if (!canRequestSecurity(member.role,args.trigger)) return denied;
      if (context.phone!==true) return updatePhone;
      const result=await driveSecurity(service,caller,signal).request(task,{kind:'request_security',...fields});
      return isObject(result)?{value:result}:denied;
    }
    if (op!=='say' && op!=='ask_owner' && op!=='report') return denied;
    if (op==='ask_owner' && context.phone!==true) return updatePhone;
    let tab:DriveEventTab|undefined;
    if (tab_ref!==undefined) {
      if (typeof tab_ref!=='string' || !isObject(context.tab) || context.tab.ref!==tab_ref ||
          context.tab.profile!=='private' && context.tab.profile!=='personal') return denied;
      tab={tab_ref,profile:context.tab.profile,generation:Number(context.generation)};
    }
    const event=await driveEvents(service,caller,signal).post(task,{kind:op==='say'?'message':op==='ask_owner'?'question':'report',
      ...fields},Array.isArray(mentions)?mentions:[],tab);
    return {value:{event,untrusted:true}};
  } catch (error) {
    signal.throwIfAborted();
    if (error instanceof DrivePhoneUnavailable &&
        (args.op==='request_worker' || args.op==='request_security' || args.op==='ask_owner')) return updatePhone;
    return denied;
  }
}
