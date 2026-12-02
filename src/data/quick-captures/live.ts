// N303: owner-RLS quick captures. Files go to Storage first, then one owner-bound RPC records the capture.
import {authOwner} from '../authBoundary';
import {QuickCaptureError,type QuickCapture,type QuickCaptureApi} from './contract';
import {QUICK_CAPTURE_BUCKET,quickCaptureFromRow,validateDraft} from './model';

async function client(){return (await import('../live/client')).liveClient();}
function owner():string{
 const id=authOwner();
 if(!id)throw new QuickCaptureError('unavailable','Sign in to save a quick capture.');
 return id;
}
const failed=(message:string)=>new QuickCaptureError('unavailable',message);

export function createLiveQuickCaptureApi():QuickCaptureApi{
 return {
  mode:'live',
  async save(input){
   validateDraft(input);
   const user=owner(),db=await client(),bucket=db.storage.from(QUICK_CAPTURE_BUCKET);
   for(const item of input.files){
    const path=user+'/'+item.id;
    const {error}=await bucket.upload(path,item.file,{contentType:item.file.type||'application/octet-stream',upsert:false});
    if(error){
     // A retry after a lost reply finds the same file already there.
     const existing=await bucket.info(path);
     if(existing.error||existing.data?.size!==item.file.size)throw failed('Could not upload '+item.name+'. Check your connection and try again.');
    }
    if(authOwner()!==user)throw failed('The signed-in account changed.');
   }
   const {data,error}=await db.rpc('quick_capture_save',{p_id:input.id,p_body:input.body,
    p_attachments:input.files.map(item=>({id:item.id,name:item.name}))});
   if(error||!data)throw failed(error?.message||'Could not save the quick capture.');
   return quickCaptureFromRow(data as Record<string,unknown>);
  },
  async listOpen(limit=5){
   const user=owner(),db=await client();
   const {data,error,count}=await db.from('quick_captures').select('*',{count:'exact'}).eq('user_id',user).eq('status','open')
    .order('created_at',{ascending:false}).limit(Math.max(1,Math.min(50,limit)));
   if(error)throw failed('Could not load quick captures.');
   return {items:(data??[]).map(row=>quickCaptureFromRow(row as Record<string,unknown>)),total:count??(data?.length??0)};
  },
  async discard(id){
   owner();
   const db=await client();
   const {data,error}=await db.rpc('quick_capture_discard',{p_id:id});
   if(error)throw failed('Could not remove the quick capture.');
   const files=Array.isArray((data as {files?:unknown})?.files)?((data as {files:unknown[]}).files.filter(path=>typeof path==='string') as string[]):[];
   // The row is gone; a file left behind by a failed removal is swept with the account.
   if(files.length)await db.storage.from(QUICK_CAPTURE_BUCKET).remove(files).catch(()=>undefined);
  },
 };
}
