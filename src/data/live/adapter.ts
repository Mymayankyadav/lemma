import {currentEffectiveShell,isFlagOn} from '../../flags'
import type { LemmaApi } from '../api'
import {isAuthSessionMissingError} from '@supabase/supabase-js'
import { MAX_SOURCE_FILE_BYTES, textKind } from '../../pdf/validate'
import { liveClient } from './client'
import {authGeneration, authOwner, authSignedOut} from '../authBoundary'
import { checked, fail, owner, rows, toDb, settingsRow, styleRow, subjectRow, projectRow, sourceRow, sessionRow, checkpointRow, cardState, cardStateDb, commentRow, slugify, type Row } from './helpers'
import { projectProgress, conceptStatus } from '../../lib/derive'
import {buildAtlasEnvelope,runAtlasMutation,runAtlasPreview} from './atlas-command'
import { studyDay } from '../../lib/calendar'
import { median } from '../../lib/insights'
import { ingest } from '../../pdf/ingest'
import type { ProjectSummary, CheckpointView, ReviewItem, Proposal, AtlasGraph, Settings, SessionEvent } from '../types'
import { BackupTooLargeError, LemmaError, notImplemented } from '../api'
import { decodeCardPageCursor, encodeCardPageCursor, uuidCardPageId } from '../card-cursor'
import {pathForecast} from '../path-review-forecast'
import {SOURCE_SEARCH_LIMIT,sourceSearchFilter,sourceSearchTerm} from '../source-search'
import {backupSourceOriginals,sha256Hex} from './source-backup'
import {adaptTodayNeedsYou,withTodayNeedsYou} from '../../features/home/v7/todayNeedsYouRequest'

type HomeReviewOutlook={
 decks:import('../types').DeckNode[]
 forecast:{day:string;due:number}[]
}
// Coalesce concurrent Today widgets into one HTTP request, but never cache
// settled data: grading a card must refresh due counts immediately.
let outlookPending:{uid:string;promise:Promise<HomeReviewOutlook>}|null=null
function homeReviewOutlook(db:ReturnType<typeof liveClient>,uid:string):Promise<HomeReviewOutlook>{
 if(outlookPending?.uid===uid)return outlookPending.promise
 const promise=Promise.resolve(db.rpc('home_review_outlook')).then(result=>checked(result) as HomeReviewOutlook)
 outlookPending={uid,promise}
 const clear=()=>{if(outlookPending?.promise===promise)outlookPending=null}
 void promise.then(clear,clear)
 return promise
}

/** N79: keep N39's typed JSON fields and display preferences in the live contract.
 * The SQL trigger merges object patches to preserve unrecognized future keys. */
function settingsWithV6(row:Row):Settings {
 return {
  ...settingsRow(row),
  focusDefaults:row.focus_defaults??undefined,
  planning:row.planning??undefined,
  reviewBudget:row.review_budget??undefined,
  attention:row.attention??undefined,
  weekStart:row.week_start??1,
  clock24h:row.clock_24h??true,
 };
}

function liveSessionEvents(events:readonly Row[]) {
 return events.filter(event=>event.voided_at==null&&event.superseded_by==null)
}
async function evidenceEvents(db:ReturnType<typeof liveClient>,uid:string,events:readonly Row[],
 checkpointCode:(row:Row)=>string|null, sessionNumber?:(row:Row)=>number|undefined):Promise<SessionEvent[]> {
 const facts=new Map<number,Row>()
 for(let offset=0;offset<events.length;offset+=100){
  const ids=events.slice(offset,offset+100).map(event=>event.id)
  const result=await db.from('evidence').select('session_event_id,ctx,novelty,hint_level').eq('user_id',uid)
   .in('session_event_id',ids).is('voided_at',null).is('superseded_by',null).order('id')
  if(result.error)break // Old deployments and unavailable facts still show the session transcript.
  for(const row of result.data??[])facts.set(Number(row.session_event_id),row)
 }
 return events.map(event=>{
  const fact=facts.get(Number(event.id)), mode=fact?.ctx?.mode??event.learning_context?.mode
  const novelty=fact?.novelty??event.learning_context?.novelty
  const hints=fact?.hint_level??event.hint_level??0
  const reading=event.kind==='explanation'&&(novelty==='seen_solution'||mode==='exam'&&event.outcome==null)
  const graded=!!fact||!!mode&&event.outcome!=null
  const assistance=reading?'reading':graded ? hints>0||novelty==='seen_solution'?'assisted':'independent' : undefined
  return {id:Number(event.id),kind:event.kind,body:event.body,outcome:event.outcome,hintLevel:event.hint_level,
   checkpointCode:checkpointCode(event),createdAt:event.occurred_at??event.created_at,
   ...(mode==='exam'||mode==='study'?{mode}:{}),assistance,sessionNumber:sessionNumber?.(event)}
 })
}

type LiveDb=ReturnType<typeof liveClient>

// Share overlapping Route and Tutor reads. Discard both successes and failures
// on settlement so a later refresh always reads the current owner data.
const pendingPathReads=new WeakMap<LiveDb,Map<string,Promise<unknown>>>()
function sharePathRead<T>(db:LiveDb,parts:(string|number)[],read:()=>Promise<T>):Promise<T>{
 let pending=pendingPathReads.get(db)
 if(!pending){pending=new Map();pendingPathReads.set(db,pending)}
 const key=JSON.stringify(parts),existing=pending.get(key)
 if(existing)return existing as Promise<T>
 const result=read()
 pending.set(key,result)
 const finish=()=>{pending.delete(key)}
 void result.then(finish,finish)
 return result
}
function readPathOwner(db:LiveDb){
 return sharePathRead(db,['owner',authGeneration()],()=>owner(db))
}
async function scopedRows(db:LiveDb,table:string,uid:string,filters:Record<string,string>,{
 fields='*',orderBy=['id'],nullFields=[],
}:{fields?:string;orderBy?:string[];nullFields?:string[]}={}):Promise<Row[]> {
 const data:Row[]=[]
 const pageSize=1000
 for(let offset=0;;offset+=pageSize){
  let query=db.from(table).select(fields).eq('user_id',uid)
  for(const [column,value] of Object.entries(filters))query=query.eq(column,value)
  for(const column of nullFields)query=query.is(column,null)
  for(const column of orderBy)query=query.order(column)
  const batch=checked(await query.range(offset,offset+pageSize-1) as {data:Row[]|null;error:unknown})
  data.push(...batch)
  if(batch.length<pageSize)return data
 }
}
function pathGraph(db:LiveDb,uid:string,generation:number,projectId:string){
 return sharePathRead(db,['graph',generation,uid,projectId],async()=>{
  const [checkpoints,prereqs]=await Promise.all([
   scopedRows(db,'checkpoints',uid,{project_id:projectId},{fields:'id,code,title,position,plan_state,deferred_reason,deferred_at,step_meta,status,needs_revisit,recheck_due,current_step,steps'}),
   scopedRows(db,'checkpoint_prereqs',uid,{'child.project_id':projectId},{
    fields:'checkpoint_id,prereq_id,child:checkpoints!checkpoint_prereqs_user_id_checkpoint_id_fkey!inner(project_id),parent:checkpoints!checkpoint_prereqs_user_id_prereq_id_fkey(code)',
    orderBy:['checkpoint_id','prereq_id'],
   }),
  ])
  return {checkpoints,prereqs}
 })
}
async function pathSchedule(db:LiveDb,uid:string,generation:number){
 const row=await sharePathRead(db,['settings',generation,uid],async()=>
  checked(await db.from('settings').select('time_zone,rollover_hour').eq('user_id',uid).single() as {data:Row|null;error:unknown}))
 return studyDay(Date.now(),row.time_zone,row.rollover_hour)
}
function pathSessions(db:LiveDb,uid:string,generation:number,projectId:string){
 return sharePathRead(db,['sessions',generation,uid,projectId],()=>scopedRows(db,'sessions',uid,{project_id:projectId},{fields:'*,checkpoint:checkpoints(code)'}))
}
function pathReviewItems(db:LiveDb,uid:string,generation:number){
 return sharePathRead(db,['review',generation,uid],()=>readReviewItems(db,{decks:[],sessionId:null,conceptSlug:null,includeNew:true,newOnly:false}))
}
function assertPathOwner(uid:string,generation:number){
 if(authGeneration()!==generation||authSignedOut()||(authOwner()!==null&&authOwner()!==uid))
  throw new LemmaError('auth','The account changed. Reopen the path.')
}
function pathViews(checkpoints:Row[],prereqs:Row[],day:string):CheckpointView[]{
 const parentsById=new Map<string,string[]>()
 for(const edge of prereqs){
  const parents=parentsById.get(edge.checkpoint_id)??[]
  parents.push(edge.prereq_id);parentsById.set(edge.checkpoint_id,parents)
 }
 const byId=new Map(checkpoints.map(row=>[row.id,row])),cache=new Map<string,CheckpointView>(),visiting=new Set<string>()
 function view(row:Row):CheckpointView{
  const cached=cache.get(row.id)
  if(cached)return cached
  if(visiting.has(row.id))throw new LemmaError('invalid','Checkpoint prerequisite cycle')
  visiting.add(row.id)
  const parents=(parentsById.get(row.id)??[]).flatMap(id=>{const parent=byId.get(id);return parent?[view(parent)]:[]})
  const result=checkpointRow(row,parents,day)
  cache.set(row.id,result);visiting.delete(row.id)
  return result
 }
 return checkpoints.map(view)
}
async function readReviewItems(db:LiveDb,filter:Parameters<LemmaApi['getReviewItems']>[0]):Promise<ReviewItem[]>{
 return checked(await db.rpc('review_items',{
  p_decks:filter.decks,p_session_id:filter.sessionId,p_concept_slug:filter.conceptSlug,
  p_include_new:filter.includeNew,p_new_only:filter.newOnly,
 })) as ReviewItem[]
}
function pathDueByCode(due:ReviewItem[],slug:string){
 const counts=new Map<string,number>()
 for(const item of due)if(item.projectSlug===slug&&item.checkpointCode)
  counts.set(item.checkpointCode,(counts.get(item.checkpointCode)??0)+1)
 return counts
}

/** Owner-scoped implementation; all queries use the browser session and RLS. */
export class LiveAdapter implements LemmaApi {
 private readonly noteEdits=new Map<string,{operationId:string;expected:number;id:string}>();
 private readonly noteCreates=new Map<string,string>();
 async getAdaptiveData(now?:Date){return (await import('../adaptive/live')).readAdaptiveData(now)}
 readonly mode = 'live' as const
 /** Uncertain Atlas results must retain the exact command receipt identity. */
 private readonly pendingAtlasEdits=new Map<string,{
  fingerprint:string;envelope:ReturnType<typeof buildAtlasEnvelope>
 }>()
 /** A lost RPC acknowledgement leaves the exact envelope pending for retry.
  * Keyed by owner + sibling, so a second intent cannot race an uncertain one.
  * Cleared only by a definitive command receipt/conflict or server rejection. */
 private readonly pendingCardSchedule=new Map<string,{
  fingerprint:string;p:{
   schemaVersion:1;resource:'card_schedule';operation:'reschedule'|'reset';
   operationId:string;target:{noteNo:number;ord:number};patch:{due?:string}
  }
 }>()
 /** Reminders stay unavailable in live mode until NOTIF-6. */
 async listPushDevices(..._args:Parameters<LemmaApi['listPushDevices']>):ReturnType<LemmaApi['listPushDevices']> {throw notImplemented('listPushDevices')}
 async addPushDevice(..._args:Parameters<LemmaApi['addPushDevice']>):ReturnType<LemmaApi['addPushDevice']> {throw notImplemented('addPushDevice')}
 async renamePushDevice(..._args:Parameters<LemmaApi['renamePushDevice']>):ReturnType<LemmaApi['renamePushDevice']> {throw notImplemented('renamePushDevice')}
 async removePushDevice(..._args:Parameters<LemmaApi['removePushDevice']>):ReturnType<LemmaApi['removePushDevice']> {throw notImplemented('removePushDevice')}
 async restorePushDevice(..._args:Parameters<LemmaApi['restorePushDevice']>):ReturnType<LemmaApi['restorePushDevice']> {throw notImplemented('restorePushDevice')}
 async touchPushDevice(..._args:Parameters<LemmaApi['touchPushDevice']>):ReturnType<LemmaApi['touchPushDevice']> {throw notImplemented('touchPushDevice')}
 async listRecentNotifications(..._args:Parameters<LemmaApi['listRecentNotifications']>):ReturnType<LemmaApi['listRecentNotifications']> {throw notImplemented('listRecentNotifications')}
 async listNotifyHolds(..._args:Parameters<LemmaApi['listNotifyHolds']>):ReturnType<LemmaApi['listNotifyHolds']> {throw notImplemented('listNotifyHolds')}
 async clearNotifyHold(..._args:Parameters<LemmaApi['clearNotifyHold']>):ReturnType<LemmaApi['clearNotifyHold']> {throw notImplemented('clearNotifyHold')}
 async sendTestNotification(..._args:Parameters<LemmaApi['sendTestNotification']>):ReturnType<LemmaApi['sendTestNotification']> {throw notImplemented('sendTestNotification')}
 async previewNotifications(..._args:Parameters<LemmaApi['previewNotifications']>):ReturnType<LemmaApi['previewNotifications']> {throw notImplemented('previewNotifications')}
 /** Read at most 21 reviews, with stable (reviewed_at,id) keyset paging. */
 async getCardHistoryPage(...args: Parameters<LemmaApi['getCardHistoryPage']>): ReturnType<LemmaApi['getCardHistoryPage']> {
  const [no,cursor]=args,db=liveClient(),uid=await owner(db)
  const key=decodeCardPageCursor(cursor,'reviews',no)
  const note=checked(await db.from('notes').select('id').eq('user_id',uid).eq('no',no).single()) as Row
  const cards=checked(await db.from('cards').select('id').eq('user_id',uid).eq('note_id',note.id)) as Row[]
  if(!cards.length)return {rows:[],nextCursor:null}
  let query=db.from('reviews').select('id,reviewed_at,rating,confidence')
   .eq('user_id',uid).in('card_id',cards.map(c=>c.id)).is('undone_at',null)
  if(key)query=query.or(`reviewed_at.lt.${key.at},and(reviewed_at.eq.${key.at},id.lt.${key.id})`)
  const page=checked(await query.order('reviewed_at',{ascending:false})
   .order('id',{ascending:false}).limit(21)) as Row[]
  const visible=page.slice(0,20)
  return {rows:visible.map(r=>({reviewedAt:r.reviewed_at,rating:r.rating,confidence:r.confidence})),
   nextCursor:page.length>20?encodeCardPageCursor('reviews',no,{at:visible[19].reviewed_at,id:String(visible[19].id)}):null}
 }
 /** Read at most 21 comments; origin metadata is resolved only for this page. */
 async getCardCommentsPage(...args: Parameters<LemmaApi['getCardCommentsPage']>): ReturnType<LemmaApi['getCardCommentsPage']> {
  const [no,cursor]=args,db=liveClient(),uid=await owner(db)
  const key=decodeCardPageCursor(cursor,'comments',no)
  // Demo comments use numeric no values; live comments have UUID primary keys.
  // Reject a demo/forged cursor before it reaches the UUID PostgREST comparator.
  if(key && !uuidCardPageId.test(key.id))throw new LemmaError('invalid','Invalid Card detail page cursor')
  const note=checked(await db.from('notes').select('id').eq('user_id',uid).eq('no',no).single()) as Row
  let query=db.from('card_comments').select('id,no,body,status,created_at,resolved_at,resolved_by_proposal')
   .eq('user_id',uid).eq('note_id',note.id)
  if(key)query=query.or(`created_at.lt.${key.at},and(created_at.eq.${key.at},id.lt.${key.id})`)
  const page=checked(await query.order('created_at',{ascending:false})
   .order('id',{ascending:false}).limit(21)) as Row[]
  const visible=page.slice(0,20)
  const ids=[...new Set(visible.map(c=>c.resolved_by_proposal).filter((id):id is string=>typeof id==='string'))]
  const proposals=ids.length
   ? checked(await db.from('proposals').select('id,origin').eq('user_id',uid).in('id',ids)) as Row[]
   : []
  const origins=new Map(proposals.map(p=>[p.id,p.origin]))
  return {rows:visible.map(c=>commentRow(c,origins.get(c.resolved_by_proposal)??null)),
   nextCursor:page.length>20?encodeCardPageCursor('comments',no,{at:visible[19].created_at,id:String(visible[19].id)}):null}
 }
 /** DB-4 implementation supplies these APIs; legacy adapters stay unchanged until then. */
 async updateSubject(...args: Parameters<LemmaApi['updateSubject']>): ReturnType<LemmaApi['updateSubject']> {
  const [id,patch]=args,db=liveClient(),uid=await owner(db)
  if(!Object.keys(patch).length){
   const subject=checked(await db.from('subjects').select('*').eq('id',id).eq('user_id',uid).single()) as Row
   return subjectRow(subject)
  }
  return subjectRow(checked(await db.from('subjects').update(toDb(patch))
   .eq('id',id).eq('user_id',uid).select('*').single()) as Row)
 }
 async mergeSubjects(...args: Parameters<LemmaApi['mergeSubjects']>): ReturnType<LemmaApi['mergeSubjects']> {
  const [sourceId,targetId]=args,db=liveClient()
  await owner(db)
  if(sourceId===targetId)throw new LemmaError('invalid','Choose two different subjects to merge')
  checked(await db.rpc('merge_subjects',{p_source:sourceId,p_target:targetId}))
 }
 async createFirstCard(input:import('../types').FirstStudyCardInput):Promise<import('../types').FirstStudyCardReceipt>{
  const db=liveClient(),uid=await owner(db)
  if(input.expectedOwner!==uid)throw new LemmaError('auth','The signed-in account changed')
  const result=await db.rpc('create_first_study_card',{p_operation_id:input.operationId,p_expected_owner:uid,
   p_path:input.path,p_front:input.front,p_back:input.back})
  if(result.error?.code==='P0002')throw new LemmaError('not_found','Choose an available path')
  if(result.error?.code==='22023')throw new LemmaError('invalid',result.error.message)
  const receipt=checked(result)
  if(receipt.operationId!==input.operationId)throw new LemmaError('server','The first card receipt could not be verified')
  if(receipt.status==='conflict'){
   const message=receipt.reason==='library_changed'?'Your card library is no longer empty':
    receipt.reason==='path_changed'?'The selected path has changed':'This first-card operation already has different values'
   throw new LemmaError('conflict',message)
  }
  if(receipt.status!=='applied'||!Number.isSafeInteger(receipt.noteNo)||receipt.noteNo<1||
    !uuidCardPageId.test(receipt.noteId)||!uuidCardPageId.test(receipt.cardId)||typeof receipt.projectSlug!=='string')
   throw new LemmaError('server','The first card receipt could not be verified')
  return {noteNo:receipt.noteNo,noteId:receipt.noteId,cardId:receipt.cardId,projectSlug:receipt.projectSlug}
 }
 async createProjectDraft(...args: Parameters<LemmaApi['createProjectDraft']>): ReturnType<LemmaApi['createProjectDraft']> {
  const [input]=args,db=liveClient(),uid=await owner(db)
  const title=input.title.trim(),base=slugify(title)
  if(!title||title.length>100||base.length<2)throw new LemmaError('invalid','Choose a project name between 2 and 100 characters')
  for(let n=1;n<100;n++){
   const suffix=n===1?'':'-'+n
   const slug=base.slice(0,40-suffix.length).replace(/-$/,'')+suffix
   const result=await db.from('projects').insert({
    user_id:uid,title,slug,goal:null,subject_id:null,style:'socratic',status:'planning',system:false
   }).select('*').single()
   if(!result.error)return projectRow(result.data as Row)
   if(result.error.code!=='23505')fail(result.error)
  }
  throw new LemmaError('conflict','Too many projects have this name')
 }
 async updateSource(...args: Parameters<LemmaApi['updateSource']>): ReturnType<LemmaApi['updateSource']> {
  const [id,patch]=args,db=liveClient(),uid=await owner(db)
  const changes:Row={}
  if(patch.title!==undefined){
   const title=patch.title.trim()
   if(!title||title.length>150)throw new LemmaError('invalid','Source title must be 1 to 150 characters')
   changes.title=title
  }
  if(patch.kind!==undefined){
   if(!['book','notes','slides','problems','syllabus','exam','other'].includes(patch.kind))
    throw new LemmaError('invalid','Invalid source kind')
   changes.kind=patch.kind
  }
  if(!Object.keys(changes).length)
   return sourceRow(checked(await db.from('sources').select('*').eq('id',id).eq('user_id',uid).single()) as Row)
  return sourceRow(checked(await db.from('sources').update(changes).eq('id',id).eq('user_id',uid).select('*').single()) as Row)
 }
 async listPlanRevisions(...args: Parameters<LemmaApi['listPlanRevisions']>): ReturnType<LemmaApi['listPlanRevisions']> {
  const [slug]=args,db=liveClient(),uid=await owner(db)
  const project=checked(await db.from('projects').select('id').eq('slug',slug).eq('user_id',uid).eq('system',false).single()) as Row
  const revisions=checked(await db.from('v_plan_revisions').select('revision,approved_at,summary,proposal_id')
   .eq('user_id',uid).eq('project_id',project.id).order('revision',{ascending:false})) as Row[]
  return revisions.map(row=>({revision:Number(row.revision),approvedAt:row.approved_at,summary:row.summary,proposalId:row.proposal_id}))
 }
 async getReviewForecast(): ReturnType<LemmaApi['getReviewForecast']> {
  const db=liveClient(),uid=await owner(db)
  return (await homeReviewOutlook(db,uid)).forecast
 }
 /** KC4: a Review-only metadata read. No card bodies, search cap, quota or
  * sibling collapse; RLS and explicit owner filters apply to every page. */
 async getStudyTargetDue(target:import('../review-target').ReviewDomainTarget):Promise<number>{
  const db=liveClient();await owner(db)
  return checked(await db.rpc('study_target_due_count',{p_kind:target.kind,p_id:target.id}))
 }
 async getNextStudyDue():Promise<{day:string;count:number}|null>{
  const db=liveClient();await owner(db)
  const result=await db.rpc('next_study_due')
  if(result.error)fail(result.error)
  return result.data
 }
 async getPathReviewForecast(): ReturnType<LemmaApi['getPathReviewForecast']> {
  const db=liveClient(),uid=await owner(db),settings=await this.getSettings();
  const forecast=pathForecast(settings),size=500;
  let cursor:string|null=null;
  for(;;){
   let query=db.from('cards').select('id,state,due,notes!inner(status,projects!inner(slug,status,system,subjects(name)))')
    .eq('user_id',uid).neq('state',0).lt('due',forecast.end)
    .eq('notes.status','active').neq('notes.projects.status','archived').eq('notes.projects.system',false)
    .order('id',{ascending:true}).limit(size);
   if(cursor)query=query.gt('id',cursor);
   const page=checked(await query) as unknown as {id:string;state:number;due:string;notes:{projects:{slug:string;subjects:{name:string}|null}}}[];
   for(const card of page)forecast.add(card,{slug:card.notes.projects.slug,subject:card.notes.projects.subjects?.name??'Other'});
   if(page.length<size)return forecast.result();
   const next=page[page.length-1].id;
   if(cursor!==null&&next<=cursor)throw new LemmaError('server','The forecast page did not advance. Retry.');
   cursor=next;
  }
 }
 async getAuth(...args: Parameters<LemmaApi['getAuth']>): ReturnType<LemmaApi['getAuth']> {
  // This is the app's display identity. Owner-scoped reads and writes continue
  // to use owner(db) and RLS, including after the SDK refreshes this session.
  const {data,error} = await liveClient().auth.getSession()
  if (isAuthSessionMissingError(error)) return null
  if (error) fail(error)
  const user=data.session?.user
  return user?.email ? {id:user.id,email:user.email} : null
 }
 async signIn(...args: Parameters<LemmaApi['signIn']>): ReturnType<LemmaApi['signIn']> {
  const db=liveClient()
  if (typeof window === 'undefined') throw new LemmaError('auth','Sign-in requires a browser')
  sessionStorage.setItem('lemma:oauth-return',window.location.hash)
  // N123: the Android app signs in through a Custom Tab and its own callback scheme (Google blocks WebView sign-in).
  // (Inline rather than importing src/platform, so this lazy chunk does not depend on the app's entry chunk.)
  if((window as unknown as {Capacitor?:{isNativePlatform?:()=>boolean}}).Capacitor?.isNativePlatform?.()===true){
   try{await (await import('../../platform/auth')).nativeSignIn(db)}catch(error){fail(error as {message:string})}
   return
  }
  const redirectTo=window.location.origin+window.location.pathname
  const {error}=await db.auth.signInWithOAuth({provider:'google',options:{redirectTo}})
  if(error) fail(error)
 }
 async signOut(...args: Parameters<LemmaApi['signOut']>): ReturnType<LemmaApi['signOut']> {
  if(typeof window!=='undefined'&&(window as unknown as {Capacitor?:{isNativePlatform?:()=>boolean}}).Capacitor?.isNativePlatform?.()){
   try{const {deviceKey}=await import('../../platform/deviceCommands');const {error}=await liveClient().rpc('unregister_push_token',{p_key:deviceKey()});if(error)throw error;}catch{/* Native delivery also validates the stored account, including offline logout. */}
  }
  const {error}=await liveClient().auth.signOut()
  if(error) fail(error)
  if (typeof sessionStorage !== 'undefined') sessionStorage.removeItem('lemma:oauth-return')
 }
 async bootstrap(...args: Parameters<LemmaApi['bootstrap']>): ReturnType<LemmaApi['bootstrap']> {
  const db=liveClient()
  await owner(db)
  const zone=typeof window==='undefined'?undefined:Intl.DateTimeFormat().resolvedOptions().timeZone
  const route=typeof location==='undefined'?'':location.hash.slice(1).split('?',1)[0]
  if(typeof window!=='undefined'&&currentEffectiveShell()==='v7'&&isFlagOn('life')&&(route==='/'||!route)){
    const setup=await db.rpc('life_workspace_setup',{p_zone:zone??null})
    if(setup.error&&!['PGRST202','42883'].includes(setup.error.code))fail(setup.error)
    if(!setup.error&&setup.data&&!Array.isArray(setup.data))return settingsWithV6(setup.data as Row)
  }
  let result=checked(await db.rpc('bootstrap')) as unknown as Row
  // Keep scheduling tied to the owner's local study day, not the server UTC date.
  if(typeof window !== 'undefined'){
    if(zone && zone!==result.time_zone){
      const uid=await owner(db)
      result=checked(await db.from('settings').update({time_zone:zone})
        .eq('user_id',uid).select('*').single()) as unknown as Row
    }

  }
  return settingsWithV6(result)
 }
 async getSettings(...args: Parameters<LemmaApi['getSettings']>): ReturnType<LemmaApi['getSettings']> {
  const db=liveClient(), uid=await owner(db)
  return settingsWithV6(checked(await db.from('settings').select('*').eq('user_id',uid).single()) as Row)
 }
 async updateSettings(...args: Parameters<LemmaApi['updateSettings']>): ReturnType<LemmaApi['updateSettings']> {
  const [patch]=args
  const db=liveClient(), uid=await owner(db)
  const dbPatch=toDb(patch)
  // N39's column is clock_24h, not generic camelCase clock24h.
  if ('clock24h' in patch){dbPatch.clock_24h=patch.clock24h;delete dbPatch.clock24h}
  for (const key of ['connector_secret','connector_last_client','connector_last_seen_at','user_id']) delete dbPatch[key]
  let notifyResult:Settings|undefined;
  if(patch.notify&&typeof patch.notify==='object'){
   notifyResult=settingsWithV6(checked(await db.rpc('patch_notify_settings',{p_patch:patch.notify})) as Row);
   delete dbPatch.notify;
  }
  if(!Object.keys(dbPatch).length)return notifyResult??this.getSettings()
  return settingsWithV6(checked(await db.from('settings').update(dbPatch).eq('user_id',uid).select('*').single()) as Row)
 }
 async rotateConnectorSecret(...args: Parameters<LemmaApi['rotateConnectorSecret']>): ReturnType<LemmaApi['rotateConnectorSecret']> {
  const db=liveClient(), uid=await owner(db)
  const bytes=new Uint8Array(24)
  crypto.getRandomValues(bytes)
  const secret=Array.from(bytes,x=>x.toString(16).padStart(2,'0')).join('')
  const row=checked(await db.from('settings').update({connector_secret:secret}).eq('user_id',uid).select('*').single())
  return settingsWithV6(row as unknown as Row)
 }
 async listStyles(...args: Parameters<LemmaApi['listStyles']>): ReturnType<LemmaApi['listStyles']> {
  const db=liveClient(), uid=await owner(db)
  return (await rows(db,'styles',uid)).sort((a,b)=>a.position-b.position).map(styleRow)
 }
 async updateStyle(...args: Parameters<LemmaApi['updateStyle']>): ReturnType<LemmaApi['updateStyle']> {
  const [key,patch]=args, db=liveClient(),uid=await owner(db)
  return styleRow(checked(await db.from('styles').update(toDb(patch)).eq('user_id',uid).eq('key',key).select('*').single()) as Row)
 }
 async getHome(...args: Parameters<LemmaApi['getHome']>): ReturnType<LemmaApi['getHome']> {
  const db=liveClient()
  await owner(db)
  // ST-5: a single owner-scoped RPC computes Today, the active resume target,
  // pending count and the daily review quota without downloading full tables.
  // N251: only the v7 screens (Today, Practice) read Home's exam block, so the legacy and v6 shells keep the plain summary.
  if(isFlagOn('money')){
   const result=checked(await withTodayNeedsYou(db.rpc('money_home_summary',{p_include_exam:isFlagOn('examMode')&&currentEffectiveShell()==='v7'}))) as import('../types').HomeSummary
   const {normalizeMoneyTodayCard}=await import('../money/api')
   return adaptTodayNeedsYou({...result,money:normalizeMoneyTodayCard(result.money)})
  }
  if(isFlagOn('examMode')&&currentEffectiveShell()==='v7'){
   const result=await withTodayNeedsYou(db.rpc('exam_home_summary'))
   if(!result.error||!['PGRST202','42883'].includes(result.error.code))return adaptTodayNeedsYou(checked(result) as import('../types').HomeSummary)
  }
  return adaptTodayNeedsYou(checked(await withTodayNeedsYou(db.rpc('home_summary'))) as import('../types').HomeSummary)
 }
 async listSubjects(...args: Parameters<LemmaApi['listSubjects']>): ReturnType<LemmaApi['listSubjects']> {
  const db=liveClient(),uid=await owner(db)
  return (await rows(db,'subjects',uid)).sort((a,b)=>a.position-b.position).map(subjectRow)
 }
 async createSubject(...args: Parameters<LemmaApi['createSubject']>): ReturnType<LemmaApi['createSubject']> {
  const [input]=args, db=liveClient(),uid=await owner(db)
  const existing=await rows(db,'subjects',uid)
  return subjectRow(checked(await db.from('subjects').insert({...input,user_id:uid,position:existing.length}).select('*').single()) as Row)
 }
 async listProjects(...args: Parameters<LemmaApi['listProjects']>): ReturnType<LemmaApi['listProjects']> {
  const db=liveClient()
  await owner(db)
  // ST-5: one owner-scoped summary RPC replaces full-table downloads of
  // projects, checkpoints, prerequisites, notes, cards, sessions and sources.
  return checked(await db.rpc('project_summaries')) as ProjectSummary[]
 }
 async getProjectDeletePreview(...args: Parameters<LemmaApi['getProjectDeletePreview']>): ReturnType<LemmaApi['getProjectDeletePreview']> {
  const [id]=args,db=liveClient()
  await owner(db)
  return checked(await db.rpc('lemma_project_delete_preview',{p_project:id})) as Awaited<ReturnType<LemmaApi['getProjectDeletePreview']>>
 }
 async trashProject(...args: Parameters<LemmaApi['trashProject']>): ReturnType<LemmaApi['trashProject']> {
  const [id,confirmTitle]=args,db=liveClient()
  await owner(db)
  const row=checked(await db.rpc('lemma_trash_project',{p_project:id,p_confirm:confirmTitle})) as Row
  return {requestedAt:String(row.requestedAt),purgeAfter:String(row.purgeAfter)}
 }
 async restoreDeletedProject(...args: Parameters<LemmaApi['restoreDeletedProject']>): ReturnType<LemmaApi['restoreDeletedProject']> {
  const [id]=args,db=liveClient()
  await owner(db)
  return projectRow(checked(await db.rpc('lemma_restore_deleted_project',{p_project:id})) as Row)
 }
 async purgeProject(...args: Parameters<LemmaApi['purgeProject']>): ReturnType<LemmaApi['purgeProject']> {
  const [id]=args,db=liveClient()
  await owner(db)
  checked(await db.rpc('lemma_purge_project',{p_project:id}))
  return {filesPending:await this.removeDeletedPathFiles()}
 }
 async purgeExpiredProjects(...args: Parameters<LemmaApi['purgeExpiredProjects']>): ReturnType<LemmaApi['purgeExpiredProjects']> {
  const db=liveClient()
  await owner(db)
  const result=checked(await db.rpc('lemma_purge_expired_projects')) as {purged?:number;remaining?:number}
  return {purged:Number(result.purged??0),remaining:Number(result.remaining??0)}
 }
 /** N299: the purge leaves its files in the owner's storage_cleanup outbox (committed with the purge), so a lost
  *  response, a closed app or a failed removal is retried here. Only files Storage confirms are acknowledged. */
 async removeDeletedPathFiles(...args: Parameters<LemmaApi['removeDeletedPathFiles']>): ReturnType<LemmaApi['removeDeletedPathFiles']> {
  const db=liveClient()
  await owner(db)
  for(let page=0;page<20;page++){
   const pending=checked(await db.rpc('lemma_storage_cleanup_pending',{p_limit:100})) as {id:string;bucket:string;key:string}[]
   if(!pending.length)return 0
   const removed:string[]=[]
   for(const bucket of ['sources','tutor-ink']){
    const files=pending.filter(file=>file.bucket===bucket)
    if(!files.length)continue
    const result=await db.storage.from(bucket).remove(files.map(file=>file.key)).catch((error:unknown)=>({error}))
    if(result.error)console.warn('Deleted path files could not be removed from '+bucket+' yet',result.error)
    else removed.push(...files.map(file=>file.id))
   }
   if(removed.length)checked(await db.rpc('lemma_storage_cleanup_done',{p_ids:removed}))
   if(removed.length<pending.length)return pending.length-removed.length
  }
  return (checked(await db.rpc('lemma_storage_cleanup_pending',{p_limit:500})) as unknown[]).length
 }
 async listArchivedProjects(...args: Parameters<LemmaApi['listArchivedProjects']>): ReturnType<LemmaApi['listArchivedProjects']> {
  const db=liveClient()
  await owner(db)
  // N299: visible_project hides archived paths from every ordinary read; this owner-checked RPC lists them.
  return checked(await db.rpc('lemma_archived_project_summaries')) as ProjectSummary[]
 }
 async getProject(...args: Parameters<LemmaApi['getProject']>): ReturnType<LemmaApi['getProject']> {
  const [slug]=args,db=liveClient(),uid=await readPathOwner(db),generation=authGeneration()
  assertPathOwner(uid,generation)
  const project=checked<Row>(await db.from('projects').select('*').eq('slug',slug).eq('user_id',uid).neq('status','archived').eq('system',false).single())
  assertPathOwner(uid,generation)
  const [settings,due,subject,{checkpoints,prereqs},proposalRows,sources,sessions]=await Promise.all([
   pathSchedule(db,uid,generation),
   pathReviewItems(db,uid,generation),
   project.subject_id?db.from('subjects').select('*').eq('user_id',uid).eq('id',project.subject_id).maybeSingle().then(result=>result.error?fail(result.error):result.data):null,
   pathGraph(db,uid,generation,project.id),
   scopedRows(db,'proposals',uid,{project_id:project.id,status:'pending'},{nullFields:['withdrawn_at']}),
   scopedRows(db,'sources',uid,{project_id:project.id}),
   pathSessions(db,uid,generation,project.id),
  ])
  assertPathOwner(uid,generation)
  const views=pathViews(checkpoints,prereqs,settings)
  const dueByCode=pathDueByCode(due,slug)
  const byId=new Map(checkpoints.map(row=>[row.id,row]))
  for(const view of views){
   view.dueCards=dueByCode.get(view.code)??0
   view.currentStepText=byId.get(view.id)?.steps[Math.max(0,view.currentStep)]??null
  }
  const sessionList=sessions.map(session=>sessionRow(session,slug,session.checkpoint?.code??byId.get(session.checkpoint_id)?.code??null))
   .sort((a,b)=>b.startedAt.localeCompare(a.startedAt))
  const pending=proposalRows.filter(p=>p.project_id===project.id&&p.status==='pending'&&p.withdrawn_at==null)
  for (const proposal of pending.filter(p=>p.kind==='plan_change')){
    for(const op of (proposal.payload?.ops??[]) as Row[]){
      if(op.op!=='add')continue
      const previous=views.find(c=>c.code===op.after)
      const next=views.filter(c=>c.position>(previous?.position??0)).sort((a,b)=>a.position-b.position)[0]
      const position=previous&&next?(previous.position+next.position)/2:(previous?.position??0)+10
      const candidate=op.after?.match(/^CP(\d+)$/)?.[1]
      const proposedCode=op.code??(candidate?'CP'+candidate+'a':'Proposed')
      views.push({id:'proposed:'+proposal.id+':'+views.length,code:proposedCode,
        title:op.title,position,ui:'proposed',stage:op.stage??previous?.stage,proposalId:proposal.id,
        currentStep:0,stepsTotal:op.steps?.length??0,recheckDue:null,dueCards:0})
    }
  }
  views.sort((a,b)=>a.position-b.position)
  const progress=projectProgress(views)
  return {project:projectRow(project),subject:subjectRow(subject??{id:'',name:'Unassigned',glyph:'∫',hue:'slate',position:-1}),
    checkpoints:views,done:progress.done,total:progress.total,
    sources:sources.map(sourceRow),
    sessions:sessionList,pendingProposals:pending.length}
 }
 async createProject(...args: Parameters<LemmaApi['createProject']>): ReturnType<LemmaApi['createProject']> {
  const [input]=args, db=liveClient(),uid=await owner(db)
  const base=slugify(input.slug||input.title)
  if(base.length<2) throw new LemmaError('invalid','Use a longer project title')
  for(let n=1;n<100;n++){
    const suffix=n===1?'':'-'+n
    const slug=base.slice(0,40-suffix.length).replace(/-$/,'')+suffix
    const res=await db.from('projects').insert({user_id:uid,title:input.title,goal:input.goal,
      style:input.style,subject_id:input.subjectId,slug}).select('*').single()
    if(!res.error) return projectRow(res.data as Row)
    if(res.error.code!=='23505') fail(res.error)
  }
  throw new LemmaError('conflict','Too many projects with the same name')
 }
 async updateProject(...args: Parameters<LemmaApi['updateProject']>): ReturnType<LemmaApi['updateProject']> {
  const [id,patch]=args,db=liveClient(),uid=await owner(db)
  const {status,...rest}=patch
  // N299: visible_project hides archived paths, so a direct update can neither return a path it archives nor find
  // one to restore. Status goes through the owner-checked lemma_set_project_status; other fields are written while
  // the path is visible (after a restore, before an archive).
  const setStatus=async()=>checked(await db.rpc('lemma_set_project_status',{p_project:id,p_status:status})) as Row
  let row:Row|undefined
  if(status!==undefined&&status!=='archived') row=await setStatus()
  if(Object.keys(rest).length||status===undefined)
   row=checked(await db.from('projects').update(toDb(rest)).eq('id',id).eq('user_id',uid).select('*').single()) as Row
  if(status==='archived') row=await setStatus()
  return projectRow(row!)
 }
 async getCheckpoint(...args: Parameters<LemmaApi['getCheckpoint']>): ReturnType<LemmaApi['getCheckpoint']> {
  const [slug,code]=args,db=liveClient(),uid=await readPathOwner(db),generation=authGeneration()
  assertPathOwner(uid,generation)
  const row=checked<Row>(await db.from('checkpoints').select('*,path:projects!inner(id),source:sources(short)')
   .eq('user_id',uid).eq('path.user_id',uid).eq('path.slug',slug).neq('path.status','archived').eq('path.system',false).eq('code',code).single())
  assertPathOwner(uid,generation)
  const sessionsRead=pathSessions(db,uid,generation,row.project_id)
  const events=scopedRows(db,'session_events',uid,{checkpoint_id:row.id},{nullFields:['voided_at','superseded_by']}).then(events=>events
   .sort((a,b)=>Date.parse(b.occurred_at??b.created_at)-Date.parse(a.occurred_at??a.created_at)||b.id-a.id).slice(0,20))
  const evidenceRead=Promise.all([events,sessionsRead]).then(([rows,sessions])=>{
   const numberBySession=new Map(sessions.map(session=>[session.id,session.number]))
   return evidenceEvents(db,uid,rows,()=>code,event=>numberBySession.get(event.session_id))
  })
  const [settings,due,{checkpoints,prereqs},conceptLinks,cardsCount,sessions,evidence]=await Promise.all([
   pathSchedule(db,uid,generation),
   pathReviewItems(db,uid,generation),
   pathGraph(db,uid,generation,row.project_id),
   scopedRows(db,'checkpoint_concepts',uid,{checkpoint_id:row.id},{fields:'concept:concepts(slug,name)',orderBy:['concept_id']}),
   Promise.resolve(db.from('notes').select('id',{count:'exact',head:true}).eq('user_id',uid)
    .eq('checkpoint_id',row.id).eq('status','active')).then(result=>result.error?fail(result.error):result.count??0),
   sessionsRead,evidenceRead,
  ])
  assertPathOwner(uid,generation)
  const view=pathViews(checkpoints,prereqs,settings).find(item=>item.id===row.id)
  if(!view)throw new LemmaError('not_found','The requested checkpoint was not found')
  view.dueCards=pathDueByCode(due,slug).get(code)??0
  const authScope=authOwner()===uid?{ownerId:uid,generation,checkpointId:row.id as string}:undefined
  return {authScope,view,objective:row.objective,criterion:row.criterion,
   steps:row.steps??[],pages:row.pages,sourceShort:row.source?.short??null,
   prereqs:prereqs.filter(edge=>edge.checkpoint_id===row.id).flatMap(edge=>edge.parent?.code?[edge.parent.code]:[]),
   concepts:conceptLinks.flatMap(link=>link.concept?[link.concept]:[]),recheckPrompt:row.recheck_prompt,
   events:evidence,cardsCount,sessions:sessions.filter(session=>session.checkpoint?.code===code||session.checkpoint_id===row.id)
    .map(session=>sessionRow(session,slug,code)).sort((a,b)=>b.startedAt.localeCompare(a.startedAt))}
 }
 async addSource(...args: Parameters<LemmaApi['addSource']>): ReturnType<LemmaApi['addSource']> {
  const [projectId,file,onProgress]=args,db=liveClient(),uid=await owner(db)
  checked(await db.from('projects').select('id').eq('user_id',uid).eq('id',projectId).single())
  if(file.size>MAX_SOURCE_FILE_BYTES)
   throw new LemmaError('invalid','Choose a file no larger than 50 MB')
  // Detect same-content PDFs before extraction or a second storage upload.
  const sha256=await sha256Hex(await file.arrayBuffer())
  const same=checked(await db.from('sources').select('id').eq('user_id',uid).eq('project_id',projectId)
   .eq('sha256',sha256).limit(1)) as Row[]
  if(same.length)throw new LemmaError('conflict','Already added')
  const document=await ingest(file,{onProgress})
  // .tex and .md sources are stored as their text only (the storage bucket holds PDFs).
  const textOnly=textKind(file)!==null
  const basename=file.name.replace(/\.(pdf|tex|latex|ltx|md|markdown)$/i,'').trim()||'Untitled source'
  const existing=await rows(db,'sources',uid)
  const used=new Set(existing.filter(s=>s.project_id===projectId).map(s=>s.short))
  const base=slugify(basename).replace(/-/g,'').slice(0,17)||'source'
  let short=base,index=2
  while(used.has(short)){short=base.slice(0,17)+index++}
  const source=checked(await db.from('sources').insert({user_id:uid,project_id:projectId,
    title:basename.slice(0,120),short,filename:file.name,bytes:file.size,status:'uploading',sha256,
    page_count:document.pageCount,has_text:document.hasText,outline:document.outline
  }).select('*').single()) as Row
  const storagePath=`${uid}/${source.id}.pdf`
  const progress=(phase:'uploading'|'saving'|'done'|'failed',page:number,message:string)=>
    onProgress({phase,page,pageCount:document.pageCount,message})
  try {
    if(!textOnly){
      progress('uploading',0,'Uploading original PDF')
      const {error:uploadError}=await db.storage.from('sources').upload(storagePath,file,{upsert:false,contentType:'application/pdf'})
      if(uploadError) fail(uploadError)
    }
    checked(await db.from('sources').update({storage_path:textOnly?null:storagePath,status:'extracting'})
      .eq('id',source.id).eq('user_id',uid).select('id').single())
    for(let i=0;i<document.pages.length;i+=50){
      const slice=document.pages.slice(i,i+50).map(p=>({...p,body:p.body.slice(0,20000),source_id:source.id,user_id:uid}))
      const {error}=await db.from('source_pages').insert(slice)
      if(error) fail(error)
      progress('saving',Math.min(i+50,document.pageCount),'Saving extracted text')
    }
    const completed=checked(await db.from('sources').update({status:'ready'})
      .eq('id',source.id).eq('user_id',uid).select('*').single()) as Row
    progress('done',document.pageCount,'Source is ready')
    return sourceRow(completed)
  }catch(error){
    const visible=await db.from('sources').select('*').eq('user_id',uid).eq('id',source.id).maybeSingle();
    if(!visible.error&&visible.data?.status==='ready')return sourceRow(visible.data as Row);
    if(!visible.error&&visible.data){
     const cleanup=await db.rpc('abort_source_import',{p_id:source.id,p_sha:sha256,p_version:visible.data.version});
     if(!cleanup.error&&cleanup.data===true&&!textOnly)await db.storage.from('sources').remove([storagePath]).catch(()=>undefined);
    }
    progress('failed',0,'Source upload failed')
    throw error
  }
 }
 async deleteSource(...args: Parameters<LemmaApi['deleteSource']>): ReturnType<LemmaApi['deleteSource']> {
  const [id]=args,db=liveClient(),uid=await owner(db)
  const source=checked(await db.from('sources').select('*').eq('user_id',uid).eq('id',id).single()) as Row
  // Keep the PDF binary for DB-2 undo; only the audited rows are deleted.
  checked(await db.from('sources').delete().eq('id',id).eq('user_id',uid).select('id').single())
 }
 async getSourceTranscriptionStats(projectId:string):Promise<import('../types').SourceTranscriptionStat[]> {
  const db=liveClient()
  await owner(db)
  // The SQL aggregate returns at most one row per source, regardless of PDF page count.
  // It filters auth.uid() and joins pages on user_id under invoker RLS.
  const rows=checked(await db.rpc('source_transcription_stats',{p_project_id:projectId})) as Row[]
  return rows.map(row=>({
   sourceId:row.source_id as string,
   transcribed:Number(row.transcribed),
   needsCheck:Number(row.needs_check),
  }))
 }
 async getSourcePage(sourceId:string,page:number):Promise<import('../types').TranscribedSourcePage|null>{
  if(!Number.isSafeInteger(page)||page<1)throw new LemmaError('invalid','Invalid PDF page')
  const db=liveClient(),uid=await owner(db)
  const src=checked(await db.from('sources').select('id').eq('id',sourceId).eq('user_id',uid).single()) as Row
  const {data,error}=await db.from('source_pages')
   .select('source_id,page,label,body,transcribed_by,confidence')
   .eq('user_id',uid).eq('source_id',src.id).eq('page',page).maybeSingle()
  if(error)fail(error)
  return data?{sourceId:data.source_id,page:data.page,label:data.label??null,body:data.body??'',
   transcribedBy:data.transcribed_by??null,confidence:data.confidence??null}:null
 }
 async getTranscribedPagesForExport(sourceId:string):Promise<import('../types').TranscribedSourcePage[]>{
  const db=liveClient(),uid=await owner(db)
  checked(await db.from('sources').select('id').eq('id',sourceId).eq('user_id',uid).single())
  const result:import('../types').TranscribedSourcePage[]=[]
  for(let offset=0;;offset+=100){
   const rows=checked(await db.from('source_pages')
    .select('source_id,page,label,body,transcribed_by,confidence')
    .eq('user_id',uid).eq('source_id',sourceId).not('transcribed_at','is',null)
    .order('page').range(offset,offset+99)) as Row[]
   for(const row of rows)result.push({
    sourceId:row.source_id,page:row.page,label:row.label??null,
    body:row.body??'',transcribedBy:row.transcribed_by??null,confidence:row.confidence??null,
   })
   if(rows.length<100)break
  }
  return result
 }
 async updateSourcePage(sourceId:string,page:number,patch:{body?:string;confidence?:'high'|'check'}):Promise<import('../types').TranscribedSourcePage>{
  if(!Number.isSafeInteger(page)||page<1)throw new LemmaError('invalid','Invalid PDF page')
  const db=liveClient(),uid=await owner(db)
  const source=checked(await db.from('sources').select('id').eq('user_id',uid).eq('id',sourceId).single()) as Row
  const changes:Row={}
  if(patch.body!==undefined){
   if(patch.body.length>8000||!patch.body.trim()||/<\/?[a-z][a-z0-9]*\b[^>]*>/i.test(patch.body)||/<!--/.test(patch.body))
    throw new LemmaError('invalid','Transcriptions must be 1–8,000 characters of Markdown/LaTeX, without raw HTML')
   changes.body=patch.body
  }
  if(patch.confidence!==undefined){
   if(patch.confidence!=='high'&&patch.confidence!=='check')throw new LemmaError('invalid','Unknown confidence')
   changes.confidence=patch.confidence
  }
  if(!Object.keys(changes).length)throw new LemmaError('invalid','No page change requested')
  const data=checked(await db.from('source_pages').update(changes)
   .eq('user_id',uid).eq('source_id',source.id).eq('page',page)
   .not('transcribed_at','is',null)
   .select('source_id,page,label,body,transcribed_by,confidence').single()) as Row
  return {sourceId:data.source_id,page:data.page,label:data.label??null,body:data.body??'',
   transcribedBy:data.transcribed_by??null,confidence:data.confidence??null}
 }
 async getSourcePdfUrl(sourceId:string):Promise<string|null>{
  const db=liveClient(),uid=await owner(db)
  const src=checked(await db.from('sources').select('storage_path').eq('user_id',uid).eq('id',sourceId).single()) as Row
  if(!src.storage_path)return null
  const {data,error}=await db.storage.from('sources').createSignedUrl(src.storage_path,300)
  if(error)fail(error)
  return data.signedUrl
 }
 async listSessions(...args: Parameters<LemmaApi['listSessions']>): ReturnType<LemmaApi['listSessions']> {
  const [slug]=args, db=liveClient(),uid=await owner(db)
  const [projects,cps,sessions]=await Promise.all([rows(db,'projects',uid),rows(db,'checkpoints',uid),rows(db,'sessions',uid)])
  const projectsById=new Map(projects.filter(p=>p.system!==true).map(p=>[p.id,p]))
  const cpById=new Map(cps.map(c=>[c.id,c]))
  return sessions.filter(s=>projectsById.has(s.project_id)&&(!slug||projectsById.get(s.project_id)?.slug===slug))
    .map(s=>sessionRow(s,projectsById.get(s.project_id)!.slug,cpById.get(s.checkpoint_id)?.code??null))
    .sort((a,b)=>b.startedAt.localeCompare(a.startedAt))
 }
 async getSession(...args: Parameters<LemmaApi['getSession']>): ReturnType<LemmaApi['getSession']> {
  const [slug,number]=args,db=liveClient(),uid=await owner(db)
  const [projects,sessions,cps,styles,events,misconceptions,notes,proposals]=await Promise.all([
    rows(db,'projects',uid),rows(db,'sessions',uid),rows(db,'checkpoints',uid),rows(db,'styles',uid),
    rows(db,'session_events',uid),rows(db,'misconceptions',uid),rows(db,'notes',uid),rows(db,'proposals',uid)
  ])
  const project=projects.find(x=>x.slug===slug)
  if(!project) throw new LemmaError('not_found','Project not found')
  const session=sessions.find(x=>x.project_id===project.id&&x.number===number)
  if(!session) throw new LemmaError('not_found','Session not found')
  const cp=cps.find(x=>x.id===session.checkpoint_id)
  const pending=proposals.filter(x=>x.session_id===session.id&&x.status==='pending'&&x.withdrawn_at==null)
  const cardProposals=pending.filter(x=>x.kind==='card')
  const evidence=await evidenceEvents(db,uid,liveSessionEvents(events).filter(event=>event.session_id===session.id)
   .sort((a,b)=>Date.parse(a.occurred_at??a.created_at)-Date.parse(b.occurred_at??b.created_at)||a.id-b.id),
   event=>cps.find(c=>c.id===event.checkpoint_id)?.code??null,()=>number)
  return {summary:sessionRow(session,slug,cp?.code??null),
    styleName:styles.find(x=>x.key===session.style)?.name??session.style,
    summaryText:session.summary,resumeQuestion:session.resume_question,resumeStep:session.resume_step,
    events:evidence,misconceptions:misconceptions.filter(x=>x.project_id===project.id).map(x=>({
      id:x.id,label:x.label,times:x.times,lastSeenAt:x.last_seen_at,resolvedAt:x.resolved_at
    })),cards:[
      ...notes.filter(x=>x.session_id===session.id&&x.status==='active').map(x=>({noteNo:Number(x.no),front:x.front,state:'active' as const})),
      ...cardProposals.map(x=>({noteNo:Number(x.no),front:x.payload.front,state:'pending' as const}))
    ],pendingProposals:{cards:pending.filter(x=>x.kind==='card'||x.kind==='card_edit').length,planChanges:pending.filter(x=>x.kind==='plan_change'||x.kind==='plan').length},
    pages:cp?.pages??null}
 }
 async listProposals(...args: Parameters<LemmaApi['listProposals']>): ReturnType<LemmaApi['listProposals']> {
  const db=liveClient(),uid=await owner(db)
  const [proposals,projects,subjects,sessions,notes,comments]=await Promise.all([
    rows(db,'proposals',uid),rows(db,'projects',uid),rows(db,'subjects',uid),
    rows(db,'sessions',uid),rows(db,'notes',uid),rows(db,'card_comments',uid)
  ])
  const ps=new Map(projects.map(p=>[p.id,p]))
  const ss=new Map(subjects.map(s=>[s.id,s]))
  const ses=new Map(sessions.map(s=>[s.id,s]))
  return proposals.filter(p=>p.status==='pending'&&p.withdrawn_at==null).sort((a,b)=>a.created_at.localeCompare(b.created_at))
    .map(p=>{
      const payload=p.payload as Row,project=ps.get(p.project_id)
      const note=notes.find(n=>n.no===payload.note_no)
      return {id:p.id,kind:p.kind,projectSlug:project?.slug??'',projectGlyph:ss.get(project?.subject_id)?.glyph??'∫',
        sessionNumber:ses.get(p.session_id)?.number??null,origin:p.origin,reason:p.reason,createdAt:p.created_at,
        card:p.kind==='card'?payload:null,cardEdit:p.kind==='card_edit'?{
          ...payload,current:{front:note?.front??'',back:note?.back??''},
          comments:comments.filter(c=>c.note_id===note?.id).map(c=>commentRow(c))
        }:null,plan:p.kind==='plan'?payload:null,planChange:p.kind==='plan_change'?payload:null,atlasTemplate:payload.atlas_template,atlasConversion:payload.atlas_conversion} as Proposal
    })
 }
 async getProposal(...args: Parameters<LemmaApi['getProposal']>): ReturnType<LemmaApi['getProposal']> {
  const [id]=args,db=liveClient(),uid=await owner(db)
  const p=checked(await db.from('proposals').select('*').eq('id',id).eq('user_id',uid).single()) as Row
  const [projects,subjects,sessions,notes,comments]=await Promise.all([
    rows(db,'projects',uid),rows(db,'subjects',uid),rows(db,'sessions',uid),rows(db,'notes',uid),rows(db,'card_comments',uid)
  ])
  const project=projects.find(x=>x.id===p.project_id),subject=subjects.find(x=>x.id===project?.subject_id)
  const session=sessions.find(x=>x.id===p.session_id),payload=p.payload as Row
  const note=notes.find(x=>x.no===payload.note_no)
  return {id:p.id,kind:p.kind,projectSlug:project?.slug??'',projectGlyph:subject?.glyph??'∫',
    sessionNumber:session?.number??null,origin:p.origin,reason:p.reason,createdAt:p.created_at,
    card:p.kind==='card'?payload:null,
    cardEdit:p.kind==='card_edit'?{...payload,current:{front:note?.front??'',back:note?.back??''},
      comments:comments.filter(c=>c.note_id===note?.id).map(c=>commentRow(c))}:null,
    plan:p.kind==='plan'?payload:null,planChange:p.kind==='plan_change'?payload:null,atlasTemplate:payload.atlas_template,atlasConversion:payload.atlas_conversion} as Proposal
 }
 async approveProposal(...args: Parameters<LemmaApi['approveProposal']>): ReturnType<LemmaApi['approveProposal']> {
  const [id,edit]=args,db=liveClient()
  await owner(db)
  checked(await db.rpc('approve_proposal',{p_id:id,p_edit:edit?toDb({...edit}):null}))
  return
 }
 async rejectProposal(...args: Parameters<LemmaApi['rejectProposal']>): ReturnType<LemmaApi['rejectProposal']> {
  const [id]=args,db=liveClient()
  await owner(db)
  const {error}=await db.rpc('reject_proposal',{p_id:id})
  if(error) fail(error)
 }
 async approveAllCards(...args: Parameters<LemmaApi['approveAllCards']>): ReturnType<LemmaApi['approveAllCards']> {
  const cards=(await this.listProposals()).filter(p=>p.kind==='card')
  let count=0
  for(const card of cards){await this.approveProposal(card.id);count++}
  return count
 }
 async getDeckTree(...args: Parameters<LemmaApi['getDeckTree']>): ReturnType<LemmaApi['getDeckTree']> {
  const db=liveClient(),uid=await owner(db)
  return (await homeReviewOutlook(db,uid)).decks
 }
 async getReviewItems(...args: Parameters<LemmaApi['getReviewItems']>): ReturnType<LemmaApi['getReviewItems']> {
  const [filter]=args,db=liveClient()
  await owner(db)
  // Daily quotas, sibling deduplication and filters run in PostgreSQL before
  // returning card bodies. A 30,000-card library must not trigger whole-table
  // downloads of cards, notes, reviews, sources or session histories.
  return readReviewItems(db,filter)
 }
 async recordReview(...args: Parameters<LemmaApi['recordReview']>): ReturnType<LemmaApi['recordReview']> {
  const [input]=args,db=liveClient()
  await owner(db)
  const result=checked(await db.rpc('record_review',{p_card:input.cardId,p_rating:input.rating,
    p_confidence:input.confidence,p_duration_ms:input.durationMs,p_next:{...cardStateDb(input.next),...(input.expectedVersion!==undefined?{expected_version:input.expectedVersion}:{})}}))
  return {reviewId:Number(result)}
 }
 async undoReview(...args: Parameters<LemmaApi['undoReview']>): ReturnType<LemmaApi['undoReview']> {
  const [id]=args,db=liveClient()
  await owner(db)
  return cardState(checked(await db.rpc('undo_review',{p_review:id})) as Row)
 }

 /** N104 card schedule mutations use the exact audited owner-scoped command. */
 private async cardSchedule(operation:'reschedule'|'reset',noteNo:number,ordinal:number,due?:string):Promise<void> {
  if(!Number.isSafeInteger(noteNo)||noteNo<1||!Number.isSafeInteger(ordinal)||ordinal<1)
   throw new LemmaError('invalid','Card note number and ordinal must be positive integers')
  if(operation==='reschedule'&&(!due||
   !/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.\d{1,3})?(?:Z|[+-]\d{2}:\d{2})$/.test(due)||
   !Number.isFinite(Date.parse(due))))
   throw new LemmaError('invalid','Due date must include a valid time-zone offset')
  const db=liveClient(),uid=await owner(db)
  const cardKey=uid+':'+noteNo+':'+ordinal
  const fingerprint=JSON.stringify([operation,noteNo,ordinal,due??null])
  const previous=this.pendingCardSchedule.get(cardKey)
  if(previous&&previous.fingerprint!==fingerprint)
   throw new LemmaError('conflict',
    'Previous card schedule outcome is uncertain. Retry that exact action before changing it.')
  const p=previous?.p??{
   schemaVersion:1 as const,resource:'card_schedule' as const,operation,
   operationId:crypto.randomUUID(),target:{noteNo,ord:ordinal},
   patch:operation==='reschedule'?{due}:{}
  }
  // Store before the first await: another click on this card reuses this ID.
  if(!previous)this.pendingCardSchedule.set(cardKey,{fingerprint,p})
  // An uncertain transport failure deliberately keeps p for the next explicit
  // retry; sending a fresh operationId would create another journal action.
  const response=await db.rpc('card_schedule_command',{p})
  if(response.error){
   // PostgREST server errors are definitive; network errors are ambiguous.
   const message=response.error.message??''
   if(!/failed to fetch|networkerror|network request failed|timeout|connection closed|gateway|502|503|504/i.test(message))
    this.pendingCardSchedule.delete(cardKey)
   checked(response)
  }
  const reply=checked(response) as {
   status:string;reason?:string;actionNo?:number|null}
  if(reply?.status==='conflict'){
   this.pendingCardSchedule.delete(cardKey)
   throw new LemmaError('conflict',reply.reason||'Card schedule changed')
  }
  if(reply?.status!=='ok'||!Number.isSafeInteger(Number(reply.actionNo))||Number(reply.actionNo)<1)
   throw new LemmaError('server','Card schedule command returned no audited action')
  this.pendingCardSchedule.delete(cardKey)
 }
 async rescheduleCard(...args:Parameters<LemmaApi['rescheduleCard']>):ReturnType<LemmaApi['rescheduleCard']>{
  const [noteNo,ordinal,due]=args;return this.cardSchedule('reschedule',noteNo,ordinal,due)
 }
 async resetCard(...args:Parameters<LemmaApi['resetCard']>):ReturnType<LemmaApi['resetCard']>{
  const [noteNo,ordinal]=args;return this.cardSchedule('reset',noteNo,ordinal)
 }
 async searchSources(...args:Parameters<LemmaApi['searchSources']>):ReturnType<LemmaApi['searchSources']>{
  const term=sourceSearchTerm(args[0]);if(!term)return []
  const db=liveClient(),generation=authGeneration(),uid=await owner(db)
  if(authGeneration()!==generation||authOwner()!==uid)throw new LemmaError('auth','The signed-in account changed.')
  const result=checked(await db.from('sources').select('id,title,short,filename,projects!inner(slug,title,user_id,status,system)')
   .eq('user_id',uid).eq('projects.user_id',uid).neq('projects.status','archived').eq('projects.system',false)
   .or(sourceSearchFilter(term)).order('title',{ascending:true}).order('id',{ascending:true}).limit(SOURCE_SEARCH_LIMIT)) as Row[]
  if(authGeneration()!==generation||authOwner()!==uid)throw new LemmaError('auth','The signed-in account changed.')
  return result.map(row=>({id:row.id,title:row.title,short:row.short??'',filename:row.filename??'',projectSlug:row.projects.slug,projectTitle:row.projects.title}))
 }
 async searchCards(...args: Parameters<LemmaApi['searchCards']>): ReturnType<LemmaApi['searchCards']> {
  const [query,slug]=args,db=liveClient()
  await owner(db)
  // ST-5: the database searches and returns only one bounded page. Never fetch
  // every note/card/comment into the browser for a simple search.
  const pageArgs={p_query:query,p_slug:slug??null,p_limit:50}
  const first=checked(await db.rpc('search_cards_page',{...pageArgs,p_offset:0})) as import('../types').CardRow[]
  // Preserve the existing 100-result search contract until a separate
  // additive pagination contract lets the UI request later pages.
  if(first.length<50)return first
  const second=checked(await db.rpc('search_cards_page',{...pageArgs,p_offset:50})) as import('../types').CardRow[]
  return [...first,...second]
 }
 async searchCardsPage(...args: Parameters<LemmaApi['searchCardsPage']>): ReturnType<LemmaApi['searchCardsPage']> {
  const [filter]=args,db=liveClient()
  await owner(db)
  const offset=filter.offset??0
  if(!Number.isSafeInteger(offset)||offset<0)
   throw new LemmaError('invalid','Card page offset must be a nonnegative integer')
  const page=checked(await db.rpc('search_cards_filtered_page',{
   p_query:filter.query,p_slug:filter.projectSlug??null,
   p_checkpoint:filter.checkpointCode??null,p_state:filter.state??null,
   p_note_status:filter.noteStatus??null,
   p_has_open_comments:filter.hasOpenComments??null,p_offset:offset,
  })) as import('../types').CardRow[]
  return {rows:page,nextOffset:page.length===50?offset+50:null}
 }
 async getExactReviewCard(cardId:string,demoAdmission=false):Promise<ReviewItem|null> {
  if(demoAdmission)throw new LemmaError('invalid','Start live review through the run command')
  const db=liveClient(),uid=await owner(db)
  const {data:card,error:cardError}=await db.from('cards')
   .select('id,note_id,version,ord,state,due,stability,difficulty,last_review,step,reps,lapses')
   .eq('user_id',uid).eq('id',cardId).maybeSingle()
  if(cardError)fail(cardError)
  if(!card)return null
  const {data:note,error:noteError}=await db.from('notes')
   .select('id,no,front,back,type,kind,project_id,checkpoint_id,session_id,source_id,page_label')
   .eq('user_id',uid).eq('id',card.note_id).eq('status','active').maybeSingle()
  if(noteError)fail(noteError)
  if(!note)return null
  const missing={data:null,error:null}
  const [project,checkpoint,session,source]=await Promise.all([
   db.from('projects').select('slug').eq('user_id',uid).eq('id',note.project_id).neq('status','archived').eq('system',false).maybeSingle(),
   note.checkpoint_id?db.from('checkpoints').select('code,title').eq('user_id',uid).eq('id',note.checkpoint_id).maybeSingle():missing,
   note.session_id?db.from('sessions').select('number').eq('user_id',uid).eq('id',note.session_id).maybeSingle():missing,
   note.source_id?db.from('sources').select('short').eq('user_id',uid).eq('id',note.source_id).maybeSingle():missing,
  ])
  const relatedError=project.error??checkpoint.error??session.error??source.error
  if(relatedError)fail(relatedError)
  if(!project.data)return null
  return {cardId:card.id,version:card.version,noteId:note.id,noteNo:Number(note.no),ord:card.ord,type:note.type,kind:note.kind,
   front:note.front,back:note.back,projectSlug:project.data.slug,glyph:'',checkpointCode:checkpoint.data?.code??null,
   checkpointTitle:checkpoint.data?.title??null,sessionNumber:session.data?.number??null,
   sourceShort:source.data?.short??null,pageLabel:note.page_label,state:cardState(card)}
 }
 async getCard(...args: Parameters<LemmaApi['getCard']>): ReturnType<LemmaApi['getCard']> {
  const [no]=args,db=liveClient(),uid=await owner(db)
  const note=checked(await db.from('notes').select('*').eq('user_id',uid).eq('no',no).single()) as Row
  // Fetch metadata only for this note. Do not scan eight entire owner tables.
  // Keep full per-note history until FIX-546b adds cursor-backed More controls.
  const [projectResult,cpResult,sessionResult,sourceResult,cardResult]=await Promise.all([
    db.from('projects').select('id,slug').eq('user_id',uid).eq('id',note.project_id).neq('status','archived').limit(1),
    note.checkpoint_id
      ? db.from('checkpoints').select('id,code').eq('user_id',uid).eq('id',note.checkpoint_id).limit(1)
      : Promise.resolve({data:[],error:null}),
    note.session_id
      ? db.from('sessions').select('id,number').eq('user_id',uid).eq('id',note.session_id).limit(1)
      : Promise.resolve({data:[],error:null}),
    note.source_id
      ? db.from('sources').select('id,short').eq('user_id',uid).eq('id',note.source_id).limit(1)
      : Promise.resolve({data:[],error:null}),
    db.from('cards').select('*').eq('user_id',uid).eq('note_id',note.id),
  ])
  const project=(checked(projectResult) as Row[])[0]
  const cps=checked(cpResult) as Row[],sessions=checked(sessionResult) as Row[]
  const sources=checked(sourceResult) as Row[]
  const cardRows=checked(cardResult) as Row[]
  // Initial Card detail is bounded; older rows are fetched explicitly by the UI.
  const [historyPage,commentsPage]=await Promise.all([
   this.getCardHistoryPage(no),this.getCardCommentsPage(no)
  ])
  return {note:{noteId:note.id,noteNo:Number(note.no),version:Number(note.version),front:note.front,back:note.back,type:note.type,
    kind:note.kind,tags:note.tags??[],status:note.status,origin:note.origin,
    projectSlug:project?.slug??'',checkpointCode:cps[0]?.code??null,
    sessionNumber:sessions[0]?.number??null,
    sourceShort:sources[0]?.short??null,pageLabel:note.page_label},
    cards:cardRows.map(c=>({cardId:c.id,ord:c.ord,state:cardState(c)})).sort((a,b)=>a.ord-b.ord),
    history:historyPage.rows,
    comments:commentsPage.rows,
    historyNextCursor:historyPage.nextCursor,
    commentsNextCursor:commentsPage.nextCursor}
 }
 async createNote(...args: Parameters<LemmaApi['createNote']>): ReturnType<LemmaApi['createNote']> {
  const [input]=args,db=liveClient(),generation=authGeneration(),uid=await owner(db)
  const checkAccount=()=>{
   if(authGeneration()!==generation||authSignedOut()||(authOwner()!==null&&authOwner()!==uid))
    throw new LemmaError('auth','The card account changed.');
  };
  checkAccount();
  const payload={projectSlug:input.projectSlug,front:input.front,back:input.back,type:input.type,kind:input.kind,
   ...(input.checkpointCode?{checkpointCode:input.checkpointCode}:{})};
  const key=uid+':'+generation+':'+JSON.stringify(payload);
  const explicitOperationId=input.operationId;
  const operationId=explicitOperationId??this.noteCreates.get(key)??crypto.randomUUID();
  if(explicitOperationId===undefined)this.noteCreates.set(key,operationId);
  const request={p_operation:operationId,p_input:payload,p_owner:uid};
  const send=async()=>{
   let result;
   try{result=await db.rpc('create_note_atomic',request);}
   catch(error){
    checkAccount();
    if(error instanceof TypeError)throw new LemmaError('offline','Could not confirm the card creation.');
    fail(error);
   }
   checkAccount();
   if(result.error){
    const {error,status}=result;
    // A gateway can lose the receipt after Postgres has committed, even with a JSON error body.
    if(status===0||[502,503,504,520].includes(status)||(status>=500&&status<600&&!error.code))
     throw new LemmaError('offline','Could not confirm the card creation.');
   }
   return checked(result) as {status:string;operationId:string;noteNo:number};
  };
  // Replay the same command once when the response is uncertain. The note,
  // every variant and the trusted receipt are committed in one transaction.
  let receipt;
  try{receipt=await send();}
  catch(error){
   checkAccount();
   if(!(error instanceof LemmaError)||error.code!=='offline')throw error;
   try{receipt=await send();}
   catch{checkAccount();throw error;}
  }
  checkAccount();
  if(receipt.status==='conflict')throw new LemmaError('conflict','This card creation changed. Reopen the editor.');
  const noteNo=Number(receipt.noteNo);
  if(receipt.status!=='ok'||receipt.operationId!==operationId||!Number.isSafeInteger(noteNo)||noteNo<1)
   throw new LemmaError('server','Invalid card creation receipt');
  if(explicitOperationId===undefined&&this.noteCreates.get(key)===operationId)this.noteCreates.delete(key);
  return {noteNo}
 }
 async updateNote(...args: Parameters<LemmaApi['updateNote']>): ReturnType<LemmaApi['updateNote']> {
  const [no,patch,expectedVersion,expectedNoteId]=args,db=liveClient(),generation=authGeneration(),uid=await owner(db)
  const checkAccount=()=>{
   if(authGeneration()!==generation||authSignedOut()||(authOwner()!==null&&authOwner()!==uid))
    throw new LemmaError('auth','The card account changed.');
  };
  checkAccount();
  if(!Number.isSafeInteger(expectedVersion)||Number(expectedVersion)<1)
   throw new LemmaError('conflict','Reopen the card before editing it.');
  const note=checked(await db.from('notes').select('*').eq('user_id',uid).eq('no',no).single()) as Row
  checkAccount();
  if(expectedNoteId!==undefined&&expectedNoteId!==note.id)
   throw new LemmaError('conflict','The selected card changed.');
  const key=uid+':'+generation+':'+note.id+':'+no+':'+expectedVersion+':'+JSON.stringify(patch);
  const saved=this.noteEdits.get(key)??{operationId:crypto.randomUUID(),expected:Number(expectedVersion),id:String(note.id)};
  this.noteEdits.set(key,saved);
  const result=await db.rpc('edit_note_atomic',{p_id:saved.id,p_expected:saved.expected,p_patch:patch,p_operation:saved.operationId});
  checkAccount();
  const response=checked(result) as {status:string};
  if(response.status==='conflict'){this.noteEdits.delete(key);throw new LemmaError('conflict','Note changed on another device');}
  if(response.status!=='ok')throw new LemmaError('server','Invalid audited note response');
  this.noteEdits.delete(key);

 }
 async setNoteStatus(...args: Parameters<LemmaApi['setNoteStatus']>): ReturnType<LemmaApi['setNoteStatus']> {
  const [no,status,guard]=args,db=liveClient(),generation=authGeneration(),initialOwner=authOwner()
  const checkAccount=(uid=initialOwner)=>{
   if(authGeneration()!==generation||authSignedOut()||(initialOwner!==null&&uid!==initialOwner)||
     (guard&&(uid!==guard.ownerId||initialOwner!==guard.ownerId||generation!==guard.generation)))
    throw new LemmaError('auth','The card account changed.')
  }
  checkAccount()
  const uid=await owner(db)
  checkAccount(uid)
  let write=db.from('notes').update({status}).eq('no',no).eq('user_id',uid)
  if(guard)write=write.eq('id',guard.noteId).eq('status',guard.expectedStatus)
  if(guard?.expectedVersion!==undefined)write=write.eq('version',guard.expectedVersion)
  const result=await write.select('id').single()
  checkAccount(uid)
  checked(result)
 }
 async addComment(...args: Parameters<LemmaApi['addComment']>): ReturnType<LemmaApi['addComment']> {
  const [no,body,guard]=args,db=liveClient(),generation=authGeneration(),initialOwner=authOwner()
  const checkAccount=(uid=initialOwner)=>{
   if(authGeneration()!==generation||authSignedOut()||(initialOwner!==null&&uid!==initialOwner)||
     (guard&&(uid!==guard.ownerId||initialOwner!==guard.ownerId||generation!==guard.generation)))
    throw new LemmaError('auth','The card account changed.')
  }
  checkAccount()
  const uid=await owner(db)
  checkAccount(uid)
  let lookup=db.from('notes').select('id').eq('user_id',uid).eq('no',no)
  if(guard)lookup=lookup.eq('id',guard.noteId)
  const note=checked(await lookup.single()) as Row
  checkAccount(uid)
  if(guard&&note.id!==guard.noteId)throw new LemmaError('conflict','The selected card changed.')
  const saved=checked(await db.from('card_comments').insert({user_id:uid,note_id:note.id,body}).select('*').single()) as Row
  checkAccount(uid)
  return commentRow(saved)
 }
 async dismissComment(...args: Parameters<LemmaApi['dismissComment']>): ReturnType<LemmaApi['dismissComment']> {
  const [no]=args,db=liveClient(),uid=await owner(db)
  checked(await db.from('card_comments').update({status:'dismissed',resolved_at:new Date().toISOString()})
    .eq('user_id',uid).eq('no',no).select('id').single())
 }
 async resolveMisconception(...args: Parameters<LemmaApi['resolveMisconception']>): ReturnType<LemmaApi['resolveMisconception']> {
  const [id]=args,db=liveClient(),uid=await owner(db)
  checked(await db.from('misconceptions').update({resolved_at:new Date().toISOString()})
    .eq('id',id).eq('user_id',uid).select('id').single())
 }
 async getAtlas(...args: Parameters<LemmaApi['getAtlas']>): ReturnType<LemmaApi['getAtlas']> {
  const db=liveClient(),uid=await owner(db)
  const [subjects,concepts,links,cpConcepts,cps,projects,prereqs,misconceptions,notes,cards,reviews,due]=await Promise.all([
    rows(db,'subjects',uid),rows(db,'concepts',uid),rows(db,'concept_links',uid),
    rows(db,'checkpoint_concepts',uid),rows(db,'checkpoints',uid),rows(db,'projects',uid),
    rows(db,'checkpoint_prereqs',uid),rows(db,'misconceptions',uid),rows(db,'notes',uid),
    rows(db,'cards',uid),rows(db,'reviews',uid),
    this.getReviewItems({decks:[],sessionId:null,conceptSlug:null,includeNew:true,newOnly:false})
  ])
  const cpById=new Map(cps.map(c=>[c.id,c]))
  const cached=new Map<string,CheckpointView>(),seen=new Set<string>()
  const getView=(c:Row):CheckpointView=>{
    if(cached.has(c.id))return cached.get(c.id)!
    if(seen.has(c.id)) throw new LemmaError('invalid','Checkpoint prerequisite cycle')
    seen.add(c.id)
    const pre=prereqs.filter(p=>p.checkpoint_id===c.id).map(p=>cpById.get(p.prereq_id)).filter(Boolean) as Row[]
    const v=checkpointRow(c,pre.map(getView))
    cached.set(c.id,v);seen.delete(c.id);return v
  }
  const conceptNodes=concepts.map(c=>{
    const linkedCps=cpConcepts.filter(x=>x.concept_id===c.id).map(x=>cpById.get(x.checkpoint_id)).filter(Boolean) as Row[]
    const relevantNotes=notes.filter(n=>n.concept_id===c.id)
    const cardIds=new Set(cards.filter(card=>relevantNotes.some(n=>n.id===card.note_id)).map(card=>card.id))
    const again=reviews.filter(r=>cardIds.has(r.card_id)&&!r.undone_at&&r.rating===1)
      .map(r=>({reviewedAt:r.reviewed_at,rating:r.rating}))
    return {id:c.id,slug:c.slug,name:c.name,version:c.version,blurb:c.blurb,subjectId:c.subject_id,
      topic:c.topic??null,level:c.level??'planet',parentId:c.parent_id??null,isStar:!!c.is_star,
      status:conceptStatus(linkedCps.map(getView).map(v=>v.ui),
        misconceptions.some(m=>m.concept_id===c.id&&!m.resolved_at),again),
      pinX:c.pin_x,pinY:c.pin_y,
      checkpointRefs:linkedCps.map(cp=>({projectSlug:projects.find(p=>p.id===cp.project_id)?.slug??'',code:cp.code})),
      dueCards:due.filter(item=>relevantNotes.some(n=>n.id===item.noteId)).length}
  })
  return {subjects:subjects.map(subjectRow),concepts:conceptNodes,
    links:links.map(l=>({fromId:l.from_id,toId:l.to_id,kind:l.kind}))} as AtlasGraph
 }
 /** Fetch the current server version rather than writing against an assumed one. */
 async getConceptVersion(id:string):Promise<number>{
  const db=liveClient(),uid=await owner(db);
  if(!/^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i.test(id))
   throw new LemmaError('invalid','Concept ID must be a UUID');
  const row=checked(await db.from('concepts').select('version')
   .eq('user_id',uid).eq('id',id).single()) as {version:number};
  if(!Number.isSafeInteger(row.version)||row.version<1)
   throw new LemmaError('server','Concept version missing');
  return row.version;
 }
 /** User-level retries of an uncertain Atlas mutation replay the exact request.
  * Keep pending state per authenticated owner and concept; changed intents on
  * the same concept cannot race an outcome that may already have committed. */
 private async auditedAtlasEdit(
  operation:Exclude<import('./atlas-command').AtlasOperation,'preview_merge'>,
  id:string|null,patch:Record<string,unknown>,expectedVersion?:number
 ):Promise<import('../api').AtlasMutationResult>{
  const db=liveClient(),uid=await owner(db);
  const candidate=buildAtlasEnvelope(operation,id,patch,expectedVersion);
  // A new concept has no target ID yet. Reserve one create slot per owner,
  // independent of its form payload, or changed create intents bypass the guard.
  const key=uid+':'+(candidate.target.id??'new');
  const fingerprint=JSON.stringify([candidate.operation,candidate.target,
   candidate.patch,candidate.expectedVersion??null]);
  const previous=this.pendingAtlasEdits.get(key);
  if(previous&&previous.fingerprint!==fingerprint)
   throw new LemmaError('conflict',
    'Previous Atlas edit outcome is uncertain. Retry that exact edit first.');
  const envelope=previous?.envelope??candidate;
  // Store before dispatch; even simultaneous clicks must use one operationId.
  if(!previous)this.pendingAtlasEdits.set(key,{fingerprint,envelope});
  try{
   const result=await runAtlasMutation(db,envelope);
   this.pendingAtlasEdits.delete(key);
   return result;
  }catch(error){
   // Offline, gateway and unknown server failures could follow a committed
   // write. Only authoritative validation, ownership or version errors clear it.
   if(error instanceof LemmaError&&
    ['invalid','not_found','conflict','auth'].includes(error.code))
    this.pendingAtlasEdits.delete(key);
   throw error;
  }
 }
 async createConcept(...args:Parameters<LemmaApi['createConcept']>):ReturnType<LemmaApi['createConcept']>{
  const input=args[0];
  if(!input||!input.name?.trim()||!input.subjectId)
   throw new LemmaError('invalid','Name and subject required');
  const patch:Record<string,unknown>={subject_id:input.subjectId,name:input.name};
  if(input.blurb!==undefined)patch.blurb=input.blurb;
  if(input.parentId!==undefined)patch.parent_id=input.parentId;
  if(input.slug!==undefined)patch.slug=input.slug;
  return this.auditedAtlasEdit('create',null,patch,0);
 }
 async updateConcept(...args:Parameters<LemmaApi['updateConcept']>):ReturnType<LemmaApi['updateConcept']>{
  return this.auditedAtlasEdit('update',args[0],{...args[2]},args[1]);
 }
 async reparentConcept(...args:Parameters<LemmaApi['reparentConcept']>):ReturnType<LemmaApi['reparentConcept']>{
  return this.auditedAtlasEdit('reparent',args[0],{parent_id:args[2]},args[1]);
 }
 async linkConcept(...args:Parameters<LemmaApi['linkConcept']>):ReturnType<LemmaApi['linkConcept']>{
  return this.auditedAtlasEdit('link',args[0],{other_id:args[2],kind:args[3]},args[1]);
 }
 async unlinkConcept(...args:Parameters<LemmaApi['unlinkConcept']>):ReturnType<LemmaApi['unlinkConcept']>{
  return this.auditedAtlasEdit('unlink',args[0],{other_id:args[2],kind:args[3]},args[1]);
 }
 async previewConceptMerge(...args:Parameters<LemmaApi['previewConceptMerge']>):ReturnType<LemmaApi['previewConceptMerge']>{
  return runAtlasPreview(liveClient(),buildAtlasEnvelope('preview_merge',args[0],
   {keep_id:args[1]}));
 }
 async mergeConcept(...args:Parameters<LemmaApi['mergeConcept']>):ReturnType<LemmaApi['mergeConcept']>{
  return this.auditedAtlasEdit('merge',args[0],{keep_id:args[2],keep_version:args[3]},args[1]);
 }
 async pinConcept(...args: Parameters<LemmaApi['pinConcept']>): ReturnType<LemmaApi['pinConcept']> {
  const [id,x,y]=args,db=liveClient(),uid=await owner(db)
  if((x===null)!==(y===null)||(x!==null&&!Number.isFinite(x))||(y!==null&&!Number.isFinite(y)))
    throw new LemmaError('invalid','Invalid Atlas coordinates')
  checked(await db.from('concepts').update({pin_x:x,pin_y:y}).eq('id',id).eq('user_id',uid).select('id').single())
 }
 async getRunReviewGrades(ids: readonly number[]): ReturnType<LemmaApi['getRunReviewGrades']> {
  const unique=[...new Set(ids)]
  if (!unique.length) return []
  const db=liveClient(),uid=await owner(db)
  const grades: Awaited<ReturnType<LemmaApi['getRunReviewGrades']>>=[]
  for (let i=0;i<unique.length;i+=50) {
   const result=checked(await db.from('reviews').select('rating,duration_ms')
    .eq('user_id',uid).in('id',unique.slice(i,i+50)).is('undone_at',null)) as Row[]
   grades.push(...result.map(r=>({rating:r.rating,durationMs:r.duration_ms})))
  }
  return grades
 }
 async getMedianAnswerMs(start: string, end: string): Promise<number|null> {
  const db=liveClient(),uid=await owner(db)
  const durations=(head:boolean)=>db.from('reviews').select('duration_ms',head?{count:'exact',head:true}:undefined)
   .eq('user_id',uid).is('undone_at',null).gte('reviewed_at',start).lte('reviewed_at',end)
   .gt('duration_ms',0).lte('duration_ms',600_000)
  const {count,error}=await durations(true)
  if (error) fail(error)
  if (count===null) throw new LemmaError('server','Answer duration count unavailable')
  if (count===0) return null
  // Read only the one or two middle rows, never the whole window.
  const first=Math.floor((count-1)/2),last=Math.floor(count/2)
  const rows=checked(await durations(false).order('duration_ms').order('id').range(first,last)) as Row[]
  return median(rows.map(r=>r.duration_ms))
 }
 async getReviewCountInRange(start:string,end:string):Promise<number> {
  const db=liveClient(),uid=await owner(db)
  const result=await db.from('reviews').select('id',{count:'exact',head:true})
   .eq('user_id',uid).is('undone_at',null).gte('reviewed_at',start).lt('reviewed_at',end).lte('reviewed_at','now')
  if(result.error)return fail(result.error)
  if(result.count===null)throw new LemmaError('server','Review count unavailable')
  return result.count
 }
 async getReviewLog(...args: Parameters<LemmaApi['getReviewLog']>): ReturnType<LemmaApi['getReviewLog']> {
  const db=liveClient(),uid=await owner(db)
  return (await rows(db,'reviews',uid)).filter(r=>!r.undone_at)
    .map(r=>({cardId:r.card_id,reviewedAt:r.reviewed_at,rating:r.rating}))
 }
 async getInsightData(...args: Parameters<LemmaApi['getInsightData']>): ReturnType<LemmaApi['getInsightData']> {
  const [days]=args,db=liveClient()
  await owner(db)
  // ST-5: aggregate in PostgreSQL. Never transfer every review, session,
  // card and checkpoint event just to draw bounded Insights charts.
  const aggregate=checked(await db.rpc('insights',{p_days:days})) as import('../types').InsightAggregate
  return {aggregate,reviews:[],sessions:[],checkpointEvents:[],projects:[],misconceptions:[]}
 }
 async exportAll(...args: Parameters<LemmaApi['exportAll']>): ReturnType<LemmaApi['exportAll']> {
  const [options]=args
  const db=liveClient(),generation=authGeneration(),uid=await owner(db)
  const checkAccount=()=>{
   const currentOwner=authOwner()
   if(authGeneration()!==generation||authSignedOut()||(currentOwner!==null&&currentOwner!==uid))
    throw new LemmaError('auth','The export account changed')
  }
  checkAccount()
  // Only the owner-scoped SECURITY DEFINER function reads the private registry.
  // The browser never selects undo metadata or other users' domain tables.
  const snapshot=checked(await db.rpc('begin_owner_export')) as string
  let result:Blob
  try{
  const load=async(table:string|null)=>{
   const accumulated:unknown[]=[]
   const seen=new Set<string>()
   let cursor:string|null=null
   for(let pageNo=0;pageNo<10000;pageNo++){
    checkAccount()
    const payload=checked(await db.rpc('owner_export_page',{
     p_snapshot:snapshot,p_table:table,p_offset:cursor===null?0:Number(cursor),p_limit:100
    })) as unknown
    checkAccount()
    if(!payload||typeof payload!=='object'||Array.isArray(payload))
     throw new LemmaError('server','Malformed owner export response')
    const page=payload as Record<string,unknown>
    if(!Array.isArray(page.rows)||page.rows.length>100||
       (page.nextCursor!==null&&typeof page.nextCursor!=='string'))
     throw new LemmaError('server','Malformed owner export page')
    accumulated.push(...page.rows)
    if(page.nextCursor===null)return accumulated
    if(!page.nextCursor||seen.has(page.nextCursor))
     throw new LemmaError('server','Export cursor did not advance')
    seen.add(page.nextCursor);cursor=page.nextCursor
   }
   throw new LemmaError('server','Export exceeds the safe paging bound')
  }
  const registry=await load(null)
  if(!registry.length)throw new LemmaError('server','Export registry is empty; no backup created')
  const tables:Record<string,Row[]>={},seen=new Set<string>()
  const manifest:{table:string;count:number}[]=[]
  for(const item of registry){
   if(!item||typeof item!=='object'||Array.isArray(item))
    throw new LemmaError('server','Export registry returned malformed data')
   const table=(item as Record<string,unknown>).table_name
   if(typeof table!=='string'||!/^[a-z_][a-z0-9_]*$/.test(table)||seen.has(table))
    throw new LemmaError('server','Export registry contains an invalid or duplicate table')
   seen.add(table)
   tables[table]=(await load(table)).map(raw=>{
    if(!raw||typeof raw!=='object'||Array.isArray(raw))
     throw new LemmaError('server','Export returned malformed rows')
    const {connector_secret:_secret,...safe}=raw as Row
    void _secret
    if(safe.user_id!==uid)
     throw new LemmaError('server','Export contained a foreign owner record')
    return safe
   })
   manifest.push({table,count:tables[table].length})
  }
  checkAccount()
  const savedPads=authOwner()===uid?await (await import('../../features/pad/padDraftStore')).exportSavedPadDrafts(uid,checkAccount):[]
  const originals=await backupSourceOriginals(db,uid,tables.sources??[],checkAccount,options?.maxBytes);
  const tutorImages=[];
  for(const attachment of tables.tutor_turn_attachments??[]){
   checkAccount();
   const downloaded=await db.storage.from('tutor-ink').download(uid+'/'+String(attachment.id));
   const file=checked(downloaded);
   if(file.size!==Number(attachment.byte_size))throw new LemmaError('server','Tutor image backup is incomplete');
   const {imageData}=await import('../tutor/ink-storage');
   tutorImages.push({id:attachment.id,data:await imageData(file)});
  }
  checkAccount()
  const metadata=JSON.stringify({
   format:'lemma-backup-v2',schemaVersion:2,exportedAt:new Date().toISOString(),
   manifest:{registry:'lemma_undo_tables',tables:manifest,
    originals:{complete:true,count:originals.count,bytes:originals.bytes}},tables,
   ...(tutorImages.length?{tutorImages}:{}),
   ...(savedPads.length?{devicePad:{version:1,checkpoints:savedPads}}:{})
  },null,2)
  // Keep PDF data in Blob parts so large backups do not become one JavaScript string.
  result=new Blob(originals.count
   ?[metadata.slice(0,-2),',\n  "sourceOriginals": ',originals.json,'\n}']
   :[metadata],{type:'application/json'})
  if(options&&result.size>options.maxBytes)throw new BackupTooLargeError();
  }finally{try{await db.rpc('end_owner_export',{p_snapshot:snapshot})}catch{/* snapshot expires; cleanup retries later */}}
  checkAccount()
  return result
 }
}
