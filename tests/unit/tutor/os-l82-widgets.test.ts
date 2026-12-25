import { webcrypto } from 'node:crypto'
import { beforeEach, afterEach, expect, it, vi } from 'vitest'
import { authGeneration, publishAuth } from '../../../src/data/authBoundary'
import { openLiveManualTutor } from '../../../src/data/tutor/live-manual'
import { withTutorMessageDeletions, type TutorThreadView } from '../../../src/data/tutor/manual-api'
import { resolveTutorWidget, tutorThreadWidgets } from '../../../src/data/tutor/widgets'
import { packageDigest, type WidgetPackage } from '../../../src/data/widgets/package'
import { revokeWidget, type WidgetAuthority } from '../../../src/data/widgets'
import { evaluateRequest } from '../../../src/widgets/calculation/evaluate'
import type { CalculationRequest } from '../../../src/widgets/calculation'

const api=vi.hoisted(()=>({rpc:vi.fn(),thread:vi.fn(),owner:'owner'}))
vi.mock('../../../src/data/mode',()=>({getMode:()=> 'live'}))
vi.mock('../../../src/data/live/client',()=>({liveClient:()=>({rpc:api.thread})}))
vi.mock('../../../src/data/money/session',()=>({getMoneyOwnerSession:async()=>({
  sessionId:'owner-session',owner:api.owner,generation:authGeneration(),client:{rpc:api.rpc},assertCurrent:vi.fn(),
})}))
class SyntheticWorker {
  onmessage?: (event:{data:unknown})=>void
  constructor() { queueMicrotask(()=>this.onmessage?.({data:'ready'})) }
  postMessage(request:CalculationRequest) { this.onmessage?.({data:evaluateRequest(request)}) }
  terminate() {}
}
const slot={placement:'tutor' as const,slot:'cp'}
const type={shape:'series',unit:'count',nullable:true} as const
const pkg:WidgetPackage={
  id:'counts',revision:1,host_version:1,
  manifest:{title:'Study',purpose:'summary',history_days:7,placements:[slot]},
  inputs:[{alias:'counts',source:'study.completed',field:'total',...type}],
  calculation:JSON.stringify({version:1,inputs:{counts:type},expression:{op:'read',name:'counts'}}),
  layout:JSON.stringify({version:1,root:{kind:'table'}}),
  fixtures:[{sample:'boundary',expect:[1,2,3]},{sample:'missing',expect:[1,null,3]}],
  output:{field:'count',...type},
}
const source=JSON.stringify(pkg)
let digest:string, expires:number, authority:WidgetAuthority, revoke:AbortController
const scope=()=>({ownerId:'owner',generation:authGeneration(),pathId:'path',checkpointId:'cp'})
const ref=()=>({id:'counts',revision:1,digest,fallback:'Try another example.'})
const row=()=>({turnId:'turn',messageId:'reply',widgetRef:ref()})
const target=()=>({...scope(),threadId:'thread',...row()})
const pin=()=>({source,digest,revision:1,expires_ms:expires,enabled:true})
const body='You have completed the first example. Try another example.'
const turn=()=>({
  id:'turn',threadId:'thread',sequence:1,version:2,status:'completed' as const,
  snapshot:{question:'Am I finished?',selectedContext:[]},
  finalReply:{turnId:'turn',messageId:'reply',body,provenance:{kind:'connector' as const,reportedHost:null,hostVerified:false as const},
    citations:[],suggestions:[],nextQuestion:'Try another example.'},
})
const thread=():TutorThreadView=>({head:{threadId:'thread',lastSequence:1,pendingTurnId:null},turns:[turn()],recoveredDrafts:[]})
function reply(view:TutorThreadView) {
  const t=view.turns[0]
  if(t.status!=='completed')throw Error('Missing completed reply')
  return t.finalReply
}
const enabled=(flags='customViews,tutorWidgets')=>history.replaceState(null,'','/?flags='+flags)
const ok=(data:unknown)=>({data,error:null,status:200})
beforeEach(async()=>{
  localStorage.clear()
  vi.stubGlobal('crypto',webcrypto)
  vi.stubGlobal('Worker',SyntheticWorker)
  publishAuth({id:'owner'})
  enabled()
  digest=await packageDigest(source)
  expires=Date.now()+600000
  revoke=new AbortController()
  authority={hostVersion:1,revoked:revoke.signal,allowed:()=>true,subscribe:()=>()=>{}}
  api.owner='owner'
  api.thread.mockReset().mockResolvedValue(ok(thread()))
  api.rpc.mockReset().mockImplementation(async(name:string)=>ok(name==='widget_current'?pin():name==='tutor_widget_refs'?[row()]:true))
})
afterEach(()=>{
  revoke.abort()
  publishAuth(null)
  history.replaceState(null,'','/')
  vi.unstubAllGlobals()
  vi.restoreAllMocks()
  localStorage.clear()
})

it('hydrates the live page and older pages, and stores only ordinary text offline',async()=>{
  const tutor=openLiveManualTutor(scope())
  expect(reply(await tutor.resume())).toEqual({...turn().finalReply,widgetRef:ref()})
  expect(api.rpc).toHaveBeenCalledWith('tutor_widget_refs',{p_checkpoint:'cp',p_thread:'thread',p_turns:['turn']})
  expect(reply(await tutor.resume(2))).toEqual({...turn().finalReply,widgetRef:ref()})
  expect(reply(tutor.readSaved!()!)).toEqual(turn().finalReply)
  expect(JSON.stringify(localStorage)).not.toContain(digest)
  api.thread.mockResolvedValue({status:0,error:{},data:null})
  expect(reply(await tutor.resume())).toEqual(turn().finalReply)
  tutor.close()
})

it.each(['','customViews','tutorWidgets'])('requires both flags before discovery or resolution (%s)',async flags=>{
  enabled(flags)
  expect(reply(await tutorThreadWidgets(scope(),thread()))).toEqual(turn().finalReply)
  expect(await resolveTutorWidget(target(),authority)).toBeNull()
  expect(api.rpc).not.toHaveBeenCalled()
})

it('ignores pending, deleted, replaced, manual, foreign, offline and exam messages',async()=>{
  const threadView=thread()
  const {finalReply,...base}=turn()
  for(const item of [
    {...base,status:'awaiting-tutor' as const},
    {...turn(),questionDeleted:true as const},
    {...turn(),replyDeleted:true as const},
    {...turn(),threadId:'different'},
    {...turn(),finalReply:{...finalReply,turnId:'different'}},
    {...turn(),finalReply:{...finalReply,widgetRef:ref(),body:JSON.stringify({widgetRef:ref()}),
      provenance:{kind:'manual-import' as const,label:'Imported by you' as const}}},
  ]) {
    const view=await tutorThreadWidgets(scope(),{...threadView,turns:[item]})
    expect(JSON.stringify(view.turns)).not.toContain('"widgetRef":')
  }
  expect(await tutorThreadWidgets({...scope(),sittingId:'exam'},threadView)).toEqual(threadView)
  expect(await tutorThreadWidgets({...scope(),ownerId:'other'},threadView)).toEqual(threadView)
  expect(reply(await tutorThreadWidgets(scope(),{...threadView,offline:true}))).toEqual(finalReply)
  expect(api.rpc).not.toHaveBeenCalled()
})

it('keeps the complete reply on invalid, duplicated, missing or unavailable widget rows',async()=>{
  for (const rows of [null,[],[row(),row()],[{...row(),turnId:'other'}],[{...row(),messageId:'other'}],
    [{...row(),widgetRef:{...ref(),fallback:'unapproved'}}],[{...row(),widgetRef:{...ref(),digest:'bad'}}]]) {
    api.rpc.mockResolvedValueOnce(ok(rows))
    expect(reply(await tutorThreadWidgets(scope(),thread()))).toEqual(turn().finalReply)
  }
  api.rpc.mockRejectedValueOnce(Error('schema unavailable'))
  expect(reply(await tutorThreadWidgets(scope(),thread()))).toEqual(turn().finalReply)
  api.owner='other'
  expect(await resolveTutorWidget(target(),authority)).toBeNull()
})

it('rechecks matching message, revision, digest, grant, allowed inputs and supported host',async()=>{
  for(const candidate of [
    {...target(),messageId:'other'},{...target(),turnId:'other'},
    {...target(),widgetRef:{...ref(),digest:'0'.repeat(64)}},
    {...target(),widgetRef:{...ref(),revision:2}},
    {...target(),widgetRef:{...ref(),fallback:'changed'}},
  ]) expect(await resolveTutorWidget(candidate,authority)).toBeNull()
  expect(await resolveTutorWidget(target(),{...authority,allowed:()=>false})).toBeNull()
  expect(await resolveTutorWidget(target(),{...authority,hostVersion:0})).toBeNull()
  api.rpc.mockResolvedValueOnce(ok([row()])).mockResolvedValueOnce(ok(null))
  expect(await resolveTutorWidget(target(),authority)).toBeNull()
  const resolved=await resolveTutorWidget(target(),authority)
  expect(resolved?.grant).toMatchObject({placement:'tutor',slot:'cp',owner:'owner',digest})
  expect(await resolved?.revalidate()).toBe(true)
  expect(await resolved?.calculate(async()=>({counts:{unit:'count',value:[1,2,3]}}))).toMatchObject({series:[{values:[1,2,3]}]})
  await revokeWidget(ref(),slot)
  expect(resolved?.grant.revoked.aborted).toBe(true)
  expect(await resolved?.revalidate()).toBe(false)
})

it('invalidates a mounted view on confirmed deletion and strips both local tombstone kinds',async()=>{
  const tutor=openLiveManualTutor(scope())
  const view=await tutor.resume()
  const mounted=await resolveTutorWidget(target(),authority)
  for(const key of ['question:turn','reply:reply']) {
    expect(reply({...view,turns:withTutorMessageDeletions(view.turns,new Set([key]))})).toEqual(turn().finalReply)
  }
  api.thread.mockResolvedValueOnce(ok(true))
  await tutor.deleteMessages!([{kind:'reply',id:'reply'}])
  expect(mounted?.grant.revoked.aborted).toBe(true)
  expect(reply(await tutor.resume())).toEqual(turn().finalReply)
  tutor.close()
})

it('discards a stale calculation if the binding disappears during a source read',async()=>{
  const mounted=await resolveTutorWidget(target(),authority)
  const result=await mounted?.calculate(async()=>{
    api.rpc.mockImplementation(async(name:string)=>ok(name==='widget_current'?pin():[]))
    return {counts:{unit:'count',value:[1,2,3]}}
  })
  expect(result).toBe('unknown')
  expect(mounted?.grant.revoked.aborted).toBe(true)
})

it('discards even a same-owner sign-in with a different generation while waiting for a binding',async()=>{
  const candidate=target()
  api.rpc.mockImplementationOnce(async()=>{
    publishAuth(null)
    publishAuth({id:'owner'})
    return ok([row()])
  })
  expect(await resolveTutorWidget(candidate,authority)).toBeNull()
  expect(api.rpc).toHaveBeenCalledTimes(1)
  expect(await resolveTutorWidget(candidate,authority)).toBeNull()
})

it('guards an outstanding history request when the account changes',async()=>{
  const live=openLiveManualTutor(scope())
  api.rpc.mockImplementationOnce(async()=>{
    publishAuth({id:'different'})
    return ok([row()])
  })
  await expect(live.resume()).rejects.toThrow(/account changed/i)
  live.close()
})

it('clears the matching view when another tab confirms a reply deletion',async()=>{
  const widget=await resolveTutorWidget(target(),authority)
  const key='lemma.tutor.draft:'+JSON.stringify(['owner','path','cp'])+':removed-messages'
  window.dispatchEvent(new StorageEvent('storage',{key,newValue:JSON.stringify(['reply:other'])}))
  expect(widget?.grant.revoked.aborted).toBe(false)
  window.dispatchEvent(new StorageEvent('storage',{key,newValue:JSON.stringify(['reply:reply'])}))
  expect(widget?.grant.revoked.aborted).toBe(true)
})

it('fails closed on an interrupted private source read',async()=>{
  const widget=await resolveTutorWidget(target(),authority)
  expect(await widget?.calculate(async()=>{throw Error('input revoked')})).toBe('unknown')
  expect(widget?.grant.revoked.aborted).toBe(true)
})
