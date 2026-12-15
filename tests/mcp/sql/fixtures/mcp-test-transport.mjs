import assert from 'node:assert/strict';

// As in the unit MCP registration tests, schemas stand in only for transport
// registration. buildServer still registers and executes the production tools.
const schema = new Proxy(() => schema, {
  get: (_, key) => key === '~standard'
    ? {jsonSchema: {input: () => ({}), output: () => ({})}}
    : schema,
});
export const z = schema;

export class McpServer {
  tools = new Map();

  registerTool(name, options, callback) {
    this.tools.set(name, callback);
  }
}

export function createMcpHandler(buildServer) {
  const server = buildServer();
  return {
    async fetch(request) {
      const {jsonrpc, id, method, params} = await request.json();
      assert.equal(jsonrpc, '2.0');
      assert.equal(method, 'tools/call');
      const callback = server.tools.get(params.name);
      assert.ok(callback, 'Expected registered MCP tool ' + params.name);
      const result = await callback(params.arguments, {mcpReq: request});
      return Response.json({jsonrpc, id, result});
    },
  };
}
