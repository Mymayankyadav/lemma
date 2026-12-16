import type {SupabaseClient} from '@supabase/supabase-js';
import type {ApprovalInboxRow} from './approval-inbox';
import type {Database} from './live/database.types';

type Functions = Database['public']['Functions'];
export type AiCommand = {[K in 'approval_decide'|'approval_undo'|'ai_set_policy'|'ai_upsert_tag'|'ai_upsert_watch'|'ai_set_money_exclusions'|'ai_set_paused'|'ai_set_item_tag']: {name: K; args: Functions[K]['Args']}}['approval_decide'|'approval_undo'|'ai_set_policy'|'ai_upsert_tag'|'ai_upsert_watch'|'ai_set_money_exclusions'|'ai_set_paused'|'ai_set_item_tag'];
export type AiTag = {id:string;name:string;description:string;color:string;ai_applies:boolean;watch:boolean;rule_kind:string|null;created_by:'owner'|'ai_suggested_and_approved'};
export type AiWatch = {id:string;title:string;criteria:string;tag_ids:string[];status:string;active:boolean;last_checked_at:string|null;next_check_hint:string|null};
export type AiPolicy = {id:string;family:string;kind:string;origin:string;tag_id:string|null;mode:'ask'|'auto'|'auto_and_tell';daily_cap:number|null;expires_at:string|null};
export type AiRun = {run_id:string;client:string;started_at:string;finished_at:string|null;status:string;seen:number;tagged:number;proposed:number;auto_applied:number};
export type AiItemTag = {item_ref:string;tag_id:string;source:'rule'|'ai'|'owner';removed:boolean};
export type AiItemState = {item_ref:string;state:'new'|'leased'|'processed'|'needs_owner'|'skipped';summary:string|null};

export async function readApprovalInbox(db:SupabaseClient, includeMoney:boolean,owner:string):Promise<ApprovalInboxRow[]> {
 const rows:ApprovalInboxRow[]=[];
 for(let offset=0;;offset+=100){
  let query=db.from('approval_inbox').select('*').order('created_at',{ascending:false}).order('request_id').range(offset,offset+99);
  if(!includeMoney)query=query.neq('family','money');
  const {data,error}=await query;
  if(error||!data)throw new Error('Could not load the approval Inbox.');
  rows.push(...data as ApprovalInboxRow[]);
  if(data.length<100)break;
 }
 // The view's origin timestamp is the proposal's, not the capture's.
 // Fetch only attachment MIME metadata and capture time, never capture body.
 const captureRefs=[...new Set(rows.flatMap(row=>row.origin_item_ref?.startsWith('capture:')?[row.origin_item_ref.slice(8)]:[]))];
 const captures=new Map<string,NonNullable<ApprovalInboxRow['captureSource']>>();
 for(let offset=0;offset<captureRefs.length;offset+=30){
  const {data,error}=await db.from('quick_captures').select('id,created_at,attachments').eq('user_id',owner).in('id',captureRefs.slice(offset,offset+30));
  if(error||!data)throw new Error('Could not load capture sources.');
  for(const capture of data){
   const files=Array.isArray(capture.attachments)?capture.attachments.flatMap((item:unknown)=>{
    if(!item||typeof item!=='object'||!('mime' in item)||typeof item.mime!=='string')return [];
    return [{mime:item.mime}];
   }):[];
   captures.set(capture.id,{createdAt:capture.created_at,files});
  }
 }
 for(const row of rows){
  if(row.origin_item_ref?.startsWith('capture:'))row.captureSource=captures.get(row.origin_item_ref.slice(8));
  if(row.family!=='study'||row.kind!=='card_edit'||!('project_id' in row.preview))continue;
  const payload=row.preview.payload;
  if(!payload||typeof payload!=='object'||Array.isArray(payload)||typeof payload.note_no!=='number')continue;
  const {data,error}=await db.from('notes').select('front,back,type').eq('user_id',owner).eq('project_id',row.preview.project_id).eq('no',payload.note_no).maybeSingle();
  if(error)throw new Error('Could not load the current card.');
  if(data)row.currentCard={front:data.front,back:data.back,type:data.type};
 }
 return rows;
}
export async function aiCommand(db:SupabaseClient,command:AiCommand){
 const {data,error}=await db.rpc(command.name,command.args);
 if(error||data===null)throw new Error('The change could not be confirmed. Refresh before trying again.');
 return data;
}
export type MoneyExclusions = {merchants:string[]; accountIds:string[]};
export async function readAiSettings(db:SupabaseClient,owner:string,includeMoney=false){
 const [tags,watches,policies,runs,pause]=await Promise.all([
  db.from('ai_tags').select('id,name,description,color,ai_applies,watch,rule_kind,created_by').eq('user_id',owner).order('name'),
  db.from('ai_watches').select('id,title,criteria,tag_ids,status,active,last_checked_at,next_check_hint').eq('user_id',owner).order('title'),
  db.from('approval_policies').select('id,family,kind,origin,tag_id,mode,daily_cap,expires_at').eq('user_id',owner).order('family').order('kind'),
  db.from('ai_runs').select('run_id,client,started_at,finished_at,status,seen,tagged,proposed,auto_applied').eq('user_id',owner).order('started_at',{ascending:false}).limit(30),
  includeMoney
   ?db.from('ai_processing_settings').select('paused,excluded_merchants,excluded_account_ids').eq('user_id',owner).maybeSingle()
   :db.from('ai_processing_settings').select('paused').eq('user_id',owner).maybeSingle(),
 ]);
 if([tags,watches,policies,runs,pause].some(result=>result.error))throw new Error('Could not load AI settings.');
 // Mail also reads these settings. Only the unlocked Approval rules screen needs the private lists.
 const preferences:{paused:boolean;excluded_merchants?:string[];excluded_account_ids?:string[]}|null=pause.data;
 const exclusions:MoneyExclusions|undefined=includeMoney?{
  merchants:preferences?.excluded_merchants??[],accountIds:preferences?.excluded_account_ids??[],
 }:undefined;
 return {...(exclusions?{exclusions}:{}),tags:(tags.data??[]) as AiTag[],watches:(watches.data??[]) as AiWatch[],policies:(policies.data??[]) as AiPolicy[],runs:(runs.data??[]) as AiRun[],paused:preferences?.paused===true};
}
/** Read metadata in bounded requests, including every row even when one batch has many tags. */
export async function readAiMail(db:SupabaseClient,owner:string,refs:string[]){
 const settingsPromise=readAiSettings(db,owner);
 const tags:AiItemTag[]=[],states:AiItemState[]=[];
 const unique=[...new Set(refs)];
 const metadata=async()=>{
  for(let start=0;start<unique.length;start+=30){
   const batch=unique.slice(start,start+30);
   for(let offset=0;;offset+=100){
    const {data,error}=await db.from('ai_item_tags').select('item_ref,tag_id,source,removed').eq('user_id',owner)
     .in('item_ref',batch).order('item_ref').order('tag_id').range(offset,offset+99);
    if(error||!data)throw new Error('Could not load AI mail tags.');
    tags.push(...data as AiItemTag[]);
    if(data.length<100)break;
   }
   const {data,error}=await db.from('ai_item_state').select('item_ref,state,summary').eq('user_id',owner).in('item_ref',batch);
   if(error||!data)throw new Error('Could not load AI mail states.');
   states.push(...data as AiItemState[]);
  }
 };
 const [settings]=await Promise.all([settingsPromise,metadata()]);
 return {settings,tags,states};
}

export type AiMailData = Awaited<ReturnType<typeof readAiMail>>;
export async function readCaptureCounts(db:SupabaseClient,id:string){
 const counts={total:0,applied:0};
 for(let offset=0;;offset+=100){
  const {data,error}=await db.from('approval_inbox').select('request_id,status').eq('origin_item_ref','capture:'+id).order('request_id').range(offset,offset+99);
  if(error||!data)throw new Error('Could not load capture outcomes.');
  counts.total+=data.length;
  counts.applied+=data.filter(row=>row.status==='approved').length;
  if(data.length<100)return counts;
 }
}

/** Sign only images belonging to the current owner's source capture, not AI-supplied URLs or paths. */
export async function readReceiptImages(db:SupabaseClient,owner:string,origin:string):Promise<string[]>{
 const uuid=/^[a-f0-9]{8}(-[a-f0-9]{4}){3}-[a-f0-9]{12}$/;
 if(!origin.startsWith('capture:')||!uuid.test(origin.slice(8)))return [];
 const {data,error}=await db.from('quick_captures').select('attachments').eq('user_id',owner).eq('id',origin.slice(8)).maybeSingle();
 if(error)throw new Error('Could not read receipt photos.');
 const files=Array.isArray(data?.attachments)?data.attachments:[];
 const ids=[...new Set(files.flatMap((file:unknown)=>{
  if(!file||typeof file!=='object'||!('id' in file)||typeof file.id!=='string'||!uuid.test(file.id)||!('mime' in file)||typeof file.mime!=='string'||!['image/jpeg','image/png','image/webp','image/gif'].includes(file.mime))return [];
  return [file.id];
 }))];
 return Promise.all(ids.map(async id=>{
  const signed=await db.storage.from('quick-captures').createSignedUrl(owner+'/'+id,300);
  if(signed.error||!signed.data?.signedUrl)throw new Error('Receipt photo is unavailable.');
  return signed.data.signedUrl;
 }));
}
