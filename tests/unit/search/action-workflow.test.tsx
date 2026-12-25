import {act} from 'react'
import {createRoot,type Root} from 'react-dom/client'
import {afterEach,beforeEach,describe,expect,it,vi} from 'vitest'
import type {PlanRevision} from '../../../src/contracts'
import {publishAuth} from '../../../src/data/authBoundary'
import type {WorkflowOccurrence,WorkflowRunView} from '../../../src/data/workflows'
import {changed,manualRun,noTask,priorRun,savedRoutines,tabChanged,uncertain,waiting,
  type RoutineAccess} from '../../../src/data/workflows/manualRun'
import {checkedFiles,chooseFile} from '../../../src/data/workflows/reviewInputs'
import {runPath} from '../../../src/data/workflows/runModel'
import {routineQuery} from '../../../src/features/search/routineQuery'
import {ActionWorkflow} from '../../../src/features/search/ActionWorkflow'
import {propose} from '../../../src/features/workflows/proposal'
import {blankPlan,port,resource} from '../../../src/features/workflows/outline'
import type {AccessState,InputBinding,ReviewPhase} from '../../../src/workflows/fileInput'

const owner='fixture-owner'
const run='aabbccdd-0000-4000-8000-000000000001'
const mobile='aabbccdd-0000-4000-8000-000000000002'
const task={task_ref:'test-task',participant_ref:'test-main',retention_until:'2099-01-01T00:00:00Z',title:'Coursework'}
const base=blankPlan('Morning_review')
const documentPlan:PlanRevision={...base,input_schema:[port('source','document')],
  resources:[{...resource('article','file'),ports:[port('input','document')]}]}
const row:InputBinding={task:task.task_ref,alias:'article',port:'source',version:'version-one',number:1,
  reader:'test-main',id:crypto.randomUUID(),expires:task.retention_until,state:'Ready',name:'Local fixture'}
const flags='actionBar,universalSearch,workflows,driveTasks,-actionBarAgents,-workflowHosts'
function fixture(plan=base) {
  const saved=[{plan,enabled:false}]
  const contexts=[task]
  const phone={browser_session_ref:mobile,participant_ref:'test-main',generation:1,expires_at:task.retention_until}
  const runs:WorkflowRunView[]=[]
  const rows:InputBinding[]=[]
  const files={draft:vi.fn(async()=>rows),check:vi.fn(async(_row:InputBinding,_phase:ReviewPhase,_run?:string):Promise<AccessState>=>'Ready')}
  const backend={
    list:vi.fn(async()=>saved),read:vi.fn(async()=>({plan,enabled:false})),
    runs:vi.fn(async()=>runs),start:vi.fn(async(_data:WorkflowOccurrence)=>run),stop:vi.fn(async()=>1),
    phoneContext:vi.fn(async():Promise<typeof phone|null>=>phone),
  }
  const access={tasks:vi.fn(async()=>contexts),hosts:vi.fn(async()=>[]),store:()=>backend,files:()=>files} satisfies RoutineAccess
  const invocation=manualRun({task,plan},()=>true,access)
  return {access,invocation,phone,backend,contexts,saved,runs,files,rows}
}
let root:Root,container:HTMLDivElement
beforeEach(()=>{
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT',true)
  vi.spyOn(document,'hidden','get').mockReturnValue(false)
  history.replaceState(null,'','/?flags='+flags)
  publishAuth({id:owner})
  localStorage.clear()
  root=createRoot(container=document.createElement('div'))
  document.body.append(container)
})
afterEach(async()=>{
  await act(async()=>root.unmount())
  container.remove()
  history.replaceState(null,'','/')
  publishAuth(null)
  localStorage.clear()
  vi.restoreAllMocks();vi.unstubAllGlobals()
})
const mount=async(access:RoutineAccess,navigate=vi.fn())=>{
  await act(async()=>root.render(<ActionWorkflow access={access} navigate={navigate}
    request={{kind:'saved',name:'morning review'}}/>))
}
const button=(label:string)=>[...container.querySelectorAll('button')].find(b=>b.textContent===label)!
const useSaved='Use saved routine — Morning review v1'

describe('saved routine review',()=>{
  it('matches a normalized name locally, retaining duplicate tasks and only the latest revision',async()=>{
    const f=fixture()
    f.contexts.push({...task,task_ref:'task-other',title:'Revision'})
    f.saved.push({plan:{...base,revision:2},enabled:false})
    const rows=await savedRoutines('MORNING  Review',()=>true,f.access)
    expect(rows.map(item=>item.plan.revision)).toEqual([2,2])
    expect(f.backend.list).toHaveBeenCalledWith()
    await mount(f.access)
    expect(container.textContent).toContain('Which one?')
    expect(container.textContent).toContain('Revision')
    expect(f.backend.start).not.toHaveBeenCalled()
  })
  it('does not treat ordinary, private or flag-off text as a launch',()=>{
    expect(routineQuery('run Morning review','all',false)).toEqual({kind:'saved',name:'Morning review'})
    expect(routineQuery('run Morning review','all',true)).toBeNull()
    expect(routineQuery('run Morning review','web',false)).toBeNull()
    expect(routineQuery('prepare a cart from Fictional Market','all',false)).toEqual({kind:'cart'})
    history.replaceState(null,'','/?flags=workflows,-actionBar,universalSearch')
    expect(routineQuery('run Morning review','all',false)).toBeNull()
  })
  it('keeps a shopping request to a review handoff and never starts or purchases',async()=>{
    const f=fixture(),navigate=vi.fn()
    await act(async()=>root.render(<ActionWorkflow request={{kind:'cart'}} navigate={navigate} access={f.access}/>))
    expect(container.textContent).toContain('Lemma can prepare a cart for you to review. What would you like?')
    expect(button('Start one run')).toBeUndefined()
    await act(async()=>button('Review in Workflows').click())
    expect(navigate).toHaveBeenCalledWith('/life?section=workflows','Workflows')
    expect(f.backend.start).not.toHaveBeenCalled()
    expect(f.access.tasks).not.toHaveBeenCalled()
  })
  it('blocks before a task or phone is available, without reaching Start',async()=>{
    const f=fixture()
    f.contexts.length=0
    await expect(f.invocation.preflight()).rejects.toThrow(noTask)
    f.contexts.push(task)
    f.backend.phoneContext.mockResolvedValue(null)
    await mount(f.access)
    await act(async()=>button(useSaved).click())
    expect(container.textContent).toContain(waiting)
    expect(container.textContent).toContain('Phone needed for step 1')
    expect(button('Start one run').disabled).toBe(true)
    expect(f.backend.start).not.toHaveBeenCalled()
  })
  it('keeps typed inputs local, submits once, navigates to the issued receipt and recovers from it',async()=>{
    const f=fixture(),navigate=vi.fn()
    await mount(f.access,navigate)
    await act(async()=>button(useSaved).click())
    const ready=container.querySelector('select')!
    expect(button('Start one run').disabled).toBe(true)
    await act(async()=>{ready.value='true';ready.dispatchEvent(new Event('change',{bubbles:true}))})
    const start=button('Start one run')
    expect(start.disabled).toBe(false)
    const key=new KeyboardEvent('keydown',{key:'Enter',bubbles:true,cancelable:true})
    start.dispatchEvent(key)
    expect(key.defaultPrevented).toBe(true)
    expect(f.backend.start).not.toHaveBeenCalled()
    await act(async()=>{start.click();start.click()})
    expect(f.backend.start).toHaveBeenCalledOnce()
    expect(f.backend.start.mock.calls[0][0]).toMatchObject({plan_id:base.plan_id,inputs:{ready:true},slot:expect.stringMatching(/^manual:/)})
    expect(navigate).toHaveBeenCalledWith(runPath(task.task_ref,run),'Workflow run')
    expect(priorRun(owner)).toBe(runPath(task.task_ref,run))
    expect(priorRun('other')).toBeNull()
    expect(JSON.stringify(localStorage)).not.toContain('Morning')
    expect(JSON.stringify(localStorage)).not.toContain('ready')
    expect(f.files.draft).not.toHaveBeenCalled()
  })
  it('revokes the result before an account change can submit stale inputs',async()=>{
    const f=fixture()
    await mount(f.access)
    await act(async()=>button(useSaved).click())
    await act(async()=>publishAuth(null))
    expect(container.textContent).not.toContain('Morning review')
    expect(button('Start one run')).toBeUndefined()
    expect(f.backend.start).not.toHaveBeenCalled()
  })
  it('deduplicates overlapping invocations and never retries an unconfirmed start',async()=>{
    const f=fixture()
    const check=await f.invocation.preflight()
    f.backend.start.mockRejectedValue(Error('Offline'))
    const first=f.invocation.start(check,'',{ready:true})
    expect(f.invocation.start(check,'',{ready:true})).toBe(first)
    await expect(first).rejects.toThrow(uncertain)
    await expect(f.invocation.start(check,'',{ready:true})).rejects.toThrow(uncertain)
    expect(f.backend.start).toHaveBeenCalledOnce()
  })
  it.each(['revision','body','malformed','participant','phone','tab','owner','uncertain'])('blocks a changed %s before launch',async(cause)=>{
    const f=fixture()
    const check=await f.invocation.preflight()
    if (cause==='revision') f.saved.push({plan:{...base,revision:2},enabled:false})
    if (cause==='body' || cause==='malformed') {
      f.saved[0]={...f.saved[0],plan:{...base,budgets:{...base.budgets,steps:cause==='body'?99:101}}}
    }
    if (cause==='participant') f.contexts[0]={...task,participant_ref:'other-main'}
    if (cause==='phone') f.backend.phoneContext.mockResolvedValue({...f.phone,generation:2})
    if (cause==='tab') vi.spyOn(document,'hidden','get').mockReturnValue(true)
    if (cause==='owner') publishAuth({id:'other-owner'})
    if (cause==='uncertain') f.runs.push({plan_id:base.plan_id,state:'needs_reconciliation'} as WorkflowRunView)
    await expect(f.invocation.start(check,'',{ready:true})).rejects.toThrow(
      cause==='revision'||cause==='body'||cause==='malformed'?changed:cause==='participant'?noTask:cause==='uncertain'?uncertain:tabChanged)
    expect(f.backend.start).not.toHaveBeenCalled()
  })
})
describe('one-run file approvals',()=>{
  beforeEach(()=>history.replaceState(null,'','/?flags='+flags+',fileIntake'))
  it('keeps a saved OS-L74 write destination separate from a required attachment',async()=>{
    history.replaceState(null,'','/?flags='+flags+',-fileIntake')
    const {plan}=propose([{kind:'write',step:1,value_type:'document',unit:'none',
      delay:0,version:1,uncertain:false}],[true],undefined,base.plan_id)
    const f=fixture(plan)
    expect(plan.resources[0].ports[0].value_type).toBe('text')
    await expect(checkedFiles(f.invocation.context,plan,f.files)).resolves.toEqual([])
    await mount(f.access)
    await act(async()=>button(useSaved).click())
    expect(container.textContent).toContain('input1 · document')
    expect(container.textContent).not.toContain(chooseFile)
    expect(button('Start one run').disabled).toBe(true)
    expect(f.files.draft).not.toHaveBeenCalled()
    expect(f.backend.start).not.toHaveBeenCalled()
  })
  it('requires existing mapping and a fresh reviewed version before publication and launch',async()=>{
    const f=fixture(documentPlan)
    await expect(checkedFiles(f.invocation.context,documentPlan,f.files)).rejects.toThrow(chooseFile)
    await expect(f.invocation.preflight()).rejects.toThrow(chooseFile)
    f.rows.push(row)
    const check=await f.invocation.preflight()
    f.rows[0]={...row,version:'version-two',number:2}
    await expect(f.invocation.start(check,'',{})).rejects.toThrow(chooseFile)
    expect(f.backend.start).not.toHaveBeenCalled()
  })
  it('binds the current occurrence by receipt and stops on a late refusal',async()=>{
    const f=fixture(documentPlan)
    f.rows.push(row)
    f.files.check.mockImplementation(async(_row,phase)=>phase==='launch'?'Replaced — review again':'Ready')
    const check=await f.invocation.preflight()
    await expect(f.invocation.start(check,'',{})).resolves.toEqual({run,task:task.task_ref,to:runPath(task.task_ref,run),issue:chooseFile})
    expect(f.files.check).toHaveBeenLastCalledWith(row,'launch',run)
    expect(f.backend.stop).toHaveBeenCalledWith(run)
  })
})
