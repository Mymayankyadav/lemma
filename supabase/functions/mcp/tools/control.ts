import {resolveQuickCapture} from './quick-captures.ts';
import {reviewableProjects} from '../v3.ts';
import {reuseSubject} from '../v3.ts';
import {planningFields} from '../planning.ts';
import {Context,scoped,all,paged,insert,update,rpc} from '../db.ts';
import {project,checkpoint,session,source} from '../resolve.ts';
import {settings} from '../packet.ts';
import {ownerEditableSettingsFields,settingsEditCommand} from './settings-edit.ts';
import {projectEditFields,isLearningEditTable,learningEditCommand,validateProjectEditPatch} from './learning-edit.ts';
import {assertValidAtlasParent,assertNoPrerequisiteCycle} from './learning-graph.ts';
import {availableSlug,slug,cut} from '../text.ts';
import {flagOn,lintNotices} from '../adaptive.ts';
import {cardMovePatch} from './card-move.ts';
import {confirmedSourceUpload,pageCount} from './source-upload.ts';
import {DAY,studyClock} from '../../_shared/calendar.ts';
import FSRS from '../../_shared/fsrs.js';
const allowed:Record<string,string[]|string>={
 projects:projectEditFields.join(' '),checkpoints:'stage code title objective criterion steps pages book prereqs ideas status current_step recheck_prompt recheck_due due_on needs_revisit after kind tier estimate_minutes pinned plan_state deferred_reason step_meta',
 sessions:'goal style checkpoint state goal_met summary resume_question resume_note resume_step minutes',notes:'front back type kind tags checkpoint idea page status due project',card_comments:'body status',
 concepts:'topic name blurb subject subject_id slug prereqs related level parent parent_id star is_star pin_x pin_y kind family_id',subjects:'name glyph hue position',styles:'name instructions icon position',sources:'title short kind position uploaded',settings:ownerEditableSettingsFields.join(' ')
};
const enqueue=(c:Context,table:string,where:any,values:any)=>c.batch!.push({op:'update',table,where,values});
async function find(c:Context,table:string,key:string,value:any){const {data,error}=await scoped(c,table).eq(key,value).maybeSingle();if(error)throw Error(error.message);if(!data)throw Error('No '+table+' '+value);return data;}
// A 1,000-row snapshot can hide a cycle. Read all owner edges, or refuse an oversized graph.
async function ownerGraphRows(c:Context,table:string,select:string):Promise<any[]>{
 const rows:any[]=[];
 for(let offset=0;;offset+=500){
  const {data,error}=await scoped(c,table,select).order(table==='concept_links'?'from_id':'id')
   .range(offset,offset+499);
  if(error)throw Error(error.message);
  const page=data||[];rows.push(...page);
  if(rows.length>20000)throw Error('Atlas graph is too large to validate safely');
  if(page.length<500)return rows;
 }
}
export async function target(c:Context,a:any):Promise<{table:string;row:any;p?:any}>{
 const t=a.target;
 if(t==='settings')return {table:'settings',row:await settings(c)};
 if(/^N\d+$/i.test(t))return {table:'notes',row:await find(c,'notes','no',Number(t.slice(1)))};
 if(/^#\d+$/.test(t))return {table:'card_comments',row:await find(c,'card_comments','no',Number(t.slice(1)))};
 if(/^P\d+$/i.test(t))return {table:'proposals',row:await find(c,'proposals','no',Number(t.slice(1)))};
 const named=t.match(/^(idea|subject|style|book):(.+)$/);
 if(named){const [,kind,name]=named;if(kind==='book'){const p=await project(c,a.project);return {table:'sources',row:await source(c,p,name),p};}
 const table=({idea:'concepts',subject:'subjects',style:'styles'} as Record<string,string>)[kind]!,key=kind==='style'?'key':'name';return {table,row:await find(c,table,key,name)};}
 if(/^CP/i.test(t)){const p=await project(c,a.project);return {table:'checkpoints',row:await checkpoint(c,p,t),p};}
 if(/^S\d+$/i.test(t)){const p=await project(c,a.project);return {table:'sessions',row:await session(c,p,t),p};}
 return {table:'projects',row:await project(c,t)};
}
function pk(table:string,row:any){return table==='settings'?{user_id:row.user_id}:table==='styles'?{user_id:row.user_id,key:row.key}:{id:row.id};}
async function idea(c:Context,name:string,subject_id:string){
 const matches=(x:any)=>x.user_id===c.userId&&x.subject_id===subject_id&&x.name.toLowerCase()===name.toLowerCase();
 // Queued inserts have UUIDs already, but are not visible to database reads yet.
 const pending=c.batch?.find(x=>x.op==='insert'&&x.table==='concepts'&&matches(x.values));
 if(pending)return pending.values;
 const concepts=await paged(c,'concepts','id,user_id,subject_id,name,slug',q=>q.eq('subject_id',subject_id));
 const existing=concepts.find(matches);
 if(existing)return existing;
 const used=new Set<string>(concepts.map(x=>x.slug));
 for(const op of c.batch??[]){
  if(op.op==='insert'&&op.table==='concepts'&&op.values.subject_id===subject_id)used.add(op.values.slug);
 }
 // Keep names with no ASCII letters or digits distinguishable in generated identifiers.
 const base=slug(name)||slug('idea-'+Array.from(name,ch=>ch.codePointAt(0)!.toString(16)).join('-'));
 return insert(c,'concepts',{subject_id,slug:availableSlug(base,used),name});
}
async function ideaLinks(c:Context,row:any,fields:any,replace:boolean){
 const kinds={prereqs:'prereq',related:'related'} as const;
 const allLinks=await ownerGraphRows(c,'concept_links','from_id,to_id,kind');
 const existing=allLinks.filter(x=>x.to_id===row.id);
 const replacing=new Set(Object.entries(kinds).filter(([field])=>replace&&field in fields).map(([,kind])=>kind));
 const graph=allLinks.filter(x=>!(replace&&x.to_id===row.id&&replacing.has(x.kind)));
 const linked=new Map<string,string>();
 for(const x of existing){
  if(replacing.has(x.kind))c.batch!.push({op:'delete',table:'concept_links',where:{from_id:x.from_id,to_id:x.to_id}});
  else linked.set(x.from_id,x.kind);
 }
 for(const [field,kind] of Object.entries(kinds))for(const name of fields[field]||[]){
  const other=await idea(c,name,row.subject_id);
  if(other.id===row.id)throw Error('An idea cannot link to itself');
  const previous=linked.get(other.id);
  if(previous&&previous!==kind)throw Error('Idea "'+name+'" cannot be both prerequisite and related; clear the previous relationship explicitly');
  if(previous)continue;
  if(kind==='prereq'){
   assertNoPrerequisiteCycle(row.id,other.id,graph);
   graph.push({from_id:other.id,to_id:row.id,kind});
  }
  linked.set(other.id,kind);
  c.batch!.push({op:'insert',table:'concept_links',values:{from_id:other.id,to_id:row.id,kind}});
 }
}
export async function setPrompt(c:Context,a:any){const global=a.scope==='all',r=global?await settings(c):await project(c,a.scope),key=global?'master_prompt':'prompt';
 const value=a.mode==='clear'?null:a.mode==='replace'?a.text:[r[key],a.text].filter(Boolean).join('\n');
 if((value?.length||0)>(global?2000:1000))throw Error('Prompt exceeds '+(global?2000:1000)+' characters');
 c.notices=[...(c.notices??[]),...lintNotices([[global?'master_prompt':'prompt',value]])];
 c.batch!.push({op:'update',table:global?'settings':'projects',where:global?{user_id:c.userId}:{id:r.id},expected:{[key]:r[key]??null},values:{[key]:value}});return 'saved for '+(global?'all chats':r.slug)+' ('+(value?.length||0)+' chars)';}
export async function history(c:Context,a:any){const fetched=await scoped(c,'v_history').order('no',{ascending:false}).limit(1000);if(fetched.error)throw Error(fetched.error.message);let acts:any[]=(fetched.data||[]).filter((x:any)=>x.tool!=='heartbeat');if(a.project){
  const p=await project(c,a.project),actionNos=acts.map(x=>x.no),ids=new Set<number>();
  // Filter in PostgREST *before* pagination: scanning every owner's change
  // (and transferring old/new row JSON) can exhaust an Edge request budget.
  // A project action can change its own row (id) or a child (project_id).
  const projectFilter=['old','new'].flatMap(side=>[
   side+'_project_id.eq.'+p.id,side+'_id.eq.'+p.id
  ]).join(',');
  if(actionNos.length){
   const pageSize=500;
   for(let offset=0;;offset+=pageSize){
    const {data,error}=await c.db.from('v_action_changes_owner').select('action_no')
     .eq('user_id',c.userId).in('action_no',actionNos).or(projectFilter)
     .order('id',{ascending:true}).range(offset,offset+pageSize-1);
    if(error)throw Error(error.message);
    const page=data||[];
    for(const x of page)ids.add(Number(x.action_no));
    if(page.length<pageSize)break;
   }
  }
  acts=acts.filter(x=>ids.has(Number(x.no)));
 }
 const ordered=acts.sort((a,b)=>b.no-a.no).slice(0,a.limit||10),lines:string[]=[];
 for(let i=0;i<ordered.length;i++){const x=ordered[i];if(x.source==='app'&&['record_review','grade'].includes(x.tool)&&!x.undone_by){let end=i;while(end+1<ordered.length&&ordered[end+1].source==='app'&&['record_review','grade'].includes(ordered[end+1].tool)&&!ordered[end+1].undone_by&&ordered[end+1].created_at.slice(0,10)===x.created_at.slice(0,10))end++;if(end>i){lines.push('A'+ordered[end].no+'–A'+x.no+' app '+(end-i+1)+' reviews');i=end;continue;}}
 lines.push('A'+x.no+' '+x.created_at.slice(0,16).replace('T',' ')+' '+x.source+' '+(x.tool||'app')+': '+x.summary+(x.undone_by?' (undone by A'+x.undone_by+')':''));}
 return lines.join('\n')||'No changes.';}
export async function undo(c:Context,a:any){
 if(a.redo){
  // N160: redo is the undo of the undo. A<action> must already be undone.
  const {data,error}=await scoped(c,'actions','no,undone_by').eq('no',a.action).maybeSingle();
  if(error)throw Error(error.message);
  if(!data)throw Error('A'+a.action+' is not yours');
  if(!data.undone_by)throw Error('A'+a.action+' has not been undone, so there is nothing to redo');
  await rpc(c,'undo_action',{p_no:data.undone_by,p_force:!!a.force});
  return 'redid A'+a.action;
 }
 await rpc(c,'undo_action',{p_no:a.action,p_force:!!a.force});return 'undid A'+a.action;}
export async function edit(c:Context,a:any){if(typeof a.target==='string'&&a.target.startsWith('capture:'))return resolveQuickCapture(c,a);const {table,row,p:given}=await target(c,a);if(!row)throw Error('Target not found');
 if(table==='settings'){
  c.batch!.push(settingsEditCommand(row,a.set,c.userId,a.expectedVersion));
  return 'edited settings: '+Object.keys(a.set).join(', ');
 }
 if(a.expectedVersion!==undefined&&!isLearningEditTable(table))
  throw Error('expectedVersion currently supported only for settings and learning records');
 const valid=String(allowed[table]||'').split(' '),patch={...a.set};
 for(const k of Object.keys(patch))if(!valid.includes(k))throw Error('Valid fields: '+valid.join(', '));
 if(!Object.keys(patch).length)throw Error('Provide fields to change');
 if(table==='checkpoints'||table==='projects'){
  const v2=flagOn(await settings(c),'recheck_v2');
  if(table==='checkpoints'){
   if(v2&&['recheck_due','needs_revisit','recheck_prompt'].some(k=>k in patch))throw Error('recheck_due, needs_revisit and recheck_prompt are retired: rechecks come only from evidence');
   if(v2&&patch.status==='demonstrated')patch.self_reported=true;           // a hand-set completion is not evidence
   // 'prune' marks a scheduler proposal the learner approved: restore can bring it back, unlike a hand-made deferral.
   if(patch.deferred_reason==='prune')patch.deferred_reason='prune:approved';
   if(patch.plan_state==='deferred'&&!('deferred_at' in patch)){patch.deferred_at=new Date().toISOString();if(!patch.deferred_reason)patch.deferred_reason='learner';}
   if(patch.plan_state==='active')Object.assign(patch,{deferred_at:null,deferred_reason:null});
   for(const [k,vals] of [['kind',['learn','cards','milestone']],['tier',['core','standard','venture']],['plan_state',['active','deferred','skipped']]] as [string,string[]][])
    if(k in patch&&!vals.includes(String(patch[k])))throw Error('Checkpoint '+k+' must be '+vals.join(', '));
   if('estimate_minutes' in patch&&patch.estimate_minutes!==null&&(!Number.isSafeInteger(patch.estimate_minutes)||patch.estimate_minutes<1||patch.estimate_minutes>2400))throw Error('Checkpoint estimate_minutes must be 1..2400');
   if('pinned' in patch&&typeof patch.pinned!=='boolean')throw Error('Checkpoint pinned must be boolean');
  }else c.notices=[...(c.notices??[]),...lintNotices([['prompt',patch.prompt],['goal',patch.goal],['target_label',patch.target_label]])];
 }
 planningFields(patch);
 if((table==='subjects'||table==='styles')&&'position' in patch&&
  (typeof patch.position!=='number'||!Number.isFinite(patch.position)))
  throw Error('Position must be finite');
 // N88: source order is an owner-chosen non-negative integer (int4).
 if(table==='sources'&&'position' in patch&&
  (typeof patch.position!=='number'||!Number.isSafeInteger(patch.position)||
   patch.position<0||patch.position>2147483647))
  throw Error('Source position must be a non-negative whole number');
 if(table==='projects'){
  validateProjectEditPatch(patch);
  if(patch.subject_id!==undefined){
   if(typeof patch.subject_id!=='string')throw Error('Subject ID must be text');
   await find(c,'subjects','id',patch.subject_id);
  }
 }
 let p=given||(row.project_id?await find(c,'projects','id',row.project_id):null);
 // N160: a card moves to another Path (deck). Links into the old Path are cleared.
 if(table==='notes'&&patch.project!==undefined){
  const dest=await project(c,String(patch.project));
  Object.assign(patch,cardMovePatch(row,p,dest,{checkpoint_id:patch.checkpoint,source_id:patch.book,concept_id:patch.idea}));
  delete patch.project;
  p=dest;
 }
 // N160: the original PDF of a source, checked in storage before the row says so.
 if(table==='sources'&&patch.uploaded!==undefined){
  if(patch.uploaded!==true)throw Error('uploaded can only be set to true');
  const stored=await confirmedSourceUpload(c,row);
  patch.storage_path=stored.storage_path;patch.bytes=stored.bytes;patch.filename=patch.filename??row.filename??'';
  patch.status=(await pageCount(c,row.id))>0?'ready':'extracting';
  delete patch.uploaded;
 }
 if(table==='notes'&&patch.status!==undefined&&!['active','suspended'].includes(patch.status))throw Error('Card status must be active or suspended');
 if(patch.subject!==undefined){
  if(patch.subject===null){if(table!=='projects')throw Error('Only project subjects can be unset');patch.subject_id=null;}
  else {const owned=await all(c,'subjects','id,name');const sub=reuseSubject(owned,String(patch.subject));
   const target=sub||await insert(c,'subjects',{name:patch.subject,glyph:String(patch.subject).slice(0,1),hue:'amber'});
   patch.subject_id=target.id;}
  delete patch.subject;
 }
 if(patch.checkpoint!==undefined){patch.checkpoint_id=patch.checkpoint===null?null:(await checkpoint(c,p,patch.checkpoint)).id;delete patch.checkpoint;}
 if(patch.book!==undefined){patch.source_id=patch.book===null?null:(await source(c,p,patch.book)).id;delete patch.book;}
 if(patch.idea!==undefined){patch.concept_id=patch.idea===null?null:(await idea(c,patch.idea,p.subject_id)).id;delete patch.idea;}
 if(patch.page!==undefined){patch.page_label=patch.page;delete patch.page;}
 if(table==='notes'&&['front','back','type'].some(k=>k in patch)){
  const payload:any={note_no:row.no};for(const k of ['front','back','type'])if(k in patch){payload[k]=patch[k];delete patch[k];}
  const proposal=await insert(c,'proposals',{project_id:row.project_id,kind:'card_edit',origin:'other',payload,base_target_versions:{notes:{[row.id]:row.version}}});await rpc(c,'approve_proposal',{p_id:proposal.id});
 }
 if(patch.due!==undefined){const due=patch.due==='now'?new Date().toISOString():new Date(patch.due).toISOString();for(const x of (await all(c,'cards')).filter(x=>x.note_id===row.id))enqueue(c,'cards',{id:x.id},{due});delete patch.due;}
 if(patch.after!==undefined){const cps=(await all(c,'checkpoints')).filter(x=>x.project_id===p.id&&x.id!==row.id).sort((a,b)=>a.position-b.position);const i=patch.after===null?-1:cps.findIndex(x=>x.code===patch.after);if(patch.after!==null&&i<0)throw Error('Unknown insertion point');patch.position=i<0?(cps[0]?.position||10)-10:(cps[i].position+(cps[i+1]?.position||cps[i].position+20))/2;delete patch.after;}
 for(const [field,join,left,right] of [['prereqs','checkpoint_prereqs','checkpoint_id','prereq_id'],['ideas','checkpoint_concepts','checkpoint_id','concept_id']] as const){if(table==='checkpoints'&&field in patch){for(const x of (await all(c,join)).filter(x=>x[left]===row.id))c.batch!.push({op:'delete',table:join,where:{[left]:x[left],[right]:x[right]}});const linked=new Set<string>();for(const name of patch[field]){const r=field==='prereqs'?await checkpoint(c,p,name):await idea(c,name,p.subject_id);if(linked.has(r.id))continue;linked.add(r.id);const vals:any={[left]:row.id,[right]:r.id};c.batch!.push({op:'insert',table:join,values:vals});}delete patch[field];}}
 if(table==='concepts'){
  if(patch.parent!==undefined&&patch.parent_id!==undefined)
   throw Error('Choose parent or parent_id, not both');
  if(('pin_x' in patch)!==('pin_y' in patch)||
   ('pin_x' in patch&&!( (patch.pin_x===null&&patch.pin_y===null)||
    (typeof patch.pin_x==='number'&&Number.isFinite(patch.pin_x)&&
     typeof patch.pin_y==='number'&&Number.isFinite(patch.pin_y)))))
   throw Error('Atlas pin coordinates must be two finite numbers or two nulls');
  if(patch.is_star!==undefined&&typeof patch.is_star!=='boolean')
   throw Error('is_star must be boolean');
  if(patch.parent!==undefined){
   if(patch.parent===null)patch.parent_id=null;
   else {const own=(await ownerGraphRows(c,'concepts','id,user_id,subject_id,parent_id,name'))
    .filter(x=>x.subject_id===(patch.subject_id??row.subject_id)&&x.id!==row.id);
    const parent=own.find(x=>x.name.toLowerCase()===String(patch.parent).toLowerCase());
    if(!parent)throw Error('Atlas parent must be an idea in the same subject');patch.parent_id=parent.id;}
   delete patch.parent;
  }
  if(patch.star!==undefined){if(typeof patch.star!=='boolean')throw Error('star must be boolean');patch.is_star=patch.star;delete patch.star;}
  if(patch.parent_id!==undefined||patch.subject_id!==undefined){
   const nodes=await ownerGraphRows(c,'concepts','id,user_id,subject_id,parent_id');
   assertValidAtlasParent(row,patch.parent_id===undefined?row.parent_id:patch.parent_id,
    patch.subject_id===undefined?row.subject_id:patch.subject_id,nodes);
  }
  await ideaLinks(c,row,patch,true);delete patch.prereqs;delete patch.related;
 }
 if(Object.keys(patch).length){
  if(isLearningEditTable(table))
   c.batch!.push(learningEditCommand(table,row,patch,c.userId,a.expectedVersion));
  else enqueue(c,table,pk(table,row),patch);
 }
 return 'edited '+a.target+': '+Object.keys(a.set).join(', ');
}
export async function add(c:Context,a:any){const f={...a.fields};planningFields(f);const valid=String(allowed[({checkpoint:'checkpoints',card:'notes',subject:'subjects',idea:'concepts',style:'styles',comment:'card_comments',book:'sources'} as Record<string,string>)[a.kind]]||'').split(' ').concat(['card','key']);for(const k of Object.keys(f))if(!valid.includes(k))throw Error('Valid fields: '+valid.join(', '));const p=['checkpoint','card','book'].includes(a.kind)?await project(c,a.project):null;
 if(a.kind==='card'){
  const cp=f.checkpoint?await checkpoint(c,p,f.checkpoint):null,concept=f.idea?await idea(c,f.idea,p.subject_id):null;
  const n=await insert(c,'notes',{project_id:p.id,front:f.front,back:f.back||'',type:f.type||'basic',kind:f.kind||'other',tags:f.tags||[],status:f.status||'active',checkpoint_id:cp?.id||null,concept_id:concept?.id||null,page_label:f.page||null,origin:'other'});
  await rpc(c,'reconcile_cards',{p_note:n.id});if(f.due!==undefined)enqueue(c,'cards',{note_id:n.id},{due:f.due==='now'?new Date().toISOString():new Date(f.due).toISOString()});return 'added card';
 }
 if(a.kind==='checkpoint'){
  const cps=await all(c,'checkpoints');if(!f.code){if(f.after){const base=f.after.match(/^CP[0-9]+/)?.[0];if(!base)throw Error('Invalid insertion point');for(let k=97;k<=122;k++){const code=base+String.fromCharCode(k);if(!cps.some(x=>x.project_id===p.id&&x.code===code)){f.code=code;break;}}}else f.code='CP'+(1+Math.max(0,...cps.filter(x=>x.project_id===p.id).map(x=>Number(x.code.match(/^CP([0-9]+)/)?.[1]||0))));}
  if(!f.code)throw Error('No free checkpoint code');const prop=await insert(c,'proposals',{project_id:p.id,kind:'plan_change',origin:'other',payload:{ops:[{...f,op:'add',concepts:f.ideas,source:f.book}]}});await rpc(c,'approve_proposal',{p_id:prop.id});
  const extra:any={};if(flagOn(await settings(c),'recheck_v2')&&('recheck_due' in f||'needs_revisit' in f))throw Error('recheck_due and needs_revisit are retired: rechecks come only from evidence');for(const k of ['status','current_step','recheck_due','needs_revisit'])if(k in f)extra[k]=f[k];if(Object.keys(extra).length)enqueue(c,'checkpoints',{project_id:p.id,code:f.code},extra);return 'added '+f.code;
 }
 if(a.kind==='subject'){for(const k of Object.keys(f))if(!['name','glyph','hue','position'].includes(k))throw Error('Valid fields: name, glyph, hue, position');if(f.position!==undefined&&(typeof f.position!=='number'||!Number.isFinite(f.position)))throw Error('Position must be finite');await insert(c,'subjects',{glyph:f.name?.slice(0,1)||'M',hue:'amber',...f});}
 else if(a.kind==='idea'){const sub=await find(c,'subjects','name',f.subject);const row=await idea(c,f.name,sub.id);const patch:any={};for(const k of ['topic','blurb','level'])if(f[k]!==undefined)patch[k]=f[k];if(f.star!==undefined)patch.is_star=!!f.star;
 if(f.parent){const parent=(await all(c,'concepts')).find(x=>x.subject_id===sub.id&&x.name.toLowerCase()===String(f.parent).toLowerCase());if(!parent)throw Error('Atlas parent must exist in this subject');patch.parent_id=parent.id;}
 if(Object.keys(patch).length)enqueue(c,'concepts',{id:row.id},patch);await ideaLinks(c,row,f,false);}
 else if(a.kind==='style'){if(f.position!==undefined&&(typeof f.position!=='number'||!Number.isFinite(f.position)))throw Error('Position must be finite');const key=f.key||slug(f.name).replace(/-/g,'_').slice(0,20);if(!/^[a-z_]{2,20}$/.test(key))throw Error('Style key must contain lowercase letters or underscores');c.batch!.push({op:'insert',table:'styles',values:{user_id:c.userId,key,name:f.name,instructions:f.instructions,icon:f.icon??'sparkles',...(f.position===undefined?{}:{position:f.position})}});}
 else if(a.kind==='comment'){const n=await find(c,'notes','no',Number(String(f.card).replace(/^N/i,'')));await insert(c,'card_comments',{note_id:n.id,body:f.body});}
 else if(a.kind==='book'){await insert(c,'sources',{project_id:p.id,title:f.title,...(f.short?{short:f.short}:{}),filename:'attached.pdf',status:'ready',has_text:false,page_count:0});}
 else throw Error('Unknown kind');return 'added '+a.kind;
}
export async function remove(c:Context,a:any){
 if(a.confirm&&(typeof a.previewToken!=='string'||!/^[0-9a-f]{64}$/.test(a.previewToken)))
  throw Error('Preview this deletion first, then confirm with its previewToken');
 const {table,row}=await target(c,a);
 if(table==='settings')throw Error('Settings cannot be deleted');
 if(a.confirm){
  c.batch!.push({op:'delete',table,where:pk(table,row),expectedScope:a.previewToken});
  return 'deleted '+a.target;
 }
 // Hashes and counts are calculated beside the data. No source/transcript text
 // crosses the Edge boundary, and the transaction rechecks the exact scope.
 const {data,error}=await c.db.rpc('n239_mcp_delete_scope',{
  p_user:c.userId,p_table:table,p_key:pk(table,row),p_lock:false
 });
 if(error)throw Error(error.message);
 if(!data?.token)throw Error('Deletion preview unavailable');
 const describe=(counts:Record<string,number>)=>Object.entries(counts).filter(([,n])=>n>0)
  .map(([table,count])=>`${count} ${table}`).join(', ');
 const deletions=describe(data.counts);
 const unlinked=describe(data.unlinked??{});
 const retained=unlinked?` Unlinks ${unlinked} and keeps those records.`:'';
 return `${a.target}: ${deletions}.${retained} Confirm before deleting. previewToken: ${data.token}`;
}
export async function review(c:Context,a:any){const p=a.project?await project(c,a.project):null,s=await settings(c),now=Date.now();
 const clock=studyClock(s.rollover_hour,s.time_zone),studyIndex=clock.dayIndex(now),dayEnd=clock.dayStart(studyIndex+1);
 const ps=reviewableProjects(await paged(c,'projects'),c.selftestProjectIds);
 const notes=(await paged(c,'notes','*',q=>q.eq('status','active'))).filter(x=>x.status==='active'&&ps.some(project=>project.id===x.project_id)&&(!p||x.project_id===p.id));const nm=new Map(notes.map(x=>[x.id,x]));
 const ownerCards=await paged(c,'cards');
 const cards=ownerCards.filter(x=>nm.has(x.note_id)&&(x.state!==0?Date.parse(x.due)<dayEnd:a.new!==false));
 // Treat the wall-clock cutoff as UTC and back up a day to cover every IANA
 // offset. Exact civil-day membership handles both gaps and folds.
 const lowerBound=new Date((studyIndex-1)*DAY+clock.rolloverHour*3_600_000).toISOString(),upperBound=new Date(now).toISOString();
 // The decimal cursor for a bigint review ID must survive JSON parsing exactly.
 const logs=(await paged(c,'reviews','id::text,reviewed_at,state_before,undone_at',q=>
  q.is('undone_at',null).gte('reviewed_at',lowerBound).lte('reviewed_at',upperBound)
 )).filter(x=>{
  const reviewed=Date.parse(x.reviewed_at);
  return !x.undone_at&&reviewed<=now&&clock.dayIndex(reviewed)===studyIndex;
 });
 const newLeft=Math.max(0,s.new_per_day-logs.filter(x=>x.state_before===0).length),left=Math.max(0,s.reviews_per_day-logs.length);
 const seenNotes=new Set<string>();const priority=(x:any)=>[1,3].includes(x.state)?0:x.state===2?1:2;
 const eligible=cards.sort((a,b)=>priority(a)-priority(b)||Date.parse(a.due)-Date.parse(b.due)||nm.get(a.note_id).no-nm.get(b.note_id).no||a.ord-b.ord).filter(x=>seenNotes.has(x.note_id)?false:(seenNotes.add(x.note_id),true));
 const learning=eligible.filter(x=>[1,3].includes(x.state)),due=eligible.filter(x=>x.state===2),fresh=eligible.filter(x=>x.state===0).slice(0,newLeft);const queue:any[]=[];let since=0,last='',ratio=Math.max(1,Math.ceil(due.length/(fresh.length+1)));
 const key=(x:any)=>{const n=nm.get(x.note_id);return n.project_id+':'+(n.checkpoint_id||'');};
 const take=(list:any[])=>{let i=s.mix_decks?list.findIndex(x=>key(x)!==last):0;if(i<0)i=0;const [x]=list.splice(i,1);if(x){last=key(x);queue.push(x);}return x;};
 while(queue.length<left&&(learning.length||due.length||fresh.length)){
  if(learning.some(x=>Date.parse(x.due)<=now)){const ready=learning.findIndex(x=>Date.parse(x.due)<=now);const [x]=learning.splice(ready,1);queue.push(x);last=key(x);continue;}if(!due.length&&!fresh.length){const i=learning.findIndex(x=>Date.parse(x.due)<=now+s.learn_ahead_minutes*60000);if(i<0)break;queue.push(learning.splice(i,1)[0]);continue;}let pickNew=!!fresh.length&&(!due.length||since>=ratio);
  if(s.mix_decks&&last){const pref=pickNew?fresh:due,alt=pickNew?due:fresh;if(!pref.some(x=>key(x)!==last)&&alt.some(x=>key(x)!==last))pickNew=!pickNew;}
  take(pickNew?fresh:due);since=pickNew?0:since+1;
 }
 return queue.length+' due.\n'+queue.slice(0,a.count||5).map(x=>{const n=nm.get(x.note_id);const reverse=n.type==='reverse'&&x.ord===2;return 'N'+n.no+'.'+x.ord+' v'+x.version+' Front: '+(reverse?n.back:n.front)+' / Back: '+(reverse?n.front:n.back);}).join('\n');}
export async function grade(c:Context,a:any){const s=await settings(c),out:string[]=[];const seen=new Set<string>();
 for(const ans of a.answers){
 const m=ans.card.match(/^N(\d+)\.(\d+)$/i);if(!m)throw Error('Use N7.1');
 const identity=Number(m[1])+'.'+Number(m[2]);if(seen.has(identity))throw Error('Duplicate card');seen.add(identity);
 const {data:n,error:noteError}=await scoped(c,'notes').eq('no',Number(m[1])).maybeSingle();
 if(noteError)throw Error(noteError.message);if(!n||n.status!=='active')throw Error('Card not found');
 const {data:p,error:projectError}=await scoped(c,'projects').eq('id',n.project_id).maybeSingle();
 if(projectError)throw Error(projectError.message);
 if(!p||!reviewableProjects([p],c.selftestProjectIds).length)throw Error('Card not found');
 const {data:card,error:cardError}=await scoped(c,'cards').eq('note_id',n.id).eq('ord',Number(m[2])).maybeSingle();
 if(cardError)throw Error(cardError.message);if(!card)throw Error('Card not found');
 const now=Date.now(),rating=['again','hard','good','easy'].indexOf(ans.rating)+1;const cfg={w:s.fsrs_weights||FSRS.DEFAULT_W,retention:s.desired_retention,maxIvl:s.max_interval_days,learn:FSRS.parseSteps(s.learn_steps),relearn:FSRS.parseSteps(s.relearn_steps),fuzz:s.fuzz,loadBalance:s.load_balance};
 const x=(FSRS.preview({st:card.state,due:Date.parse(card.due),s:card.stability,d:card.difficulty,last:card.last_review?Date.parse(card.last_review):0,step:card.step,reps:card.reps,lapses:card.lapses},now,cfg,{clock:studyClock(s.rollover_hour,s.time_zone)}) as any)[rating];
 const v=x.card,next={expected_version:card.version,state:v.st,due:new Date(v.due).toISOString(),stability:v.s,difficulty:v.d,last_review:new Date(v.last).toISOString(),step:v.step,reps:v.reps,lapses:v.lapses};
 await rpc(c,'record_review',{p_card:card.id,p_rating:rating,p_confidence:ans.confidence||null,p_duration_ms:0,p_next:next,expected:{reps:card.reps,due:card.due}});out.push(ans.card+' in '+FSRS.formatIvl(x.delay));}
 return 'graded '+out.length+': next '+out.join(', ');
}
