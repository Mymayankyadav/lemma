import test from 'node:test'
import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import { workflowWorker } from '../../../supabase/functions/mcp/drive/workflows.ts'
import fixtures from '../../../contracts/v3/workflow-advance.fixtures.json' with { type: 'json' }

const [batch] = fixtures.valid
const caller = { owner: randomUUID(), client: randomUUID(), session: randomUUID(), expiresAt: Math.floor(Date.now() / 1000) + 600 }
const task = 'task-test'
const member = {
  kind: 'participant', ref: 'member-1', task, role: 'main', display_name: 'Runner',
  host_capabilities: [], state: 'active', epoch: 1, joined: new Date().toISOString(),
}
const lease = {
  run_id: batch.run_id, binding_id: batch.binding_id, plan_id: 'demo', revision: 1,
  epoch: 0, version: 0, lease_id: batch.lease_id, lease_until: new Date(Date.now() + 30000).toISOString(),
  deadline: new Date(Date.now() + 90000).toISOString(), checkpoint: batch.checkpoint,
  pending: [{ ...batch.requests[0], delivery_id: randomUUID(), assignment_id: randomUUID(),
    expires_at: new Date(Date.now() + 30000).toISOString() }],
}
const receipt = {
  run_id: batch.run_id, version: 1, epoch: 0, event_id: batch.event_id, deliveries: [randomUUID()],
}

function adapter({ identity = caller, participant = member, claim = lease, result = receipt, denied = false } = {}) {
  const calls = []
  const controller = new AbortController()
  const db = { async rpc(name, args) {
    calls.push({ name, args })
    if (name === 'drive_task_member') return { data: participant, error: null }
    if (denied || args.p_owner !== caller.owner || args.p_client !== caller.client ||
       (name === 'workflow_claim' ? args.p_epoch : args.p_batch.epoch) !== 0) return { error: { code: '42501' } }
    return { data: name === 'workflow_claim' ? claim : result, error: null }
  } }
  return { calls, controller, worker: workflowWorker(db, identity, task, batch.binding_id, controller.signal) }
}

test('OS-L70 derives identity from the verified caller and returns only scoped delivery fields', async () => {
  const { worker, calls } = adapter({ claim: { ...lease, unrelated: 'omit' } })
  const row = await worker.claim(batch.run_id, 0)
  assert.equal(row.lease_id, batch.lease_id)
  assert.equal(row.pending[0].delivery_id, lease.pending[0].delivery_id)
  assert.equal(Object.hasOwn(row, 'unrelated'), false)
  assert.deepEqual(calls[1], { name: 'workflow_claim', args: {
    p_owner: caller.owner, p_client: caller.client, p_task: task,
    p_run: batch.run_id, p_epoch: 0, p_binding: batch.binding_id,
  } })
  assert.deepEqual(await worker.advance(batch), receipt)
  assert.deepEqual(await worker.advance(batch), receipt)
  assert.equal(await adapter({ claim: null }).worker.claim(batch.run_id, 0), null)
})

test('OS-L70 rejects wrong binding and malformed transitions before a database call', async () => {
  const { worker, calls } = adapter()
  for (const input of [...fixtures.invalid, { ...batch, binding_id: 'other-binding' }, { ...batch, owner: caller.owner }]) {
    await assert.rejects(worker.advance(input))
  }
  assert.equal(calls.length, 0)
})

test('OS-L70 rejects inactive, wrong-role and foreign participants, expired callers, grants and old epochs', async () => {
  for (const context of [
    { participant: { ...member, state: 'revoked' } },
    { participant: { ...member, role: 'reviewer' } },
    { identity: { ...caller, owner: randomUUID() } },
    { identity: { ...caller, expiresAt: 1 } },
    { denied: true },
  ]) {
    const { worker } = adapter(context)
    await assert.rejects(worker.claim(batch.run_id, 0))
    await assert.rejects(worker.advance(batch))
  }
  const { worker } = adapter()
  await assert.rejects(worker.claim(batch.run_id, 1), /refused/)
  await assert.rejects(worker.advance({ ...batch, epoch: 1 }), /refused/)
})

test('OS-L70 rejects expired grants or deliveries and mismatched database receipts', async () => {
  for (const changed of [
    { binding_id: 'other-binding' }, { version: -1 }, { lease_until: new Date(0).toISOString() },
    { pending: [{ ...lease.pending[0], expires_at: new Date(0).toISOString() }] },
  ]) {
    const { worker } = adapter({ claim: { ...lease, ...changed } })
    await assert.rejects(worker.claim(batch.run_id, 0))
  }
  for (const changed of [{ epoch: 2 }, { event_id: randomUUID() }, { version: 4 }, { deliveries: [] }]) {
    const { worker } = adapter({ result: { ...receipt, ...changed } })
    await assert.rejects(worker.advance(batch), /receipt/)
  }
})

test('OS-L70 aborts before membership and never exposes Stop or direct table access', async () => {
  const { worker, controller, calls } = adapter()
  assert.deepEqual(Object.keys(worker).sort(), ['advance', 'claim'])
  controller.abort()
  await assert.rejects(worker.claim(batch.run_id, 0))
  assert.equal(calls.length, 0)
})
