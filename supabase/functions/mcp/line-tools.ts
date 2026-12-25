import {exchangeLine,lineSessionTool} from './line-session.ts';
import type {InputSchema, JsonObject} from './life-schema.ts';
import type {LifeCallResult, OAuthCaller} from './life-profile.ts';
import {lifeCallerArgs, lifeRpc, type LifeDatabase} from './life-gateway.ts';
import {driveCaller, driveRpc, requireDriveMember} from './drive/records.ts';
import {driveRef} from './drive/refs.ts';

const ref: InputSchema = {type:'string',pattern:'^[A-Za-z0-9_-]{8,96}$'};
export const lineTools = {
  line:lineSessionTool,
  private_answer: {
    description: 'Answer only your claimed Private turn. Use its code and original since cursor from browser_read. One reply. Never request secrets.',
    inputSchema: {type:'object',additionalProperties:false,required:['code','since','text'],
      properties:{code:{type:'string',pattern:'^[IO01][A-HJ-NP-Z2-9]{2}-[A-HJ-NP-Z2-9]{3}(?![\\s\\S])'},
        since:{type:'string',format:'date-time',maxLength:32},
        text:{type:'string',minLength:1,maxLength:4000,pattern:'\\S'}}},
  },
  point: {
    description: 'Point to a Lemma destination. Only the owner can open it.',
    inputSchema: {type:'object',additionalProperties:false,required:['button'],
      properties:{button:{type:'string',enum:['today','tutor','life','web']}}},
  },
  drive_add_source_line: {
    description: 'Offer one line for the task list. Cite an admitted file version you may read and its page.',
    inputSchema: {type:'object',additionalProperties:false,
      required:['task_ref','generation','version','page','line'],
      properties:{task_ref:ref,generation:{type:'integer',minimum:0,maximum:2147483647},
        version:ref,page:{type:'integer',minimum:1,maximum:2147483647},
        line:{type:'string',minLength:1,maxLength:1000,pattern:'^(?=.*\\S)[^\\p{Cc}]+(?![\\s\\S])'}}},
  },
} satisfies Record<string,{description:string;inputSchema:InputSchema}>;
export type LineTool = keyof typeof lineTools;
export const isLineTool = (name: string): name is LineTool => Object.hasOwn(lineTools,name);

export async function callLine(db: LifeDatabase, caller: OAuthCaller, key: string, tool: LineTool,
  args: JsonObject, signal: AbortSignal): Promise<LifeCallResult> {
  if (tool === 'private_answer') {
    // This is a claimed code only. There is no call, personal post, wake,
    // durable transcript or retry if that page is no longer available.
    const result = await lifeRpc(db,'private_companion_answer',{...lifeCallerArgs(caller),p_request_key:key,
      p_code:args.code,p_since:args.since,p_text:args.text},signal);
    return result.answered===true && Object.keys(result).length===1 ? {value:{answered:true}} : {code:'refused'};
  }
  if (tool === 'line') return exchangeLine(db,caller,key,args,signal);
  if (tool === 'point') {
    const result = await lifeRpc(db,'life_line_point',{...lifeCallerArgs(caller),p_request_key:key,p_button:args.button},signal);
    return result.ok === true ? {value:{pointed:true}} : {code:'denied'};
  }
  // A cited line is a workspace offer. It uses that admission and receipt,
  // and a narrower role and exact source check in the append transaction.
  let outcome: LifeCallResult = {code:'denied'};
  try {
    const task = driveRef(args.task_ref);
    const member = await requireDriveMember(db,caller,task,signal,['main','workspace']);
    const position = await driveRpc(db,'drive_add_source_line',{...driveCaller(caller,task),p_epoch:member.epoch,
      p_generation:args.generation,p_request_key:key,p_version:args.version,p_page:args.page,p_line:args.line},signal);
    if (typeof position === 'number' && Number.isSafeInteger(position) && position > 0) outcome = {value:{position}};
  } catch { signal.throwIfAborted(); }
  const finished = await driveRpc(db,'drive_chat_finish',{p_owner:caller.owner,p_oauth_client:caller.client,
    p_request_key:key,p_outcome:'value' in outcome?'done':'denied'},signal);
  return finished === true ? outcome : {code:'denied'};
}
