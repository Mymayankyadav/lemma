import { beforeEach, describe, expect, it, vi } from 'vitest'
import { workflowStore } from '../../../src/data/workflows'
import plans from '../../../contracts/v3/workflow-plan.fixtures.json'

const state = vi.hoisted(() => ({ owner: 'fixture-owner', generation: 1, beta: true, rpc: vi.fn(), check: vi.fn() }))
vi.mock('../../../src/data/authBoundary', () => ({
  authGeneration: () => state.generation, authOwner: () => state.owner,
}))
vi.mock('../../../src/data/mode', () => ({ getMode: () => 'live' }))
vi.mock('../../../src/flags', () => ({ isFlagOn: (name: string) => name === 'workflows' && state.beta }))
vi.mock('../../../src/data/money/session', () => ({
  getMoneyOwnerSession: async () => ({
    owner: state.owner, sessionId: 'fixture-session', assertCurrent: state.check, client: { rpc: state.rpc },
  }),
}))

const run = '20000000-0000-4000-8000-000000000001'
const task = 'fixture-task'
const input = {
  plan_id: 'fixture-plan', revision: 1, slot: 'calendar:1', due_ms: Date.now(), participant: 'fixture-participant',
  binding_id: 'fixture-binding', grant_expires_ms: Date.now() + 600000, input_ref: 'fixture-values',
}
const valid = () => JSON.parse(JSON.stringify(plans.valid[0]))

describe('OS-L70 workflow owner session', () => {
  beforeEach(() => {
    state.rpc.mockReset()
    state.owner = 'fixture-owner'
    state.generation = 1
    state.beta = true
  })
  it('validates before publish, pins the slot, and leaves owner selection to the server', async () => {
    const store = workflowStore(task)
    state.rpc.mockResolvedValueOnce({ data: 1 }).mockResolvedValueOnce({ data: run })
    expect(await store.publish(valid())).toBe(1)
    expect(await store.start(input)).toBe(run)
    expect(state.rpc).toHaveBeenCalledWith('workflow_publish', { p_task: task, p_plan: valid() })
    expect(state.rpc.mock.calls[1][1]).toEqual({
      p_task: task, p_plan: input.plan_id, p_revision: 1, p_slot: input.slot, p_participant: input.participant,
      p_binding: input.binding_id, p_input_ref: input.input_ref, p_scheduled: false,
      p_due: new Date(input.due_ms).toISOString(), p_grant_expires: new Date(input.grant_expires_ms).toISOString(),
    })
  })
  it('reads immutable revisions and pauses schedules independently of publishing', async () => {
    const store = workflowStore(task)
    const record = { plan: valid(), enabled: false }
    state.rpc.mockResolvedValueOnce({ data: [record] }).mockResolvedValueOnce({ data: [record] })
      .mockResolvedValueOnce({ data: [] }).mockResolvedValueOnce({ data: true }).mockResolvedValueOnce({ data: false })
    expect(await store.list()).toEqual([record])
    expect(await store.read(input.plan_id, 1)).toEqual(record)
    expect(await store.read(input.plan_id, 2)).toBeNull()
    expect(await store.setEnabled(input.plan_id, 1, true)).toBe(true)
    state.beta = false
    expect(await store.setEnabled(input.plan_id, 1, false)).toBe(false)
    await expect(store.setEnabled(input.plan_id, 1, true)).rejects.toThrow()
  })
  it('rejects malformed plans and expired grants before calling RPC', async () => {
    const store = workflowStore(task)
    await expect(store.publish({ ...valid(), plan_version: 3 })).rejects.toThrow()
    await expect(store.start({ ...input, grant_expires_ms: 0 })).rejects.toThrow()
    expect(state.rpc).not.toHaveBeenCalled()
  })
  it('keeps Stop available during flag rollback and rejects a stale owner', async () => {
    const store = workflowStore(task)
    state.beta = false
    await expect(store.publish(valid())).rejects.toThrow()
    await expect(store.start(input)).rejects.toThrow()
    state.rpc.mockResolvedValue({ data: 1 })
    expect(await store.stop(run)).toBe(1)
    state.generation++
    await expect(store.stop(run)).rejects.toThrow()
    expect(state.rpc).toHaveBeenCalledTimes(1)
  })
  it('discards a receipt after a sign-in switch or a malformed response', async () => {
    state.rpc.mockResolvedValueOnce({ data: 2 })
    await expect(workflowStore(task).publish(valid())).rejects.toThrow(/revision/)
    state.rpc.mockImplementationOnce(async () => {
      state.owner = 'changed'
      return { data: run }
    })
    await expect(workflowStore(task).start(input)).rejects.toThrow()
  })
})
