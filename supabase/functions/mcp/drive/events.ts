import schema from '../../../../contracts/v2/drive-event.schema.json' with {type:'json'};
import {phoneBrowserArgs,validBrowserViewStep} from '../browser-wire.ts';
import {validOwnerMessage} from '../browser-cobrowse-wire.ts';
import type {LifeDatabase} from '../life-gateway.ts';
import type {OAuthCaller} from '../life-profile.ts';
import {isObject, matchesInput, type InputSchema, type JsonObject} from '../life-schema.ts';
import {driveCaller, driveRpc, requireDriveMember} from './records.ts';
import {driveRef} from './refs.ts';

// Obtained by the device relay, never from a tool's arguments. SQL checks
// this against the live tab under the same lock as the event insertion.
export type DriveEventTab = {tab_ref:string; profile:'private'|'personal'; generation:number};
type Notify = (notice: {kind:string}) => Promise<void>;
const participantRoles = ['main','reviewer','workspace','worker'] as const;

export function eventBody(input: JsonObject) {
  let body = input;
  if (input.kind === 'report') {
    if (typeof input.source !== 'string' || input.source.length > 4096 || Object.hasOwn(input,'trust')) {
      throw new Error('Invalid report');
    }
    const url = new URL(input.source);
    body = {...input,source:url.protocol+'//'+url.hostname+url.pathname,trust:'reported_by_chat'};
    if (!matchesInput({type:'string',format:'date'},input.observed)) throw new Error('Invalid observation date');
  }
  if (input.kind === 'question' && !Object.hasOwn(input,'id')) body = {...input,id:crypto.randomUUID()};
  if (!matchesInput(schema as unknown as InputSchema,body)) throw new Error('Invalid Drive event');
  if (body.kind === 'question' && Array.isArray(body.choices)) {
    const labels = body.choices.map(c=>c.label);
    if ((!body.allow_text && !labels.length) || new Set(labels).size !== labels.length ||
      new Set(body.choices.map(c=>c.id)).size !== labels.length) throw new Error('Invalid choices');
  }
  return body;
}

// Keep the Companion carrier separate from the author. A worker's question
// is never attributed to Main. Private questions never enter a logged queue.
export function ownerQuestion(event: JsonObject) {
  if (!isObject(event.body) || event.body.kind !== 'question') throw new Error('Expected a question');
  const body = eventBody(event.body);
  const args = phoneBrowserArgs('act',{steps:[{...body,kind:'ask_owner',
    ...(event.tab_ref !== undefined && event.tab_ref !== null ? {tab_ref:event.tab_ref} : {})}]});
  if (!Array.isArray(args?.steps) || args.steps.length !== 1 || !isObject(args.steps[0]) ||
      args.steps[0].kind !== 'ask_owner') throw new Error('Invalid Companion question');
  return {from:driveRef(event.from),step:args.steps[0]};
}

export function ownerAnswer(text: unknown, answer_to: unknown) {
  const message = {text,answer_to,capture_ids:[]};
  if (!validOwnerMessage(message)) throw new Error('Invalid Companion answer');
  return eventBody({kind:'answer',text:message.text,answer_to:message.answer_to});
}

// The signed phone consumes the registered Companion envelope. The task
// body is a projection checked against the stored step. Never route
// the step through a different participant's browser attachment.
export function phoneEvents(rows:unknown, task:unknown) {
  if (!Array.isArray(rows) || typeof task !== 'string') throw new Error('Invalid phone thread');
  return rows.map(row=>{
    if (!isObject(row) || row.task!==task) throw new Error('Invalid task delivery');
    if (row.kind!=='question' && row.kind!=='answer') return row;
    checkedEvent(row,task);
    const carrier=row.carrier;
    if (!isObject(carrier) || !isObject(carrier.payload) || !isObject(row.body) ||
        Object.keys(carrier).length!==2) throw new Error('Invalid Companion delivery');
    const payload=carrier.payload;
    if (row.kind==='question') {
      const {step,from}=ownerQuestion(row);
      // The Part M schema closes all objects. Compare in wire-key order so
      // database object ordering cannot affect the identity of a choice.
      const keys=['kind','id','question','choices','label','allow_text','expires_in','tab_ref'];
      if (carrier.kind!=='waiting_for_owner' || !Array.isArray(row.to) ||
          row.to.length!==1 || row.to[0]!=='owner' || !validBrowserViewStep(payload) ||
          JSON.stringify(step,keys)!==JSON.stringify(payload,keys)) {
        throw new Error('Question delivery changed');
      }
      return {...row,from,carrier:{kind:'waiting_for_owner',payload}};
    }
    if (carrier.kind!=='owner_message' || row.from!=='owner' || !validOwnerMessage(payload) ||
        payload.capture_ids.length || payload.tabs!==undefined || !payload.answer_to ||
        payload.answer_to!==row.body.answer_to || payload.text!==row.body.text) throw new Error('Answer delivery changed');
    return {...row,body:ownerAnswer(payload.text,payload.answer_to)};
  });
}

function checkedEvent(row: unknown, task: string) {
  if (!isObject(row) || row.task !== task || !Number.isSafeInteger(row.sequence) ||
      !isObject(row.body) || row.kind !== row.body.kind || typeof row.kind !== 'string' ||
      !matchesInput(schema as unknown as InputSchema,row.body) || row.transient !== (row.profile === 'private')) {
    throw new Error('Invalid event receipt');
  }
  return row;
}

export function driveEvents(db: LifeDatabase, caller: OAuthCaller, signal: AbortSignal, notify?: Notify) {
  return {
    async read(task: string, after = 0) {
      await requireDriveMember(db,caller,task,signal,participantRoles);
      if (!Number.isSafeInteger(after) || after < 0) throw new Error('Invalid cursor');
      const rows = await driveRpc(db,'drive_task_events_read',{...driveCaller(caller,task),p_after:after},signal);
      if (!Array.isArray(rows)) throw new Error('Invalid thread');
      return rows.map(row=>checkedEvent(row,task));
    },
    async post(task: string, input: JsonObject, mentions: readonly string[] = [], tab?: DriveEventTab) {
      const member = await requireDriveMember(db,caller,task,signal,participantRoles);
      if (!['message','question','report',...(member.role === 'main' ? ['handover'] : [])].includes(String(input.kind)) ||
          mentions.length > 32 || !mentions.every(m=>typeof m === 'string' && m.length>0 && m.length<=96)) {
        throw new Error('Drive post refused');
      }
      const body = eventBody(input);
      // Send the actual single-step Part M wire to the task's Owner channel.
      // The transaction binds the worker from live membership, registers and
      // delivers this UUID, and keeps Private payloads in the unlogged store.
      const wire=body.kind==='question'
        ? ownerQuestion({from:member.ref,body,tab_ref:tab?.tab_ref}).step : body;
      // SQL resolves mentions to one active participant under the task lock.
      const row = checkedEvent(await driveRpc(db,'drive_task_event_post',{...driveCaller(caller,task),
        p_body:wire,p_mentions:mentions,p_tab:tab?.tab_ref ?? null,p_profile:tab?.profile ?? null,
        p_generation:tab?.generation ?? null},signal),task);
      if (row.from !== member.ref || !Array.isArray(row.to) || row.profile !== (tab?.profile ?? null) ||
          (body.kind==='question' && (!isObject(row.body) || row.kind!=='question' ||
            row.body.id!==wire.id || row.to.length!==1 || row.to[0]!=='owner'))) {
        throw new Error('Invalid event scope');
      }
      // Delivery is advisory. A transport outage must not cause a second post.
      await notify?.({kind:String(row.kind)}).catch(()=>undefined);
      return row;
    },
  };
}
