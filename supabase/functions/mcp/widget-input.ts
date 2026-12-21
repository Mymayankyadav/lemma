export const widgetTool = {
  description: 'Propose an immutable widget for owner review. Supply one JSON string with id, revision, host_version 1, manifest (title, purpose, history_days, placements), inputs, calculation and layout JSON strings, fixtures and output. Fixtures take sample zero, boundary or missing and expect. Never include owner values. No publishing or grants.',
  inputSchema: {
    type: 'object', additionalProperties: false, required: ['package'],
    properties: {package: {type:'string',minLength:2,maxLength:65536}},
  },
} as const
