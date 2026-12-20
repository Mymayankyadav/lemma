import { beforeEach, describe, expect, it, vi } from 'vitest'
import { claudeCodeAdapter, codexAdapter, type Binding, type HostRuntime } from '../../../src/workflows/hosts/adapters'
import { confirmHost, listWorkflowHosts, listWorkflowTasks, revokeHost, testHost } from '../../../src/workflows/hosts'

const owner = vi.hoisted(() => ({ name:'test-owner', generation:1, enabled:true, hosts:true, rpc:vi.fn() }))
vi.mock('../../../src/data/authBoundary', () => ({
  authGeneration: () => owner.generation, authOwner: () => owner.name,
}))
vi.mock('../../../src/data/mode', () => ({ getMode: () => 'live' }))
vi.mock('../../../src/flags', () => ({ isFlagOn: (key: string) => key === 'workflowHosts' ? owner.hosts : owner.enabled }))
vi.mock('../../../src/data/money/session', () => ({
  getMoneyOwnerSession: async () => ({
    owner: owner.name, sessionId: 'fixture-session', assertCurrent: vi.fn(), client: { rpc: owner.rpc },
  }),
}))

const id = '30000000-0000-4000-8000-000000000001'
const lease = '30000000-0000-4000-8000-000000000002'
const request = '30000000-0000-4000-8000-000000000003'
const receipt = '30000000-0000-4000-8000-000000000004'
const identity = { installation_ref:'installation', workspace_ref:'workspace', host_task_ref:'scheduled' }
const now = Date.now()
const until = new Date(now + 90000).toISOString()
const claimed = { status:'claimed', kind:'consult', revision:1, epoch:3, input_ref:'input-ref',
  request_id:request, lease_id:lease, reply_schema:'result_ref', lease_until:until, deadline:until }

for (const [name,adapter] of [['claude_code',claudeCodeAdapter],['codex',codexAdapter]] as const) {
  describe(name, () => {
    const binding: Binding = { ...identity, provider:name, binding_id:id, mode:'pull', owner:'owner', expires_ms:now+100000 }
    function harness() {
      const capabilities: Awaited<ReturnType<HostRuntime['probe']>> = {
        ...binding, tools:['workflow.claim','workflow.report'], modes:['pull','manual'], authenticated:true, revoked:false,
      }
      const call = vi.fn(async (tool, _params) => tool === 'workflow.claim' ? claimed : { status:'reported',receipt_id:receipt })
      const runtime: HostRuntime = { probe:async () => capabilities, call }
      const run = adapter(runtime, () => now)
      const answer = vi.fn(async () => ({result_ref:'result-ref'}))
      return {capabilities,call,runtime,run,answer}
    }
    it('checks authenticated task identity, tool list, expiration and revocation before pickup',async () => {
      const {capabilities,run,answer,call} = harness()
      for (const fields of [{owner:'other'},{installation_ref:'another-install'},{workspace_ref:'other-space'},{host_task_ref:'wrong-task'}]) {
        expect(await run.pickup({...binding,...fields},answer)).toEqual({status:'denied'})
      }
      expect(await run.probe({...binding,expires_ms:now})).toBe('expired')
      capabilities.tools=['workflow.claim']
      expect(await run.probe(binding)).toBe('unsupported')
      capabilities.revoked=true
      expect(await run.probe(binding)).toBe('denied')
      expect(call).not.toHaveBeenCalled()
    })
    it.each(['manual','pull'] as const)('does one synthetic %s round trip with no workflow work',async mode => {
      const {run,answer,call} = harness()
      call.mockResolvedValueOnce({...claimed,kind:'probe',reply_schema:'echo_ref',revision:0,epoch:0})
      expect(await run.pickup({...binding,mode},answer)).toEqual({status:'reported',receipt_id:receipt,synthetic:true})
      expect(answer).not.toHaveBeenCalled()
      expect(call).toHaveBeenNthCalledWith(2,'workflow.report',{
        ...identity,provider:name,binding_id:id,mode,request_id:request,lease_id:lease,revision:0,epoch:0,
        outcome:'ok',result_ref:'input-ref',
      })
    })
    it.each(['start','consult'])('hands off only a scoped %s input and reference',async kind => {
      const {run,answer,call} = harness()
      call.mockResolvedValueOnce({...claimed,kind})
      expect(await run.pickup(binding,answer)).toEqual({status:'reported',receipt_id:receipt,synthetic:false})
      expect(answer).toHaveBeenCalledWith({request_id:request,kind,input_ref:'input-ref',deadline_ms:now+90000})
      expect(call).toHaveBeenNthCalledWith(1,'workflow.claim',{...identity,provider:name,binding_id:id,mode:'pull'})
    })
    it('requires a supported, authenticated, one-use event before wake',async () => {
      const {capabilities,runtime,run,answer,call} = harness()
      const wake = {...binding,mode:'wake' as const}
      const ticket = {event_id:request,binding_id:id,expires_ms:now+2000}
      expect(await run.probe(wake)).toBe('unsupported')
      capabilities.modes=['wake']
      expect(await run.probe(wake)).toBe('unsupported')
      runtime.consumeVerifiedTrigger=vi.fn().mockResolvedValueOnce(true).mockResolvedValue(false)
      expect((await run.pickup(wake,answer,{...ticket,expires_ms:now})).status).toBe('unsupported')
      expect((await run.pickup(wake,answer,ticket)).status).toBe('reported')
      expect((await run.pickup(wake,answer,ticket)).status).toBe('unsupported')
      expect(call).toHaveBeenCalledTimes(2)
    })
    it('never calls an answer function on delayed, phone-only, forged or expired work',async () => {
      const {run,answer,call} = harness()
      for (const status of ['phone_pending','unverified','idle'] as const) {
        call.mockResolvedValueOnce({status})
        expect(await run.pickup(binding,answer)).toEqual({status})
      }
      call.mockResolvedValueOnce({...claimed,lease_until:new Date(now).toISOString()})
      expect(await run.pickup(binding,answer)).toEqual({status:'expired'})
      call.mockResolvedValueOnce({...claimed,kind:'probe'})
      expect(await run.pickup(binding,answer)).toEqual({status:'denied'})
      expect(answer).not.toHaveBeenCalled()
    })
    it('fences revoked links, forged results and quota retries',async () => {
      const {run,capabilities,call} = harness()
      expect(await run.pickup(binding,async()=>({result_ref:'invalid ref'}))).toEqual({status:'denied'})
      expect(await run.pickup(binding,async()=>{capabilities.revoked=true;return {result_ref:'fixture-ref'}})).toEqual({status:'denied'})
      expect(call).toHaveBeenCalledTimes(2)
      capabilities.revoked=false
      call.mockResolvedValueOnce(claimed).mockResolvedValueOnce({status:'backoff',retry_at:until})
      expect(await run.pickup(binding,async()=>({quota:true}))).toEqual({status:'backoff',retry_at:until})
      expect(call.mock.calls[3][1]).toMatchObject({outcome:'quota'})
    })
  })
}

describe('first-party task and host discovery', () => {
  beforeEach(() => {
    owner.rpc.mockReset()
    owner.enabled=true
    owner.hosts=true
  })
  const task = {task_ref:'fixture-task',title:'Morning',participant_ref:null,retention_until:until}
  const setup = {...identity,task_ref:task.task_ref,provider:'codex' as const,mode:'manual' as const}
  it('keeps ordinary task selection independent of host pickup',async () => {
    owner.hosts=false
    owner.rpc.mockResolvedValueOnce({data:[task]})
    expect(await listWorkflowTasks()).toEqual([task])
    await expect(testHost(setup)).rejects.toThrow()
    owner.enabled=false
    await expect(listWorkflowTasks()).rejects.toThrow()
    expect(owner.rpc).toHaveBeenCalledTimes(1)
  })
  it('keeps status and revoke reachable after both flags switch off',async () => {
    owner.enabled=owner.hosts=false
    owner.rpc.mockResolvedValueOnce({data:[]}).mockResolvedValueOnce({data:true})
    expect(await listWorkflowHosts()).toEqual([])
    await revokeHost(id)
    expect(owner.rpc).toHaveBeenLastCalledWith('workflow_host_revoke',{p_binding:id})
  })
  it('requires a current owner and a matching confirmation receipt',async () => {
    owner.rpc.mockResolvedValueOnce({data:id}).mockResolvedValueOnce({data:false})
    expect(await testHost(setup)).toBe(id)
    await expect(confirmHost(id,receipt)).rejects.toThrow()
    owner.rpc.mockImplementationOnce(async()=>{owner.generation++;return {data:[task]}})
    await expect(listWorkflowTasks()).rejects.toThrow()
  })
})
