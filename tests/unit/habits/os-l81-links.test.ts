import {webcrypto} from 'node:crypto'
import {afterEach,beforeEach,expect,it,vi} from 'vitest'
import {publishAuth} from '../../../src/data/authBoundary'
import {saveGoal} from '../../../src/data/habits/goals'
import {goalMeasures,measures,type RunSource} from '../../../src/data/habits/registry'
import {completedRuns} from '../../../src/data/habits/runSummary'
import {deliverTransition,lastTransition} from '../../../src/data/habits/transitions'
import {checkGoalSave,checkPlanSave} from '../../../src/data/habits/workflowLinks'
import type {WorkflowOccurrence,WorkflowRunView} from '../../../src/data/workflows'
import {bindRule,editableRule,newGoalRule} from '../../../src/features/habits/model'
import {GoalProjection} from '../../../src/features/habits/projection'
import {blankPlan} from '../../../src/features/workflows/outline'
import type {GoalResult} from '../../../src/habits/evaluate'
import {assertAcyclic,goalResource,type LinkedPlan} from '../../../src/habits/links'
import {nextRevision,period,resolveGoal,revision,type Binding,type Revision} from '../../../src/habits/rules'
import type {HostStatus} from '../../../src/workflows/hosts'

const rpc = vi.hoisted(() => vi.fn())
vi.mock('../../../src/data/mode',()=>({getMode:()=> 'live'}))
vi.mock('../../../src/data/money/session',()=>({getMoneyOwnerSession:async()=>({
  sessionId:'fixture-session',owner:'fixture-owner',client:{rpc},assertCurrent:vi.fn(),
})}))
const day = '2026-12-19', future = '2099-01-01T00:00:00Z'
const task = 'fixture-task'
const context = {task_ref:task,title:'Fixture',participant_ref:'fixture-main',retention_until:future}
const host: HostStatus = {task_ref:task,provider:'codex',mode:'manual',installation_ref:'test-install',
  workspace_ref:'test-space',host_task_ref:'host-task',state:'verified',binding_id:'20000000-0000-4000-8000-000000000001',
  pending:0,phone_pending:0,last_success:null,last_pickup:null,deadline:null,retry_at:null,expires_at:future}
const flags = '/?flags=workflows,workflowHosts,habitGoals,customViews'
const now = Date.parse('2026-12-20T00:00:01Z')
const source: RunSource = {task,plan:'Source',revision:1}

async function goal(id:string, input?: RunSource) {
  const base = newGoalRule(id,'UTC')
  const binding: Binding = input ? {measure:'run.summary',mode:'total',source:input,
    alias:base.bindings[0].alias,digest:'0'.repeat(64)} : base.bindings[0]
  return revision({...await bindRule({...base,bindings:[binding]},now),version:1,effectiveOn:day})
}
function linked(name:string,rule:Revision,transition:'met'|'missed'='met'): LinkedPlan {
  const alias = 'trigger_source'
  return {task,enabled:true,plan:{...blankPlan(name),input_schema:[],resources:[goalResource(alias,rule)],
    trigger:{kind:'goal',alias,transition,active:'skip',missed:'skip'}}}
}
function summary(at:number): WorkflowRunView {
  const event = {version:1,at:new Date(at).toISOString(),state:'done' as const,node_id:'end'}
  return {run_id:'20000000-0000-4000-8000-000000000001',plan_id:source.plan,revision:1,epoch:0,generation:1,version:1,
    state:'done',node_id:'end',loop_path:[],deadline:future,next_wake:null,stale:false,owner_paused:false,can_resume:false,
    events:[event],effects:[{node_id:'send',operation:'notify',state:'received',result_ref:'sensitive-ref'}],decision:null}
}
async function linkedFixture(outcome:'met'|'missed'='met') {
  const rule = await goal('goal1')
  const next: GoalResult = {id:rule.id,version:1,closed:true,status:outcome,period:period(rule,day),versions:{approved:'v1'}}
  const previous: GoalResult = {...next,closed:false,status:'open'}
  const plan = linked('Destination',rule,outcome)
  const start = vi.fn(async (_task:string,_occurrence:WorkflowOccurrence) => 'run')
  const target = {catalog:vi.fn(async () => ({plans:[plan],goals:[rule],tasks:[context]})),
    hosts:vi.fn(async () => [host]),start}
  const send = () => deliverTransition(rule,previous,next,'clock',()=>true,target)
  return {target,rule,plan,start,next,previous,send}
}

beforeEach(() => {
  vi.stubGlobal('crypto',webcrypto)
  vi.spyOn(Date,'now').mockReturnValue(now)
  publishAuth({id:'fixture-owner'})
  history.replaceState(null,'',flags)
  localStorage.clear()
  rpc.mockReset()
})
afterEach(() => {
  vi.restoreAllMocks(); vi.unstubAllGlobals()
  publishAuth(null)
  history.replaceState(null,'','/')
  localStorage.clear()
})

it('registers a distinct local count, validates every source field, and binds the exact revision',async () => {
  const first = await goal('goal',source), next = await goal('goal',{...source,revision:2})
  expect(goalMeasures['run.summary']).toMatchObject({unit:'count',aggregation:'total',required_grant:'owner'})
  expect(Object.hasOwn(measures,'run.summary')).toBe(false)
  expect(first.bindings[0].digest).not.toBe(next.bindings[0].digest)
  for (const patch of [{source:undefined},{source:{...source,revision:0}},{source:{...source,task:'bad'}},
    {source:{...source,untrusted:'extra'}},{mode:'events'}]) {
    expect(()=>revision({...first,bindings:[{...first.bindings[0],...patch} as Binding]})).toThrow()
  }
})
it('counts unique approved completions only in a half-open period and never returns a receipt', async () => {
  const rule = await goal('goal',source), window = period(rule,day)
  const row = summary(window.start)
  const total = await completedRuns([row,row,{...row,revision:2},summary(window.end),summary(window.start-1)],source,window)
  expect(total).toMatchObject({coverage:'complete',value:1,unit:'count'})
  expect(JSON.stringify(total)).not.toContain('sensitive-ref')
  expect(await completedRuns([{...row,stale:true}],source,window)).toEqual({coverage:'hidden'})
  expect(await completedRuns([{...row,events:[]}],source,window)).toEqual({coverage:'partial'})
})
it('feeds the real goal evaluator only after exact owner approval and purges on revoke',async () => {
  const rule = await goal('goal',source), alias = rule.bindings[0].alias
  const row = summary(period(rule,day).start)
  rpc.mockImplementation(async (name:string) => ({data:name === 'workflow_run_views' ? [row] :
    name === 'workflow_saved' ? [{plan:blankPlan(source.plan),enabled:false}] : [context]}))
  const projection = new GoalProjection([rule],{})
  expect((await projection.refresh(day)).status).toBe('unknown')
  expect(rpc).not.toHaveBeenCalled()
  await projection.allow(alias,day)
  const result = await projection.refresh(day)
  expect(result.status).toBe('met')
  expect(projection.evidence(result)[alias]).toMatchObject({unit:'count',value:1})
  expect(rpc).toHaveBeenCalledWith('workflow_saved',{p_task:task,p_plan:'Source',p_revision:1})
  await projection.remove(alias)
  expect((await projection.refresh(day)).status).toBe('hidden')
  expect(projection.evidence(result)).toEqual({})
  projection.close()
})
it('rejects a feedback path both when saving a goal and when saving a workflow',async () => {
  const first = await goal('first',{...source,plan:'A'}), second = await goal('second',{...source,plan:'B'})
  const a = linked('A',second), b = linked('B',first)
  expect(()=>assertAcyclic({goals:[first,second],plans:[a]})).not.toThrow()
  expect(()=>assertAcyclic({goals:[first,second],plans:[a]},b)).toThrow(/cannot depend/)
  expect(()=>assertAcyclic({goals:[second],plans:[a,b]},first)).toThrow(/cannot depend/)
  rpc.mockImplementation(async (name:string) => ({data:name === 'habit_read_goals_v2' ?
    [{definition:first},{definition:second}] : name === 'workflow_task_contexts' ? [context] : [a,b]}))
  await expect(checkPlanSave(task,b.plan)).rejects.toThrow(/cannot depend/)
  await expect(checkGoalSave(first)).rejects.toThrow(/cannot depend/)
  expect(rpc).toHaveBeenCalledWith('habit_read_goals_v2',{p_id:null})
  await expect(checkPlanSave(task,{...b.plan,input_schema:blankPlan('B').input_schema})).rejects.toThrow(/manual inputs/)
})
it.each(['edit','backfill'] as const)('blocks a paused goal %s that closes a cycle before append',async kind => {
  const first = await goal('held')
  const held = nextRevision(first,[first],now,{kind:'pause'})
  const rows = [first,held], plan = linked(source.plan,first)
  const draft = editableRule(rows)!
  const edit = await bindRule({...draft,bindings:[{alias:draft.bindings[0].alias,measure:'run.summary',
    mode:'total',source,digest:'0'.repeat(64)}]},now)
  expect(edit.paused).toBe(true)
  rpc.mockImplementation(async (name:string) => ({data:name === 'habit_read_goals_v2' ?
    rows.map(definition=>({definition})) : name === 'workflow_task_contexts' ? [context] :
      name === 'workflow_saved' ? [plan] : true}))
  await expect(saveGoal(edit,rows,kind === 'edit' ? {kind} : {kind,from:day,confirmed:true})).rejects.toThrow(/cannot depend/)
  expect(rpc.mock.calls.map(([name])=>name)).not.toContain('habit_append_goal')
  expect(rpc.mock.calls.map(([name])=>name)).not.toContain('habit_control_goal_v2')
  const f = await linkedFixture()
  f.target.catalog.mockResolvedValue({goals:[...rows,f.rule],plans:[plan,f.plan],tasks:[context]})
  expect(await f.send()).toBe('started')
  expect(f.start).toHaveBeenCalledOnce()
})
it('allows explicit pause without workflow access but rechecks linked edits and resume',async () => {
  const first = await goal('linked',source)
  history.replaceState(null,'','/?flags=habitGoals,-workflows')
  rpc.mockResolvedValue({data:true})
  const held = await saveGoal(first,[first],{kind:'pause'})
  expect(held.control).toEqual({kind:'pause',sourceVersion:1})
  await expect(saveGoal(held,[first,held])).rejects.toThrow(/both goals and workflows/)
  await expect(saveGoal(held,[first,held],{kind:'resume'})).rejects.toThrow(/both goals and workflows/)
  expect(rpc.mock.calls).toEqual([['habit_control_goal_v2',{p_rule:held}]])
})
it('does not bind a goal to an unrelated task with the same plan name', async () => {
  const first = await goal('first',source)
  const row = linked(source.plan,first)
  expect(()=>assertAcyclic({goals:[first],plans:[{...row,task:'another-task'}]})).not.toThrow()
  expect(()=>assertAcyclic({goals:[first],plans:[row]})).toThrow()
})
it.each(['met','missed'] as const)('registers one scheduled occurrence for a live %s transition and persists replays',async outcome => {
  const f = await linkedFixture(outcome)
  const pair = await Promise.all([f.send(),f.send()])
  expect(pair).toEqual(['started','replay'])
  expect(f.start).toHaveBeenCalledOnce()
  const [taskId,occurrence] = f.start.mock.calls[0]
  expect(taskId).toBe(task)
  expect(occurrence).toMatchObject({scheduled:true,plan_id:'Destination',revision:1,participant:context.participant_ref})
  expect(occurrence.slot).toMatch(/^[a-zA-Z0-9_.:-]{1,128}$/)
  expect(occurrence.slot).toContain(outcome)
  expect(await f.send()).toBe('replay')
  expect(lastTransition(f.rule,f.next)).toBe('replay')
  expect(f.start).toHaveBeenCalledOnce()
  localStorage.clear()
  await f.send()
  expect(f.start.mock.calls[1][1].slot).toBe(occurrence.slot)
})
it.each(['changed','current'])('pins a resumed queued target with %s control evidence', async state => {
  const f = await linkedFixture()
  const savedAt = Date.parse('2026-12-18T10:00Z')
  const first = revision({...await goal('goal_'+state),effectiveOn:'2026-12-18'})
  const paused = nextRevision(first,[first],savedAt,{kind:'pause'})
  const edit = await bindRule({...paused,condition:{op:'count',alias:first.bindings[0].alias,
    unit:'count',compare:'gte',target:2}},savedAt)
  const queued = nextRevision(edit,[first,paused],savedAt)
  const held = [first,paused,queued]
  const resume = nextRevision(paused,held,savedAt,{kind:'resume'})
  const goals = [...held,resume], rule = resolveGoal(goals,day)!.rule
  expect(rule).toMatchObject({version:3,paused:false,condition:{target:2}})
  const plan = linked('Destination',rule)
  expect(() => assertAcyclic({goals:held,plans:[]},plan)).toThrow('available goal')
  expect(() => assertAcyclic({goals,plans:[]},plan)).not.toThrow()
  const previous = {...f.previous,id:rule.id,version:3,controlVersion:4}
  const result = {...f.next,id:rule.id,version:3,controlVersion:4}
  const send = (before:GoalResult,after:GoalResult) => deliverTransition(rule,before,after,'clock',()=>true,f.target)
  expect(await send({...previous,controlVersion:2},result)).toBe('stale')
  expect(f.target.catalog).not.toHaveBeenCalled()
  if (state === 'changed') {
    const pauseAgain = nextRevision(rule,goals,savedAt,{kind:'pause'})
    const updated = [...goals,pauseAgain,nextRevision(rule,[...goals,pauseAgain],savedAt,{kind:'resume'})]
    f.target.catalog.mockResolvedValue({goals:updated,plans:[plan],tasks:[context]})
    expect(await send(previous,result)).toBe('stale')
    // A stale answer after reservation must never release the occurrence for a second attempt.
    expect(await send({...previous,controlVersion:6},{...result,controlVersion:6})).toBe('replay')
    expect(f.start).not.toHaveBeenCalled()
  } else {
    f.target.catalog.mockResolvedValue({goals,plans:[plan],tasks:[context]})
    expect(await send(previous,result)).toBe('started')
    expect(await send(previous,result)).toBe('replay')
    expect(f.start).toHaveBeenCalledOnce()
  }
})
it('suppresses a correction, restored snapshot, backfill and late close without loading hosts',async () => {
  const f = await linkedFixture()
  for (const cause of ['correction','restore','backfill'] as const) {
    expect(await deliverTransition(f.rule,f.previous,f.next,cause,()=>true,f.target)).toBe(cause)
    expect(lastTransition(f.rule,f.next)).toBe(cause)
  }
  expect(await deliverTransition(f.rule,undefined,f.next,'clock',()=>true,f.target)).toBe('stale')
  vi.mocked(Date.now).mockReturnValue(now+120_000)
  expect(await f.send()).toBe('stale')
  expect(f.start).not.toHaveBeenCalled()
  expect(f.target.hosts).not.toHaveBeenCalled()
})
it('rejects revoked or ambiguous hosts, a disabled trigger, and a lost owner',async () => {
  const f = await linkedFixture()
  f.target.hosts.mockResolvedValueOnce([{...host,state:'revoked'}]).mockResolvedValueOnce([host,host])
  expect(await f.send()).toBe('declined')
  f.plan.enabled = false
  expect(await f.send()).toBe('replay')
  localStorage.clear()
  expect(await f.send()).toBe('unavailable')
  localStorage.clear()
  f.plan.enabled = true
  expect(await f.send()).toBe('declined')
  localStorage.clear()
  f.target.hosts.mockImplementationOnce(async()=>{ publishAuth(null); return [host] })
  expect(await f.send()).toBe('stale')
  expect(f.start).not.toHaveBeenCalled()
})
it('retains ambiguous delivery as pending reconciliation without dispatching twice',async () => {
  const f = await linkedFixture()
  f.start.mockRejectedValueOnce(new Error('connection lost'))
  expect(await f.send()).toBe('uncertain')
  expect(await f.send()).toBe('replay')
  expect(f.start).toHaveBeenCalledOnce()
  expect(JSON.stringify(localStorage)).not.toContain('connection lost')
})
it('keeps the three runtime flags independent of optional views',async () => {
  const f = await linkedFixture()
  for (const flag of ['workflows','workflowHosts','habitGoals']) {
    history.replaceState(null,'',flags + ',-' + flag)
    expect(await f.send()).toBe('disabled')
  }
  expect(f.start).not.toHaveBeenCalled()
  history.replaceState(null,'',flags + ',-customViews')
  expect(await f.send()).toBe('started')
  expect(f.start).toHaveBeenCalledOnce()
})
