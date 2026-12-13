// Shared read model used unchanged by MCP and React. Existing N169 assemble API stays intact.
import {replay,estimate,predict,memoryAt,type MeasurementState,type AtlasFacts,type Estimate} from './measure.ts';
import {diagnose,serve,type Health} from './fit.ts';
import {facetsFor,type Facet} from './kc.ts';
import {certification,ATLAS_DEFAULTS,frustration} from './policy.ts';
import {cardBudget} from './cards.ts';
import {durationDiagnostics,attendanceDiagnostics} from './diagnostics.ts';
import {durationPrior,updateDuration,predictDuration,attendancePrior,updateAttendance,attendanceProbability,supplyMoments,feasibility,testOutDuration,type Block} from './timemodel.ts';
import {rankSlots,declaredSlots,freeSlots} from './calendar.ts';
import {certificationChecks} from './recheck.ts';
import {sessionQueue,type Action} from './kg.ts';
import {reentryProbes,finalReviews,allocateProjects,type FinalReview} from './scheduler.ts';
import {bridgeStrength,bridgeCounts,type AtlasLink} from './links.ts';
import {DAY,logit,clamp} from './math.ts';
import {examBlock,type ExamInput} from '../exam/block.ts';
import {projectTime,studyHorizon,studyDay,localDate,type ProjectTime} from './time.ts';
export type AtlasRows={examInputs?:ExamInput[];settings:any;concepts:any[];projects:any[];checkpoints:any[];cpConcepts:any[];sessions:any[];attempts?:any[];attemptTags?:any[];instructionEvents?:any[];atlasLinks?:any[];prereqs?:any[];aliases?:any[];modelFits?:any[];items?:any[];assumptions?:any[];cards?:any[];notes?:any[];reviews?:any[];intervals?:any[];busy?:any[];studyEntries?:any[]};
export type FacetValue=Estimate&{certified:boolean;status:string};
export type AtlasPlanTime={title:string;slug:string;time:ProjectTime;today:string;zone:string};
export type AtlasReadModel={pathTimes?:Record<string,AtlasPlanTime>;sessions?:AtlasRows['sessions'];settings:typeof ATLAS_DEFAULTS;checkpoints:any[];checkpointConcepts:any[];model:MeasurementState;facets:Record<string,FacetValue[]>;health:Health[];fits:Record<string,ReturnType<typeof feasibility>&{defaultEstimates?:number;durationObservations?:number}>;durations:Record<string,ReturnType<typeof predictDuration>>;budget:ReturnType<typeof cardBudget>;queue:ReturnType<typeof sessionQueue>;slots:ReturnType<typeof rankSlots>;themes:{id:string;name:string;instances:string[]}[];bridges:{from:string;to:string;strength:ReturnType<typeof bridgeStrength>}[];attempts:any[];links:AtlasLink[];frustration:ReturnType<typeof frustration>;capacity:number|null;finalReviews:FinalReview[];allocation:ReturnType<typeof allocateProjects>};
export function factsForAtlas(rows:AtlasRows):AtlasFacts{
 const notes=new Map((rows.notes??[]).map(n=>[n.id,n]));
 // Cross-subject aliases preserve concept IDs and direct evidence while sharing a
 // statistical ability component. Never turn an alias into certification or a
 // second equivalent component when an approved typed equivalent already exists.
 const typed=rows.atlasLinks??[], ids=new Set<string>(rows.concepts.map(c=>String(c.id)));
 const parent=new Map<string,string>([...ids].map(id=>[id,id]));
 const root=(id:string):string=>{
  const p=parent.get(id);
  if(!p||p===id)return id;
  const r=root(p);parent.set(id,r);return r;
 };
 for(const a of rows.aliases??[])if(a.concept_a!==a.concept_b&&ids.has(a.concept_a)&&ids.has(a.concept_b)){
  const left=root(a.concept_a),right=root(a.concept_b);
  if(left!==right)parent.set(left<right?right:left,left<right?left:right);
 }
 const groups=new Map<string,string[]>();
 for(const id of ids){const key=root(id),g=groups.get(key)??[];g.push(id);groups.set(key,g);}
 const aliases:{id:string;from_id:string;to_id:string;kind:string;status:string}[]=[];
 const aliasedRoots=new Set<string>();
 for(const [canonical,members] of groups){
  if(members.length<2)continue;
  aliasedRoots.add(canonical);
  members.sort();
  // Every member shares one latent component, deduplicated by features().
  for(let i=0;i<members.length;i++)for(let j=i+1;j<members.length;j++)
   aliases.push({id:'alias-class:'+canonical,from_id:members[i],to_id:members[j],kind:'equivalent',status:'approved'});
 }
 // Do not double-count a typed equivalent inside an existing alias class.
 const typedModel=typed.filter(l=>!(l.kind==='equivalent'&&l.status==='approved'&&
  aliasedRoots.has(root(l.from_id))&&root(l.from_id)===root(l.to_id)));
 return {concepts:rows.concepts,attempts:(rows.attempts??[]).map(a=>({...a,novelty:a.context?.novelty??a.novelty})),tags:[...(rows.attemptTags??[]),...(rows.attempts??[]).flatMap(a=>(a.tags??[]).map((t:any)=>({...t,attempt_id:a.id})))],instructions:rows.instructionEvents??[],links:[...typedModel,...aliases],items:rows.items??[],sessions:rows.sessions,assumptions:rows.assumptions??[],
  cards:(rows.cards??[]).map(c=>({...c,concept_id:c.concept_id??notes.get(c.note_id)?.concept_id,project_id:c.project_id??notes.get(c.note_id)?.project_id})).filter(c=>c.concept_id),reviews:(rows.reviews??[]).map(r=>({...r,occurred_at:r.reviewed_at??r.occurred_at})),};
}
/** One block per remaining study day from the declared weekday capacity, split evenly among the projects still running that day. */
export function declaredBlocks(wd:number|number[],now:Date,last:string|null|undefined,projects:{last_study_on?:string|null}[]):Block[]{
 if(!last)return [];const out:Block[]=[];const start=Date.UTC(now.getUTCFullYear(),now.getUTCMonth(),now.getUTCDate());
 for(let t=start,i=0;i<366&&new Date(t).toISOString().slice(0,10)<=last;t+=DAY,i++){
  const d=new Date(t),day=d.toISOString().slice(0,10),minutes=Array.isArray(wd)?Number(wd[d.getUTCDay()])||0:Number(wd)||0,sharing=Math.max(1,projects.filter(x=>x.last_study_on&&x.last_study_on>=day).length);
  if(minutes>0)out.push({weekday:d.getUTCDay(),slot:3,minutes:minutes/sharing});
 }
 return out;
}
export function assembleAtlas(rows:AtlasRows,now:Date,collectCandidates?:(actions:readonly Action[])=>void):AtlasReadModel{
 const st=rows.settings??{},settings={...ATLAS_DEFAULTS,...st.atlas},time=now.getTime(),facts=factsForAtlas(rows),lastFit=(rows.modelFits??[]).slice().sort((a,b)=>String(b.fitted_at).localeCompare(String(a.fitted_at)))[0],model=replay(facts,lastFit?.params??{},time),health=['attempt','card'].map(stream=>diagnose(model.trace,stream));
 const facets:Record<string,FacetValue[]>={};
 const last=model.trace.filter(x=>x.stream==='attempt').at(-1),h=health[0];
 for(const c of rows.concepts)facets[c.id]=facetsFor(c.kind??'topic').map(f=>{const e=estimate(model,c.id,f,time),cert=certification(model,c.id,f,settings.threshold_p,time);return {...e,p:serve(e.p,last?.pfa??.5,last?.base??.5,h),certified:cert.certified,status:cert.status};});
 let duration=durationPrior();const durationObs:{actual:number;estimate:ReturnType<typeof predictDuration>}[]=[],attendanceRows:{p:number;y:number;at:number}[]=[];
 const durationRows=rows.checkpoints.filter(c=>c.status==='demonstrated'&&c.estimate_minutes>0&&!c.self_reported).sort((a,b)=>String(a.demonstrated_at).localeCompare(String(b.demonstrated_at))||a.id.localeCompare(b.id));
 for(const cp of durationRows){const actual=rows.sessions.filter(s=>s.checkpoint_id===cp.id).reduce((z,s)=>z+(Number(s.minutes)||0),0);if(actual>0){const input={estimate:cp.estimate_minutes,kind:cp.kind==='milestone'?1:0};durationObs.push({actual,estimate:predictDuration(duration,input)});duration=updateDuration(duration,{...input,actual});}}
 let attendance=attendancePrior();
 const historical=(rows.busy??[]).filter(b=>b.kind!=='busy'&&Date.parse(b.ends_at)<time).sort((a,b)=>String(a.starts_at).localeCompare(String(b.starts_at)));
 for(const block of historical){const d=new Date(block.starts_at),kept=(rows.studyEntries??[]).some(e=>e.calendar_block_id===block.id&&e.status!=='voided');const observed={weekday:d.getUTCDay(),slot:Math.floor(d.getUTCHours()/6),minutes:Math.max(1,(Date.parse(block.ends_at)-Date.parse(block.starts_at))/60000),day:Math.floor(d.getTime()/DAY)};attendanceRows.push({p:attendanceProbability(attendance,observed),y:kept?1:0,at:d.getTime()});attendance=updateAttendance(attendance,observed,kept);}
 health.push(durationDiagnostics(durationObs),attendanceDiagnostics(attendanceRows));
 const today=studyDay(st,now),zone=st.time_zone||'UTC';
 const planningProjects=rows.projects.filter(p=>p.status!=='archived'&&p.status!=='done'&&p.status!=='paused');
 const pathTimes:Record<string,AtlasPlanTime>=Object.fromEntries(planningProjects.map(p=>[p.id,{title:p.title,slug:p.slug,time:projectTime(p,zone),today,zone}]));
 const eligible=planningProjects.map(p=>({...p,last_study_on:studyHorizon(pathTimes[p.id].time)})).filter(p=>!p.last_study_on||p.last_study_on>=today);
 const eligibleIds=new Set(eligible.map(p=>p.id)),expiredIds=new Set(rows.projects.filter(p=>!eligibleIds.has(p.id)).map(p=>p.id));
 const wd=st.capacity?.weekday_minutes,capacity=Array.isArray(wd)?wd[now.getUTCDay()]:(typeof wd==='number'?wd:null),needs:Record<string,number>={},fits:AtlasReadModel['fits']={},durations:AtlasReadModel['durations']={};
 for(const p of eligible){const cps=rows.checkpoints.filter(c=>c.project_id===p.id&&c.status!=='demonstrated'&&(!c.plan_state||c.plan_state==='active')),required:ReturnType<typeof predictDuration>[]=[],core:typeof required=[];
  for(const c of cps){const k=rows.cpConcepts.find(x=>x.checkpoint_id===c.id)?.concept_id,pt=k?predict(model,k,'use',time):0,d=testOutDuration(predictDuration(duration,{estimate:c.estimate_minutes??60,kind:c.kind==='milestone'?1:0,difficulty:k?-logit(pt):0}),pt);durations[c.id]=d;required.push(d);if(c.tier==='core')core.push(d);}
  const planned:Block[]=(rows.busy??[]).filter(b=>b.kind!=='busy'&&b.status!=='cancelled'&&Date.parse(b.starts_at)>=time&&(!p.last_study_on||localDate(zone,b.ends_at)<=p.last_study_on)).map(b=>({weekday:new Date(b.starts_at).getUTCDay(),slot:Math.floor(new Date(b.starts_at).getUTCHours()/6),minutes:Math.max(0,(Date.parse(b.ends_at)-Date.parse(b.starts_at))/60000)}));
  // No planned blocks yet: the declared weekday capacity stands in for them (one block per study day up to last_study_on, shared evenly by
  // the projects still running that day), still weighed by P(kept). Without it supply would be 0 and every project would read infeasible.
  const blocks:Block[]=planned.length||!wd?planned:declaredBlocks(wd,new Date(today+'T00:00:00Z'),p.last_study_on,eligible);
  fits[p.id]={...feasibility(required,core,supplyMoments(attendance,blocks)),defaultEstimates:cps.filter(c=>c.estimate_minutes==null).length,durationObservations:durationObs.length};needs[p.id]=required.reduce((z,d)=>z+d.mean,0);
 }
 const budget=cardBudget({capacity:capacity??0,reviewShare:st.capacity?.review_share??.25,reviewBudget:st.review_budget?.minutes,quotaShare:settings.card_quota_share,used7:(rows.notes??[]).filter(n=>Date.parse(n.created_at)>time-7*DAY).reduce((z,n)=>z+(n.atlas_kind==='skeleton'?3:1),0),usedToday:(rows.notes??[]).filter(n=>String(n.created_at).slice(0,10)===now.toISOString().slice(0,10)).reduce((z,n)=>z+(n.atlas_kind==='skeleton'?3:1),0)});
 const actions:Action[]=[],finalReviewList:FinalReview[]=[];
 for(const input of rows.examInputs??[]) {
  if(!rows.projects.some(p=>p.id===input.sitting.project_id))continue;
  const b=examBlock(input,now.toISOString(),30);
  if(!b)continue;
  const row=input.sitting.blueprint.find(r=>r.key===b.next.keys[0]);
  const project=rows.projects.find(p=>p.id===b.projectId);
  const concept=rows.concepts.find(c=>c.subject_id===project.subject_id&&row?.concepts?.includes(c.slug));
  const deadline=[input.sitting.starts_at,input.sitting.last_study_at].filter((x):x is string=>!!x).map(Date.parse);
  actions.push({id:'exam:'+b.sittingId,project_id:b.projectId,kind:'practice',concept_id:concept?.id??('exam:'+b.sittingId),
    minutes:b.slotMinutes,p:.5,weight:project.share_weight??3,needAt:deadline.length?Math.min(...deadline):undefined,exam:input});
 }
 for(const p of eligible){const next=rows.checkpoints.filter(c=>c.project_id===p.id&&c.status!=='demonstrated'&&(!c.plan_state||c.plan_state==='active')).sort((a,b)=>a.position-b.position)[0];if(!next)continue;
  const k=rows.cpConcepts.find(x=>x.checkpoint_id===next.id)?.concept_id;if(!k)continue;const needAt=Date.parse(p.last_study_on??now.toISOString())+12*3600000,weight=p.share_weight??(next.tier==='core'?3:2);
  if(!model.lastInstruction[k])actions.push({project_id:p.id,id:'teach:'+next.id,kind:'teach',concept_id:k,minutes:Math.min(30,next.estimate_minutes??30),p:.5,forced:true,needAt,weight});
  actions.push({project_id:p.id,id:'practice:'+k,kind:'practice',concept_id:k,minutes:10,p:predict(model,k,'use',time),needAt,weight});
  if(p.last_study_on&&model.lastInstruction[k])for(const check of certificationChecks(model,[{concept_id:k,facet:'use',teachDay:new Date(model.lastInstruction[k]).toISOString().slice(0,10),lastStudyOn:p.last_study_on}],new Date(model.lastInstruction[k]).toISOString().slice(0,10))){if(check.due<=now.toISOString().slice(0,10))actions.push({project_id:p.id,id:'check:'+k,kind:'check',concept_id:k,minutes:5,p:predict(model,k,'use',time),forced:true,needAt,weight});}
  // 10 §7: re-entry after more than three days away opens with three probes on the checkpoint's prerequisites.
  const lastSession=rows.sessions.filter(x=>x.project_id===p.id).map(x=>Date.parse(x.started_at)).filter(Number.isFinite).sort((a,b)=>b-a)[0],away=lastSession===undefined?0:Math.floor((time-lastSession)/DAY);
  const preCps=(rows.prereqs??[]).filter(e=>e.checkpoint_id===next.id).map(e=>e.prereq_id),preConcepts=[...new Set(rows.cpConcepts.filter(x=>preCps.includes(x.checkpoint_id)).map(x=>x.concept_id))].map(id=>({id,p:predict(model,id,'use',time)}));
  for(const id of reentryProbes(away,preConcepts))actions.push({project_id:p.id,id:'probe:'+id,kind:'probe',concept_id:id,minutes:5,p:predict(model,id,'use',time),forced:true,needAt,weight});
  // 10 §6: core items below 0.90 recall at the exam get one review in the final three study days; today's are forced.
  if(p.last_study_on&&p.last_study_on>=today){
   const studyDays:string[]=[];for(let d=Date.parse(today+'T00:00:00Z');d<=Date.parse(p.last_study_on+'T00:00:00Z');d+=DAY)studyDays.push(new Date(d).toISOString().slice(0,10));
   const coreIds=new Set(rows.checkpoints.filter(c=>c.project_id===p.id&&c.status!=='demonstrated'&&c.tier==='core'&&(!c.plan_state||c.plan_state==='active')).map(c=>c.id)),targets=[...new Set(rows.cpConcepts.filter(x=>coreIds.has(x.checkpoint_id)).map(x=>x.concept_id))].map(concept_id=>({concept_id,facet:'use',core:true}));
   for(const r of finalReviews(model,targets,studyDays,p.last_study_on)){finalReviewList.push(r);if(r.day===today&&!actions.some(a=>a.id==='final:'+r.concept_id))actions.push({project_id:p.id,id:'final:'+r.concept_id,kind:'check',concept_id:r.concept_id,minutes:5,p:predict(model,r.concept_id,'use',time),forced:true,needAt,weight});}
  }
 }
 for(const c of facts.cards??[]){if(c.project_id&&expiredIds.has(c.project_id))continue;const R=model.hypotheses.reduce((a,h,i)=>a+model.pi[i]*memoryAt(h.cards[c.id],time),0);if(R<.98)actions.push({id:'review:'+c.id,kind:'review',concept_id:c.concept_id,card_id:c.id,home:c.project_id,minutes:.5,p:R});}
 const allocation=allocateProjects(eligible.map(pr=>({id:pr.id,pCore:fits[pr.id]?.pCore??1,deadline:pr.last_study_on??null,weight:1,share_weight:pr.share_weight??null,needMinutes:needs[pr.id]??0})),capacity??0);
 collectCandidates?.(actions);
 const queue=sessionQueue(model,actions,capacity??0,settings.card_cap,rows.projects.length>1?Object.fromEntries(allocation.map(o=>[o.id,o.minutes])):undefined),links=(rows.atlasLinks??[]) as AtlasLink[],themes=rows.concepts.filter(c=>c.kind==='theme').map(c=>({id:c.id,name:c.name,instances:links.filter(l=>l.kind==='instance_of'&&l.to_id===c.id&&l.status==='approved').map(l=>l.from_id)}));
 const bridges=links.filter(l=>l.kind==='instance_of'||l.kind==='analogous').map(l=>({from:l.from_id,to:l.to_id,strength:(c=>bridgeStrength(c.o,c.u))(bridgeCounts(facts,rows.concepts,l.from_id))}));
 const slots=rankSlots(attendance,freeSlots(declaredSlots(time,st.time_zone??'UTC',st.planning?.window_start,st.planning?.window_end),rows.busy??[]),st.user_id??'',now.toISOString().slice(0,10));
 return {pathTimes,sessions:rows.sessions,settings,checkpoints:rows.checkpoints,checkpointConcepts:rows.cpConcepts,model,facets,health,fits,durations,budget,queue,slots,themes,bridges,attempts:rows.attempts??[],links,frustration:frustration(facts.attempts),capacity,finalReviews:finalReviewList,allocation};
}
export function atlasCard(view:AtlasReadModel,id:string):string{
 const c=view.model.facts.concepts.find(c=>c.id===id);if(!c)return '';
 const labels:Record<Facet,string>={recall:'Rc',understand:'Un',use:'Use',select:'Sel',execute:'Ex',recognise:'Rec',construct:'Con',transfer:'Tr',perform:'Perf'};
 const values=(view.facets[id]??[]).map(e=>e.state==='none'?labels[e.facet]+' —':labels[e.facet]+' '+(e.state==='inferred'?'~':'')+e.p.toFixed(2).replace(/^0/,'')+'('+e.lo.toFixed(2).replace(/^0/,'')+'–'+e.hi.toFixed(2).replace(/^0/,'')+')s'+e.sessions+(e.certified?'∎':''));
 const card=c.name.slice(0,45)+' ['+(c.kind??'topic')+'] '+values.join(' · ');return card.length<=300?card:card.slice(0,299)+'…';
}
