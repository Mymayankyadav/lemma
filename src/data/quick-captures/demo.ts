// N303: tab-local quick captures for the demo. File bytes are not kept; only their names, types and sizes.
import type {CaptureStatusReceipt,QuickCapture,QuickCaptureApi} from './contract';
import {demoNotePage} from '../notePaging';
import {validateDraft,validateStatusChange} from './model';

const KEY='lemma.v7.demo.quick-captures.v1';
function read():QuickCapture[]{
 try{
  const value:unknown=JSON.parse(sessionStorage.getItem(KEY)??'[]');
  return Array.isArray(value)?value.filter((item):item is QuickCapture=>!!item&&typeof (item as QuickCapture).id==='string'):[];
 }catch{return [];}
}
function write(items:QuickCapture[]){try{sessionStorage.setItem(KEY,JSON.stringify(items));}catch{/* storage may be blocked */}}

export function createDemoQuickCaptureApi():QuickCaptureApi{
 return {
  mode:'demo',
  async save(input){
   validateDraft(input);
   const items=read(),existing=items.find(item=>item.id===input.id);
   if(existing)return structuredClone(existing);
   const made:QuickCapture={id:input.id,body:input.body,status:'open',outcome:null,resolvedAt:null,version:1,createdAt:new Date().toISOString(),
    attachments:input.files.map(item=>({id:item.id,name:item.name,mime:item.file.type||'application/octet-stream',bytes:item.file.size}))};
   write([made,...items]);
   return structuredClone(made);
  },
  async listOpen(limit=5){
   const open=read().filter(item=>item.status==='open');
   return {items:open.slice(0,limit).map(item=>structuredClone(item)),total:open.length};
  },
  async listOpenPage(query){return demoNotePage('quick_captures',read(),row=>row.body,query);},
  async setDismissed(id,expectedVersion,dismissed,operationId){
   validateStatusChange(id,expectedVersion,operationId,dismissed);
   const receiptKey=KEY+'.status.'+operationId;
   const status=dismissed?'dismissed':'open';
   const previous=sessionStorage.getItem(receiptKey);
   if(previous){
    const saved:CaptureStatusReceipt=JSON.parse(previous);
    if(saved.id!==id||saved.version!==expectedVersion+1||saved.status!==status)throw Error('This change was already used.');
    return saved;
   }
   const items=read(),item=items.find(row=>row.id===id);
   if(!item||item.version!==expectedVersion||item.status!==(dismissed?'open':'dismissed'))throw Error('The note has changed.');
   const record:CaptureStatusReceipt={id,status,version:expectedVersion+1,resolvedAt:dismissed?new Date().toISOString():null};
   Object.assign(item,record,{outcome:null});
   // No text or filenames in the receipt. Roll it back if the tab cannot store the change.
   sessionStorage.setItem(receiptKey,JSON.stringify(record));
   try{sessionStorage.setItem(KEY,JSON.stringify(items));}
   catch(error){sessionStorage.removeItem(receiptKey);throw error;}
   return record;
  },
  async purgeDismissed(){
   const before=Date.now()-30*86400000;
   const items=read(),kept=items.filter(item=>!(item.status==='dismissed'&&item.resolvedAt&&Date.parse(item.resolvedAt)<before));
   if(kept.length!==items.length)sessionStorage.setItem(KEY,JSON.stringify(kept));
   return items.length-kept.length;
  },
  async read(id){return read().find(item=>item.id===id)??null;},
  async undoCreate(receipt){
   const rows=read();
   const index=rows.findIndex(item=>item.id===receipt.id&&item.status==='open'&&
    item.version===1&&item.version===receipt.version&&item.createdAt===receipt.createdAt);
   if(index<0)return 'changed';
   rows.splice(index,1);
   write(rows);
   if(read().some(item=>item.id===receipt.id))throw Error('Could not remove the note.');
   return 'removed';
  },
  async discard(id){write(read().filter(item=>item.id!==id));},
  async retryCleanup(){return 0;},
 };
}
