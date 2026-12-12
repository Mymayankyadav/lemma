import { planningFields } from '../planning.ts';
import { requireStageStructure, projectedPlanCheckpoints, requireIdeaHierarchy, requireLearningGoal, longCardAdvice } from '../stress-guards.ts';
import { reuseSubject } from '../v3.ts';
import { Context, scoped, insert, update, rpc, all, paged } from '../db.ts';
import { project, checkpoint, checkpoints, session, source } from '../resolve.ts';
import { day, ladder } from '../derive.ts';
import { settings } from '../packet.ts';
import { availableSlug, slug, cut, capped, normalizedFront, number } from '../text.ts';
import { flagOn, lintNotices, applyScheduler } from '../adaptive.ts';
import { fingerprint, pairFingerprint } from '../../_shared/adaptive/items.ts';
import {validateAttempt} from '../atlas.ts';
import {validateTemplate} from '../../_shared/adaptive/template.ts';

async function origin(c:Context,sess?:any):Promise<string>{
  return sess?.client||(await settings(c)).connector_last_client||'other';
}
async function addProposal(c:Context,p:any,kind:string,payload:any,reason?:string,sess?:any,versions?:Record<string,unknown>){
  return insert(c,'proposals',{project_id:p.id,session_id:sess?.id||null,kind,payload,reason:reason||null,origin:await origin(c,sess),...(versions?{base_target_versions:versions}:{})});
}
async function closeOpenSession(c:Context,session:any,values:Record<string,unknown>){
  const expected={state:'open',last_activity_at:session.last_activity_at};
  if(c.batch){
    c.batch.push({op:'update',table:'sessions',where:{id:session.id},expected,values});
    return;
  }
  const {data,error}=await c.db.from('sessions').update(values).eq('user_id',c.userId)
    .eq('id',session.id).eq('state',expected.state).eq('last_activity_at',expected.last_activity_at)
    .select('id').maybeSingle();
  if(error)throw Error(error.message);
  if(!data)throw Error('Session changed before it could be closed');
}
export async function startSession(c:Context,a:any):Promise<string>{
  const p=await project(c,a.project),cp=await checkpoint(c,p,a.checkpoint);
  if(!cp)throw new Error('No unlocked checkpoint. Approve a plan or finish its prerequisites first.');
  const now=Date.now();
  const {data,error}=await scoped(c,'sessions').eq('project_id',p.id).eq('state','open').order('last_activity_at',{ascending:false});
  if(error)throw new Error(error.message);
  const found=(data||[]).find((x:any)=>x.checkpoint_id===(cp?.id||null)&&now-new Date(x.last_activity_at).getTime()<3*3600000);
  if(found)return 'continuing S'+found.number;
  const v2=flagOn(await settings(c),'recheck_v2');
  for(const x of data||[])if(now-new Date(x.last_activity_at).getTime()>3*3600000)await closeOpenSession(c,x,{state:'ended',ended_at:new Date().toISOString(),summary:'Interrupted',goal_met:null,...(v2?{abandoned:true}:{})});
  // Optimistic compare-and-set avoids assigning the same project-local number twice.
  if(c.batch)c.batch.push({op:'update',table:'projects',where:{id:p.id},expected:{next_session_number:p.next_session_number},values:{next_session_number:p.next_session_number+1}});
  else await update(c,'projects',p.id,{next_session_number:p.next_session_number+1});
  const s=await insert(c,'sessions',{project_id:p.id,number:p.next_session_number,goal:a.goal,style:a.style||p.style,checkpoint_id:cp?.id||null,client:a.client});
  if(cp && cp.status==='not_started')await update(c,'checkpoints',cp.id,{status:'in_progress',current_step:1});
  try{const line=await applyScheduler(c);if(line)c.notices=[...(c.notices??[]),line]}catch{/* scheduling is advisory: starting the session must not fail */}
  return 'started S'+s.number+(cp?' on '+cp.code+' (step '+(cp.current_step||1)+'/'+cp.steps.length+')':'');
}
export async function saveProgress(c:Context,a:any):Promise<string>{
  const p=await project(c,a.project);
  const s=await session(c,p,a.session);
  const proposedAttempts=[...(a.attempt?[a.attempt]:[]),...(a.events??[]).filter((e:any)=>e.attempt).map((e:any)=>e.attempt)];
  for(const attempt of proposedAttempts){const errors=validateAttempt(attempt);if(errors.length)throw Error(errors.join('; '));}
  // Only a structured attempt needs the migration; `concepts` on an explanation is ignored until then so a save is never lost to it.
  if(proposedAttempts.length){if(!(await settings(c)).atlas_migrated_at)throw Error('Atlas v2 not migrated');}
  if(a.diagnostics?.length)c.notices=[...(c.notices??[]),...lintNotices(a.diagnostics.map((d:any)=>['diagnostic',d.evidence+' '+d.topic] as ['diagnostic',string]))];
  // DB-1 CONTRACT #220 provides an owner-, project-, session-, and checkpoint-scoped
  // Postgres transaction. Never split events and checkpoint updates across REST calls.
  const payload:Record<string,unknown>={};
  for(const key of ['step','events','misconception','resolved','next_question','diagnostics']){
    if(a[key]!==undefined)payload[key]=a[key];
  }
  if(a.attempt)payload.events=[...((payload.events as any[])??[]),{kind:'attempt',text:'Stage-structured attempt',attempt:a.attempt}];
  // N170: the posed item is fingerprinted here so the same question, asked again in any subject, is one item.
  if(Array.isArray(payload.events))payload.events=await Promise.all(payload.events.map(async event=>
    typeof event?.item==='string'&&event.item?{...event,fp:pairFingerprint(event.item),item_identity:await fingerprint(event.item)}:event));
  const result=await rpc(c,'save_progress',{
    p_user_id:c.userId,p_project_id:p.id,p_session_id:s.id,p_payload:payload,
    ...(a.operationId?{operation_id:a.operationId}:{})
  });
  return 'saved S'+s.number+': step '+(result?.step??s.resume_step??0)+', '+(result?.events??0)+' events';
}
export async function endSession(c:Context,a:any):Promise<string>{
  const p=await project(c,a.project),s=await session(c,p,a.session);
  if(s.state!=='open')throw new Error('Session already ended');
  const mins=Math.min(600,Math.max(0,Math.round((Date.now()-Date.parse(s.started_at))/60000)));
  await closeOpenSession(c,s,{state:'ended',summary:a.summary,goal_met:a.goal_met,ended_at:new Date().toISOString(),minutes:mins,last_activity_at:new Date().toISOString()});
  // recheck_v2: a recheck comes only from evidence, so the generic end-of-session prompt is ignored.
  if(a.recheck_prompt&&s.checkpoint_id&&!flagOn(await settings(c),'recheck_v2'))await update(c,'checkpoints',s.checkpoint_id,{recheck_prompt:a.recheck_prompt});
  c.notices=[...(c.notices??[]),...lintNotices([['summary',a.summary]])];
  try{const line=await applyScheduler(c);if(line)c.notices=[...(c.notices??[]),line]}catch{/* advisory */}
  const {data,error}=await scoped(c,'proposals','id').eq('project_id',p.id).eq('status','pending');
  if(error)throw new Error(error.message);
  return 'closed S'+s.number+' ('+mins+' min). '+(data?.length??0)+' proposals wait in Lemma.';
}
async function cardPageSource(c:Context,p:any,cp:any,requested?:string):Promise<string|undefined>{
  if(requested)return (await source(c,p,requested)).short;
  const books=scoped(c,'sources','short').eq('project_id',p.id);
  if(cp){
    const links=await scoped(c,'checkpoint_sources','source_id').eq('checkpoint_id',cp.id).limit(2);
    if(links.error)throw Error(links.error.message);
    if(links.data?.length>1)throw Error('Specify a source for a page cited from multiple checkpoint books');
    const id=links.data?.[0]?.source_id??cp.source_id;
    if(id){
      const {data,error}=await books.eq('id',id).maybeSingle();
      if(error)throw Error(error.message);
      if(!data)throw Error('Checkpoint source not found');
      return data.short;
    }
  }
  const {data,error}=await books.limit(2);
  if(error)throw Error(error.message);
  if(data?.length>1)throw Error('Specify a source for a page cited in a project with multiple books');
  return data?.[0]?.short;
}
export async function proposeCards(c:Context,a:any):Promise<string>{
  const p=await project(c,a.project),s=a.session?await session(c,p,a.session):null;
  const notes=await paged(c,'notes','id,front',q=>q.eq('project_id',p.id).eq('status','active'));
  const existing=new Set(notes.map((x:any)=>normalizedFront(x.front)));
  const cps=await checkpoints(c,p);let added=0,skipped=0;
  for(const card of a.cards){
    const front=normalizedFront(card.front);
    if(existing.has(front)){skipped++;continue}
    existing.add(front);
    const cp=card.checkpoint?cps.find(x=>x.code.toLowerCase()===card.checkpoint.toLowerCase()):undefined;
    if(card.checkpoint&&!cp)throw new Error('Unknown checkpoint '+card.checkpoint);
    const book=card.page?await cardPageSource(c,p,cp,card.source):undefined;
    const payload={front:card.front,back:card.back||'',type:card.type||'basic',kind:card.kind||'other',checkpoint:cp?.code,concept:card.concept,page:card.page,...(book?{source:book}:{}),direct:!!a.direct};
    const row=await addProposal(c,p,'card',payload,card.reason,s);
    if(a.direct)await rpc(c,'approve_proposal',{p_id:row.id});
    added++;
  }
  if(!added)c.next='continue with the user';
  else if(a.direct)c.next='tell the user the cards are available';
  return (a.direct?added+' cards '+(added?'available':'added'):added+' cards wait for approval in Lemma')+(skipped?'; skipped '+skipped+' duplicate':'')+longCardAdvice(a.cards);
}
export async function proposeCardEdits(c:Context,a:any):Promise<string>{
  const comments=await all(c,'card_comments','no,note_id,status');
  let n=0;
  for(const x of a.edits){
    const no=number(x.card.toUpperCase(),'N');
    const {data:note,error}=await scoped(c,'notes','id,no,project_id,version').eq('no',no).maybeSingle();
    if(error)throw Error(error.message);
    if(!note)throw new Error('Card N'+no+' not found');
    if((x.resolves||[]).some((id:number)=>!comments.some((cm:any)=>cm.no===id&&cm.note_id===note.id&&cm.status==='open')))throw new Error('Unrecognized comment on N'+no);
    const p={id:note.project_id};
    await addProposal(c,p,'card_edit',{note_no:no,front:x.front,back:x.back,type:x.type,resolves:x.resolves||[]},x.reason,undefined,{notes:{[note.id]:note.version}});
    n++;
  }
  return n+' card fixes wait for approval';
}
// References are resolved only against sources belonging to the selected project.
async function validatePlanSources(c:Context,p:any,items:any[]):Promise<void>{
 const sources=await scoped(c,'sources','short').eq('project_id',p.id);
 if(sources.error)throw Error(sources.error.message);
 const known=new Set((sources.data||[]).map((row:any)=>row.short));
 for(const cp of items)for(const ref of cp.sources||[]){
  if(!known.has(ref.source))throw Error('Unknown source '+ref.source+' in '+p.slug);
 }
}
function validateConceptHierarchy(concepts:any[],existing:Set<string>=new Set()):void{
 const names=new Set<string>();
 for(const x of concepts){
  const name=String(x.name).trim().toLowerCase();
  if(!name||names.has(name))throw Error('Concept names must be distinct and nonempty');
  names.add(name);
  if(x.star&&x.level!=='system'&&x.level!=='planet')throw Error('A key-result star belongs inside a solar system');
 }
 for(const x of concepts){
  if(x.parent&&x.parent.toLowerCase()===x.name.toLowerCase())throw Error('An idea cannot be its own parent');
  if(x.parent&&!names.has(x.parent.toLowerCase())&&!existing.has(x.parent.toLowerCase()))throw Error('Unknown concept parent '+x.parent);
 }
}
export async function proposePlan(c:Context,a:any):Promise<string>{
 const p=await project(c,a.project);
 if((await settings(c)).atlas_migrated_at){if(!a.template)throw Error('Plan validation: send a plan_template_v1 template with the plan (get what=plan_template)');const errors=validateTemplate(a.template);if(errors.length)throw Error('Plan validation: '+errors.join('; '));}
 if(p.status!=='planning'||(await checkpoints(c,p)).length)throw Error('This project already has a plan; propose changes instead');
 if(!p.subject_id)throw Error('Set the subject with edit before proposing a plan');
 requireLearningGoal(p.goal);
 requireStageStructure(a.checkpoints);
 const {data:sources,error}=await scoped(c,'sources','short').eq('project_id',p.id).order('created_at').limit(1);
 if(error)throw Error(error.message);
 const legacySource=sources?.[0]?.short;
 await validatePlanSources(c,p,a.checkpoints);
 for(const idea of a.concepts||[])planningFields(idea);
 validateConceptHierarchy(a.concepts||[]);
 requireIdeaHierarchy(a.concepts||[]);
 const converted=a.checkpoints.map((x:any,i:number)=>{
  if(/^(read|review)\b/i.test(x.criterion.trim()))throw Error('Criterion must be work the student produces');
  if((x.prereqs||[]).some((n:number)=>n<1||n>i))throw Error('Prerequisites must be earlier checkpoint indexes');
  planningFields(x);
  const citations=x.sources|| (x.pages&&legacySource?[{source:legacySource,pages:x.pages}]:[]);
  return {...(x.stage!==undefined?{stage:x.stage}:{}),code:'CP'+(i+1),title:x.title,objective:x.objective,
    criterion:x.criterion,steps:x.steps,pages:x.pages,due_on:x.due_on??null,sources:citations,
    ...(citations.length?{source:citations[0].source,pages:citations[0].pages??x.pages}:{}),
    prereqs:(x.prereqs||[]).map((n:number)=>'CP'+n),concepts:x.concepts||[],recheck_prompt:x.recheck_prompt};
 });
 await addProposal(c,p,'plan',{checkpoints:converted,concepts:a.concepts||[],...(a.template?{atlas_template:a.template}:{})},a.reason);
 return 'plan with '+converted.length+' checkpoints and '+(a.concepts||[]).length+' ideas waits for approval in Lemma';
}
export async function proposePlanChange(c:Context,a:any):Promise<string>{
 const p=await project(c,a.project);
 const current=await checkpoints(c,p);
 if(!current.length)throw Error('No plan yet; use propose_plan');
 const valid=['add','update','remove','move','prereq_add','prereq_remove'];
 if(a.ops.some((x:any)=>!valid.includes(x.op)))throw Error('Unknown plan operation');
 for(const op of a.ops){
  planningFields(op);
  if(op.op==='add'&&!op.code&&(op.due_on!==undefined||op.sources!==undefined))
   throw Error('New checkpoints with schedules or source citations must specify an unused code');
 }
 requireStageStructure(projectedPlanCheckpoints(current,a.ops));
 await validatePlanSources(c,p,a.ops);
 for(const idea of a.concepts||[])planningFields(idea);
 const knownIdeas=new Set((await scoped(c,'concepts','name').eq('subject_id',p.subject_id)).data?.map((x:any)=>String(x.name).toLowerCase())||[]);
 validateConceptHierarchy(a.concepts||[],knownIdeas);
 requireIdeaHierarchy(a.concepts||[]);
 const payload={ops:a.ops,concepts:a.concepts||[],diagnostics:a.diagnostics||[],...(a.book?{book:a.book}:{})};
 await addProposal(c,p,'plan_change',payload,a.reason);
 return 'plan change ('+a.ops.length+' ops) waits for student approval';
}
export async function createProject(c:Context,a:any):Promise<string>{
  requireLearningGoal(a.goal);
  planningFields(a);
  const st=await settings(c);
  const styles=await all(c,'styles','key');
  const chosen=a.style ?? st.default_style ?? 'socratic';
  if(!styles.some((x:any)=>x.key===chosen))throw new Error('Unknown style key. Available: '+styles.map((x:any)=>x.key).join(', '));
  const existingSubjects=a.subject?await all(c,'subjects','id,name'):[];
  const found=a.subject?reuseSubject(existingSubjects,a.subject):null;
  const subject=a.subject?(found||await insert(c,'subjects',{name:a.subject,glyph:a.glyph||a.subject.slice(0,1),hue:'amber'})):null;
  const existing=await paged(c,'projects','id,slug');
  let base=slug(a.title);if(base.length<2)base='study';
  const unique=availableSlug(base,new Set(existing.map(p=>p.slug)));
  const p=await insert(c,'projects',{subject_id:subject?.id||null,title:a.title,slug:unique,goal:a.goal||null,status:'planning',style:chosen,target_date:a.target_date??null,target_label:a.target_label??null});
  let attached=0;
  if(a.book){
    const src=slug(a.book_short||a.book).slice(0,20)||'book';
    await insert(c,'sources',{project_id:p.id,title:a.book,short:src,filename:src+'.pdf',page_count:0,has_text:false,status:'ready'});
    attached++;
  }
  return 'created '+unique+' (planning)'+(subject?' in '+subject.name+(found?' (reused existing subject)':' (new subject)'):'; subject pending')+
    (attached?' with attached-in-chat book reference; upload PDF bytes in Lemma':'')+'. Tutor can now propose a plan for student approval.';
}
export async function proposals(c:Context,a:any):Promise<string>{
  const p=a.project?await project(c,a.project):null;
  let q=scoped(c,'proposals').eq('status','pending').order('no').limit(100);
  if(p)q=q.eq('project_id',p.id);
  const {data,error}=await q;if(error)throw new Error(error.message);
  const projects=await all(c,'projects','id,slug'),ses=await all(c,'sessions','id,number');
  const lines=(data||[]).map((x:any)=>{
    const pr=projects.find((z:any)=>z.id===x.project_id),sn=ses.find((z:any)=>z.id===x.session_id),b=x.payload||{};
    const prefix='P'+x.no+' ';
    if(x.kind==='card')return prefix+'card '+(b.checkpoint||'')+' '+(sn?'S'+sn.number:'')+': '+cut(b.front,120)+' → '+cut(b.back,80);
    if(x.kind==='card_edit')return prefix+'fix N'+b.note_no+': '+cut(Object.keys(b).filter(k=>k!=='note_no').join(', '),130);
    if(x.kind==='plan')return prefix+'plan '+pr?.slug+': '+b.checkpoints?.length+' checkpoints: '+cut((b.checkpoints||[]).map((z:any)=>z.code+' '+z.title).join('; '),200);
    return prefix+'change: '+cut((b.ops||[]).map((z:any)=>z.op+' '+(z.code||z.title||'')).join('; '),200);
  });
  return capped(lines.join('\n')||'No pending proposals.',2000);
}
export async function decide(c:Context,a:any):Promise<string>{
  const overlap=(a.approve||[]).filter((n:number)=>(a.reject||[]).includes(n));
  if(overlap.length)throw new Error('Cannot both approve and reject P'+overlap[0]);
  const out:string[]=[];
  for(const [kind,nums] of [['approve',a.approve||[]],['reject',a.reject||[]]] as const){
    for(const no of nums){
      const {data:p,error}=await scoped(c,'proposals','id,no,status').eq('no',no).maybeSingle();
      if(error)throw new Error(error.message);
      if(!p||p.status!=='pending'){out.push('P'+no+' not pending');continue}
      try{await rpc(c,kind==='approve'?'approve_proposal':'reject_proposal',{p_id:p.id});out.push((kind==='approve'?'approved ':'rejected ')+'P'+no)}
      catch(e){out.push('P'+no+' failed: '+cut(e instanceof Error?e.message:String(e),100))}
    }
  }
  return cut(out.join('; ')||'No proposals selected',160);
}
