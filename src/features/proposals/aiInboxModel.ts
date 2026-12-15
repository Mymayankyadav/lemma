import type {ApprovalInboxRow} from '../../data/approval-inbox';
export const appliedByAi=(row:ApprovalInboxRow)=>row.status==='approved'&&(row.decided_by==='ai_on_request'||row.decided_by?.startsWith('policy:')===true);
export const pendingRequest=(row:ApprovalInboxRow,now:number)=>row.status==='pending'&&(!row.expires_at||Date.parse(row.expires_at)>now);
export function canDecide(row:ApprovalInboxRow,now:number,decision:'approve'|'reject'='approve'){
 if(!pendingRequest(row,now)||!['study','money','life'].includes(row.family))return false;
 if(row.family!=='life'||row.request_id.startsWith('ai:'))return true;
 return ['task','memory','collection'].includes(row.kind)||(row.kind==='capture'&&decision==='reject');
}
export const canUndo=(row:ApprovalInboxRow,now:number)=>appliedByAi(row)&&!!row.undo_until&&Date.parse(row.undo_until)>now;
export function splitInbox(rows:readonly ApprovalInboxRow[],now:number){
 const live:ApprovalInboxRow[]=[],waiting:ApprovalInboxRow[]=[],applied:ApprovalInboxRow[]=[],history:ApprovalInboxRow[]=[];
 const captures=new Map<string,ApprovalInboxRow[]>();
 for(const row of rows){
  // Drive is live only. An expired or superseded card is never Inbox history.
  if(row.family==='drive_request'&&!driveRequestLink(row,now))continue;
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

/** A site request may be denied while queued, or handed to the enrolled phone. It is never approved here. */
export function browserRequestId(row:ApprovalInboxRow,now:number){
 if(row.family!=='browser'||row.kind!=='site_access'||!row.live||!row.expires_at||!pendingRequest(row,now))return null;
 const preview=row.preview;
 if(preview.family!=='browser'||preview.kind!=='site_access'||typeof preview.on_phone!=='boolean'||typeof preview.id!=='string')return null;
 return /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(preview.id)&&row.request_id==='browser:'+preview.id?preview.id:null;
}

/** Only identity and the binding digest are forwarded. The enrolled phone
 * resolves them against live status before it displays a decision. */
export function driveRequestLink(row:ApprovalInboxRow,now:number):string|null {
 if(row.family!=='drive_request'||row.kind!=='drive_request'||row.live!==true||
   !row.expires_at||!pendingRequest(row,now))return null;
 const p=row.preview;
 if(!p||p.family!=='drive_request'||p.kind!=='drive_request'||p.action!=='open_phone')return null;
 const opaque=(value:unknown)=>typeof value==='string'&&/^[A-Za-z0-9_-]{8,96}$/.test(value);
 if(!opaque(p.task)||!opaque(p.id)||!Number.isSafeInteger(p.revision)||p.revision<1||p.revision>2147483647||
   typeof p.digest!=='string'||!/^[0-9a-f]{64}$/.test(p.digest)||row.request_id!=='drive_request:'+p.id+':'+p.revision)return null;
 return 'lemma://drive-request/'+[p.task,p.id,p.revision,p.digest].join('/');
}
