import {isFlagOn,type FlagName} from '../../flags'
import {authOwner,authGeneration} from '../authBoundary'
import {getMode} from '../mode'
import {getMoneyOwnerSession} from '../money/session'
import {validId,validRef,type Provider} from '../../workflows/hosts/adapters'
import {readProposal,type Proposal,type Purpose} from '../../workflows/hosts/proposal'

export type Workspace = {
  binding:string; task:string; provider:Provider; installation:string; workspace:string;
  verified:string|null; expires:string; lastPickup:string|null
}
export type BarReceipt = {
  id:string; binding:string; task:string; provider:Provider; revision:number; epoch:number; expires:string;
  candidate:string; text:string|null; purpose:Purpose; reason:string|null; reply:Proposal|null; late:boolean;
  status:'Queued'|'Picked up'|'Reply ready'|'Cancelled'|'Expired'
}
export const moneyPrompts={
  daily_cap:'Suggest a daily cap view.', stock_goal:'Suggest a stock goal view.', account_terms:'Suggest an account terms view.',
  spending:'Suggest a spending view.', balance:'Suggest a balance view.', goal:'Suggest a goal view.', other:'Suggest a view.',
} as const
export type MoneyViewIntent=keyof typeof moneyPrompts
export const testText='Test this connection only.'
export const agentGate=()=>isFlagOn('universalSearch') && isFlagOn('actionBar' as FlagName) &&
  isFlagOn('workflows') && isFlagOn('workflowHosts') && isFlagOn('actionBarAgents')
export function sendFields(binding:string,id:string,revision:number,purpose:Purpose,text:string) {
  if (!validId(id) || !validId(binding) || !Number.isSafeInteger(revision) || revision<=0 || revision>2147483647 ||
    !text.trim() || text.length>800 || text.includes('\0') ||
    (purpose==='view' && !Object.values<string>(moneyPrompts).includes(text)) || (purpose==='probe' && text!==testText))
    throw new Error('Review the request')
  return {p_binding:binding,p_id:id,p_revision:revision,p_purpose:purpose,p_text:text}
}
const provider=(p:unknown)=>p==='codex' || p==='claude_code'
export function parseReceipt(raw:BarReceipt,id?:string,now=Date.now()):BarReceipt {
  if (!raw || !validId(raw.id) || id && id!==raw.id || !validId(raw.binding) || !validRef(raw.task) ||
    !provider(raw.provider) || !validId(raw.candidate) || !Number.isInteger(raw.revision) || raw.revision<1 ||
    !Number.isInteger(raw.epoch) || raw.epoch<0 || !['plan','probe','view'].includes(raw.purpose) ||
    !['Queued','Picked up','Reply ready','Cancelled','Expired'].includes(raw.status) || typeof raw.late!=='boolean')
    throw new Error('Invalid receipt')
  if (raw.status==='Cancelled' || raw.status==='Expired' || !(Date.parse(raw.expires)>now))
    return {...raw,status:raw.status==='Cancelled'?'Cancelled':'Expired',text:null,reply:null}
  if (typeof raw.text!=='string' || !raw.text.trim() || raw.text.length>800) throw new Error('Missing scope')
  const reply=raw.status==='Reply ready'?readProposal(raw.reply,{request_id:raw.id,candidate_ref:raw.candidate,
    revision:raw.revision,epoch:raw.epoch,expires:raw.expires,purpose:raw.purpose,text:raw.text},now):null
  if (raw.status==='Reply ready' && !reply) throw new Error('Unrecognized response')
  return {...raw,reply}
}

export function consultationStore() {
  const owner=authOwner(),generation=authGeneration()
  const current=()=>!!owner && owner===authOwner() && generation===authGeneration() && getMode()==='live'
  async function call(name:string,args:Record<string,unknown>,cancel=false) {
    if (!current() || (!cancel && !agentGate())) throw new Error('Workspace unavailable')
    const auth=await getMoneyOwnerSession()
    auth.assertCurrent()
    if (!current() || owner!==auth.owner || !auth.sessionId) throw new Error('Account changed')
    const {data,error}=await auth.client.rpc(name,args)
    auth.assertCurrent()
    if (!current() || error || (!cancel && !agentGate())) throw new Error('Request unconfirmed')
    return data
  }
  async function receipt(id?:string,cancel=false):Promise<BarReceipt|null> {
    if (id && !validId(id) || cancel && !id) throw new Error('Missing request')
    const raw=await call('action_bar_receipt',{p_id:id??null,p_cancel:cancel},cancel)
    return raw===null?null:parseReceipt(raw,id)
  }
  return {
    current,receipt,
    async hosts():Promise<Workspace[]> {
      const rows=await call('action_bar_hosts',{})
      if (!Array.isArray(rows)) throw new Error('Workspace list unavailable')
      return rows.filter(row=>row && validId(row.binding) && provider(row.provider) &&
        [row.installation,row.workspace,row.task].every(validRef) && Date.parse(row.expires)>Date.now() &&
        (row.verified===null || Number.isFinite(Date.parse(row.verified))))
    },
    async send(fields:ReturnType<typeof sendFields>) {
      if (await call('action_bar_send',fields)!==fields.p_id) throw new Error('Request unconfirmed')
      return receipt(fields.p_id)
    },
    async cancel(id:string) {
      const row=await receipt(id,true)
      if (row?.status!=='Cancelled') throw new Error('Cancellation unconfirmed')
      return row
    },
  }
}
