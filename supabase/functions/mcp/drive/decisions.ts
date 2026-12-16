import schema from '../../../../contracts/v2/drive-decision.schema.json' with {type:'json'};
import type {LifeDatabase} from '../life-gateway.ts';
import type {OAuthCaller} from '../life-profile.ts';
import {isObject,matchesInput,type InputSchema,type JsonObject} from '../life-schema.ts';
import {driveCaller,driveRpc,requireDriveMember} from './records.ts';
import {driveRef} from './refs.ts';

export function validBinding(value: unknown): value is JsonObject {
  if (!isObject(value) || !matchesInput(schema.$defs.Binding as InputSchema,value) ||
      (('file_ref' in value) !== ('file_version' in value))) return false;
  try {
    const frame=String(value.frame);
    return new URL(String(value.site)).origin===value.site &&
      (frame==='top' || (frame.startsWith('https://') && new URL(frame).origin===frame));
  } catch {return false;}
}

/** No decision, signature, claim or receipt can be submitted by the MCP
 * adapter. The binding is compared to the current device snapshot in SQL. */
export function driveDecisions(db: LifeDatabase, caller: OAuthCaller, signal: AbortSignal) {
  return {
    async proposeUse(task: string, binding: JsonObject, replace?: string) {
      await requireDriveMember(db,caller,task,signal,['main','workspace']);
      if (!validBinding(binding) || !binding.file_ref) throw new Error('Invalid file target');
      const row=await driveRpc(db,'drive_task_request',{...driveCaller(caller,task),
        p_binding:binding,p_effect:'send',p_tier:'screen_lock',p_replace:replace===undefined ? null : driveRef(replace),
        p_expires:new Date(Date.now()+5*60_000).toISOString()},signal);
      if (!isObject(row) || typeof row.revision!=='number' || !Number.isSafeInteger(row.revision) || row.revision<1 ||
         typeof row.digest!=='string' || !/^[0-9a-f]{64}$/.test(row.digest)) throw new Error('Invalid request receipt');
      return {ref:driveRef(row.ref),revision:row.revision,digest:row.digest};
    },
  };
}
