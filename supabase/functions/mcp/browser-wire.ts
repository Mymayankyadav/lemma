import command from '../../../contracts/v1/device-command.schema.json' with {type: 'json'};
import result from '../../../contracts/v1/device-result.schema.json' with {type: 'json'};
import steps from '../../../contracts/v1/browser-step.schema.json' with {type: 'json'};
import common from '../../../contracts/v1/common.schema.json' with {type: 'json'};
import {isObject, matchesInput, type InputSchema, type JsonObject} from './life-schema.ts';

type Contract = InputSchema & {$id: string};
const documents = new Map<string, Contract>([command, result, steps, common].map(doc => [doc.$id, doc as unknown as Contract]));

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
  return (wire: unknown) => matchesInput(projection,wire);
}
export const validDeviceCommand = (wire: unknown) => matchesInput(commandSchema,wire);
export const validDeviceResult = (wire: unknown) => matchesInput(resultSchema,wire);

const outputKinds: Record<string, readonly string[]> = {
  attach:['session'],next:['ack','snapshot'],snapshot:['snapshot'],tabs:['tabs'],history:['history'],act:['steps'],
};

export function resultForBrowserCommand(command: JsonObject, wire: unknown): wire is JsonObject {
  if (!isObject(wire) || wire.command_id !== command.command_id || !validDeviceResult(wire) ||
      !isObject(wire.payload) || typeof command.kind !== 'string') return false;
  const payload = wire.payload;
  if (wire.outcome === 'done' && (typeof payload.kind !== 'string' || !outputKinds[command.kind]?.includes(payload.kind))) return false;
  if (payload.kind === 'snapshot' && (!isObject(payload.document) || payload.document.session_id !== command.session_id)) return false;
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
    case 'next': return args.after === undefined || args.after === 0 ? {} : null;
    case 'snapshot':
      return args.tab === undefined && args.ref === undefined && !args.screenshot && !args.sinceLast &&
        (args.scope === undefined || args.scope === 'viewport') ? {} : null;
    case 'tabs': return {};
    // The fixed history request can bound how many rows the phone returns. Its
    // response is filtered by the query before it is displayed to the chat.
    case 'history': return {limit:20};
    case 'act': {
      if (!Array.isArray(args.steps) || args.snapshotAfter === true) return null;
      const translatedSteps = [];
      for (const step of args.steps) {
        if (!isObject(step)) return null;
        let translated;
        if ('click' in step) translated = {kind:'click',target_ref:step.click};
        else if ('type' in step && step.submit !== true) {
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
