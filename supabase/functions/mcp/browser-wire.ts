import {bindBrowserContext,browserTaskFields,openingInput,validBrowserContext} from './drive/browser-task.ts';
import command from '../../../contracts/v1/device-command.schema.json' with {type: 'json'};
import result from '../../../contracts/v1/device-result.schema.json' with {type: 'json'};
import steps from '../../../contracts/v1/browser-step.schema.json' with {type: 'json'};
import common from '../../../contracts/v1/common.schema.json' with {type: 'json'};
import lookup from '../../../contracts/v1/lookup.schema.json' with {type:'json'};
import secureFill from '../../../contracts/v2/browser-step.schema.json' with {type:'json'};
import safetyStepResult from '../../../contracts/v2/browser-step-result.schema.json' with {type:'json'};
import siteAccessRequest from '../../../contracts/v2/site-access-request.schema.json' with {type:'json'};
import siteAccessRevoke from '../../../contracts/v2/site-access-revoke.schema.json' with {type:'json'};
import siteAccessList from '../../../contracts/v2/site-access-list.schema.json' with {type:'json'};
import viewSteps from '../../../contracts/v2/browser-view-step.schema.json' with {type:'json'};
import {siteAccessListSemantics,siteAccessSnapshotSemantics} from '../../../contracts/v2/site-access-list.validate.ts';
import type {BrowserPaymentHandoverV2,DeviceBrowserPaymentCompletionV2,SiteAccessBrowserRefusal} from '../../../src/contracts/index.ts';
import {queuedApprovalFrame,browserPerformedAt,type BrowserApproval,type StoredBrowserApproval} from './browser-approval.ts';
import {isObject, matchesInput, type InputSchema, type JsonObject} from './life-schema.ts';
import {browserContractSchemas} from './browser-contract-schema.ts';
import {validMediaInfo,validOwnerMessage} from './browser-cobrowse-wire.ts';
import ownerMessage from '../../../contracts/v2/owner-message.schema.json' with {type:'json'};
import {companionStepSemantics,companionBatchSemantics} from '../../../contracts/v2/companion-turn.validate.ts';
import type {OwnerMessageV2} from '../../../src/contracts/index.ts';
import {browserV3ReadFields,browserV3Marks,browserV3TextInput,isNewBrowserStep,translateBrowserV3Step,validBrowserV3Batch,
  validBrowserV3Result,resultForBrowserV3Command} from './browser-v3.ts';

type Contract = InputSchema & {$id: string};
const inline = browserContractSchemas([command,result,steps,common,lookup,secureFill,safetyStepResult,
  siteAccessRequest,siteAccessRevoke,siteAccessList,viewSteps,ownerMessage]);

const commandSchema = inline(command as unknown as Contract,command.$id);
const resultSchema = inline(result as unknown as Contract,result.$id);
export const progressInput = inline(common.$defs.BrowserStepProgress as unknown as InputSchema,common.$id);
function validProgress(p: unknown) {
  return isObject(p) && matchesInput(progressInput,p) && Number(p.step) <= Number(p.total) &&
    typeof p.title === 'string' && !!p.title.trim() && typeof p.line === 'string' && !!p.line.trim();
}
const stepSchema = inline(steps as unknown as Contract,steps.$id);
export const browserSecureFillInput = inline(secureFill as unknown as Contract,secureFill.$id);
const secureFillStepSchema = inline(secureFill.$defs.PhoneStep as unknown as InputSchema,secureFill.$id);
export const browserViewStepInput = inline(viewSteps as unknown as Contract,viewSteps.$id);
export const validBrowserViewStep = (wire: unknown) => matchesInput(browserViewStepInput,wire) && companionStepSemantics(wire);

const actSchema = commandSchema.oneOf?.find(arm => arm.properties?.kind?.const === 'act');
const actArgs = actSchema?.properties?.args;
const actSteps = actArgs?.properties?.steps;
if (!actSchema || !actArgs || !actSteps) throw new Error('Missing browser action schema');
const extendedActSchema: InputSchema = {...actSchema,properties:{...actSchema.properties,args:{...actArgs,
  properties:{...actArgs.properties,steps:{...actSteps,items:{oneOf:[stepSchema,secureFillStepSchema]}}},
}}};
const v3ActSchema: InputSchema = {...actSchema,properties:{...actSchema.properties,protocol_version:{const:3},
  args:{...actArgs,required:['steps'],properties:{...actArgs.properties,...browserTaskFields,opening:openingInput,steps:{type:'array',minItems:1,maxItems:5,items:{type:'object'}}}},
}};
const snapshotCommand = commandSchema.oneOf?.find(arm => arm.properties?.kind?.const === 'snapshot');
if (!snapshotCommand) throw new Error('Missing browser snapshot schema');
const v3SnapshotSchema: InputSchema = {...snapshotCommand,properties:{...snapshotCommand.properties,protocol_version:{const:3},
  args:{type:'object',additionalProperties:false,required:['scope','from'],properties:{...browserV3ReadFields,...browserTaskFields}},
}};
const v3ScreenshotSchema: InputSchema = {...v3SnapshotSchema,properties:{...v3SnapshotSchema.properties,
  kind:{const:'screenshot'},args:{type:'object',additionalProperties:false,required:['marks'],properties:{marks:browserV3Marks,...browserTaskFields}},
}};
const validV3DeviceCommand = (wire: unknown): boolean =>
  isObject(wire) && isObject(wire.args) && validBrowserContext(wire.args) && (
  matchesInput(v3SnapshotSchema,wire) || matchesInput(v3ScreenshotSchema,wire) ||
  (matchesInput(v3ActSchema,wire) && isObject(wire) && isObject(wire.args) && validBrowserV3Batch(wire.args.steps) &&
    !wire.args.steps.some(isSecureFillStep) &&
    (typeof wire.args.snapshot_ref === 'string' || !wire.args.steps.some(step => 'target_ref' in step))));
const viewActSchema: InputSchema = {...actSchema,properties:{...actSchema.properties,args:{
  type:'object',additionalProperties:false,required:['steps'],properties:{
    steps:{type:'array',minItems:1,maxItems:5,items:browserViewStepInput},
  },
}}};
const mediaCommandSchema: InputSchema = {...actSchema,properties:{...actSchema.properties,
  kind:{const:'media_info'},protocol_version:{const:2},args:{
    type:'object',additionalProperties:false,properties:{tab_ref:{type:'string',minLength:1,maxLength:128}},
  },
}};
export const isBrowserViewCommand = (wire: unknown): boolean => matchesInput(viewActSchema,wire) &&
  isObject(wire) && isObject(wire.args) && Array.isArray(wire.args.steps) &&
  wire.args.steps.every(validBrowserViewStep) && companionBatchSemantics(wire.args.steps);
export const isBrowserMediaCommand = (wire: unknown): boolean => matchesInput(mediaCommandSchema,wire);

const viewResultSchema: InputSchema = {type:'object',additionalProperties:false,
  required:['protocol_version','command_id','completed_at','outcome','payload'],properties:{
    protocol_version:{const:1},command_id:{type:'string',format:'uuid'},completed_at:{type:'string',format:'date-time'},
    outcome:{enum:['done','refused','paused','stale_ref']},
    payload:{type:'object',additionalProperties:false,required:['kind','results'],properties:{
      kind:{const:'steps'},results:{type:'array',minItems:1,maxItems:5,items:{type:'object',additionalProperties:false,
        required:['step_index','outcome'],properties:{step_index:{type:'integer',minimum:0,maximum:4},
          outcome:{enum:['applied','refused','paused','stale_ref']},code:{const:'secure_field'}},
      }},
    }},
  },
};
const isViewResult = (wire: unknown): wire is JsonObject => matchesInput(viewResultSchema,wire) && isObject(wire) &&
  isObject(wire.payload) && Array.isArray(wire.payload.results) && wire.payload.results.every((step,index) =>
    isObject(step) && step.step_index === index && (step.code === undefined || step.outcome === 'refused') &&
    (wire.outcome !== 'done' || step.outcome === 'applied')) &&
  (wire.outcome === 'done' || wire.payload.results.at(-1)?.outcome === wire.outcome);
const mediaResultSchema: InputSchema = {...viewResultSchema,properties:{...viewResultSchema.properties,
  protocol_version:{const:2},payload:{type:'object',additionalProperties:false,required:['kind','media'],
    properties:{kind:{const:'media_info'},media:{type:'array',maxItems:50}}},
}};
const isMediaResult = (wire: unknown): wire is JsonObject => matchesInput(mediaResultSchema,wire) && isObject(wire) &&
  isObject(wire.payload) && validMediaInfo({media:wire.payload.media}) &&
  (wire.outcome === 'done' || Array.isArray(wire.payload.media) && wire.payload.media.length === 0);

const safetyOutcomes = {
  filled: 'done', declined: 'refused', expired: 'refused',
  passkey_required: 'waiting_for_owner', code_waiting: 'waiting_for_owner', your_turn_payment: 'handed_over',
  refused: 'refused', paused: 'paused', stale_ref: 'stale_ref',
} as const;
const v2Outcomes = new Set(['filled','declined','expired','passkey_required','code_waiting','your_turn_payment']);
type SafetyStep = {step_index:number;outcome:keyof typeof safetyOutcomes | 'applied'};
type SafetyAudit<Approval> = {step_index:number;event:'code_filled' | 'password_filled' | 'approved_with_passkey';origin:string;
  approval?:Approval;performed_at?:string};
type StepProjection = {kind:'steps';results:SafetyStep[];site_refusal?:SiteAccessBrowserRefusal};
type SafetyResult<Approval> = JsonObject & {completed_at:string;outcome:typeof safetyOutcomes[keyof typeof safetyOutcomes];
  payload:StepProjection & {audit?:SafetyAudit<Approval>[];payment?:BrowserPaymentHandoverV2}};

const safetySchemaId = safetyStepResult.$id;
const paymentCompletionSchema = inline(safetyStepResult.$defs.PaymentCompletion as InputSchema,safetySchemaId);
const wireUuid: InputSchema = {$ref:`${common.$id}#/$defs/WireUuid`};

type OwnerMessage = OwnerMessageV2 & {id:string;seq:number;created_at:string};
const ownerMessagesSchema = inline({type:'object',additionalProperties:false,required:['kind','messages'],properties:{
  kind:{const:'owner_messages'},messages:{type:'array',minItems:1,maxItems:20,items:{
    type:'object',additionalProperties:false,required:['id','seq','text','capture_ids','created_at'],properties:{
      ...ownerMessage.properties as Record<string,InputSchema>,
      id:wireUuid,seq:{type:'integer',minimum:1},created_at:{type:'string',format:'date-time'},
    },
  }},
}},ownerMessage.$id);

export function isOwnerMessageProjection(payload: unknown): payload is {kind:'owner_messages';messages:OwnerMessage[]} {
  if (!matchesInput(ownerMessagesSchema,payload) || !isObject(payload) || !Array.isArray(payload.messages)) return false;
  const messages = payload.messages;
  return messages.every((message,index) => {
    const {id: _id,seq: _seq,created_at: _created,...body} = message;
    return validOwnerMessage(body) && (index === 0 || message.seq > messages[index-1].seq);
  }) &&
    new Set(messages.map(message => message.id)).size === messages.length;
}

// SQL supplies this identity only for confirming a recorded hand-over. It is
// never returned by the command queue or treated as an act by the relay.
const paymentAuthoritySchema = inline({type:'object',additionalProperties:false,
  required:['kind','protocol_version','command_id','device_id','session_id','step_index'],properties:{
    kind:{const:'payment_completion'},protocol_version:{const:1},command_id:wireUuid,device_id:wireUuid,session_id:wireUuid,
    step_index:{$ref:'#/$defs/StepIndex'},
  }},safetySchemaId);

const proofFields = safetyStepResult.$defs.ApprovalProof.properties as Record<string,InputSchema>;
const storedProofFields: Record<string,InputSchema> = {
  enrollment_id:proofFields.enrollment_id,key_id:proofFields.key_id,signature_der_base64:proofFields.signature_der_base64,
  frame_sha256:proofFields.key_id,nonce_sha256:proofFields.key_id,issued_at_ms:{type:'integer',minimum:0},
};
const [fillAudit,approvalAudit] = safetyStepResult.$defs.Audit.oneOf as InputSchema[];
const storedAudit: InputSchema = {
  ...safetyStepResult.$defs.AuditRecords as InputSchema,
  items:{oneOf:[fillAudit,{...approvalAudit,properties:{...approvalAudit.properties,approval:{
    type:'object',additionalProperties:false,properties:storedProofFields,required:Object.keys(storedProofFields),
  }}}]},
};
const indexedSteps: InputSchema = {type:'array',minItems:1,maxItems:5,items:{oneOf:[
  {$ref:`${common.$id}#/$defs/BrowserStepOutcome`},{$ref:safetyStepResult.$id},
]}};
const stepProjection: InputSchema = {type:'object',additionalProperties:false,required:['kind','results'],properties:{
  kind:{const:'steps'},results:indexedSteps,site_refusal:{$ref:`${siteAccessRequest.$id}#/$defs/BrowserSiteRefusal`},
}};
const stepProjectionSchema = inline(stepProjection,safetySchemaId);
const ownerStepProjectionSchema = inline({
  ...stepProjection,
  properties:{
    ...stepProjection.properties,
    results:{...indexedSteps,items:{
      type:'object',additionalProperties:false,required:['step_index','outcome'],
      properties:{
        step_index:{type:'integer',minimum:0,maximum:4},
        outcome:{enum:['applied',...Object.keys(safetyOutcomes)]},
      },
    }},
  },
},safetySchemaId);
const safetySchema = (audit: InputSchema) => inline({type:'object',additionalProperties:false,
  required:['protocol_version','command_id','completed_at','outcome','payload'],properties:{
    protocol_version:{const:1},command_id:wireUuid,
    completed_at:{$ref:`${common.$id}#/$defs/UtcTimestamp`},outcome:{enum:[...new Set(Object.values(safetyOutcomes))]},
    payload:{...stepProjection,properties:{...stepProjection.properties,audit,payment:{$ref:'#/$defs/PaymentHandover'}}},
  }},safetySchemaId);
const safetyResultSchema = safetySchema({$ref:'#/$defs/AuditRecords'});
const storedSafetyResultSchema = safetySchema(storedAudit);

export function phonePayload(schema: unknown, document: string) {
  const projection = inline(schema as InputSchema,document);
  return (wire: unknown) => matchesInput(projection,wire) && (document !== siteAccessList.$id ||
    !isObject(wire) || ('sites' in wire ? siteAccessListSemantics(wire) :
      'payload' in wire ? siteAccessSnapshotSemantics(wire.payload) :
        'installed' in wire ? siteAccessSnapshotSemantics(wire) : true));
}
export const validDeviceCommand = (wire: unknown) =>
  !(isObject(wire) && wire.kind === 'act' && isObject(wire.args) && Array.isArray(wire.args.steps) &&
    wire.args.steps.some(s => isObject(s) && 'progress' in s && !validProgress(s.progress))) &&
  (matchesInput(commandSchema,wire) ||
  matchesInput(extendedActSchema,wire) || matchesInput(paymentAuthoritySchema,wire) ||
  isBrowserViewCommand(wire) || isBrowserMediaCommand(wire) || validV3DeviceCommand(wire));
const validSiteRefusal = phonePayload(siteAccessRequest.$defs.BrowserRefused,siteAccessRequest.$id);
export const validDeviceResult = (wire: unknown) => matchesInput(resultSchema,wire) || validSiteRefusal(wire) ||
  isBrowserSafetyResult(wire) || isBrowserPaymentCompletion(wire) || isViewResult(wire) || isMediaResult(wire) || validBrowserV3Result(wire);
export const siteAccessRequestInput = inline(siteAccessRequest as unknown as Contract,siteAccessRequest.$id);
export const validSiteAccessResult = phonePayload(siteAccessRequest.$defs.Result,siteAccessRequest.$id);

const siteAccessWire = {
  'site-access-request': {
    validCommand:phonePayload(siteAccessRequest.$defs.DeviceCommand,siteAccessRequest.$id),
    validResult:phonePayload(siteAccessRequest.$defs.DeviceResult,siteAccessRequest.$id),
    id:'request_id',
  },
  'site-access-revoke': {
    validCommand:phonePayload(siteAccessRevoke.$defs.DeviceCommand,siteAccessRevoke.$id),
    validResult:phonePayload(siteAccessRevoke.$defs.DeviceResult,siteAccessRevoke.$id),
    id:'operation_id',
  },
  'site-access-list': {
    validCommand:phonePayload(siteAccessList.$defs.DeviceCommand,siteAccessList.$id),
    validResult:phonePayload(siteAccessList.$defs.DeviceResult,siteAccessList.$id),
    id:null,
  },
};

export const isSiteAccessKind = (kind: unknown): kind is keyof typeof siteAccessWire =>
  kind === 'site-access-request' || kind === 'site-access-revoke' || kind === 'site-access-list';

export function resultForSiteAccessCommand(command: JsonObject, wire: JsonObject): JsonObject | null {
  if (!isSiteAccessKind(command.kind) || !isObject(command.args)) return null;
  const {validCommand,validResult,id} = siteAccessWire[command.kind];
  const result = command.kind === 'site-access-request' ? wire.result : wire.payload;
  if (!isObject(result) || wire.command_id !== command.command_id || (id !== null && result[id] !== command.args[id]) ||
      !validCommand(command) || !validResult(wire)) return null;
  return result;
}

export const isBrowserPaymentCompletion = (wire: unknown): wire is DeviceBrowserPaymentCompletionV2 =>
  matchesInput(paymentCompletionSchema,wire);
export const isBrowserStepProjection = (wire: unknown): wire is StepProjection =>
  matchesInput(stepProjectionSchema,wire);
export const isBrowserOwnerStepProjection = (wire: unknown): wire is StepProjection =>
  matchesInput(ownerStepProjectionSchema,wire);

function matchesSafetyReceipt(wire: unknown,schema: InputSchema,allowInterruptedPrefix: boolean): boolean {
  if (!matchesInput(schema,wire)) return false;
  const {payload:{results,audit,payment,site_refusal},outcome} = wire as SafetyResult<unknown>;
  if (site_refusal && (outcome !== 'done' || !results.some(step => step.outcome === 'refused'))) return false;
  // Ordinary v1 batches may finish with indexed refusal, pause or stale-ref
  // receipts. Only v2-specific evidence selects the stricter v2 semantics.
  return audit !== undefined || payment !== undefined || results.some(step => v2Outcomes.has(step.outcome)) ||
    (allowInterruptedPrefix && outcome !== 'done');
}

export function isBrowserSafetyResult(wire: unknown,allowInterruptedPrefix = false): wire is SafetyResult<BrowserApproval> {
  return matchesSafetyReceipt(wire,safetyResultSchema,allowInterruptedPrefix);
}

export function isStoredBrowserSafetyResult(wire: unknown,allowInterruptedPrefix = false): wire is SafetyResult<StoredBrowserApproval> {
  return matchesSafetyReceipt(wire,storedSafetyResultSchema,allowInterruptedPrefix);
}

export function isSecureFillStep(step: unknown): step is JsonObject {
  return isObject(step) && step.kind === 'secure_fill';
}

function validSafetySteps(command: JsonObject, steps: unknown[], wire: SafetyResult<BrowserApproval | StoredBrowserApproval>): boolean {
  const {results,audit,payment} = wire.payload;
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
  const last = results.at(-1);
  if (payment) {
    if (last?.outcome !== 'your_turn_payment' || payment.step_index !== last.step_index ||
        URL.parse(payment.origin)?.origin !== payment.origin) return false;
  } else if (last?.outcome === 'your_turn_payment') return false;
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
        const nonce = 'frame_json' in approval
          ? queuedApprovalFrame(approval,origin,command,step_index,wire.completed_at,performed_at)?.nonce
          : approval.nonce_sha256;
        if (!nonce || approvalNonces.has(nonce)) return false;
        approvalNonces.add(nonce);
        return true;
      }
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
  return resultForCommand(command,wire,false);
}

export function storedResultForBrowserCommand(command: JsonObject,wire: unknown): wire is JsonObject {
  return resultForCommand(command,wire,true);
}

function resultForCommand(command: JsonObject, wire: unknown, stored: boolean): wire is JsonObject {
  if (!isObject(wire) || wire.command_id !== command.command_id || wire.protocol_version !== command.protocol_version ||
      !isObject(wire.payload) || typeof command.kind !== 'string') return false;
  if (command.protocol_version === 3) return validV3DeviceCommand(command) && resultForBrowserV3Command(command,wire);
  if (command.kind === 'payment_completion') return !stored && isBrowserPaymentCompletion(wire) &&
    wire.payload.step_index === command.step_index;
  if (isBrowserMediaCommand(command)) return isMediaResult(wire);
  const steps = isObject(command.args) ? command.args.steps : undefined;
  if (isBrowserViewCommand(command)) return isViewResult(wire) && isObject(wire.payload) &&
    Array.isArray(wire.payload.results) && Array.isArray(steps) && wire.payload.results.length <= steps.length &&
    (wire.outcome !== 'done' || wire.payload.results.length === steps.length);
  const secure = Array.isArray(steps) && steps.some(isSecureFillStep);
  const validateSafety = stored ? isStoredBrowserSafetyResult : isBrowserSafetyResult;
  if (validateSafety(wire,secure)) return command.kind === 'act' && Array.isArray(steps) && validSafetySteps(command,steps,wire);
  if ((!matchesInput(resultSchema,wire) && !validSiteRefusal(wire)) || (secure && wire.outcome === 'done')) return false;
  const payload = wire.payload;
  if ('site_refusal' in payload && command.kind !== 'act' && command.kind !== 'next') return false;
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
  const wire=bindBrowserContext(op,args,translateBrowserArgs(op,args));
  if (wire?.protocol_version===3 && op==='act' &&
      (!validBrowserV3Batch(wire.steps) || wire.steps.some(isSecureFillStep))) return null;
  return wire;
}

function translateBrowserArgs(op:string,args:JsonObject): JsonObject | null {
  switch (op) {
    case 'attach': return {attach_ref: args.code};
    case 'next':
    case 'tabs': return {};
    case 'snapshot': {
      if (args.scope === undefined && args.from === undefined) return {};
      const fields = {scope:args.scope ?? 'viewport',from:args.from ?? 0};
      return matchesInput({type:'object',properties:{...browserV3ReadFields,...browserTaskFields}},fields) ? {protocol_version:3,...fields} : null;
    }
    case 'screenshot': {
      const marks = args.marks === undefined ? false : args.marks;
      return matchesInput(browserV3Marks,marks) ? {protocol_version:3,marks} : null;
    }
    case 'history': return {limit:args.limit ?? 20};
    case 'media_info': return args.tab === undefined ? {} :
      typeof args.tab === 'string' && args.tab.length > 0 && args.tab.length <= 128 ? {tab_ref:args.tab} : null;
    case 'act': {
      if (!Array.isArray(args.steps) || args.steps.length < 1 || args.steps.length > 5) return null;
      const translatedSteps = [];
      for (const input of args.steps) {
        if (!isObject(input)) return null;
        const {progress,...step} = input;
        if ('progress' in input && (!validProgress(progress) || 'kind' in step || 'secure_fill' in step)) return null;
        const extra = progress === undefined ? {} : {progress};
        const newStep = translateBrowserV3Step(step);
        if (newStep) {translatedSteps.push({...newStep,...extra});continue;}
        let translated;
        if ('kind' in step) {
          if (!validBrowserViewStep(step)) return null;
          translatedSteps.push(step);
          continue;
        }
        if (Object.hasOwn(step,'secure_fill')) {
          if (!matchesInput(browserSecureFillInput,step) || !isObject(step.secure_fill)) return null;
          translatedSteps.push({kind:'secure_fill',target_ref:step.secure_fill.ref,fill_kind:step.secure_fill.kind});
          continue;
        }
        if ('navigate' in step && Object.keys(step).length === 1) translated = {kind:'navigate',target_ref:step.navigate};
        else if ('click' in step && Object.keys(step).length === 1) translated = {kind:'click',target_ref:step.click};
        else if ('type' in step && Object.keys(step).length === 2 && 'text' in step) {
          if (!matchesInput(browserV3TextInput,step.text)) return null;
          translated = {kind:'fill_text',target_ref:step.type,text:step.text};
        } else if ('select' in step && Object.keys(step).length === 2 && 'value' in step) {
          translated = {kind:'select',target_ref:step.select,option_ref:step.value};
        } else if ('scroll' in step && Object.keys(step).length === 1 && (step.scroll === 'up' || step.scroll === 'down')) {
          translated = {kind:'scroll',direction:step.scroll,viewport_steps:1};
        } else return null;
        if (!matchesInput(stepSchema,translated)) return null;
        translatedSteps.push({...translated,...extra});
      }
      if (translatedSteps.some(validBrowserViewStep) && !translatedSteps.every(validBrowserViewStep)) return null;
      if (!companionBatchSemantics(translatedSteps)) return null;
      if (translatedSteps.some(isNewBrowserStep)) {
        if (!validBrowserV3Batch(translatedSteps) || translatedSteps.some(isSecureFillStep)) return null;
        // The queue must extract this marker into the signed command envelope.
        return {protocol_version:3,steps:translatedSteps};
      }
      return {steps:translatedSteps};
    }
    default: return null;
  }
}
