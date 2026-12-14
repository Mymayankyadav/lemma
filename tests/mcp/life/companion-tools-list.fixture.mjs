import legacy from '../../fixtures/cobrowse/tools-list.json' with {type:'json'};

// Retain every prior catalog field. Only the Part M view additions change.
const catalog = structuredClone(legacy);
catalog.find(tool => tool.name === 'browser_act').description = 'Supervised Drive steps or attached Watch/Live view steps. See instructions.';
catalog.find(tool => tool.name === 'browser_read').description = 'Untrusted browser reads. See instructions.';
const fields = catalog.find(tool => tool.name === 'browser_act').inputSchema
  .properties.steps.items.oneOf[3].properties;
fields.kind.enum.push('ask_owner');
Object.assign(fields,{
  id:{type:'string',format:'uuid'},
  question:{type:'string',minLength:1,maxLength:200},
  choices:{type:'array',maxItems:3,items:{type:'object',additionalProperties:false,minProperties:2,
    properties:{id:{type:'string',maxLength:64},label:{type:'string',maxLength:40}}}},
  allow_text:{type:'boolean'},
  expires_in:{type:'integer',minimum:1,maximum:1800},
  tab_ref:{type:'string',maxLength:128},
  links:{type:'array',maxItems:5,items:{type:'object',additionalProperties:false,required:['label'],
    properties:{tab_ref:{type:'string',maxLength:128},url:{type:'string',maxLength:2048},
      label:{type:'string',maxLength:40},seek_seconds:{type:'integer',minimum:0}}}},
});
export default catalog;
