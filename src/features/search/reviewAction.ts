import type {BarReceipt} from '../../data/workflows/consultation'
import {clarify,readResult,unavailable,type Result} from './actionRegistry'

export type ReviewRequest={current:()=>boolean}

// The receipt parser already checked the exact envelope, payload fields,
// candidate, revision, epoch and lifetime. JSONB can reorder object keys.
function ordered(value:Result):Result {
  return JSON.parse(JSON.stringify(value,(_,part)=>
    part && typeof part==='object' && !Array.isArray(part) ?
      Object.fromEntries(Object.keys(part).sort().map(key=>[key,part[key]])) : part))
}
export function reviewable(row:BarReceipt,request:ReviewRequest,revision:number) {
  if (!request.current() || row.purpose!=='plan' || row.revision!==revision || row.late ||
    row.status!=='Reply ready' || !row.reply || !(Date.parse(row.expires)>Date.now())) return false
  const {envelope,result}=row.reply
  if (row.id!==envelope.request_id || row.epoch!==envelope.epoch || revision!==envelope.revision ||
    row.candidate!==envelope.candidate_ref || result.kind!==envelope.kind) return false
  let local:Result
  switch (result.kind) {
    case 'Workflow':
      local={schemaVersion:1,kind:'Workflow',draftRef:envelope.result_ref,revision:1,limits:['10 min','1 run']}
      break
    case 'Clarify':
      local=clarify('ambiguous_target',[{candidateRef:row.candidate,title:'This request',subtitle:''}])
      break
    case 'Unavailable': local=unavailable('not_supported');break
    default: return false
  }
  const issued=ordered(local)
  return readResult(ordered(result),issued)===issued
}
