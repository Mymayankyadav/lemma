import {reviewable} from '../../../src/features/search/reviewAction'
import {afterEach,describe,expect,it,vi} from 'vitest'
import {act,createElement,type ReactNode} from 'react'
import {createRoot} from 'react-dom/client'
import {agentGate,consultationStore,moneyPrompts,parseReceipt,sendFields,type BarReceipt} from '../../../src/data/workflows/consultation'
import {publishAuth} from '../../../src/data/authBoundary'
import {PlanRequest} from '../../../src/features/search/AgentReview'
import {blankPlan} from '../../../src/features/workflows/outline'
import {claudeCodeAdapter,codexAdapter,type Binding} from '../../../src/workflows/hosts/adapters'
import {readProposal,type ShareScope} from '../../../src/workflows/hosts/proposal'
import fixture from '../../../contracts/v3/action-proposal.fixtures.json'

const api=vi.hoisted(()=>({rpc:vi.fn(),disabled:'',owner:'92000000-0000-4000-8000-000000000099'}))
vi.mock('../../../src/data/mode',()=>({getMode:()=> 'live'}))
vi.mock('../../../src/flags',()=>({isFlagOn:(flag:string)=>flag!==api.disabled}))
vi.mock('../../../src/data/money/session',()=>({getMoneyOwnerSession:async()=>({
  owner:api.owner,sessionId:'session',assertCurrent:()=>undefined,client:{rpc:api.rpc},
})}))
vi.mock('../../../src/ui/v7/Sheet',()=>({Sheet:({children}:{children:ReactNode})=>children}))

const envelope=fixture.valid[0]
const testStart=Date.now()
const until=new Date(testStart+300000).toISOString()
const scope:ShareScope={request_id:envelope.request_id,revision:7,epoch:0,candidate_ref:envelope.candidate_ref,
  purpose:'plan',text:'  Plan one study session.\nStop at review.',expires:until}
const plan=blankPlan('Morning_study')
plan.budgets.deadline_ms=600000
const result={kind:'Workflow',schemaVersion:1,draftRef:envelope.result_ref,revision:1,limits:['10 min','1 run']}
const wire={envelope,result,plan}
const binding='30000000-0000-4000-8000-000000000001'
const lease='30000000-0000-4000-8000-000000000002'
const host={binding,provider:'codex',task:'study-task',workspace:'study-workspace',installation:'test-installation',
  verified:'2026-12-16T14:10:00Z',expires:until,lastPickup:null}
const queued={id:scope.request_id,binding,task:host.task,provider:'codex',revision:7,epoch:0,expires:until,
  candidate:scope.candidate_ref,text:scope.text,purpose:'plan',reason:null,late:false,status:'Queued',reply:null} as BarReceipt
afterEach(()=>{api.disabled='';api.rpc.mockReset();publishAuth(null);vi.unstubAllGlobals();vi.useRealTimers();vi.restoreAllMocks()})

describe('workspace consultations',()=>{
  it('copies only the reviewed text and routing fields and rejects raw Money text for view requests',()=>{
    expect(sendFields(binding,scope.request_id,7,'plan',scope.text)).toEqual({
      p_binding:binding,p_id:scope.request_id,p_revision:7,p_purpose:'plan',p_text:scope.text})
    expect(()=>sendFields(binding,scope.request_id,7,'view','Private bank ₹98')).toThrow()
    expect(sendFields(binding,scope.request_id,7,'view',moneyPrompts.daily_cap).p_text).toBe('Suggest a daily cap view.')
    for (api.disabled of ['workflows','actionBar','workflowHosts','universalSearch','actionBarAgents']) expect(agentGate()).toBe(false)
  })

  it('accepts an issued manual draft and refuses altered, stale and unrecognized results',()=>{
    expect(readProposal(wire,scope)?.result).toEqual(result)
    for (const patch of [{kind:'Execute'},{epoch:1},{revision:2},{candidate_ref:lease},{request_id:lease}])
      expect(readProposal({...wire,envelope:{...envelope,...patch}},scope)).toBeNull()
    expect(readProposal({...wire,result:{...result,url:'https://example.invalid'}},scope)).toBeNull()
    expect(readProposal({...wire,plan:{...plan,root:{nodes:[]}}},scope)).toBeNull()
    expect(readProposal(wire,{...scope,purpose:'view'})).toBeNull()
    expect(readProposal(wire,scope,Date.parse(until))).toBeNull()
    expect(parseReceipt({...queued,status:'Cancelled',late:true,reply:readProposal(wire,scope)})).toMatchObject({text:null,reply:null})
  })

  for(const [provider,factory] of [['codex',codexAdapter],['claude_code',claudeCodeAdapter]] as const) {
    it('uses one authenticated lease for '+provider+' and refuses another owner',async()=>{
      const identity:Binding={provider,binding_id:binding,workspace_ref:'study-workspace',installation_ref:'test-installation',
        host_task_ref:'host-task',mode:'manual',expires_ms:Date.parse(until),owner:'one'}
      const call=vi.fn(async(tool:string,_fields:Record<string,unknown>)=>tool==='workflow.claim'?{
        kind:'consult',status:'claimed',lease_id:lease,lease_until:until,request_id:scope.request_id,input_ref:scope.request_id,
        revision:1,epoch:0,reply_schema:'result_ref',deadline:until,scope,
      }:{status:'reported',receipt_id:lease})
      const runtime=factory({call,probe:async()=>({...identity,tools:['workflow.claim','workflow.report'],modes:['manual'],
        authenticated:true,revoked:false})})
      const answer=vi.fn(async()=>({result_ref:envelope.result_ref,proposal:readProposal(wire,scope)!}))
      expect(await runtime.pickup({...identity,owner:'other'},answer)).toEqual({status:'denied'})
      expect(call).not.toHaveBeenCalled()
      expect((await runtime.pickup(identity,answer)).status).toBe('reported')
      expect(answer).toHaveBeenCalledWith(expect.objectContaining({scope}))
      expect(call.mock.calls[1][1]).toMatchObject({revision:1,request_id:scope.request_id,proposal:wire})
    })
  }

  it('refuses a pending owner switch before sending',async()=>{
    publishAuth({id:api.owner})
    const store=consultationStore()
    publishAuth({id:'two'})
    await expect(store.send(sendFields(binding,scope.request_id,7,'plan',scope.text))).rejects.toThrow()
    expect(api.rpc).not.toHaveBeenCalled()
  })

  it('opens setup without a binding and makes no request',async()=>{
    vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT',true)
    publishAuth({id:api.owner})
    api.rpc.mockImplementation(async(name:string)=>({data:name==='action_bar_hosts'?[]:null}))
    const node=document.createElement('div'), root=createRoot(node),setup=vi.fn()
    try {
      await act(async()=>root.render(createElement(PlanRequest,{revision:1,setup})))
      expect(node.textContent).toBe('Connect a workspace')
      await act(async()=>node.querySelector('button')!.click())
      expect(setup).toHaveBeenCalledTimes(1)
      expect(api.rpc.mock.calls.map(([name])=>name)).not.toContain('action_bar_send')
    } finally {await act(async()=>root.unmount())}
  })

  it('sends exactly the edited text on the button press and never sends a private Money question',async()=>{
    vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT',true)
    publishAuth({id:api.owner})
    const node=document.createElement('div'), root=createRoot(node)
    vi.spyOn(document,'hidden','get').mockReturnValue(false)
    vi.spyOn(navigator,'onLine','get').mockReturnValue(true)
    const sends:Record<string,string>[]=[]
    let tested=false
    const manual={owner:api.owner,binding_id:host.binding,provider:host.provider,installation_ref:host.installation,
      workspace_ref:host.workspace,host_task_ref:'test-host-task',task_ref:host.task,generation:1,participant_epoch:1,
      wire_mode:'manual',pickup:'manual',request_id:scope.request_id,receipt_id:lease,cancelled_epoch:1,
      verified_at:new Date(testStart).toISOString(),binding_expires:until,expires_at:until,paused:false,
      next_at:null,last_pickup:null,heartbeat_until:null}
    api.rpc.mockImplementation(async(name:string,args:Record<string,string>)=>{
      if (name==='action_bar_hosts') return {data:[host]}
      if (name==='action_bar_pickup_status') return {data:tested?[manual]:[]}
      if (name==='action_bar_send') {sends.push(args);return {data:args.p_id}}
      return {data:args.p_id?{...queued,id:args.p_id}:null}
    })
    const button=(label:string)=>Array.from(node.querySelectorAll('button')).find(b=>b.textContent===label)!
    try {
      await act(async()=>root.render(createElement(PlanRequest,{revision:7,setup:vi.fn()})))
      await act(async()=>button('Ask a workspace').click())
      const box=node.querySelector('textarea')!
      expect(box.value).toBe('')
      const fill=(text:string)=>act(async()=>{
        Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype,'value')!.set!.call(box,text)
        box.dispatchEvent(new Event('input',{bubbles:true}))
      })
      await fill(scope.text)
      expect(button('Send request').disabled).toBe(true)
      expect(node.textContent).not.toContain('Pickup · Manual')
      tested=true
      await act(async()=>{window.dispatchEvent(new Event('online'))})
      expect(node.textContent).toContain('Pickup · Manual')
      await fill('Bank balance ₹123')
      expect(button('Send request').disabled).toBe(true)
      await fill(scope.text)
      expect(sends).toHaveLength(0)
      expect(button('Send request').disabled).toBe(false)
      await act(async()=>button('Send request').click())
      expect(sends).toEqual([{p_id:expect.any(String),p_binding:binding,p_revision:7,p_purpose:'plan',p_text:scope.text}])
    } finally {await act(async()=>root.unmount())}
  })

  it('keeps the selected row, focus and route after Cancel races a reply',async()=>{
    vi.useFakeTimers()
    vi.setSystemTime(testStart)
    vi.spyOn(document,'hidden','get').mockReturnValue(false)
    vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT',true)
    publishAuth({id:api.owner})
    const hostNode=document.createElement('div'),input=document.createElement('input')
    document.body.append(input,hostNode)
    const root=createRoot(hostNode)
    const setup=vi.fn()
    const initial=location.href
    let complete!:(response:unknown)=>void
    api.rpc.mockImplementation(async(name:string,body:Record<string,unknown>)=>{
      if (name==='action_bar_hosts') return {data:[host]}
      if (!body.p_id) return {data:queued}
      if (body.p_cancel) return {data:{...queued,status:'Cancelled',text:null,epoch:1}}
      return new Promise(resolve=>{complete=resolve})
    })
    const click=async(label:string)=>act(async()=>{Array.from(hostNode.querySelectorAll('button')).find(b=>b.textContent===label)!.click()})
    try {
      await act(async()=>root.render(createElement(PlanRequest,{revision:7,setup})))
      await click('Agent request')
      await act(async()=>{await vi.advanceTimersByTimeAsync(15000)})
      expect(api.rpc).toHaveBeenCalledWith('action_bar_receipt',{p_id:queued.id,p_cancel:false})
      expect(complete).toBeTypeOf('function')
      await click('Cancel request')
      expect(api.rpc).toHaveBeenCalledWith('action_bar_receipt',{p_id:queued.id,p_cancel:true})
      input.value='Unsent search'
      input.setSelectionRange(1,4)
      input.focus()
      await act(async()=>{complete({data:{...queued,status:'Reply ready',reply:wire}})})
      expect(document.activeElement).toBe(input)
      expect(location.href).toBe(initial)
      expect([input.selectionStart,input.selectionEnd]).toEqual([1,4])
      expect(setup).not.toHaveBeenCalled()
      expect(hostNode.textContent).not.toContain('Review in Workflows')
    } finally {await act(async()=>root.unmount());hostNode.remove();input.remove()}
  })
})

describe('bar review stays inside its original request',()=>{
  it('accepts only a current issued draft, including reordered JSONB fields',()=>{
    const receipt=parseReceipt({...queued,status:'Reply ready',reply:readProposal(wire,scope)})
    const request={current:()=>true}
    expect(reviewable(receipt,request,7)).toBe(true)
    expect(reviewable(receipt,{current:()=>false},7)).toBe(false)
    for (const patch of [{late:true},{epoch:1},{revision:8},{candidate:lease},{expires:new Date(0).toISOString()}])
      expect(reviewable({...receipt,...patch},request,7)).toBe(false)
    const changed={...receipt.reply!,result:{...receipt.reply!.result,url:'/settings'}}
    expect(reviewable({...receipt,reply:changed},request,7)).toBe(false)
  })
  it('never discloses or opens a reply when the selection changes during retrieval',async()=>{
    vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT',true)
    publishAuth({id:api.owner})
    const node=document.createElement('div'), root=createRoot(node),setup=vi.fn()
    let current=true,resolve!:(value:unknown)=>void
    api.rpc.mockImplementation(async(name:string)=>name==='action_bar_hosts'?{data:[host]}:
      new Promise(done=>{resolve=done}))
    try {
      await act(async()=>root.render(createElement(PlanRequest,{revision:7,setup,request:{current:()=>current}})))
      expect(resolve).toBeTypeOf('function')
      current=false
      await act(async()=>resolve({data:{...queued,status:'Reply ready',reply:wire}}))
      expect(node.textContent).not.toContain('Reply from')
      expect(node.textContent).not.toContain('Review in Workflows')
      expect(api.rpc.mock.calls.map(([name])=>name)).not.toContain('action_bar_send')
      expect(setup).not.toHaveBeenCalled()
    } finally {await act(async()=>root.unmount())}
  })
})
