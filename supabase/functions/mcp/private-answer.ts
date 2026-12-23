import {validCobrowseTimestamp} from './browser-cobrowse-wire.ts';
import {lifeRpc,type LifeDatabase} from './life-gateway.ts';
import {isObject,type JsonObject} from './life-schema.ts';

type AnswerPoll = {
  kind:'private_answer';id:string;tabRef:string;sentAt:string;deviceId:string;
  sessionId:string;generation:number;attachmentVersion:null;
};
export type AnswerReceipt = {status:200;privateAnswer:{waiting:true}|{answer:string}}|{status:409};
const id = /^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}(?![\s\S])/u;
const tab = /^[a-zA-Z0-9][a-zA-Z0-9_-]{0,63}(?![\s\S])/u;

/** A separate, closed signed request. The sender cannot substitute a code,
 * browser attachment, ordinary event or another page for this question. */
export function answerPoll(wire:unknown):AnswerPoll|null {
  if (!isObject(wire) || wire.kind!=='private_answer' || wire.private!==true || wire.sent!==true ||
    wire.protocol_version!==2 || Object.keys(wire).length!==10 ||
    typeof wire.id!=='string' || !id.test(wire.id) ||
    typeof wire.device_id!=='string' || !id.test(wire.device_id) ||
    typeof wire.session_id!=='string' || !id.test(wire.session_id) ||
    typeof wire.tab_ref!=='string' || !tab.test(wire.tab_ref) ||
    typeof wire.generation!=='number' || !Number.isSafeInteger(wire.generation) || wire.generation<0 ||
    !validCobrowseTimestamp(wire.sent_at)) return null;
  return {kind:'private_answer',id:wire.id,tabRef:wire.tab_ref,sentAt:wire.sent_at,
    deviceId:wire.device_id,sessionId:wire.session_id,generation:wire.generation,attachmentVersion:null};
}

/** Called after the same enrolled-device signature check as the question.
 * Never forward malformed receipts, error details, timestamps or identifiers. */
export async function takePrivateAnswer(db:LifeDatabase,signed:JsonObject,poll:AnswerPoll,
  signal:AbortSignal):Promise<AnswerReceipt> {
  try {
    const data=await lifeRpc(db,'private_companion_take_answer',{
      ...signed,p_tab_ref:poll.tabRef,p_id:poll.id,p_sent_at:poll.sentAt,
    },signal);
    if (Object.keys(data).length===1) {
      if (data.waiting===true) return {status:200,privateAnswer:{waiting:true}};
      if (typeof data.answer==='string' && data.answer.trim() && data.answer.isWellFormed() &&
        Array.from(data.answer).length<=4000) return {status:200,privateAnswer:{answer:data.answer}};
    }
  } catch { /* No fallback to a Personal transcript. */ }
  return {status:409};
}
