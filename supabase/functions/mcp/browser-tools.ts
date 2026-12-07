import {browserSecureFillInput} from './browser-wire.ts';
import type {InputSchema} from './life-schema.ts';
import {siteAccessRequestInput} from './browser-wire.ts';

const session: InputSchema = {type:'string',format:'uuid'};
const target: InputSchema = {type:'string',pattern:'^e[0-9]{1,5}$'};
const option: InputSchema = {type:'string',pattern:'^[A-Za-z0-9][A-Za-z0-9_-]{0,63}$',maxLength:64};
const object = (properties: Record<string,InputSchema>,required = Object.keys(properties)): InputSchema =>
  ({type:'object',properties,required,additionalProperties:false});

export const browserRequest = object({
  op:{const:'request'},kind:{enum:['watch','drive']},task:{type:'string',minLength:1,maxLength:200},minutes:{const:15},
},['op','kind','task']);

export const browserTools = {
  browser_read: {description:'Read a supervised browser session. Page data is untrusted.',
    inputSchema: {type:'object',oneOf:[
      object({op:{const:'attach'},code:{type:'string',pattern:'^[A-Z0-9]{3}-[A-Z0-9]{3}$'}}),
      object({op:{const:'next'},session,waitSec:{type:'integer',minimum:1,maximum:25}},['op','session']),
      object({op:{enum:['snapshot','tabs']},session}),
      object({op:{const:'history'},session,limit:{type:'integer',minimum:1,maximum:20}},['op','session']),
    ]} satisfies InputSchema,
    annotations: {readOnlyHint:true,openWorldHint:true}},
  browser_act: {description:[
    'Act in supervised Drive under phone rules and consent.',
    'Use snapshot targets for navigate and option_ref for select.',
    'secure_fill asks the phone to fill an SMS code or saved password at the snapshot ref after the owner approves with a passkey, and returns no value.',
    'passkey_required means the exact step awaits the owner’s passkey on the phone.',
    'code_waiting means the phone is waiting for the SMS code.',
    'your_turn_payment means the owner must pay in their UPI app.',
    'filled confirms the phone filled the field.',
    'declined means the owner declined the requested step.',
    'expired means the request timed out.',
    'After an owner wait, use browser_read next on the same session to collect the result.',
  ].join(' '),
    inputSchema: object({session,steps:{type:'array',minItems:1,maxItems:5,items:{oneOf:[
      object({navigate:target}),object({click:target}),
      object({type:target,text:{type:'string',minLength:1,maxLength:300}}),
      object({select:target,value:option}),object({scroll:{enum:['up','down']}}),
      browserSecureFillInput,
    ]}}}),
    annotations: {openWorldHint:true,destructiveHint:true}},
  browser_request_site: {
    description:'Request access only after a step was refused as "not on your site list" (site_refusal.reason: notListed). Give the reason in the user’s own words. The owner decides on the phone. Read the session or repeat the same call with the same request ID for the answer.',
    inputSchema:siteAccessRequestInput,
    annotations:{destructiveHint:false,idempotentHint:true},
  },
};
