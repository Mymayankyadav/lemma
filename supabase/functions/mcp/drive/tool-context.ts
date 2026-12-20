import type {LifeDatabase} from '../life-gateway.ts';
import type {LifeCallResult,OAuthCaller} from '../life-profile.ts';
import {isObject,type JsonObject} from '../life-schema.ts';
import {unsupportedStepMessage} from '../browser-v3.ts';
import {driveCaller,driveRpc,requireDriveMember,type DriveRole} from './records.ts';
import {driveRef} from './refs.ts';
import {validDriveInput,type DriveTool} from './inputs.ts';

export const denied: LifeCallResult = {code:'denied'};
export const updatePhone: LifeCallResult = {code:'refused',details:{update_hint:unsupportedStepMessage}};

// Resolve the participant using the verified OAuth client. The database then
// locks the same task and checks both the caller's epoch and its generation.
export async function driveContext(db: LifeDatabase,caller: OAuthCaller,tool: DriveTool,args:JsonObject,
  signal:AbortSignal,roles?:readonly DriveRole[]) {
  const task=driveRef(args.task_ref);
  const member=await requireDriveMember(db,caller,task,signal,roles);
  if (!validDriveInput(tool,args)) throw new Error('Invalid operation');
  const base={...driveCaller(caller,task),p_generation:args.generation,p_epoch:member.epoch};
  // Only thread operations need a profile. Workspace proposals bind the
  // candidate tab in drive_chat_use_binding under their own role and grant.
  const eventTab=tool==='drive_task' && (args.op==='say'||args.op==='ask_owner'||args.op==='report');
  const context=await driveRpc(db,'drive_chat_context',{...base,p_tab:eventTab?args.tab_ref??null:null},signal);
  if (!isObject(context) || context.ref!==member.ref || context.role!==member.role ||
      context.generation!==args.generation || context.epoch!==member.epoch) throw new Error('Stale participant');
  // Preserve each service's validation and Storage sequencing, including its
  // release checks. No downstream service RPC can use a freshly advanced
  // generation or a replacement participant after this context was read.
  const service: LifeDatabase = {
    ...('storage' in db && {storage:db.storage}),
    rpc(operation,input) {
      const {p_owner,p_client,p_task,p_epoch:_epoch,p_generation:_generation,...params}=input;
      if (operation!=='drive_file_upload_target' &&
          (p_owner!==caller.owner || p_client!==caller.client || p_task!==task)) throw new Error('Wrong participant');
      return db.rpc('drive_chat_perform',{...base,p_participant:member.ref,p_role:member.role,
        p_operation:operation,p_args:params});
    },
  };
  return {task,member,base,context,service};
}
