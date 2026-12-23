// N303: tab-local quick captures for the demo. File bytes are not kept; only their names, types and sizes.
import type {QuickCapture,QuickCaptureApi} from './contract';
import {newestFirst,openCapturePage} from './page';
import {validateDraft} from './model';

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
  async listOpenPage(query){
   const {size,text,after,next}=openCapturePage('demo',query);
   const term=text.toLowerCase();
   const open=read().filter(item=>item.status==='open'&&item.body.toLowerCase().includes(term)).sort(newestFirst);
   const remaining=after?open.filter(item=>newestFirst(item,after)>0):open;
   const items=remaining.slice(0,size);
   return {items,total:open.length,nextCursor:next(items,remaining.length)};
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
