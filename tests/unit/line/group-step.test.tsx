// @vitest-environment-options {"url":"https://localhost/lemma/"}
import {act} from 'react'
import {createRoot,type Root} from 'react-dom/client'
import {MemoryRouter} from 'react-router'
import {afterEach,beforeEach,expect,it,vi} from 'vitest'
import {publishAuth} from '../../../src/data/authBoundary'
import {platformPort} from '../../../src/platform/port'
import {blankPlan,choices,newStep,replaceRows} from '../../../src/features/workflows/outline'
import {Outline} from '../../../src/features/workflows/StepList'
import type {PlanRevision} from '../../../src/contracts'

const group = {alias:'g_one',name:'Admissions',private:false,colour:'brick',count:2,
  pages:[{name:'A',private:false},{name:'B',private:false}]}
const fake = vi.fn()
const phone = () => {
  vi.stubGlobal('androidBridge',{postMessage:()=>{}})
  vi.stubGlobal('Capacitor',{isNativePlatform:()=>true,getPlatform:()=>'android',nativePromise:fake,
    PluginHeaders:[{name:'LemmaLife',methods:[{name:'browserGroups',rtype:'promise'}]}]})
}
let host:HTMLDivElement,root:Root,plan:PlanRevision
beforeEach(()=>{
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT',true)
  host=document.body.appendChild(document.createElement('div'))
  root=createRoot(host)
  plan=blankPlan('admissions')
  fake.mockReset().mockResolvedValue({ok:true,groups:[group]})
  publishAuth({id:'initial'})
  history.replaceState(null,'','/lemma/?flags=v7Shell,v8Look,v12Look,lineLook,workflows')
})
afterEach(async()=>{
  await act(async()=>root.unmount())
  host.remove()
  publishAuth(null)
  history.replaceState(null,'','/lemma/')
  vi.unstubAllGlobals()
})
function render() {
  root.render(<MemoryRouter><Outline plan={plan} block={plan.root} change={next=>{plan=next;render()}}/></MemoryRouter>)
}
async function click(name:string) {
  const target=[...document.querySelectorAll<HTMLElement>('button,[role="button"]')].find(b=>b.textContent===name)
  expect(target,name).toBeTruthy()
  await act(async()=>target!.click())
}
async function start() {
  await act(async()=>render())
  await click('Add step')
}
it('keeps the old step menu and makes no native request with the switch off',async()=>{
  phone()
  history.replaceState(null,'','/lemma/?flags=v7Shell,v8Look,v12Look,-lineLook')
  await start()
  expect(document.body.textContent).not.toContain('A group of pages')
  expect(fake).not.toHaveBeenCalled()
})
it('shows the phone-only explanation on a computer and does not insert a draft',async()=>{
  await start()
  await click('A group of pages')
  expect(document.body.textContent).toContain('Your groups are on your phone. Open this there.')
  expect(plan.root.nodes).toHaveLength(2)
  expect(fake).not.toHaveBeenCalled()
})
it('the bridge strips addresses and refuses private, oversized, malformed and ambiguous groups',async()=>{
  phone()
  expect((await platformPort.life.browserGroups()).ok).toBe(false)
  expect(fake).not.toHaveBeenCalled()
  const picker=document.createElement('dialog')
  picker.className='ln-group-sheet'
  picker.open=true
  host.append(picker)
  fake.mockResolvedValueOnce({ok:true,groups:[{...group,secret:'x',pages:[{...group.pages[0],url:'https://example.org'},group.pages[1]]},
    {...group,alias:'g_private',private:true},{...group,alias:'g_missing',private:undefined},
    {...group,alias:'g_mixed',pages:[group.pages[0],{name:'secret',private:true}]},
    {...group,alias:'g_count',count:3},{...group,alias:'g_too_many',count:21,pages:Array(21).fill(group.pages[0])},
    {...group,alias:'g_url',name:'https://example.com'},{...group,alias:'g_long',name:'x'.repeat(121)}]})
  expect(await platformPort.life.browserGroups()).toEqual({ok:true,groups:[group]})
  expect(fake).toHaveBeenCalledWith('LemmaLife','browserGroups',{})
  fake.mockResolvedValueOnce({ok:true,groups:[group,group]})
  expect((await platformPort.life.browserGroups()).ok).toBe(false)
})
it('keeps only the selected alias and instructions and provides a table downstream',async()=>{
  phone()
  await start()
  await click('A group of pages')
  await click('AdmissionsTwo pages')
  expect(plan.root.nodes).toHaveLength(2)
  await click('one after another')
  await click('Until one has changed')
  await click('Done')
  const node=plan.root.nodes[1]
  expect(node).toEqual({...newStep('group',blankPlan('old')),until:'changed',alias:'g_one'})
  expect(plan.permitted_operations).toEqual(['read'])
  expect(plan.resources).toEqual([{alias:'g_one',kind:'tab_group',version:1,grant_ref:'g_one',
    ports:[{name:'pages',value_type:'table',unit:'none'}]}])
  expect(choices(plan,plan.root.nodes[2]).at(-1)?.value_type).toBe('table')
  expect(JSON.stringify(plan)).not.toContain('Admissions')
  expect(replaceRows(plan,plan.root,plan.root.nodes.filter(n=>n!==node)).resources).toEqual([])
  expect(fake).toHaveBeenCalledTimes(1)
})
it('an account change clears the open group picker',async()=>{
  phone()
  await start()
  await click('A group of pages')
  expect(document.body.textContent).toContain('Admissions')
  act(()=>publishAuth({id:'other'}))
  expect(document.body.textContent).not.toContain('Admissions')
  expect(document.body.textContent).toContain('Choose your group again.')
})

it('shows a large group in the picker without allowing it into the plan',async()=>{
  phone()
  fake.mockResolvedValueOnce({ok:true,groups:[{...group,count:6,pages:Array(6).fill(group.pages[0])}]})
  await start()
  await click('A group of pages')
  const large=[...document.querySelectorAll('button')].find(button=>button.textContent?.includes('Admissions'))
  expect(large?.disabled).toBe(true)
  expect(plan.resources).toEqual([])
})
it('a missing phone bridge and more than twenty groups reveal no names',async()=>{
  phone()
  fake.mockResolvedValueOnce({ok:true,groups:Array.from({length:21},(_,i)=>({...group,alias:'g_'+i}))})
  await start()
  await click('A group of pages')
  expect(document.body.textContent).toContain('No groups here.')
  expect(document.body.textContent).not.toContain('Admissions')
  expect(plan.resources).toEqual([])
})
it('an older phone can refuse the step without an exception or a saved draft',async()=>{
  phone()
  fake.mockRejectedValueOnce(new Error('Not implemented'))
  await start()
  await click('A group of pages')
  expect(document.body.textContent).toContain('No groups here.')
  expect(plan.resources).toEqual([])
})
