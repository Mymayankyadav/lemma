import command from '../../../contracts/v1/device-command.schema.json' with {type: 'json'};
import result from '../../../contracts/v1/device-result.schema.json' with {type: 'json'};
import steps from '../../../contracts/v1/browser-step.schema.json' with {type: 'json'};
import common from '../../../contracts/v1/common.schema.json' with {type: 'json'};
import lookup from '../../../contracts/v1/lookup.schema.json' with {type:'json'};
import secureFill from '../../../contracts/v2/browser-step.schema.json' with {type:'json'};
import safetyStepResult from '../../../contracts/v2/browser-step-result.schema.json' with {type:'json'};
import {browserApprovalFrame,browserPerformedAt,type BrowserApproval} from './browser-approval.ts';
import {isObject, matchesInput, type InputSchema, type JsonObject} from './life-schema.ts';

type Contract = InputSchema & {$id: string};
const documents = new Map<string, Contract>([command,result,steps,common,lookup,secureFill,safetyStepResult]
  .map(doc => [doc.$id,doc as unknown as Contract]));

function inline(schema: InputSchema, uri: string): InputSchema {
  if (schema.$ref) {
    const link = new URL(schema.$ref, uri);
    const pointer = link.hash.replace('#/$defs/','');
    link.hash = '';
    const document = documents.get(link.href);
    const target = pointer ? document?.$defs?.[pointer] : document;
    if (!target) throw new Error('Unknown Life wire schema');
    return inline(target, link.href);
  }
  const {properties, items, oneOf, not, $defs: _defs, ...rest} = schema;
  return {...rest,
    ...(properties && {properties: Object.fromEntries(Object.entries(properties).map(([key, value]) => [key,inline(value,uri)]))}),
    ...(items && {items:inline(items,uri)}), ...(oneOf && {oneOf:oneOf.map(item => inline(item,uri))}),
    ...(not && {not:inline(not,uri)}),
  };
}

const commandSchema = inline(command as unknown as Contract,command.$id);
const resultSchema = inline(result as unknown as Contract,result.$id);
const stepSchema = inline(steps as unknown as Contract,steps.$id);
export const browserSecureFillInput = inline(secureFill as unknown as Contract,secureFill.$id);
const secureFillStepSchema = inline(secureFill.$defs.PhoneStep as unknown as InputSchema,secureFill.$id);

const actSchema = commandSchema.oneOf?.find(arm => arm.properties?.kind?.const === 'act');
const actArgs = actSchema?.properties?.args;
const actSteps = actArgs?.properties?.steps;
if (!actSchema || !actArgs || !actSteps) throw new Error('Missing browser action schema');
const extendedActSchema: InputSchema = {...actSchema,properties:{...actSchema.properties,args:{...actArgs,
  properties:{...actArgs.properties,steps:{...actSteps,items:{oneOf:[stepSchema,secureFillStepSchema]}}},
}}};

const safetyOutcomes = {
  filled: 'done', declined: 'refused', expired: 'refused',
  passkey_required: 'waiting_for_owner', code_waiting: 'waiting_for_owner', your_turn_payment: 'handed_over',
  refused: 'refused', paused: 'paused', stale_ref: 'stale_ref',
} as const;
const v2Outcomes = new Set(['filled','declined','expired','passkey_required','code_waiting','your_turn_payment']);
type SafetyStep = {step_index:number;outcome:keyof typeof safetyOutcomes | 'applied'};
type SafetyAudit = {step_index:number;event:'code_filled' | 'password_filled' | 'approved_with_passkey' | 'paid_in_upi_app';origin:string;
  approval?:BrowserApproval;performed_at?:string};
type SafetyResult = JsonObject & {outcome:typeof safetyOutcomes[keyof typeof safetyOutcomes];
  payload:{kind:'steps';results:SafetyStep[];audit?:SafetyAudit[]}};

const safetyResultSchema = inline({type:'object',additionalProperties:false,
  required:['protocol_version','command_id','completed_at','outcome','payload'],properties:{
    protocol_version:{const:1},command_id:{$ref:`${common.$id}#/$defs/WireUuid`},
    completed_at:{$ref:`${common.$id}#/$defs/UtcTimestamp`},outcome:{enum:[...new Set(Object.values(safetyOutcomes))]},
    payload:{type:'object',additionalProperties:false,required:['kind','results'],properties:{
      kind:{const:'steps'},results:{type:'array',minItems:1,maxItems:5,items:{oneOf:[
        {$ref:`${common.$id}#/$defs/BrowserStepOutcome`},{$ref:safetyStepResult.$id},
      ]}},
      audit:{$ref:`${safetyStepResult.$id}#/$defs/AuditRecords`},
    }},
  }},result.$id);

export function phonePayload(schema: unknown, document: string) {
  const projection = inline(schema as InputSchema,document);
  return (wire: unknown) => matchesInput(projection,wire);
}
export const validDeviceCommand = (wire: unknown) => matchesInput(commandSchema,wire) || matchesInput(extendedActSchema,wire);
export const validDeviceResult = (wire: unknown) => matchesInput(resultSchema,wire) || isBrowserSafetyResult(wire);

export function isBrowserSafetyResult(wire: unknown, allowInterruptedPrefix = false): wire is SafetyResult {
  if (!matchesInput(safetyResultSchema,wire)) return false;
  // The existing signed-result store allows 384 KiB of JSONB. Leave room for
  // JSONB container overhead while retaining the exact frame strings.
  if (new TextEncoder().encode(JSON.stringify((wire as SafetyResult).payload)).length > 380*1024) return false;
  const {results,audit} = (wire as SafetyResult).payload;
  // Ordinary v1 batches may finish with indexed refusal, pause or stale-ref
  // receipts. Only v2-specific evidence selects the stricter v2 semantics.
  return audit !== undefined || results.some(step => v2Outcomes.has(step.outcome)) ||
    (allowInterruptedPrefix && (wire as SafetyResult).outcome !== 'done');
}

export function isSecureFillStep(step: unknown): step is JsonObject {
  return isObject(step) && step.kind === 'secure_fill';
}

function validSafetySteps(steps: unknown[], wire: SafetyResult): boolean {
  const {results,audit} = wire.payload;
  if (results.length > steps.length || (wire.outcome === 'done' && results.length !== steps.length)) return false;
  if (!results.every((step,index) => {
    if (step.step_index !== index) return false;
    const action = steps[index];
    const secure = isSecureFillStep(action);
    if (step.outcome === 'applied') return !secure;
    if (step.outcome === 'filled') return secure;
    // V1 ordinary steps keep their indexed outcomes in an additive mixed batch,
    // including a refused step before a later secure-fill wait or completion.
    if (!secure && ['refused','paused','stale_ref'].includes(step.outcome)) return true;
    return index === results.length - 1 && safetyOutcomes[step.outcome] === wire.outcome &&
      (step.outcome !== 'code_waiting' || (secure && action.fill_kind === 'code'));
  })) return false;
  // An interruption can arrive between steps. Its completed prefix still
  // carries every fill receipt, even when there is no final stop marker.

  const identities = new Set<string>();
  const approvalNonces = new Set<string>();
  const stepEvidence = new Map<number,{origin:string;performed_at?:number}>();
  const audited = (audit ?? []).every(({step_index,event,origin,approval,performed_at}) => {
    const action = steps[step_index];
    const outcome = results[step_index]?.outcome;
    const identity = `${step_index}/${event}`;
    const performed = browserPerformedAt(performed_at,wire.completed_at);
    if (URL.parse(origin)?.origin !== origin || identities.has(identity) || performed === null) return false;
    const evidenceTime = performed_at === undefined ? undefined : performed;
    const prior = stepEvidence.get(step_index);
    if (prior && (prior.origin !== origin || prior.performed_at !== evidenceTime)) return false;
    identities.add(identity);
    stepEvidence.set(step_index,{origin,performed_at:evidenceTime});
    switch (event) {
      case 'code_filled': return outcome === 'filled' && isSecureFillStep(action) && action.fill_kind === 'code';
      case 'password_filled': return outcome === 'filled' && isSecureFillStep(action) && action.fill_kind === 'password';
      case 'approved_with_passkey': {
        if (!approval || (outcome !== 'applied' && outcome !== 'filled')) return false;
        const frame = browserApprovalFrame(approval,origin,action,wire.completed_at,performed_at);
        if (!frame || approvalNonces.has(frame.nonce)) return false;
        approvalNonces.add(frame.nonce);
        return true;
      }
      case 'paid_in_upi_app': return outcome === 'applied';
    }
  });
  return audited && results.every(({step_index,outcome}) => outcome !== 'filled' ||
    identities.has(`${step_index}/approved_with_passkey`) &&
    (identities.has(`${step_index}/code_filled`) || identities.has(`${step_index}/password_filled`)));
}

const outputKinds: Record<string, readonly string[]> = {
  attach:['session'],next:['ack','snapshot'],snapshot:['snapshot'],tabs:['tabs'],history:['history'],act:['steps'],
};

export function resultForBrowserCommand(command: JsonObject, wire: unknown): wire is JsonObject {
  if (!isObject(wire) || wire.command_id !== command.command_id || wire.protocol_version !== command.protocol_version ||
      !isObject(wire.payload) || typeof command.kind !== 'string') return false;
  const steps = isObject(command.args) ? command.args.steps : undefined;
  const secure = Array.isArray(steps) && steps.some(isSecureFillStep);
  if (isBrowserSafetyResult(wire,secure)) return command.kind === 'act' && Array.isArray(steps) && validSafetySteps(steps,wire);
  if (!matchesInput(resultSchema,wire) ||
      (Array.isArray(steps) && steps.some(isSecureFillStep) && wire.outcome === 'done')) return false;
  const payload = wire.payload;
  if (wire.outcome === 'done' && (typeof payload.kind !== 'string' || !outputKinds[command.kind]?.includes(payload.kind))) return false;
  if (payload.kind === 'snapshot' && (!isObject(payload.document) || payload.document.session_id !== command.session_id)) return false;
  if (payload.kind === 'history') {
    const limit = isObject(command.args) ? command.args.limit : undefined;
    if (command.kind !== 'history' || typeof limit !== 'number' || !Number.isSafeInteger(limit) || limit < 1 ||
        !Array.isArray(payload.items) || payload.items.length > limit) return false;
  }
  if (Array.isArray(payload.results)) {
    if (command.kind !== 'act' || !Array.isArray(steps) || payload.results.length > steps.length ||
        (wire.outcome === 'done' && payload.results.length !== steps.length) ||
        !payload.results.every((step,index) => isObject(step) && step.step_index === index &&
          !(isSecureFillStep(steps[index]) && step.outcome === 'applied'))) return false;
  }
  return true;
}

/** Map only the browser operations the fixed phone contract can represent. */
export function phoneBrowserArgs(op: string, args: JsonObject): JsonObject | null {
  switch (op) {
    case 'attach': return {attach_ref: args.code};
    case 'next':
    case 'snapshot':
    case 'tabs': return {};
    case 'history': return {limit:args.limit ?? 20};
    case 'act': {
      if (!Array.isArray(args.steps)) return null;
      const translatedSteps = [];
      for (const step of args.steps) {
        if (!isObject(step)) return null;
        let translated;
        if (Object.hasOwn(step,'secure_fill')) {
          if (!matchesInput(browserSecureFillInput,step) || !isObject(step.secure_fill)) return null;
          translatedSteps.push({kind:'secure_fill',target_ref:step.secure_fill.ref,fill_kind:step.secure_fill.kind});
          continue;
        }
        if ('navigate' in step) translated = {kind:'navigate',target_ref:step.navigate};
        else if ('click' in step) translated = {kind:'click',target_ref:step.click};
        else if ('type' in step && !('submit' in step)) {
          translated = {kind:'fill_text',target_ref:step.type,text:step.text};
        } else if ('select' in step) {
          translated = {kind:'select',target_ref:step.select,option_ref:step.value};
        } else if ('scroll' in step && (step.scroll === 'up' || step.scroll === 'down')) {
          translated = {kind:'scroll',direction:step.scroll,viewport_steps:1};
        } else return null;
        if (!matchesInput(stepSchema,translated)) return null;
        translatedSteps.push(translated);
      }
      return {steps:translatedSteps};
    }
    default: return null;
  }
}
