import command from '../../../contracts/v1/device-command.schema.json' with {type: 'json'};
import result from '../../../contracts/v1/device-result.schema.json' with {type: 'json'};
import steps from '../../../contracts/v1/browser-step.schema.json' with {type: 'json'};
import common from '../../../contracts/v1/common.schema.json' with {type: 'json'};
import lookup from '../../../contracts/v1/lookup.schema.json' with {type:'json'};
import siteAccessRequest from '../../../contracts/v2/site-access-request.schema.json' with {type:'json'};
import siteAccessRevoke from '../../../contracts/v2/site-access-revoke.schema.json' with {type:'json'};
import siteAccessList from '../../../contracts/v2/site-access-list.schema.json' with {type:'json'};
import {siteAccessListSemantics,siteAccessSnapshotSemantics} from '../../../contracts/v2/site-access-list.validate.ts';
import {isObject, matchesInput, type InputSchema, type JsonObject} from './life-schema.ts';

type Contract = InputSchema & {$id: string};
const documents = new Map<string, Contract>([command,result,steps,common,lookup,siteAccessRequest,siteAccessRevoke,siteAccessList]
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
export function phonePayload(schema: unknown, document: string) {
  const projection = inline(schema as InputSchema,document);
  return (wire: unknown) => matchesInput(projection,wire) && (document !== siteAccessList.$id ||
    !isObject(wire) || ('sites' in wire ? siteAccessListSemantics(wire) :
      'payload' in wire ? siteAccessSnapshotSemantics(wire.payload) :
        'installed' in wire ? siteAccessSnapshotSemantics(wire) : true));
}
export const validDeviceCommand = (wire: unknown) => matchesInput(commandSchema,wire);
const validSiteRefusal = phonePayload(siteAccessRequest.$defs.BrowserRefused,siteAccessRequest.$id);
export const validDeviceResult = (wire: unknown) => matchesInput(resultSchema,wire) || validSiteRefusal(wire);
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

const outputKinds: Record<string, readonly string[]> = {
  attach:['session'],next:['ack','snapshot'],snapshot:['snapshot'],tabs:['tabs'],history:['history'],act:['steps'],
};

export function resultForBrowserCommand(command: JsonObject, wire: unknown): wire is JsonObject {
  if (!isObject(wire) || wire.command_id !== command.command_id || !validDeviceResult(wire) ||
      !isObject(wire.payload) || typeof command.kind !== 'string') return false;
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
    const steps = isObject(command.args) ? command.args.steps : undefined;
    if (command.kind !== 'act' || !Array.isArray(steps) || payload.results.length > steps.length ||
        (wire.outcome === 'done' && payload.results.length !== steps.length) ||
        !payload.results.every((step,index) => isObject(step) && step.step_index === index)) return false;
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
