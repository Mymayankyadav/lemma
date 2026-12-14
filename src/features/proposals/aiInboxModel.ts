import type {ApprovalInboxRow} from '../../data/approval-inbox';
export const appliedByAi=(row:ApprovalInboxRow)=>row.status==='approved'&&(row.decided_by==='ai_on_request'||row.decided_by?.startsWith('policy:')===true);
export const pendingRequest=(row:ApprovalInboxRow,now:number)=>row.status==='pending'&&(!row.expires_at||Date.parse(row.expires_at)>now);
export const canDecide=(row:ApprovalInboxRow,now:number)=>pendingRequest(row,now)&&row.family!=='access'&&row.family!=='browser'&&(row.request_id.startsWith('ai:')||row.family!=='life'||['task','memory'].includes(row.kind));
export const canUndo=(row:ApprovalInboxRow,now:number)=>appliedByAi(row)&&!!row.undo_until&&Date.parse(row.undo_until)>now;
export function splitInbox(rows:readonly ApprovalInboxRow[],now:number){
 const live:ApprovalInboxRow[]=[],waiting:ApprovalInboxRow[]=[],applied:ApprovalInboxRow[]=[],history:ApprovalInboxRow[]=[];
 const captures=new Map<string,ApprovalInboxRow[]>();
 for(const row of rows){
  if(appliedByAi(row))applied.push(row);
  else if(!pendingRequest(row,now))history.push(row);
  else if(row.live)live.push(row);
  else if(row.origin_item_ref?.startsWith('capture:')){
   const key=row.origin_item_ref;captures.set(key,[...(captures.get(key)??[]),row]);
  }else waiting.push(row);
 }
 return {live,captures,waiting,applied,history};
}
export function captureRequestCounts(rows:readonly ApprovalInboxRow[],id:string){
 const requests=rows.filter(row=>row.origin_item_ref==='capture:'+id);
 return {total:requests.length,applied:requests.filter(row=>row.status==='approved').length};
}
export function secondsRemaining(expires:string|null,now:number){
 const seconds=Math.max(0,Math.ceil((Date.parse(expires??'')-now)/1000));
 return Number.isFinite(seconds)?Math.floor(seconds/60)+':'+String(seconds%60).padStart(2,'0'):null;
}
