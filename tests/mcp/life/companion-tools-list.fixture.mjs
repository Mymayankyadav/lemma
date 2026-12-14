import legacy from '../../fixtures/cobrowse/tools-list.json' with {type:'json'};

// Retain every prior catalog field. Only the Part M view additions change.
const catalog = structuredClone(legacy);
// The companion fields are in the connector instructions, not in discovery: previewing them put the
// catalog over its 8,000-byte limit. Admission still validates every field of the closed variants.
catalog.find(tool => tool.name === 'browser_request_site').description = legacy.find(tool => tool.name === 'browser_request_site').description
  .replace(' Phone decides; retry ID.','');
const fields = catalog.find(tool => tool.name === 'browser_act').inputSchema
  .properties.steps.items.oneOf[3].properties;
fields.kind.enum.push('ask_owner');

export default catalog;
