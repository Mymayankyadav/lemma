import {isObject, matchesInput, uuid, type InputSchema, type JsonObject} from './life-schema.ts';

// OS-F11 Part K: the scheduled AI task's connector calls. One tool, one op per call, like Research.
// Lemma stores no mail bodies: the task reads the full message with its own Gmail connector.
const operations = ['start','next','annotate','watch','tag','propose','finish','decide'] as const;
export type AiIntakeOperation = typeof operations[number];
export const isAiIntakeOperation = (op: unknown): op is AiIntakeOperation =>
  operations.some(operation => operation === op);

const id: InputSchema = {type:'string',format:'uuid'};
const string = (maxLength: number): InputSchema => ({type:'string',minLength:1,maxLength,pattern:'\\S'});
const array = (items: InputSchema, maxItems: number, minItems = 0): InputSchema =>
  ({type:'array',items,maxItems,minItems});
const object = (properties: Record<string,InputSchema>, required = Object.keys(properties)): InputSchema =>
  ({type:'object',properties,required,additionalProperties:false});
const itemRef = {type:'string',pattern:'^(mail|capture|activity):[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}$'} as InputSchema;
// The schema language has no number type: scores are checked by number() below.
const score: InputSchema = {};

const dataSchemas: Record<AiIntakeOperation,InputSchema> = {
  start: object({client:{enum:['claude','chatgpt','other']},trigger:{enum:['schedule','manual']}}),
  next: object({limit:{type:'integer',minimum:1,maximum:50},
    kinds:{...array({enum:['mail','capture','activity']},3,1),uniqueItems:true}}),
  annotate: object({lease_id:id,item_ref:itemRef,
    tags:array(object({tag_id:id,confidence:score,rationale:string(140)},['tag_id','confidence']),50),
    summary:{type:'string',maxLength:200},state:{enum:['processed','needs_owner','skipped']}},
    ['lease_id','item_ref','tags','summary','state']),
  watch: object({watch_id:id,status:{type:'string',maxLength:200},linked_item_refs:array(itemRef,200),
    next_check_hint:{type:'string',format:'date-time'}},['watch_id','status','linked_item_refs']),
  tag: object({name:string(80),description:{type:'string',maxLength:1000},color:string(32),reason:string(600),
    confidence:score,idempotency_key:string(128)},['name','reason','confidence','idempotency_key']),
  propose: object({kind:string(80),family:{enum:['study','money','life']},payload:{type:'object'},origin_item_ref:itemRef,
    reason:{type:'string',maxLength:600},confidence:score,idempotency_key:string(128)},
    ['kind','payload','reason','confidence','idempotency_key']),
  finish: object({cursor:{type:'string',maxLength:2048},counts:object({seen:{type:'integer',minimum:0,maximum:999999999},
    tagged:{type:'integer',minimum:0,maximum:999999999},proposed:{type:'integer',minimum:0,maximum:999999999},
    auto_applied:{type:'integer',minimum:0,maximum:999999999}}),status:{enum:['completed','failed','cancelled']},
    error:{type:'string',maxLength:500}},['counts','status']),
  decide: object({request_id:{type:'string',pattern:'^(ai|life|money):[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}$'}}),
};

export const aiIntakeInstructions =
  'When AI intake is available, call ai_intake with op and data; send run_id from start on every other op. ' +
  'start(client,trigger) returns run_id, cursor, tags, watches and approval policies, or status paused: stop then. ' +
  'next(limit,kinds) leases items for 15 minutes; read the full mail with your own Gmail connector. ' +
  'annotate(lease_id,item_ref,tags[{tag_id,confidence,rationale?}],summary,state) never removes owner tags. ' +
  'watch(watch_id,status,linked_item_refs,next_check_hint?). tag(name,description?,color?,reason,confidence,idempotency_key) suggests a tag. ' +
  'propose(kind,payload,reason,confidence,idempotency_key,origin_item_ref?) kinds: task, tag, watch, spending, clarify, categorise (Money review/propose grant; payload items [{entryNo,categoryKey}]). ' +
  'Spending is bookkeeping only: send amount_minor,value_on,merchant,account_id and evidence {kind receipt|bank_message,fields}. ' +
  'Never propose sending, replying, paying, moving money, deleting, sharing or access: they are refused. ' +
  'A request the rules apply is approved with a rule and can be undone for 7 days; the rest wait for the owner. ' +
  'decide(request_id) approves only your own pending request, only when the owner asked you to. finish(counts,status,cursor?,error?).';

export const aiIntakeTool = {
  // Discovery is nearly full: the operations and data fields are in the connector instructions and
  // admission (validAiIntakeInput) enforces every one.
  description: 'AI intake',
  inputSchema: {type:'object',properties:{op:{type:'string'},run_id:{type:'string'},data:{type:'object'}}} as InputSchema,
};

const unit = (value: unknown) => typeof value === 'number' && Number.isFinite(value) && value >= 0 && value <= 1;

/** The connector tool's whole contract; the database checks the same limits again. */
export function validAiIntakeInput(args: JsonObject): boolean {
  if (!matchesInput(aiIntakeTool.inputSchema,args) || !isAiIntakeOperation(args.op) ||
    Object.keys(args).some(key => key !== 'op' && key !== 'run_id' && key !== 'data')) return false;
  if (args.op === 'start' ? args.run_id !== undefined : typeof args.run_id !== 'string' || !uuid.test(args.run_id)) return false;
  const data = args.data ?? {};
  if (!isObject(data) || !matchesInput(dataSchemas[args.op],data)) return false;
  if ((args.op === 'tag' || args.op === 'propose') && !unit(data.confidence)) return false;
  if (args.op === 'annotate' && Array.isArray(data.tags)) {
    const ids = new Set<unknown>();
    for (const tag of data.tags) {
      if (!isObject(tag) || !unit(tag.confidence) || ids.has(tag.tag_id)) return false;
      ids.add(tag.tag_id);
    }
  }
  return true;
}
