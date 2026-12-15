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
  const context=await driveRpc(db,'drive_chat_context',{...base,p_tab:args.tab_ref??null},signal);
  if (!isObject(context) || context.ref!==member.ref || context.role!==member.role ||
      context.generation!==args.generation || context.epoch!==member.epoch) throw new Error('Stale participant');
  return {task,member,base,context};
}
