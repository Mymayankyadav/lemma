import type {ActionProposal,PlanRevision} from '../../contracts/index.ts'
import {validatePlan} from '../plan/index.ts'

export type Purpose = 'plan' | 'probe' | 'view'
export type ShareScope = {
  request_id:string; revision:number; epoch:number; purpose:Purpose; candidate_ref:string; text:string; expires:string
}
export type MoneyViewReply = {
  schemaVersion:1; kind:'View'; packageRef:string; version:number; allowedMeasureAliases:readonly string[]; placement:'inline'|'sheet'
}
type PlanReply = {schemaVersion:1; kind:'Workflow'; draftRef:string; revision:1; limits:readonly ['10 min','1 run']}
type Question = {schemaVersion:1; kind:'Clarify'; reasonCode:'ambiguous_target'; prompt:'Which one?';
  authorizedChoices:readonly {candidateRef:string; title:string; subtitle:string}[]}
type Unavailable = {schemaVersion:1; kind:'Unavailable'; reasonCode:'not_supported';
  message:'Lemma cannot do that yet.'; safeAlternatives:readonly []}
export type Proposal = {envelope:ActionProposal; result:PlanReply|Question|MoneyViewReply|Unavailable; plan?:PlanRevision}

const id=(value:unknown):value is string=>typeof value==='string' &&
  /^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/.test(value)
const record=(v:unknown):v is Record<string,unknown>=>!!v && typeof v==='object' && !Array.isArray(v)
const fields=(x:Record<string,unknown>,keys:string)=>Object.keys(x).sort().join(' ')===keys
const counter=(v:unknown):v is number=>typeof v==='number' && Number.isInteger(v) && v>=0 && v<=2147483647

export function readShareScope(raw:unknown,request:string,epoch:number,now=Date.now()):ShareScope|null {
  if (!record(raw) || !fields(raw,'candidate_ref epoch expires purpose request_id revision text') ||
    !id(request) || raw.request_id!==request || !counter(epoch) || raw.epoch!==epoch ||
    !id(raw.candidate_ref) || !counter(raw.revision) || !raw.revision ||
    !['plan','probe','view'].includes(String(raw.purpose)) || typeof raw.purpose!=='string' ||
    typeof raw.text!=='string' || !raw.text.trim() || raw.text.length>800 ||
    typeof raw.expires!=='string' || !(Date.parse(raw.expires)>now)) return null
  return raw as ShareScope
}

/** This boundary is shared by MCP and the review UI. Responses carry data
 * only. The receiving owner still chooses a local editor or preview. */
export function readProposal(wire:unknown,scope?:ShareScope,now=Date.now()):Proposal|null {
  if (!record(wire) || !record(wire.envelope) || !record(wire.result)) return null
  const e=wire.envelope, r=wire.result
  if (!fields(e,'candidate_ref epoch kind protocol_version request_id result_ref revision') ||
    e.protocol_version!==3 || !id(e.request_id) || !id(e.candidate_ref) || !counter(e.epoch) ||
    !counter(e.revision) || e.revision<1 || typeof e.result_ref!=='string' || !/^[A-Za-z0-9_-]{8,96}$/.test(e.result_ref) ||
    e.kind!==r.kind || r.schemaVersion!==1 ||
    !fields(wire,r.kind==='Workflow'?'envelope plan result':'envelope result')) return null
  if (scope && (scope.request_id!==e.request_id || scope.candidate_ref!==e.candidate_ref ||
    scope.epoch!==e.epoch || scope.revision!==e.revision || !(Date.parse(scope.expires)>now) ||
    (scope.purpose==='probe' && e.kind!=='Unavailable'))) return null
  switch(r.kind) {
    case 'Workflow': {
      if ((scope && scope.purpose!=='plan') || !fields(r,'draftRef kind limits revision schemaVersion') ||
        r.revision!==1 || r.draftRef!==e.result_ref || JSON.stringify(r.limits)!=='["10 min","1 run"]') return null
      try {
        const {plan}=validatePlan(wire.plan)
        if (plan.trigger.kind!=='manual' || plan.revision!==1 || plan.budgets.deadline_ms!==600000) return null
      } catch { return null }
      break
    }
    case 'View':
      if ((scope && scope.purpose!=='view') ||
        !fields(r,'allowedMeasureAliases kind packageRef placement schemaVersion version') ||
        r.packageRef!==e.result_ref || !counter(r.version) || !r.version ||
        (r.placement!=='inline' && r.placement!=='sheet') || !Array.isArray(r.allowedMeasureAliases) ||
        r.allowedMeasureAliases.length>12 || r.allowedMeasureAliases.some(s=>typeof s!=='string' || !/^[a-z][a-z0-9_]{0,47}$/.test(s))) return null
      break
    case 'Clarify':
      if (!fields(r,'authorizedChoices kind prompt reasonCode schemaVersion') || r.reasonCode!=='ambiguous_target' ||
        r.prompt!=='Which one?' || !Array.isArray(r.authorizedChoices) || r.authorizedChoices.length!==1 ||
        r.authorizedChoices.some(c=>!record(c) || !fields(c,'candidateRef subtitle title') ||
          c.candidateRef!==e.candidate_ref || c.title!=='This request' || c.subtitle!=='')) return null
      break
    case 'Unavailable':
      if (!fields(r,'kind message reasonCode safeAlternatives schemaVersion') || r.reasonCode!=='not_supported' ||
        r.message!=='Lemma cannot do that yet.' || !Array.isArray(r.safeAlternatives) || r.safeAlternatives.length) return null
      break
    default: return null
  }
  return wire as Proposal
}
