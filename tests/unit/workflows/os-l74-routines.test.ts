import {afterEach, beforeEach, describe, expect, it, vi} from 'vitest'
import type {PlanRevision} from '../../../src/contracts'
import {publishAuth} from '../../../src/data/authBoundary'
import type {WorkflowOccurrence, WorkflowRunView} from '../../../src/data/workflows'
import {beginCapture} from '../../../src/data/workflows/capture'
import {phonePlan, startByName, startOnPhone, takeRoutineInputs} from '../../../src/data/workflows/routines'
import {blankPlan, newStep, replaceRows, resource, rows} from '../../../src/features/workflows/outline'
import {preview} from '../../../src/features/workflows/preview'
import {initialFields, propose} from '../../../src/features/workflows/proposal'
import type {Values} from '../../../src/workflows/interpreter'
import type {HostStatus} from '../../../src/workflows/hosts'
import {validatePlan} from '../../../src/workflows/plan'
import {groups, maxActions, recordWindow, windowMs, type Action} from '../../../src/workflows/routines/trace'

const owner = 'fixture-owner', task = 'fixture-task', participant = 'fixture-main'
const run = '20000000-0000-4000-8000-000000000001'
const binding = '30000000-0000-4000-8000-000000000001'
const future = '2099-01-01T00:00:00Z'
const shell = blankPlan('Routine')
const [start, end] = shell.root.nodes
const wait = newStep('wait',shell), transform = newStep('transform',shell)
const plan = replaceRows(shell, shell.root, [start, transform, wait, end])
function projection(version = 0): WorkflowRunView {
  return {run_id: run, plan_id: plan.plan_id, revision: 1, epoch: 0, generation: 1, version,
    state: 'running', node_id: 'start', loop_path: [], deadline: future, next_wake: null,
    stale: false, owner_paused: false, can_resume: false, events: [], effects: [], decision: null}
}
function fixture() {
  let live = projection(), saved = plan
  const host: HostStatus = {binding_id:binding, provider:'codex', mode:'pull', task_ref:task, state:'verified',
    workspace_ref:'test-space',host_task_ref:'host-task',installation_ref:'test-install',expires_at:future,
    last_success:null,last_pickup:null,retry_at:null,deadline:null,pending:0,phone_pending:0}
  const backend = {
    start: vi.fn(async (_input: WorkflowOccurrence) => run),
    read: vi.fn(async () => ({plan:saved,enabled:false})),
    runs: vi.fn(async () => [live]),
  }
  const access = {store: () => backend, hosts: async () => [host],
    tasks: async () => [{task_ref:task,participant_ref:participant,title:'Fixture',retention_until:future}]}
  return {access,backend,host,replace:(value:PlanRevision) => {saved = value},
    update:(patch:Partial<WorkflowRunView>) => { live = {...live,...patch} }}
}
const event = {owner,session:run,scope:'personal' as const,secret:false,related:true,
  evidence:true,node:transform.node_id,at:10}
const lease = {task,run,binding,plan:plan.plan_id,revision:1}

beforeEach(() => {
  history.replaceState(null,'','/?flags=workflows,workflowHosts')
  publishAuth({id:owner})
  sessionStorage.clear()
})
afterEach(() => {
  vi.useRealTimers()
  publishAuth(null)
  sessionStorage.clear()
  history.replaceState(null,'','/')
})

describe('selected history', () => {
  it('excludes Private, secrets, unrelated actions, another session and unknown steps', () => {
    let time = 10
    const writer = recordWindow(owner,run,plan,()=>true,()=>time)
    for (const invalid of [{scope:'private' as const},{secret:true},{related:false},{session:'other'},
      {owner:'other'},{node:'unrelated'},{at:11},{at:9}]) {
      expect(writer.append({...event,...invalid})).toBe(false)
    }
    expect(sessionStorage.length).toBe(0)
    expect(writer.append(event)).toBe(true)
    expect(JSON.stringify(sessionStorage)).not.toMatch(/fixture-owner|step1_transform|20000000|ready|Routine/)
    time += windowMs
    expect(writer.append({...event,at:time})).toBe(false)
    expect(writer.finish()).toHaveLength(1)
    writer.discard()
    expect(sessionStorage.length).toBe(0)
    expect(writer.finish()).toEqual([])
  })
  it('limits recording and drops late events after cancellation', () => {
    const writer = recordWindow(owner,run,plan,()=>true,()=>10)
    for (let i = 0; i < maxActions; i++) expect(writer.append(event)).toBe(true)
    expect(writer.append(event)).toBe(false)
    writer.discard()
    expect(writer.append(event)).toBe(false)
    expect(sessionStorage.length).toBe(0)
  })
  it('preserves the final eligible action at expiry without extending the recording window',async () => {
    vi.useFakeTimers({toFake:['Date']})
    const f = fixture()
    const capture = await beginCapture(f.backend,projection())
    const cutoff = Date.now() + windowMs
    vi.setSystemTime(cutoff)
    capture.endWindow()
    vi.setSystemTime(cutoff + 2)
    f.update({version:2,events:[
      {version:1,node_id:transform.node_id,state:'running',at:new Date(cutoff - 1).toISOString()},
      {version:2,node_id:wait.node_id,state:'running',at:new Date(cutoff + 1).toISOString()},
    ]})
    expect(await capture.update()).toEqual({count:1,done:true})
    expect(capture.finish()).toMatchObject([{kind:'transform'}])
    capture.discard()
  })
  it('consumes adjacent owner pause and resume versions without recording the restored checkpoint',async () => {
    const f = fixture()
    const baseline = {...projection(1),state:'waiting' as const,node_id:wait.node_id}
    f.update(baseline)
    const capture = await beginCapture(f.backend,baseline)
    const at = new Date().toISOString()
    const controls = (['paused','waiting','paused','waiting'] as const).map((state,i) =>
      ({version:i+2,state,node_id:wait.node_id,at}))
    f.update({version:5,events:controls})
    expect(await capture.update()).toEqual({count:0,done:false})
    expect(sessionStorage.length).toBe(0)
    const next = {version:6,state:'running' as const,node_id:transform.node_id,at}
    f.update({version:6,state:next.state,node_id:next.node_id,events:[...controls,next]})
    expect((await capture.update()).count).toBe(1)
    expect((await capture.update()).count).toBe(1)
    // Two actual executions on the same node are still two actions.
    f.update({version:7,events:[...controls,next,{...next,version:7}]})
    expect((await capture.update()).count).toBe(2)
    expect(capture.finish()).toMatchObject([{kind:'transform'},{kind:'transform'}])
    capture.discard()
  })
  it('baselines at opt-in, skips previous history, and marks missing evidence uncertain', async () => {
    const f = fixture()
    f.update({version:2})
    const capture = await beginCapture(f.backend,projection(1))
    const at = new Date().toISOString()
    f.update({version:3,events:[
      {version:2,node_id:wait.node_id,state:'running',at},{version:3,node_id:transform.node_id,state:'pending',at},
    ]})
    expect((await capture.update()).count).toBe(1)
    expect((await capture.update()).count).toBe(1)
    const trace = capture.finish()
    expect(trace).toMatchObject([{kind:'transform',uncertain:true}])
    expect(propose(trace,[true]).confidence).toBe('Low')
    capture.discard()
    expect(sessionStorage.length).toBe(0)
  })
  it('never credits a previous effect receipt as fresh evidence',async () => {
    const f = fixture()
    const notify = {kind:'notify' as const,node_id:'send',effect:'notify' as const,
      message:{kind:'input' as const,port:'message'}}
    const source = {...plan,input_schema:[{name:'message',value_type:'text' as const,unit:'none' as const}]}
    f.replace(replaceRows(source,source.root,[start,notify,end]))
    f.update({effects:[{node_id:'send',operation:'notify',state:'received',result_ref:'previous-handle'}]})
    const capture = await beginCapture(f.backend,projection())
    f.update({version:1,events:[{version:1,node_id:'send',state:'running',at:new Date().toISOString()}]})
    await capture.update()
    expect(capture.finish()).toMatchObject([{kind:'notify',uncertain:true}])
    expect(JSON.stringify(sessionStorage)).not.toContain('previous-handle')
    capture.discard()
  })
  it('rejects sessions without a verified Personal browser source and revokes on a gap or generation change',async () => {
    const f = fixture()
    f.replace({...plan,resources:[resource('tab','tab')]})
    await expect(beginCapture(f.backend,projection())).rejects.toThrow()
    f.replace(plan)
    for (const patch of [{version:4},{generation:5},{epoch:4},{stale:true},{run_id:'other'}]) {
      const next = fixture()
      const capture = await beginCapture(next.backend,projection())
      next.update(patch)
      await expect(capture.update()).rejects.toThrow()
      expect(capture.finish()).toEqual([])
    }
  })
  it('discards a review if the pinned selector, owner or flag changes', async () => {
    for (const scenario of ['selector','flag','owner']) {
      history.replaceState(null,'','/?flags=workflows')
      publishAuth({id:owner})
      const f = fixture()
      const capture = await beginCapture(f.backend,projection())
      f.update({version:1,events:[{version:1,node_id:wait.node_id,state:'waiting',at:new Date().toISOString()}]})
      await capture.update()
      expect(capture.finish()).toHaveLength(1)
      if (scenario === 'selector') f.replace({...plan,resources:[resource('changed','file')]})
      if (scenario === 'flag') history.replaceState(null,'','/?flags=-workflows')
      if (scenario === 'owner') publishAuth({id:'other'})
      await expect(capture.verify()).rejects.toThrow()
      expect(sessionStorage.length).toBe(0)
    }
  })
  it('infers bounded repeated subsequences, trims gaps and simulates a typed replacement', () => {
    const writer = recordWindow(owner,run,plan,()=>true,()=>10)
    for (const node of [transform,wait,transform,wait]) writer.append({...event,node:node.node_id})
    const trace = writer.finish()
    expect(groups(trace,[true,false,true,true])).toHaveLength(3)
    const fields = initialFields(trace)
    fields[0] = {name:'reading',value_type:'number',unit:'count'}
    const suggestion = propose(trace,trace.map(()=>true),fields,'Read_twice')
    expect(suggestion).toMatchObject({from:1,to:4,confidence:'Medium',parts:[{width:2,count:2}]})
    expect(suggestion.plan.input_schema).toEqual([fields[0]])
    expect(validatePlan(suggestion.plan).cost.loop_passes).toBe(2)
    expect(preview(suggestion.plan,'sample').checkpoint.status).toBe('done')
    expect(() => propose(trace,trace.map(()=>false))).toThrow()
  })
  it('inserts new stage and decision per write and never treats missing approval as permission', () => {
    const step: Action = {kind:'write',step:1,value_type:'document',unit:'none',version:6,delay:0,uncertain:false}
    const {plan} = propose([step,step],[true,true])
    expect(validatePlan(plan).cost).toMatchObject({writes:2,approvals:2})
    expect(rows(plan.root).map(n => n.kind)).toEqual(['start','repeat','stage','request_approval','write','end'])
    expect(plan.resources[0].version).toBe(6)
    const denied = preview(plan,'alternate')
    expect(denied.checkpoint.status).toBe('paused')
    expect(denied.checkpoint.spent.writes).toBe(0)
    expect(preview(plan,'sample').checkpoint.spent.writes).toBe(2)
  })
})

describe('fresh start', () => {
  it('binds a new occurrence and one-use arguments to every invocation by name', async () => {
    const {backend,access} = fixture()
    for (const [i,ready] of [true,false].entries()) {
      await expect(startByName(task,binding,plan,{ready},access)).resolves.toBe(run)
      const call = backend.start.mock.calls[i][0]
      expect(call).toMatchObject({plan_id:plan.plan_id,revision:1,participant,binding_id:binding})
      expect(JSON.stringify(call)).not.toContain('ready')
      await expect(takeRoutineInputs(call.input_ref,{...lease,revision:2},async()=>true,access)).rejects.toThrow()
      await expect(takeRoutineInputs(call.input_ref,lease,async()=>true,access)).resolves.toEqual({ready})
      await expect(takeRoutineInputs(call.input_ref,lease,async()=>true,access)).rejects.toThrow()
    }
    const [a,b] = backend.start.mock.calls
    expect(a[0].slot).not.toEqual(b[0].slot)
    expect(a[0].input_ref).not.toEqual(b[0].input_ref)
    expect(backend.read).toHaveBeenCalledWith(plan.plan_id,1)
  })
  it('refuses missing or extra inputs, past approvals, changed pins and revoked workspaces',async () => {
    const f = fixture()
    const invalid: Values[] = [{},{ready:null},{ready:'true'},{ready:true,approved:true}]
    for (const args of invalid) {
      await expect(startByName(task,binding,plan,args,f.access)).rejects.toThrow()
    }
    f.replace({...plan,revision:2})
    await expect(startByName(task,binding,plan,{ready:true},f.access)).rejects.toThrow()
    f.replace(plan)
    f.host.state = 'revoked'
    await expect(startByName(task,binding,plan,{ready:true},f.access)).rejects.toThrow()
    expect(f.backend.start).not.toHaveBeenCalled()
  })
  it('rechecks live state, owner, grants and selectors before allowing a runner to take inputs', async () => {
    for (const cause of ['denied','stale','stopped','selector','revoked','owner']) {
      const f = fixture()
      await startByName(task,binding,plan,{ready:true},f.access)
      const ref = f.backend.start.mock.calls[0][0].input_ref
      if (cause === 'stale') f.update({stale:true})
      if (cause === 'stopped') f.update({state:'stopped'})
      if (cause === 'selector') f.replace({...plan,resources:[resource('other','file')]})
      if (cause === 'revoked') f.host.state = 'revoked'
      if (cause === 'owner') publishAuth({id:'other'})
      await expect(takeRoutineInputs(ref,lease,async()=>cause !== 'denied',f.access)).rejects.toThrow()
      await expect(takeRoutineInputs(ref,lease,async()=>true,f.access)).rejects.toThrow()
    }
  })
})

describe('explicit signed phone start', () => {
  const phone = {browser_session_ref:binding, participant_ref:participant, generation:1, expires_at:future}
  it('sends frozen, fresh typed values only to the chosen phone without a workspace',async () => {
    history.replaceState(null,'','/?flags=workflows,-workflowHosts')
    const f = fixture()
    f.replace(shell)
    const store = {...f.backend,phoneContext:vi.fn(async () => phone)}
    for (const [i,ready] of [false,true].entries()) {
      const values = {ready}
      const result = startOnPhone(task,phone,shell,values,store)
      values.ready = !ready
      await expect(result).resolves.toBe(run)
      const occurrence = store.start.mock.calls[i][0]
      expect(occurrence).toMatchObject({plan_id:shell.plan_id,revision:1,binding_id:binding,participant,
        inputs:{ready},input_ref:expect.stringMatching(/^rt1_/),slot:expect.stringMatching(/^manual:/)})
      expect(occurrence.grant_expires_ms).toBeLessThanOrEqual(occurrence.due_ms+shell.budgets.deadline_ms)
      expect(Object.isFrozen(occurrence.inputs)).toBe(true)
      await expect(takeRoutineInputs(occurrence.input_ref,lease,async()=>true,f.access)).rejects.toThrow('Inputs unavailable')
    }
    const [a,b] = store.start.mock.calls
    expect(a[0].slot).not.toEqual(b[0].slot)
    expect(a[0].input_ref).not.toEqual(b[0].input_ref)
    expect(store.phoneContext).toHaveBeenCalledTimes(2)
  })
  it('hands off one uploaded candidate without an approval and refuses a repeated write',async () => {
    const step: Action = {kind:'write',step:1,value_type:'document',unit:'none',version:6,delay:0,uncertain:false}
    const single = propose([step],[true]).plan
    const repeated = propose([step,step],[true,true]).plan
    expect(phonePlan(single)).toBe(true)
    expect(phonePlan(repeated)).toBe(false)
    const f = fixture()
    f.replace(single)
    const store = {...f.backend,phoneContext:async () => phone}
    await startOnPhone(task,phone,single,{input1:'uploaded-version-7'},store)
    expect(store.start.mock.calls[0][0].inputs).toEqual({input1:'uploaded-version-7'})
    expect(store.start.mock.calls[0][0]).not.toHaveProperty('approved')
  })
  it('refuses stale destinations, changed saved revisions and sign-out during verification',async () => {
    const f = fixture()
    f.replace(shell)
    for (const seat of [null,{...phone,participant_ref:'other-member'},{...phone,browser_session_ref:run},
      {...phone,generation:2},{...phone,expires_at:'2000-01-01T00:00:00Z'}]) {
      await expect(startOnPhone(task,phone,shell,{ready:true},{...f.backend,phoneContext:async () => seat})).rejects.toThrow()
    }
    const store = {...f.backend,phoneContext:async () => phone}
    f.replace(plan)
    await expect(startOnPhone(task,phone,shell,{ready:true},store)).rejects.toThrow('changed')
    f.replace(shell)
    await expect(startOnPhone(task,phone,shell,{ready:true},{...store,phoneContext:async () => {
      publishAuth(null)
      return phone
    }})).rejects.toThrow('unavailable')
    expect(store.start).not.toHaveBeenCalled()
  })
  it('blocks unsupported operations, previous approvals, invalid types, local handles and flag rollback',async () => {
    const f = fixture()
    f.replace(shell)
    const store = {...f.backend,phoneContext:async () => phone}
    expect(phonePlan(plan)).toBe(false)
    await expect(startOnPhone(task,phone,plan,{ready:true},store)).rejects.toThrow('executor')
    for (const values of [{},{ready:null},{ready:true,approved:true},{ready:'true'}] as Values[]) {
      await expect(startOnPhone(task,phone,shell,values,store)).rejects.toThrow()
    }
    const doc = {...shell,input_schema:[{name:'file',value_type:'document' as const,unit:'none' as const}]}
    await expect(startOnPhone(task,phone,doc,{file:'rt1_'+crypto.randomUUID()},store)).rejects.toThrow('fresh')
    history.replaceState(null,'','/?flags=-workflows,workflowHosts')
    await expect(startOnPhone(task,phone,shell,{ready:true},store)).rejects.toThrow('unavailable')
    expect(store.read).not.toHaveBeenCalled()
    expect(store.start).not.toHaveBeenCalled()
  })
})
