import {validScreenshotPayload} from './browser-screenshot.ts';
import batch from '../../../contracts/v3/browser-step.schema.json' with {type:'json'};
import snapshot from '../../../contracts/v3/browser-snapshot.schema.json' with {type:'json'};
import common from '../../../contracts/v1/common.schema.json' with {type:'json'};
import {browserContractSchemas} from './browser-contract-schema.ts';
import {isObject,matchesInput,type InputSchema,type JsonObject} from './life-schema.ts';

const inline = browserContractSchemas([batch,snapshot,common]);
const stepSchema = inline(batch.$defs.Step as unknown as InputSchema,batch.$id);
const snapshotSchema = inline(snapshot as unknown as InputSchema,snapshot.$id);
const object = (properties: Record<string,InputSchema>, required = Object.keys(properties)): InputSchema =>
  ({type:'object',properties,required,additionalProperties:false});
const integer = (minimum: number,maximum: number): InputSchema => ({type:'integer',minimum,maximum});
const string = (minLength: number,maxLength: number,pattern?: string): InputSchema =>
  ({type:'string',minLength,maxLength,...(pattern && {pattern})});
const ref = string(1,64,'^[A-Za-z0-9][A-Za-z0-9_-]{0,63}(?![\\s\\S])');
const target = string(2,6,'^e[0-9]{1,5}(?![\\s\\S])');
const url = string(1,2048,'^https?://[^\\s/]+(?:[^\\s]*)(?![\\s\\S])');
const tab = string(2,2,'^t[1-5](?![\\s\\S])');
const screenshotRef = string(2,11,'^s[1-9][0-9]{0,9}(?![\\s\\S])');
export const browserV3TextInput = string(1,300,'^[^\\u0000-\\u001f\\u007f-\\u009f]+(?![\\s\\S])');
const key: InputSchema = {type:'string',enum:['Enter','Escape','Tab','Shift+Tab','Backspace','Delete',
  'ArrowUp','ArrowDown','ArrowLeft','ArrowRight','Home','End','PageUp','PageDown','Space']};
const coordinate = integer(0,4096);
const point = object({x:coordinate,y:coordinate});
const delta = integer(-4096,4096);

export const browserV3ReadFields = {scope:{enum:['viewport','page']},from:integer(0,2147483647)} satisfies Record<string,InputSchema>;
export const browserV3Marks: InputSchema = {type:'boolean'};

export const browserV3StepInputs: InputSchema[] = [
  object({check:target,checked:{type:'boolean'}}),
  object({go:url}),object({back:{const:true}}),object({forward:{const:true}}),object({reload:{const:true}}),
  object({tab_open:url}),object({tab_switch:tab}),object({tab_close:tab}),
  object({key,repeat:integer(1,10)},['key']),object({type_focused:browserV3TextInput}),object({wait:integer(100,5000)}),
  object({tap:object({screenshot:screenshotRef,x:coordinate,y:coordinate,count:integer(1,2)})}),
  object({drag:object({screenshot:screenshotRef,from:point,to:point})}),
  object({scroll_at:{...object({screenshot:screenshotRef,x:coordinate,y:coordinate,dx:delta,dy:delta}),
    not:{type:'object',properties:{dx:{const:0},dy:{const:0}},required:['dx','dy']}}}),
];

const families = {
  click:'click',navigate:'navigate',fill_text:'fill_text',select:'select',scroll:'scroll',secure_fill:'secure_fill',
  check:'click',go:'navigate',back:'navigate',forward:'navigate',reload:'navigate',tab_open:'navigate',
  tab_switch:'navigate',tab_close:'navigate',key:'fill_text',type_focused:'fill_text',wait:'scroll',
  tap:'click',drag:'click',scroll_at:'scroll',
} as const;
type DeviceKind = keyof typeof families;
export function receiptFamily(kind: string): typeof families[DeviceKind] {
  if (!Object.hasOwn(families,kind)) throw new Error('Unknown browser step kind');
  return families[kind as DeviceKind];
}
const legacy = new Set(['click','navigate','fill_text','select','scroll','secure_fill']);
const pointKinds = new Set(['tap','drag','scroll_at']);
const afterPoint = new Set(['key','type_focused','wait']);
export const isNewBrowserStep = (step: unknown): boolean => isObject(step) && typeof step.kind === 'string' &&
  Object.hasOwn(families,step.kind) && !legacy.has(step.kind);

function httpUrl(value: unknown): boolean {
  if (!matchesInput(url,value) || typeof value !== 'string') return false;
  try {
    const parsed = new URL(value);
    return (parsed.protocol === 'http:' || parsed.protocol === 'https:') && !parsed.username && !parsed.password;
  } catch {return false;}
}
export function validBrowserV3Batch(steps: unknown): steps is JsonObject[] {
  if (!Array.isArray(steps) || steps.length < 1 || steps.length > 5) return false;
  let pointed = false;
  for (const step of steps) {
    if (!matchesInput(stepSchema,step) || !isObject(step) || typeof step.kind !== 'string') return false;
    if (pointed && !afterPoint.has(step.kind)) return false;
    if (pointKinds.has(step.kind)) pointed = true;
    if ((step.kind === 'go' || step.kind === 'tab_open') && !httpUrl(step.url)) return false;
  }
  return true;
}

export function translateBrowserV3Step(step: unknown): JsonObject | null {
  if (!isObject(step) || !browserV3StepInputs.some(schema => matchesInput(schema,step))) return null;
  let translated: JsonObject;
  if ('check' in step) translated = {kind:'check',target_ref:step.check,checked:step.checked};
  else if ('go' in step) translated = {kind:'go',url:step.go};
  else if ('tab_open' in step) translated = {kind:'tab_open',url:step.tab_open};
  else if ('tab_switch' in step) translated = {kind:'tab_switch',tab:step.tab_switch};
  else if ('tab_close' in step) translated = {kind:'tab_close',tab:step.tab_close};
  else if ('back' in step) translated = {kind:'back'};
  else if ('forward' in step) translated = {kind:'forward'};
  else if ('reload' in step) translated = {kind:'reload'};
  else if ('key' in step) translated = {kind:'key',key:step.key,repeat:step.repeat ?? 1};
  else if ('type_focused' in step) translated = {kind:'type_focused',text:step.type_focused};
  else if ('wait' in step) translated = {kind:'wait',ms:step.wait};
  else if (isObject(step.tap)) translated = {kind:'tap',...step.tap};
  else if (isObject(step.drag) && isObject(step.drag.from) && isObject(step.drag.to)) {
    translated = {kind:'drag',screenshot:step.drag.screenshot,from_x:step.drag.from.x,from_y:step.drag.from.y,
      to_x:step.drag.to.x,to_y:step.drag.to.y};
  } else if (isObject(step.scroll_at)) translated = {kind:'scroll_at',...step.scroll_at};
  else return null;
  return validBrowserV3Batch([translated]) ? translated : null;
}

export function validBrowserV3Snapshot(payload: unknown): boolean {
  if (!isObject(payload) || !isObject(payload.document)) return false;
  const {page:metadata,...snapshot}=payload;
  if (!matchesInput(snapshotSchema,snapshot) || (metadata!==undefined &&
      (!matchesInput(page,metadata) || !isObject(metadata) || metadata.tab!==payload.document.tab ||
       metadata.url!==payload.document.url))) return false;
  const document = payload.document;
  if (!httpUrl(document.url) || !Array.isArray(document.text) || !Array.isArray(document.targets) ||
      document.text.reduce((sum,item) => sum + Array.from(item.s).length,0) > 8000 ||
      (document.more === true && typeof document.next_from !== 'number')) return false;
  const refs = new Set<unknown>();
  for (const item of document.targets) {
    if (!isObject(item) || refs.has(item.target_ref) ||
        (item.value !== undefined && item.kind !== 'field') ||
        (item.choices !== undefined && item.kind !== 'select')) return false;
    refs.add(item.target_ref);
    if (item.frame !== undefined && (!httpUrl(item.frame) || typeof item.frame !== 'string' ||
        new URL(item.frame).origin !== item.frame)) return false;
  }
  return true;
}

const code: InputSchema = {enum:[...common.$defs.PolicyError.enum,'secure_field','site_not_allowed',
  'stale_screenshot','unavailable','unsupported_step','not_focused','human_check','missing_opener','stale_opener','stale_tab']};
const outcome: InputSchema = {enum:['applied','refused','paused','stale_ref']};
const changed = object({url:{type:'boolean'},title:{type:'boolean'},content:{type:'boolean'}});
const page = object({url,title:string(0,500),tab,profile:{enum:['private','personal']}},['url','title','tab']);
const stepResult = object({step_index:integer(0,4),outcome,code,changed,settled:{type:'boolean'},
  reason:code,target_ref:ref},['step_index','outcome']);
const stepPayload = object({kind:{const:'steps'},results:{type:'array',minItems:1,maxItems:5,items:stepResult},page},
  ['kind','results']);
const envelope = object({protocol_version:{const:3},command_id:common.$defs.WireUuid as InputSchema,
  completed_at:common.$defs.UtcTimestamp as InputSchema,outcome:{enum:['done','refused','paused','stale_ref']},
  payload:{type:'object'}});
export function validBrowserV3Result(wire: unknown): wire is JsonObject {
  if (!matchesInput(envelope,wire) || !isObject(wire) || !isObject(wire.payload)) return false;
  const payload = wire.payload;
  if (payload.kind === 'screenshot') return wire.outcome === 'done' && validScreenshotPayload(payload);
  if (payload.kind === 'snapshot') return wire.outcome === 'done' && validBrowserV3Snapshot(payload);
  if (wire.outcome === 'stale_ref' && payload.kind === undefined) return matchesInput(object({target_ref:ref}),payload);
  if (payload.kind !== 'steps') return wire.outcome === 'refused' && matchesInput(object({code}),payload);
  if (!matchesInput(stepPayload,payload) || !Array.isArray(payload.results) ||
      (payload.page !== undefined && (!isObject(payload.page) || !httpUrl(payload.page.url)))) return false;
  const results = payload.results;
  // Once the owner pauses, the phone must not read the page again.
  // A pause between steps carries only the completed prefix.
  const paused = wire.outcome === 'paused';
  if (paused && payload.page !== undefined) return false;
  const refused = wire.outcome === 'refused' && results.at(-1)?.outcome === 'refused';
  return results.every((step,index) => isObject(step) && step.step_index === index &&
    (step.outcome !== 'applied' || (step.changed !== undefined && step.settled !== undefined && (payload.page !== undefined || paused || refused) && step.code === undefined && step.reason === undefined && step.target_ref === undefined)) &&
    (step.outcome === 'applied' || (index === results.length-1 && wire.outcome === step.outcome)) &&
    (step.code !== 'human_check' || step.outcome === 'paused') &&
    (step.code !== 'unsupported_step' || step.outcome === 'refused') &&
    (step.outcome !== 'paused' && step.outcome !== 'stale_ref' ||
      (index === results.length - 1 && wire.outcome === step.outcome))) &&
    (wire.outcome === 'done' || (paused && results.at(-1)?.outcome === 'applied') || results.at(-1)?.outcome === wire.outcome);
}

export function resultForBrowserV3Command(command: JsonObject,wire: unknown): wire is JsonObject {
  if (!validBrowserV3Result(wire) || wire.command_id !== command.command_id ||
      command.protocol_version !== 3 || !isObject(wire.payload)) return false;
  const payload = wire.payload;
  if (payload.kind === 'screenshot') return command.kind === 'screenshot' && isObject(command.args) &&
    validScreenshotPayload(payload) && (command.args.marks === true || !payload.screenshot.marks.length);
  if (payload.kind === 'snapshot') return command.kind === 'snapshot' && isObject(payload.document) &&
    payload.document.session_id === command.session_id && isObject(command.args) &&
    (payload.document.more === false || (typeof command.args.from === 'number' &&
      typeof payload.document.next_from === 'number' && payload.document.next_from > command.args.from));
  if (wire.outcome === 'stale_ref' && payload.kind === undefined) return command.kind === 'act' &&
    isObject(command.args) && validBrowserV3Batch(command.args.steps) &&
    command.args.steps.some(step => step.target_ref === payload.target_ref);
  if (payload.kind !== 'steps') return command.kind === 'snapshot' || command.kind === 'screenshot' || command.kind === 'act';
  if (command.kind !== 'act' || !isObject(command.args) || !validBrowserV3Batch(command.args.steps) ||
      !Array.isArray(payload.results)) return false;
  const steps = command.args.steps;
  // Never reinterpret a secure-fill receipt as ordinary applied. Until v3
  // approval proofs are supported, secure fills must use their existing path.
  if (steps.some(step => step.kind === 'secure_fill')) return false;
  return payload.results.length <= steps.length && (wire.outcome !== 'done' || payload.results.length === steps.length);
}

export const unsupportedStepMessage = 'Lemma on the phone needs an update for this step';
export function browserV3Unsupported(payload: unknown): boolean {
  return isObject(payload) && (payload.code === 'unsupported_step' || Array.isArray(payload.results) &&
    payload.results.some(step => isObject(step) && step.code === 'unsupported_step' && step.outcome === 'refused'));
}
