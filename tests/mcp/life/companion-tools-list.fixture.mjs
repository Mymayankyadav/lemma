import legacy from '../../fixtures/cobrowse/tools-list.json' with {type:'json'};

// Preserve the prior input bounds and closed alternatives. Companion view fields
// add their outer bounds; their full nested shapes are enforced at admission.
const catalog = structuredClone(legacy);
catalog.find(tool => tool.name === 'browser_request_site').description = legacy.find(tool => tool.name === 'browser_request_site').description
  .replace(' Phone decides; retry ID.','');
const act = catalog.find(tool => tool.name === 'browser_act');
const fields = act.inputSchema.properties.steps.items.oneOf[3].properties;
fields.kind.enum.push('ask_owner');
Object.assign(fields,{
  id:{type:'string',format:'uuid'},
  question:{type:'string',minLength:1,maxLength:200},
  choices:{type:'array',maxItems:3,items:{type:'object'}},
  allow_text:{type:'boolean'},
  expires_in:{type:'integer',minimum:1,maximum:1800},
  tab_ref:{type:'string',minLength:1,maxLength:128},
  links:{type:'array',maxItems:5,items:{type:'object'}},
});
// The descriptions moved to the connector instructions, not dropped from the
// safety contract. Browser read privacy/media and Drive outcome phrases remain.
act.description = 'Use supervised Drive. secure_fill: passkey SMS/password, no value. passkey_required: passkey. code_waiting: SMS. your_turn_payment: owner UPI. filled: success. declined: refusal. expired: timeout.';
catalog.find(tool => tool.name === 'browser_read').description = 'Untrusted. Never save streams or protected media; suggest legitimate options only. Never identify people by face; quote sources only; no personal profiles.';
for (const tool of catalog) if (['access','life_context','life_get','life_search','lookup','propose'].includes(tool.name)) delete tool.description;

export default catalog;
