// N303: owner-RLS quick captures. Files go to Storage first, then one owner-bound RPC records the capture.
import {openCapturePage} from './page';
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
  async listOpenPage(query){
   const user=owner();
   const {getMoneyOwnerSession}=await import('../money/session');
   const session=await getMoneyOwnerSession();
   if(session.owner!==user||!session.sessionId)throw failed('The signed-in account changed.');
   session.assertCurrent();
   const {size,text,after,next}=openCapturePage([user,session.generation,session.sessionId].join('/'),query);
   function rows(head=false){
    const base=session.client.from('quick_captures').select('*',{count:'exact',head}).eq('user_id',user).eq('status','open');
    // PostgreSQL's literal prefix quotes the entire string, including %, *, parentheses and backslashes.
    return text?base.regexIMatch('body','***='+text):base;
   }
   const page=rows();
   if(after)page.or('created_at.lt.'+after.createdAt+',and(created_at.eq.'+after.createdAt+',id.lt.'+after.id+')');
   const result=await page.order('created_at',{ascending:false}).order('id',{ascending:false}).limit(size);
   session.assertCurrent();
   if(result.error||!result.data||result.count===null)throw failed('Could not load quick captures.');
   const items=result.data.map(row=>{
    if(row.user_id!==user||row.status!=='open')throw failed('Could not load quick captures.');
    return quickCaptureFromRow(row);
   });
   const nextCursor=next(items,result.count);
   if(!after)return {items,total:result.count,nextCursor};
   const total=await rows(true);
   session.assertCurrent();
   if(total.error||total.count===null)throw failed('Could not count quick captures.');
   return {items,total:total.count,nextCursor};
  },
  async read(id){
   const user=owner(),db=await client();
   const {data,error}=await db.from('quick_captures').select('*').eq('user_id',user).eq('id',id).maybeSingle();
   if(error||owner()!==user)throw failed('Could not check the quick capture.');
   return data?quickCaptureFromRow(data as Record<string,unknown>):null;
  },
  async undoCreate(receipt){
   const user=owner(),db=await client();
   if(owner()!==user)throw failed('The signed-in account changed.');
   const {data,error}=await db.rpc('quick_capture_undo_create',{
    p_id:receipt.id,p_expected_version:receipt.version,p_created_at:receipt.createdAt,
   });
   if(error||owner()!==user)throw failed('Could not undo the capture.');
   if(data?.removed!==true)return 'changed';
   try{await removeFiles(db,user,pendingKeys(data.files,user));}
   catch{return 'cleanup';}
   return 'removed';
  },
  async discard(id){
   const user=owner(),db=await client();
   const {data,error}=await db.rpc('quick_capture_discard',{p_id:id});
   if(error)throw failed('Could not remove the quick capture.');
   // The capture is gone; its files stay claimed as pending removals until Storage confirms them removed.
   await removeFiles(db,user,pendingKeys((data as {files?:unknown})?.files,user));
  },
  async retryCleanup(){
   const user=owner(),db=await client();
   const {data,error}=await db.rpc('quick_capture_pending_files');
   if(error)throw failed('Could not check quick capture files.');
   return removeFiles(db,user,pendingKeys(data,user));
  },
 };
}

type Client=Awaited<ReturnType<typeof client>>;
/** Pure: the owner's well-formed pending Storage keys from a reply. */
export function pendingKeys(value:unknown,user:string):string[]{
 if(!Array.isArray(value))return [];
 return value.filter((key):key is string=>typeof key==='string'&&key.startsWith(user+'/')&&FILE_ID.test(key.slice(user.length+1)));
}
const FILE_ID=/^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/;
/** Remove the files, then let the server forget the ones Storage no longer holds. Resolves to how many remain pending;
 *  rejects if Storage or the server reports an error, so the caller never reports a removal that did not happen. */
async function removeFiles(db:Client,user:string,keys:string[]):Promise<number>{
 if(!keys.length)return 0;
 const removal=await db.storage.from(QUICK_CAPTURE_BUCKET).remove(keys);
 if(removal.error)throw failed('Removed from the list, but its files could not be deleted yet. Lemma will try again.');
 if(authOwner()!==user)throw failed('The signed-in account changed.');
 const {data,error}=await db.rpc('quick_capture_files_removed',{p_file_ids:keys.map(key=>key.slice(user.length+1))});
 if(error)throw failed('Removed from the list, but its files could not be confirmed deleted yet. Lemma will try again.');
 const pending=Number((data as {pending?:unknown})?.pending??0);
 if(pending>0&&(data as {released?:unknown})?.released!==keys.length)
  throw failed('Removed from the list, but some files are still stored. Lemma will try again.');
 return pending;
}
