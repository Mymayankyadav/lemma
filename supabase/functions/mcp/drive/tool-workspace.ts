import type {LifeDatabase} from '../life-gateway.ts';
import type {LifeCallResult,OAuthCaller} from '../life-profile.ts';
import {isObject,type JsonObject} from '../life-schema.ts';
import {driveContext,denied,updatePhone} from './tool-context.ts';
import {driveRpc,DrivePhoneUnavailable,type DrivePurpose} from './records.ts';
import {driveWorkspace as workspaceService,ReadHeld,readHeldReason,type DriveStorage} from './workspace.ts';
import {driveDecisions} from './decisions.ts';
import {driveRef} from './refs.ts';

export function taskFiles(db:LifeDatabase,caller:OAuthCaller,signal:AbortSignal) {
  if (!('storage' in db) || !isObject(db.storage) || typeof db.storage.from!=='function') {
    throw new Error('Workspace storage unavailable');
  }
  return workspaceService(db,db.storage as unknown as DriveStorage,caller,signal);
}

export async function driveWorkspace(db:LifeDatabase,caller:OAuthCaller,_key:string,args:JsonObject,
  signal:AbortSignal):Promise<LifeCallResult> {
  try {
    const {member,task,base,context,service}=await driveContext(db,caller,'drive_workspace',args,signal,
      ['main','reviewer','workspace','worker']);
    if (args.op==='propose_use') {
      if (member.role!=='main' && member.role!=='workspace') return denied;
      if (context.phone!==true) return updatePhone;
      // Frame and field are candidates only. The phone must classify
      // this exact proposal before any review, approval or claim.
      const frame=args.frame??'top';
      const binding=await driveRpc(service,'drive_chat_use_binding',{...base,p_version:args.version,
        p_tab:args.tab_ref,p_field:args.field,p_frame:frame},signal);
      if (!isObject(binding) || binding.generation!==args.generation || binding.tab_ref!==args.tab_ref ||
          binding.field!==args.field || binding.frame!==frame) return denied;
      const request=await driveDecisions(service,caller,signal).proposeUse(task,binding,
        args.replace===undefined?undefined:driveRef(args.replace));
      return {value:request};
    }
    const files=taskFiles(service,caller,signal);
    if (args.op==='read') return {value:await files.read(task,driveRef(args.version))};
    if (args.op==='versions') return {value:{versions:await files.list(task),untrusted:true}};
    if (args.op==='offer') return {value:await files.offer(task,{
      name:String(args.name),sha256:String(args.sha256),size:Number(args.size),mime:String(args.mime),
      purpose:args.purpose as DrivePurpose,...(args.file!==undefined && {file:driveRef(args.file)}),
    })};
    return denied;
  } catch (error) {
    signal.throwIfAborted();
    if (error instanceof DrivePhoneUnavailable && args.op==='propose_use') return updatePhone;
    if (error instanceof ReadHeld) return {code:'refused',details:{reason:readHeldReason}};
    return denied;
  }
}
