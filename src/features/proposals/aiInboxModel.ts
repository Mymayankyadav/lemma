import type {ApprovalInboxRow,MoneyCategoryTransaction} from '../../data/approval-inbox';
import type {Json} from '../../data/live/database.types';
import type {Account} from '../../data/money/contract';
export type SpendingAccount=Pick<Account,'id'|'label'|'archived'>;
export const appliedByAi=(row:ApprovalInboxRow)=>row.status==='approved'&&(row.decided_by==='ai_on_request'||row.decided_by?.startsWith('policy:')===true);
export const pendingRequest=(row:ApprovalInboxRow,now:number)=>row.status==='pending'&&(!row.expires_at||Date.parse(row.expires_at)>now);
const object=(value:unknown):Record<string,unknown>=>value&&typeof value==='object'&&!Array.isArray(value)?value as Record<string,unknown>:{};
export function categoryTransactions(row:ApprovalInboxRow):MoneyCategoryTransaction[]{
 const values=row.family==='money'&&row.kind==='categorise'?object(row.preview).transactions:null;
 return Array.isArray(values)?values.filter(value=>value&&typeof value==='object'&&!Array.isArray(value)):[];
}
/** An incomplete preview cannot be approved individually or by a capture's Approve all. */
export function categoryPreviewComplete(row:ApprovalInboxRow){
 const items=object(object(row.preview).patch).items,transactions=categoryTransactions(row);
 if(!Array.isArray(items)||items.length<1||items.length>50||transactions.length!==items.length)return false;
 return transactions.every((transaction,index)=>{
  const item=object(items[index]),categories=transaction.categories;
  if(!Number.isSafeInteger(transaction.entry_no)||(transaction.entry_no??0)<1||String(item.entryNo)!==String(transaction.entry_no)
   ||typeof transaction.merchant!=='string'||typeof transaction.value_on!=='string'||!/^\d{4}-\d{2}-\d{2}$/.test(transaction.value_on)
   ||!Number.isSafeInteger(transaction.amount_minor)||typeof transaction.currency!=='string'||!/^[A-Z]{3}$/.test(transaction.currency)
   ||!Array.isArray(categories)||!categories.length||categories.some(category=>!category||typeof category.label!=='string'||!category.label.trim()))return false;
  if('splits' in item)return Array.isArray(item.splits)&&item.splits.length===categories.length&&item.splits.every((split,index)=>
   Number.isSafeInteger(object(split).amountBaseMinor)&&object(split).amountBaseMinor===categories[index].amount_minor);
  return typeof item.categoryKey==='string'&&categories.length===1&&categories[0].amount_minor===null;
 });
}
/** A spending request may wait without an account; only the owner's current active accounts complete it. */
export function spendingPreviewComplete(row:ApprovalInboxRow,accounts:readonly SpendingAccount[],edits?:Json){
 const payload={...object(object(row.preview).payload),...object(edits)};
 const day=typeof payload.value_on==='string'&&/^\d{4}-\d{2}-\d{2}$/.test(payload.value_on)?new Date(payload.value_on+'T00:00:00Z'):null;
 return typeof payload.account_id==='string'&&accounts.some(account=>account.id===payload.account_id&&!account.archived)
  &&typeof payload.amount_minor==='number'&&Number.isSafeInteger(payload.amount_minor)&&payload.amount_minor>0&&payload.amount_minor<=999999999999
  &&typeof payload.merchant==='string'&&[...payload.merchant.trim()].length>0&&[...payload.merchant.trim()].length<=120
  &&day!==null&&Number.isFinite(day.getTime())&&day.toISOString().slice(0,10)===payload.value_on
  &&(payload.currency===undefined||payload.currency==='INR');
}
export function canDecide(row:ApprovalInboxRow,now:number,decision:'approve'|'reject'='approve',accounts:readonly SpendingAccount[]=[],edits?:Json){
 if(!pendingRequest(row,now)||!['study','money','life'].includes(row.family))return false;
 if(row.family==='money'&&row.kind==='categorise'&&decision==='approve')return categoryPreviewComplete(row);
 if(row.family==='money'&&row.kind==='spending'&&decision==='approve')return spendingPreviewComplete(row,accounts,edits);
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
