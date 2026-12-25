import { beforeEach, describe, expect, it, vi } from 'vitest'
import { workflowStore } from '../../../src/data/workflows'
import plans from '../../../contracts/v3/workflow-plan.fixtures.json'

const state = vi.hoisted(() => ({ owner: 'fixture-owner', generation: 1, beta: true, rpc: vi.fn(), check: vi.fn() }))
vi.mock('../../../src/data/authBoundary', async original => ({
  ...await original<typeof import('../../../src/data/authBoundary')>(),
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
  it('discovers only current owner-approved Drive sessions and strips unrelated metadata',async () => {
    const context={browser_session_ref:run,participant_ref:'main-current',generation:4,
      expires_at:new Date(Date.now()+60000).toISOString()}
    state.rpc.mockResolvedValueOnce({data:{...context,page:'omit'}}).mockResolvedValueOnce({data:null})
      .mockResolvedValueOnce({data:{...context,expires_at:'2020-01-01T00:00:00Z'}})
    const store=workflowStore(task)
    expect(await store.phoneContext()).toEqual(context)
    expect(state.rpc.mock.calls[0]).toEqual(['workflow_phone_context',{p_task:task}])
    expect(await store.phoneContext()).toBeNull()
    await expect(store.phoneContext()).rejects.toThrow()
    state.beta=false
    await expect(store.phoneContext()).rejects.toThrow()
    expect(state.rpc).toHaveBeenCalledTimes(3)
  })
  it('hands off one frozen input set only on an explicit manual start',async () => {
    state.rpc.mockResolvedValue({data:run})
    const store=workflowStore(task)
    const inputs={limit:10,again:false}
    const result=store.start({...input,inputs})
    inputs.limit=99
    expect(await result).toBe(run)
    expect(state.rpc.mock.calls[0][0]).toBe('workflow_start_inputs')
    expect(state.rpc.mock.calls[0][1].p_inputs).toEqual({limit:10,again:false})
    expect(state.rpc.mock.calls[0][1]).not.toHaveProperty('p_scheduled')
    await expect(store.start({...input,inputs,scheduled:true})).rejects.toThrow()
    await expect(store.start({...input,inputs:{limit:NaN}})).rejects.toThrow()
    await expect(store.start({...input,inputs:{label:' '.repeat(32)}})).rejects.toThrow()
    expect(state.rpc).toHaveBeenCalledTimes(1)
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

describe('OS-L70 owner projection and controls', () => {
  const projection = {
    run_id:run,plan_id:'fixture-plan',revision:1,epoch:1,generation:4,version:2,
    state:'pending',node_id:'review',loop_path:[0],deadline:'2030-01-02T00:00:00Z',
    next_wake:null,stale:false,owner_paused:false,can_resume:false,
    events:[{version:2,at:'2029-01-01T01:00:00Z',state:'pending',node_id:'review'}],
    effects:[{node_id:'preview',operation:'stage',state:'received',result_ref:'fixture-result'}],
    decision:{id:'request-ref',revision:2,digest:'c'.repeat(64)},
  }
  const checkpoints = {state:'pending',node_id:'review',loop_path:[0],steps:5,value_ref:'checkpoint-ref'}
  const receipt = {run_id:run,generation:4,epoch:1,from_version:2,version:4,checkpoint:checkpoints,
    controls:[{version:3,kind:'owner_pause',epoch:1},{version:4,kind:'owner_resume',epoch:1}]}
  beforeEach(()=>{
    state.rpc.mockReset()
    state.owner='fixture-owner'
    state.generation=1
    state.beta=true
  })
  it('offers owner history, scoped read, pause and Stop when rollout is withdrawn, keeping Resume gated',async()=>{
    const store=workflowStore(task)
    state.beta=false
    state.rpc.mockResolvedValueOnce({data:[projection]}).mockResolvedValueOnce({data:[]})
      .mockResolvedValueOnce({data:[{plan:valid(),enabled:true}]}).mockResolvedValueOnce({data:true}).mockResolvedValueOnce({data:2})
    expect(await store.runs(run)).toEqual([projection])
    expect(await store.runs()).toEqual([])
    expect(await store.read('fixture-plan',1)).toEqual({plan:valid(),enabled:true})
    await store.setPaused(run,1,2,true)
    await expect(store.setPaused(run,1,3,false)).rejects.toThrow()
    expect(await store.stop(run)).toBe(2)
    expect(state.rpc.mock.calls[0]).toEqual(['workflow_run_views',{p_task:task,p_run:run}])
    expect(state.rpc.mock.calls[1]).toEqual(['workflow_run_views',{p_task:task,p_run:null}])
    expect(state.rpc.mock.calls[3]).toEqual(['workflow_set_paused',{p_task:task,p_run:run,p_epoch:1,p_version:2,p_paused:true}])
    expect(state.rpc).toHaveBeenCalledTimes(5)
  })
  it('accepts only current owner run and exact projection fields without unconfirmed outputs',async()=>{
    const store=workflowStore(task)
    for (const bad of [
      {...projection,run_id:run.slice(0,-1)+'5'},
      {...projection,input_ref:'snapshot-1'},
      {...projection,decision:{...projection.decision,digest:'wrong'}},
      {...projection,decision:{...projection.decision,profile:'private'}},
      {...projection,stale:true},
      {...projection,effects:[{...projection.effects[0],state:'claimed'}]},
      {...projection,events:[{...projection.events[0],command:{}}]},
    ]) {
      state.rpc.mockResolvedValueOnce({data:[bad]})
      await expect(store.runs(run)).rejects.toThrow()
    }
    state.rpc.mockImplementationOnce(async()=>{state.generation++;return {data:[projection]}})
    await expect(store.runs(run)).rejects.toThrow()
  })
  it('requires an exact pause/resume receipt or null, rejects gaps, stale epochs and worker transitions',async()=>{
    const store=workflowStore(task)
    state.rpc.mockResolvedValueOnce({data:receipt}).mockResolvedValueOnce({data:null})
    expect(await store.controlReceipt(run,2)).toEqual(receipt)
    expect(state.rpc).toHaveBeenLastCalledWith('workflow_control_receipt',{p_task:task,p_run:run,p_from_version:2})
    expect(await store.controlReceipt(run,2)).toBeNull()
    for (const bad of [
      {...receipt,version:5}, {...receipt,epoch:2}, {...receipt,from_version:0},
      {...receipt,checkpoint:{...checkpoints,state:'paused'}},
      {...receipt,controls:[{...receipt.controls[0],kind:'worker'},receipt.controls[1]]},
      {...receipt,controls:[receipt.controls[0],{...receipt.controls[1],version:5}]},
    ]) {
      state.rpc.mockResolvedValueOnce({data:bad})
      await expect(store.controlReceipt(run,2)).rejects.toThrow()
    }
  })
  it('validates command identity and counters and rejects stale controls',async()=>{
    const store=workflowStore(task)
    await expect(store.runs('wrong')).rejects.toThrow()
    await expect(store.controlReceipt(run,-1)).rejects.toThrow()
    await expect(store.setPaused(run,-1,0,true)).rejects.toThrow()
    await expect(store.setPaused(run,0,1.5,true)).rejects.toThrow()
    expect(state.rpc).not.toHaveBeenCalled()
    state.rpc.mockResolvedValueOnce({data:false}).mockResolvedValueOnce({data:true})
    await expect(store.setPaused(run,1,0,false)).rejects.toThrow()
    await expect(store.setPaused(run,1,1,false)).resolves.toBeUndefined()
  })
})
