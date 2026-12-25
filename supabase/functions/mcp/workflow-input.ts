import type { InputSchema } from './life-schema.ts'

const ref = { type: 'string', pattern: '^[A-Za-z0-9_-]{8,96}$' } as const
const id = { type: 'string', format: 'uuid' } as const
const counter = { type: 'integer', minimum: 0, maximum: 2147483647 } as const
const binding = {
  binding_id: id,
  provider: { enum: ['codex','claude_code'] },
  mode: { enum: ['pull','manual'] },
  installation_ref: ref, workspace_ref: ref, host_task_ref: ref,
} as const
const report = { ...binding, lease_id: id, request_id: id, revision: counter, epoch: counter }
function required(properties: Record<string, InputSchema>): InputSchema {
  return { type: 'object', additionalProperties: false, properties, required: Object.keys(properties) }
}

// A pickup changes the requested delivery cadence only. The outer binding,
// admission, lease and report remain the ordinary workflow protocol.
const pickupScope = { protocol_version: { const: 3 }, request_id: id } as const
const pickup: InputSchema = { type: 'object', oneOf: [
  required({ ...pickupScope, mode: { enum: ['manual','active'] } }),
  required({ ...pickupScope, mode: { const: 'scheduled' }, next_at: { type: 'string', format: 'date-time' } }),
] }

export const workflowTools = {
  'workflow.claim': {
    description: 'Pick up one due workflow start, consultation or synthetic test in the attached workspace. Optional pickup scopes a single reviewed request. No Inbox lease.',
    inputSchema: { type: 'object', oneOf: [required(binding), required({ ...binding, pickup })] },
  },
  'workflow.report': {
    description: 'Report one approved result reference or quota for this workflow lease. Echo only the synthetic test reference during setup.',
    inputSchema: { type: 'object', oneOf: [
      required({ ...report, outcome: { const: 'ok' }, result_ref: ref }),
      required({ ...report, outcome: { const: 'quota' } }),
      // OS-L89 is an opt-in extension of a leased consultation only.
      required({ ...report, outcome: { const: 'ok' }, result_ref: ref,
        proposal: { type: 'object', minProperties: 2, maxProperties: 3 } }),
    ] },
  },
} as const
export type WorkflowTool = keyof typeof workflowTools
export function isWorkflowTool(name: string): name is WorkflowTool {
  return Object.hasOwn(workflowTools, name)
}
