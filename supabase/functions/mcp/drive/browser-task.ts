import opening from '../../../../contracts/v3/browser-opening.schema.json' with {type:'json'};
import {isObject,matchesInput,type InputSchema,type JsonObject} from '../life-schema.ts';

const nullable=(field:Record<string,unknown>,type:'integer'|'string'):InputSchema=>
  ({oneOf:[{...field,type},{const:null}]});
const fields=opening.properties;
export const openingInput:InputSchema={type:'object',additionalProperties:false,required:opening.required,
  properties:{source_kind:{enum:fields.source_kind.enum},opener_ref:nullable(fields.opener_ref,'string'),
    opener_version:nullable(fields.opener_version,'integer')}};
export const browserTaskFields={
  task_ref:{type:'string',minLength:8,maxLength:96,pattern:'^[A-Za-z0-9_-]{8,96}$'},
  generation:{type:'integer',minimum:1,maximum:2147483647},
} satisfies Record<string,InputSchema>;
export const extendedBrowserArgs=(args:JsonObject)=>'opening' in args || 'task_ref' in args || 'generation' in args;
export function validTaskFields(args:JsonObject) {
  return !('task_ref' in args || 'generation' in args) ||
    matchesInput(browserTaskFields.task_ref,args.task_ref) && matchesInput(browserTaskFields.generation,args.generation);
}
function validOpening(value:unknown) {
  return matchesInput(openingInput,value) && isObject(value) && (value.source_kind==='standalone'?
    value.opener_ref===null && value.opener_version===null : value.opener_ref!==null && value.opener_version!==null);
}
const tabCount=(steps:unknown)=>Array.isArray(steps)?steps.filter(s=>isObject(s)&&s.kind==='tab_open').length:0;
export function validBrowserContext(args:JsonObject) {
  const opens=tabCount(args.steps);
  return validTaskFields(args) && (args.opening===undefined ? !opens || args.task_ref===undefined :
    opens===1 && validOpening(args.opening));
}
export function bindBrowserContext(op:string,args:JsonObject,wire:JsonObject|null) {
  if (!wire || 'profile' in args || 'override_kind' in args) return null;
  if (!extendedBrowserArgs(args)) return wire;
  // Task reads are served by the server under the original binding;
  // protocol_version marks admission, not a new phone command kind.
  if (op==='next' || op==='tabs') return validTaskFields(args) && args.task_ref!==undefined && !('opening' in args)?
    {protocol_version:3,task_ref:args.task_ref,generation:args.generation}:null;
  if (!validTaskFields(args) || !['act','snapshot','screenshot'].includes(op)) return null;
  const task=args.task_ref!==undefined;
  const context=args.opening??(task && tabCount(wire.steps)>0?
    {source_kind:'standalone',opener_ref:null,opener_version:null}:undefined);
  if ('opening' in args && !validOpening(args.opening)) return null;
  const bound:JsonObject={...(op==='snapshot' && {scope:'viewport',from:0}),...wire,protocol_version:3,
    ...(task && {task_ref:args.task_ref,generation:args.generation}),...(context && {opening:context})};
  return validBrowserContext(bound)?bound:null;
}
