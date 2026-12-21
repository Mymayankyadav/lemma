import {act, type ComponentProps, type ReactNode} from 'react'
import {createRoot, type Root} from 'react-dom/client'
import {MemoryRouter} from 'react-router'
import {QueryClient, QueryClientProvider} from '@tanstack/react-query'
import {webcrypto} from 'node:crypto'
import {beforeEach,afterEach,expect,it,vi} from 'vitest'
import {authGeneration,publishAuth} from '../../../src/data/authBoundary'
import {CheckpointTutor} from '../../../src/features/tutor/DemoCheckpointTutor'
import {keepsKeyboardOpenFor} from '../../../src/features/tutor/TutorComposer'
import {decodeAuthoredDraft,encodeAuthoredDraft} from '../../../src/features/tutor/writingAid/authorship'
import {imageReference} from '../../../supabase/functions/_shared/tutor-answer'
import {lessonPackage,lessonParameters} from '../../../src/data/tutor/lesson-parameters'
import {invalidateTutorWidgets} from '../../../src/data/tutor/widgets'
import {packageDigest,type WidgetPackage} from '../../../src/data/widgets/package'
import {evaluateRequest} from '../../../src/widgets/calculation/evaluate'
import type {CalculationRequest} from '../../../src/widgets/calculation'

const api=vi.hoisted(()=>({read:vi.fn(),widget:vi.fn(),worker:vi.fn()}))
vi.mock('../../../src/data/mode',()=>({getMode:()=> 'live',getDemoProfile:()=> 'default'}))
vi.mock('../../../src/data/usePlanRelease',()=>({usePlanRelease:()=>true}))
vi.mock('../../../src/data/live/client',()=>({liveClient:()=>({rpc:api.read})}))
vi.mock('../../../src/data/money/session',()=>({getMoneyOwnerSession:async()=>({
  owner:'owner',generation:authGeneration(),sessionId:'session',client:{rpc:api.widget},assertCurrent:vi.fn(),
})}))
// Keep the real CheckpointTutor, chat, composer, owner adapter and shared renderer.
// The shell's timer and routing are outside this fixture.
vi.mock('../../../src/features/tutor/TutorLayout',()=>({
  TutorLayout:({children}:{children:ReactNode})=><main className="lemma-tutor">{children}</main>,
  TutorOverview:()=>null,useTutorPresence:()=> 'Not listening',
}))
class SyntheticWorker {
  onmessage?: (event:{data:unknown})=>void
  constructor(url:URL){
    // This host implements only the calculation protocol. Other workers use
    // their normal unavailable path, as in the existing composer fixture.
    if(!String(url).includes('calculation.worker'))throw Error('Worker unavailable')
    queueMicrotask(()=>this.onmessage?.({data:'ready'}))
  }
  postMessage(request:CalculationRequest) {
    api.worker(request)
    this.onmessage?.({data:evaluateRequest(request)})
  }
  terminate(){}
}
const fallback='x = 1, 2, 3'
const question='What is the slope at x = 0?'
const body='The slope is twice the input.\n'+fallback+'\n'+question
const type={shape:'series',unit:'none',nullable:false} as const
const pkg:WidgetPackage={
  id:'tangent',revision:1,host_version:1,
  manifest:{title:'Slope',purpose:'explore',history_days:1,placements:[{placement:'tutor',slot:'cp'}]},
  inputs:[{...type,alias:'points',source:'tutor.parameter',field:'x'}],
  calculation:JSON.stringify({version:1,inputs:{points:type},expression:{op:'map',series:{op:'read',name:'points'},
    body:{op:'mul',left:{op:'item'},right:{op:'literal',value:2,unit:'none'}}}}),
  layout:JSON.stringify({version:1,root:{kind:'column',children:[{kind:'plot',field:'slope'},
    {kind:'stepper'},{kind:'slider'},{kind:'text',field:'slope'}]}}),
  fixtures:[{sample:'boundary',expect:[2,4,6]}],
  output:{field:'slope',...type},
}
const source=JSON.stringify(pkg)
let digest:string,expires:number,root:Root,host:HTMLDivElement,client:QueryClient
let offline=false
const turn={
  id:'turn',threadId:'thread',sequence:1,version:3,status:'completed',
  snapshot:{question:'What is the rule?',selectedContext:[{kind:'checkpoint',refId:'cp',version:'1',excerpt:'Derivatives'}]},
  finalReply:{messageId:'reply',turnId:'turn',body,nextQuestion:question,
    provenance:{kind:'connector',hostVerified:false,reportedHost:null},
    citations:[{kind:'checkpoint',refId:'cp',version:'1'}],suggestions:[]},
}
const thread={head:{threadId:'thread',lastSequence:1,pendingTurnId:null},canSubmit:true,canConnect:false,
  turns:[turn],recoveredDrafts:[]}
const scope=()=>({pathId:'path',checkpointId:'cp',title:'Derivatives',objective:'Learn slopes',
  authScope:{ownerId:'owner',generation:authGeneration(),checkpointId:'cp'}})
const page={project:{project:{slug:'path',title:'Practice'},subject:{name:'Math'}},client:'claude',
  detail:{view:{id:'cp',code:'CP1',currentStep:0,stepsTotal:1,title:'Derivatives'},steps:['Learn slopes']}} as
  NonNullable<ComponentProps<typeof CheckpointTutor>['page']>
const storage='lemma.tutor.draft:'+JSON.stringify(['owner','path','cp'])+':question'
const pin=()=>({source,digest,revision:1,expires_ms:expires,enabled:true})
const rows=()=>[{turnId:'turn',messageId:'reply',widgetRef:{id:'tangent',revision:1,digest,fallback}}]
const ok=(data:unknown)=>({data,error:null,status:200})
const button=(name:string)=>[...host.querySelectorAll('button')].find(node=>(node.getAttribute('aria-label')??node.textContent)===name)
const click=async(name:string)=>{const b=button(name);expect(b,name).toBeDefined();await act(async()=>b!.click())}
const field=()=>host.querySelector<HTMLTextAreaElement>('textarea[aria-label="Your answer"]')!
const widget=()=>host.querySelector<HTMLElement>('[data-tutor-widget]')
const settle=async()=>{await act(async()=>{await vi.dynamicImportSettled()})}
const flags=(extra='customViews,tutorWidgets')=>history.replaceState(null,'','/?flags=-tutorScratch,'+extra)
async function render(context:typeof page|undefined=page, sheet=false, interactive=true) {
  await act(async()=>root.render(<QueryClientProvider client={client}><MemoryRouter>
    <CheckpointTutor scope={scope()} page={sheet?undefined:context}/>
  </MemoryRouter></QueryClientProvider>))
  await settle()
  if(sheet){
    await vi.waitFor(()=>expect(button('Open checkpoint tutor')).toBeDefined())
    await click('Open checkpoint tutor')
  }
  await settle()
  // The lazy module loads after the authenticated transcript. Its effect still
  // has to verify the digest, recheck the grant and receive the worker result.
  await vi.waitFor(async()=>{
    await settle()
    expect(api.read.mock.calls.some(([name])=>name==='tutor_thread_state')).toBe(true)
    expect(host.querySelector('article[aria-label="Tutor reply"]')?.textContent).toContain('The slope is twice')
    if(interactive)expect(widget()??host.querySelector('.tutor-result-note')).toBeTruthy()
  })
  await settle()
}
async function edit(text:string) {
  await act(async()=>{
    Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype,'value')!.set!.call(field(),text)
    field().dispatchEvent(new Event('input',{bubbles:true}))
  })
}
beforeEach(async()=>{
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT',true)
  vi.stubGlobal('Worker',SyntheticWorker)
  vi.stubGlobal('crypto',webcrypto)
  vi.spyOn(document,'visibilityState','get').mockReturnValue('visible')
  Object.defineProperty(HTMLDialogElement.prototype,'showModal',{configurable:true,value:function(this:HTMLDialogElement){this.open=true}})
  Object.defineProperty(HTMLDialogElement.prototype,'close',{configurable:true,value:function(this:HTMLDialogElement){this.open=false}})
  localStorage.clear()
  publishAuth(null)
  publishAuth({id:'owner'})
  flags()
  host=document.createElement('div')
  document.body.append(host)
  root=createRoot(host)
  client=new QueryClient({defaultOptions:{queries:{retry:false}}})
  digest=await packageDigest(source)
  expires=Date.now()+600000
  offline=false
  api.worker.mockReset()
  api.read.mockReset().mockImplementation(async(name:string)=>{
    if(offline)return {status:0,data:null,error:{message:'offline'}}
    return ok(name==='tutor_thread_state'?thread:[])
  })
  api.widget.mockReset().mockImplementation(async(name:string)=>ok(name==='widget_current'?pin():rows()))
})
afterEach(async()=>{
  await act(async()=>root.unmount())
  host.remove()
  client.clear()
  publishAuth(null)
  localStorage.clear()
  history.replaceState(null,'','/')
  vi.unstubAllGlobals()
  vi.restoreAllMocks()
})

it('places a shared plot after the answer and before citations and preserves copy, question and keyboard',async()=>{
  const writeText=vi.fn().mockResolvedValue(undefined)
  Object.defineProperty(navigator,'clipboard',{configurable:true,value:{writeText}})
  await render()
  const view=widget()!
  if (!view) console.error('Missing inline view', {
    transcript:host.querySelector('article[aria-label="Tutor reply"]')?.textContent?.slice(0,380),
    status:host.querySelector('[role="status"]')?.textContent?.slice(0,120),
    reads:api.read.mock.calls.map(([name])=>name),
    widgets:api.widget.mock.calls.map(([name])=>name),
    calculations:api.worker.mock.calls.length,
  })
  expect(view).toBeTruthy()
  expect(view.previousElementSibling?.getAttribute('data-tutor-message')).toBe('reply:reply')
  expect(view.nextElementSibling?.classList.contains('tutor-details')).toBe(true)
  expect(view.nextElementSibling?.textContent).toContain('Selected citations')
  expect(host.querySelector('.tutor-pinned')?.textContent).toContain(question)
  expect(view.querySelectorAll('figure li')).toHaveLength(3)
  expect(keepsKeyboardOpenFor(button('Next sample')!)).toBe(true)
  const calls=api.widget.mock.calls.length
  await click('Next sample')
  expect(view.querySelector('[role=status]')?.textContent).toBe('x = 2 · Slope 4 unitless')
  expect(view.querySelector('input[type=range]')?.getAttribute('aria-valuetext')).toContain('Slope 4')
  await act(async()=>{window.dispatchEvent(new Event('orientationchange'));window.dispatchEvent(new Event('resize'))})
  await click('View as table')
  expect(view.querySelectorAll('tbody')[1].textContent).toContain('4 unitless')
  await click('Reset')
  expect(view.querySelector('[role=status]')?.textContent).toBe('x = 1 · Slope 2 unitless')
  expect(api.worker).toHaveBeenCalledTimes(1)
  expect(api.widget).toHaveBeenCalledTimes(calls)
  await click('Copy reply')
  expect(writeText).toHaveBeenCalledExactlyOnceWith(body)
  expect(field()).toBeTruthy()
  expect(host.querySelector('[data-selecting]')).toBeNull()
})

it('inserts only confirmed values in the current answer and never sends, grades or mutates a checkpoint',async()=>{
  const draft='Use $y=x^2$'
  const spans=[{source:'equation' as const,text:'$y=x^2$',start:4,end:draft.length}]
  localStorage.setItem(storage,encodeAuthoredDraft(draft,spans))
  await render()
  await click('Next sample')
  await click('Use result')
  await click('Cancel')
  expect(field().value).toBe(draft)
  await click('Use result')
  const choices=widget()!.querySelectorAll<HTMLInputElement>('input[type=checkbox]')
  await act(async()=>choices[0].click())
  expect(widget()!.querySelector('[aria-label="Draft preview"] p')?.textContent).toBe('Slope 4 unitless')
  await click('Add to draft')
  await settle()
  const text=draft+'\n\nSlope 4 unitless'
  expect(field().value).toBe(text)
  expect(decodeAuthoredDraft(localStorage.getItem(storage)!)).toEqual({text,spans})
  expect(api.read.mock.calls.map(([name])=>name).every(name=>/_(state|list)$/.test(name))).toBe(true)
  expect(api.widget.mock.calls.map(([name])=>name).every(name=>['tutor_widget_refs','widget_current'].includes(name))).toBe(true)
})

it('cancels a preview after an edit, including edits made during the authorization check',async()=>{
  await render()
  await click('Use result')
  await edit('A newer answer')
  expect(button('Add to draft')).toBeUndefined()
  expect(widget()?.textContent).toContain('Review the result again')
  await click('Use result')
  let finish!:(result:ReturnType<typeof ok>)=>void
  const delayed=new Promise<ReturnType<typeof ok>>(resolve=>{finish=resolve})
  api.widget.mockImplementationOnce(()=>delayed)
  await click('Add to draft')
  await edit('An even newer answer')
  await act(async()=>{finish(ok(pin()))})
  await settle()
  expect(field().value).toBe('An even newer answer')
  expect(widget()?.textContent).toContain('Review the result again')
})

it('never overwrites another tab, the current equation, accepted spans or inline ink references',async()=>{
  const ink=imageReference('12345678-0123-4123-8123-123456789abc')
  const draft='My $x^2$ '+ink
  localStorage.setItem(storage,draft)
  await render(page,true)
  await click('Use result')
  await click('Add to draft')
  await settle()
  const text=localStorage.getItem(storage)!
  expect(text).toBe(draft+'\n\nx = 1 · Slope 2 unitless')
  expect(text.split(ink)).toHaveLength(2)
  await click('Use result')
  localStorage.setItem(storage,'Saved in another tab')
  await click('Add to draft')
  await settle()
  expect(localStorage.getItem(storage)).toBe('Saved in another tab')
  expect(widget()?.textContent).toContain('Review the result again')
})

it('never truncates a full draft or inserts when nothing is selected',async()=>{
  localStorage.setItem(storage,'a'.repeat(1999))
  await render()
  await click('Use result')
  expect(button('Add to draft')?.disabled).toBe(true)
  expect(widget()?.textContent).toContain('not enough room')
  for(const box of widget()!.querySelectorAll<HTMLInputElement>('input[type=checkbox]'))await act(async()=>box.click())
  expect(button('Add to draft')?.disabled).toBe(true)
  expect(field().value).toHaveLength(1999)
})

it('isolates selection, reloads with fresh local state, and keeps the answer available offline',async()=>{
  await render()
  await click('Next sample')
  await click('Use result')
  const reply=host.querySelector('[data-tutor-message="reply:reply"]')!
  await act(async()=>{reply.dispatchEvent(new KeyboardEvent('keydown',{key:'Enter',bubbles:true}))})
  expect(widget()).toBeNull()
  expect(host.querySelector('.tutor-selection-count')?.textContent).toContain('1 selected')
  await click('Exit message selection')
  expect(button('Add to draft')).toBeUndefined()
  await act(async()=>root.render(null))
  await render()
  expect(widget()?.querySelector('[role=status]')?.textContent).toContain('x = 1')
  await act(async()=>root.render(null))
  offline=true
  api.widget.mockClear()
  api.read.mockClear()
  await render(page,false,false)
  expect(widget()).toBeNull()
  expect(host.textContent).toContain('The slope is twice')
  expect(button('Copy reply')).toBeDefined()
  expect(api.widget).not.toHaveBeenCalled()
  expect(button('Review lesson views')).toBeUndefined()
})

it('clears a deleted binding and loses all owner content at sign-out',async()=>{
  await render()
  await click('Use result')
  await act(async()=>invalidateTutorWidgets(scope().authScope,[{kind:'reply',id:'reply'}]))
  expect(button('Add to draft')).toBeUndefined()
  expect(widget()).toBeNull()
  expect(localStorage.getItem(storage)).toBeNull()
  await act(async()=>publishAuth(null))
  expect(host.textContent).not.toContain('The slope is twice')
})

it('refuses stale permissions while confirming',async()=>{
  await render()
  await click('Use result')
  api.widget.mockResolvedValueOnce(ok(null))
  await click('Add to draft')
  await settle()
  expect(widget()).toBeNull()
  expect(localStorage.getItem(storage)).toBeNull()
  expect(host.textContent).toContain('The slope is twice')
})

it.each(['customViews','tutorWidgets',''])('leaves a plain reading experience with flags %s',async enabled=>{
  flags(enabled)
  await render(page,false,false)
  expect(widget()).toBeNull()
  expect(button('Copy reply')).toBeDefined()
  expect(api.worker).not.toHaveBeenCalled()
  expect(button('Review lesson views')).toBeUndefined()
})

it('suppresses controls in an active exam even for an older ordinary reply',async()=>{
  await render({...page,activeExam:{status:'active'} as NonNullable<typeof page.activeExam>},false,false)
  expect(button('Review lesson views')).toBeUndefined()
  expect(widget()).toBeNull()
  expect(api.worker).not.toHaveBeenCalled()
})

it('parses only declared, bounded numeric samples from the authorized fallback',()=>{
  expect(lessonParameters(pkg.inputs,'x = 1  y = 1\nx = 2  y = 4').bindings.points.value).toEqual([1,2])
  for(const sample of ['x = alert(1)','name = 1','x = 1+2','x = 1, 2, NaN','x = 1e+500','x = '+Array(501).fill('1').join(',')]){
    expect(()=>lessonParameters(pkg.inputs,sample)).toThrow()
  }
  expect(()=>lessonParameters([{...pkg.inputs[0],source:'study.completed'}],fallback)).toThrow()
  expect(()=>lessonParameters([{...pkg.inputs[0],shape:'scalar'}],fallback)).toThrow()
})

it('retires an open preview when the thread advances and offers a fresh review',async()=>{
  await render()
  await click('Use result')
  const next={id:'later',threadId:'thread',sequence:2,version:2,status:'cancelled',
    snapshot:{question:'A later message',selectedContext:[]}}
  const newer={...thread,head:{...thread.head,lastSequence:2},turns:[turn,next]}
  api.read.mockImplementation(async (name:string)=>ok(name==='tutor_thread_state'?newer:[]))
  await act(async()=>{window.dispatchEvent(new Event('online'))})
  await settle()
  expect(host.textContent).toContain('A later message')
  expect(button('Add to draft')).toBeUndefined()
  expect(button('Use result')).toBeDefined()
  expect(field().value).toBe('')
  expect(localStorage.getItem(storage)).toBeNull()
})

it('keeps the complete text on a host without a calculation worker',async()=>{
  vi.stubGlobal('Worker',undefined)
  await render(page,false,false)
  expect(button('Review lesson views')).toBeUndefined()
  expect(host.textContent).toContain(fallback)
  expect(widget()).toBeNull()
  expect(api.worker).not.toHaveBeenCalled()
  expect(api.widget.mock.calls.every(([name])=>name==='tutor_widget_refs')).toBe(true)
})

const proposals=(change:Record<string,unknown>={})=>[{
  source,digest,passed:1,slots:[{placement:'tutor',slot:'cp',current:null,expires_ms:null,revoked:false,denied:false}],
  ...change,
}]
const decisions=()=>api.widget.mock.calls.filter(([name])=>name==='widget_decide')
async function flushReview(ready:()=>boolean) {
  // Digest checks and synthetic worker messages settle after the RPC resolves.
  for(let i=0; i<100 && !ready(); i++) {
    await act(async()=>{await new Promise(resolve=>setTimeout(resolve,5))})
  }
}
async function waitForButton(name:string) {
  await flushReview(()=>!!button(name))
  expect(button(name),name).toBeDefined()
}
async function beforeAttachment(sheet=false) {
  api.widget.mockImplementation(async(name:string)=>{
    if(name==='widget_versions')return ok(decisions().length ? [] : proposals())
    if(name==='widget_decide')return ok(true)
    return ok([])
  })
  await render(page,sheet,false)
  await waitForButton('Review lesson views')
  expect(widget()).toBeNull()
  expect(api.widget.mock.calls.some(([name])=>name==='widget_versions')).toBe(false)
  expect(api.worker).not.toHaveBeenCalled()
}

it.each([['Allow and attach','accept'],['Deny','deny']])('opens the normal sample review before any attachment and sends only %s',async(label,action)=>{
  await beforeAttachment()
  await edit('My own answer')
  // Initial transcript, questionnaires, follow-ups and answer aids share this client.
  const originalReads=api.read.mock.calls.map(([name])=>name)
  expect(originalReads).toContain('tutor_thread_state')
  const readOnly=new Set(['tutor_thread_state','tutor_questionnaire_state','tutor_followup_state','tutor_answer_aid_state'])
  expect(originalReads.filter(name=>!readOnly.has(name))).toEqual([])
  const trigger=button('Review lesson views')!
  expect(keepsKeyboardOpenFor(trigger)).toBe(true)
  expect(trigger.closest('article')).toBeNull()
  await click('Review lesson views')
  await waitForButton('Test and review v1')
  expect(button('Allow and attach')).toBeUndefined()
  expect(api.widget).toHaveBeenCalledWith('widget_versions',{p_widget:null})
  await click('Test and review v1')
  await waitForButton('Allow and attach')
  const panel=host.querySelector('[aria-label="Lesson views for this checkpoint"]')!
  expect(panel.textContent).toContain('Sample data only')
  expect(panel.textContent).toContain('tutor.parameter')
  expect(panel.textContent).not.toContain('My own answer')
  expect(decisions()).toHaveLength(0)
  await click(label)
  await settle()
  expect(decisions()).toEqual([['widget_decide',{
    p_widget:pkg.id,p_digest:digest,p_placement:'tutor',p_slot:'cp',p_action:action,p_prior:null,p_expires_ms:expect.any(Number),
  }]])
  expect(field().value).toBe('My own answer')
  expect(widget()).toBeNull()
  expect(button('Use result')).toBeUndefined()
  expect(host.textContent).toContain(question)
  expect(button('Copy reply')).toBeDefined()
  expect(api.read.mock.calls.map(([name])=>name)).toEqual(originalReads)
})

it('closes a pending sheet proposal without granting and ignores its late response',async()=>{
  await beforeAttachment(true)
  let release!:(result:ReturnType<typeof ok>)=>void
  api.widget.mockImplementationOnce(()=>new Promise(resolve=>{release=resolve}))
  await click('Review lesson views')
  await click('Close lesson views')
  await act(async()=>release(ok(proposals())))
  await settle()
  expect(button('Test and review v1')).toBeUndefined()
  expect(decisions()).toHaveLength(0)
  expect(host.textContent).toContain('The slope is twice')
})

it('unmounts an open review when the checkpoint changes or the owner leaves',async()=>{
  await beforeAttachment()
  await click('Review lesson views')
  await waitForButton('Test and review v1')
  await click('Test and review v1')
  await waitForButton('Allow and attach')
  await render({...page,detail:{...page.detail,view:{...page.detail.view,id:'other'}}},false,false)
  expect(button('Allow and attach')).toBeUndefined()
  expect(button('Review lesson views')).toBeUndefined()
  await render(page,false,false)
  await click('Review lesson views')
  await waitForButton('Test and review v1')
  await act(async()=>publishAuth(null))
  expect(button('Test and review v1')).toBeUndefined()
  expect(decisions()).toHaveLength(0)
})

it('does not offer a mismatched digest, revoked version or different placement',async()=>{
  await beforeAttachment()
  api.widget.mockResolvedValueOnce(ok([
    ...proposals({digest:'0'.repeat(64)}),
    ...proposals({slots:[{...proposals()[0].slots[0],slot:'wrong'}]}),
    ...proposals({slots:[{...proposals()[0].slots[0],revoked:true}]}),
  ]))
  await click('Review lesson views')
  await flushReview(()=>!!host.textContent?.includes('Revoked'))
  expect(host.textContent).toContain('Revoked')
  expect(button('Test and review v1')).toBeUndefined()
  expect(decisions()).toHaveLength(0)
  expect(api.worker).not.toHaveBeenCalled()
})

it('waits for the current owner’s exam status before showing any lesson controls',async()=>{
  await render({...page,examStatusUnavailable:true},false,false)
  expect(button('Review lesson views')).toBeUndefined()
  expect(widget()).toBeNull()
  expect(button('Copy reply')).toBeDefined()
  expect(api.worker).not.toHaveBeenCalled()
})

it('limits Tutor review and reply reads to the current checkpoint and declared numeric lesson parameters',()=>{
  expect(lessonPackage(pkg,'cp')).toBe(true)
  expect(lessonPackage(pkg,'other')).toBe(false)
  expect(lessonPackage({...pkg,inputs:[]},'cp')).toBe(false)
  for (const source of ['run.summary','goal.summary','site.visits'] as const) {
    expect(lessonPackage({...pkg,inputs:[...pkg.inputs,{...pkg.inputs[0],source}]},'cp')).toBe(false)
  }
  for (const unit of ['boolean','text'] as const) {
    expect(lessonPackage({...pkg,inputs:[{...pkg.inputs[0],unit}]},'cp')).toBe(false)
  }
  expect(lessonPackage({...pkg,output:{...pkg.output,unit:'text'}},'cp')).toBe(false)
})

it('refuses even a digest-valid proposal when it asks for a run source in Tutor',async()=>{
  await beforeAttachment()
  const other=JSON.stringify({...pkg,inputs:[{...pkg.inputs[0],source:'run.summary'}]})
  api.widget.mockResolvedValueOnce(ok(proposals({source:other,digest:await packageDigest(other)})))
  await click('Review lesson views')
  await flushReview(()=>!!host.textContent?.includes('Review is unavailable'))
  expect(host.textContent).toContain('Review is unavailable')
  expect(button('Test and review v1')).toBeUndefined()
  expect(api.worker).not.toHaveBeenCalled()
  expect(decisions()).toHaveLength(0)
})

it('refuses permission if the phone goes offline between preview and confirmation',async()=>{
  await beforeAttachment()
  await click('Review lesson views')
  await waitForButton('Test and review v1')
  await click('Test and review v1')
  await waitForButton('Allow and attach')
  vi.spyOn(navigator,'onLine','get').mockReturnValue(false)
  await click('Allow and attach')
  expect(decisions()).toHaveLength(0)
  expect(button('Allow and attach')).toBeUndefined()
  expect(button('Copy reply')).toBeDefined()
})

it('revokes this checkpoint pin and clears the pending insert without replacing the answer',async()=>{
  await render()
  await click('Use result')
  expect(button('Add to draft')).toBeDefined()
  api.widget.mockImplementation(async(name:string)=>{
    if(name==='widget_versions')return ok(decisions().length ? [] : proposals({
      slots:[{...proposals()[0].slots[0],current:digest,expires_ms:expires}],
    }))
    if(name==='widget_decide')return ok(true)
    return ok(name==='widget_current'?pin():rows())
  })
  await click('Review lesson views')
  await waitForButton('Revoke v1')
  await click('Revoke v1')
  await flushReview(()=>!widget())
  expect(decisions()).toEqual([['widget_decide',{
    p_widget:pkg.id,p_digest:digest,p_placement:'tutor',p_slot:'cp',p_action:'revoke',p_prior:null,p_expires_ms:null,
  }]])
  expect(widget()).toBeNull()
  expect(button('Add to draft')).toBeUndefined()
  expect(host.textContent).toContain('The slope is twice')
  expect(button('Copy reply')).toBeDefined()
  expect(field().value).toBe('')
})
