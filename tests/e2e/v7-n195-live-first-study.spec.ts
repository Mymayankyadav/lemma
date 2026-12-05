import {expect,test,type Page} from '@playwright/test';
import {at,NOW} from './v7-scenes';

test('signed-in first card and grade recover both lost acknowledgements through the ordinary UI',async({page})=>{
 const uid='11111111-1111-4111-8111-111111111111',project='22222222-2222-4222-8222-222222222222';
 const note='33333333-3333-4333-8333-333333333333',card='44444444-4444-4444-8444-444444444444';
 const run='55555555-5555-4555-8555-555555555555',item='66666666-6666-4666-8666-666666666666';
 const expires=Math.floor(Date.now()/1000)+3600;
 const user={id:uid,email:'first-study@example.invalid',aud:'authenticated',role:'authenticated',app_metadata:{},user_metadata:{},created_at:new Date().toISOString()};
 const token=[{alg:'HS256',typ:'JWT'},{sub:uid,role:'authenticated',aud:'authenticated',exp:expires}].map(v=>Buffer.from(JSON.stringify(v)).toString('base64url')).join('.')+'.fixture';
 await page.addInitScript(({user,token,expires})=>localStorage.setItem('sb-yemqnhnztlbyxmjxidis-auth-token',JSON.stringify({user,access_token:token,refresh_token:'local-fixture',token_type:'bearer',expires_in:3600,expires_at:expires})),{user,token,expires});
 await page.route('**/auth/v1/**',r=>r.fulfill({json:user}));
 const settings={desired_retention:.9,new_per_day:20,reviews_per_day:200,learn_steps:'1m 10m',relearn_steps:'10m',rollover_hour:4,
  max_interval_days:36500,fuzz:false,load_balance:false,learn_ahead_minutes:20,macros:'',default_style:'socratic',mix_decks:true,
  preferred_chat:'claude',time_zone:'UTC',ui:{},version:1};
 const front='What is an isolated point?',back='A point open as a singleton.';
 const noteRow={id:note,no:14,user_id:uid,project_id:project,checkpoint_id:null,session_id:null,source_id:null,front,back,type:'basic',kind:'other',tags:[],status:'active',origin:'user',page_label:null};
 const cardRow={id:card,note_id:note,user_id:uid,ord:1,version:1,state:0,due:new Date().toISOString(),stability:0,difficulty:0,last_review:null,step:0,reps:0,lapses:0};
 const created:unknown[]=[],graded:unknown[]=[];
 let started=false;
 await page.route('**/rest/v1/**',async route=>{
  const req=route.request(),url=new URL(req.url()),table=url.pathname.split('/rest/v1/')[1],body=req.postDataJSON();
  const answer=(json:unknown)=>route.fulfill({contentType:'application/json',body:JSON.stringify(json)});
  if(table==='rpc/create_first_study_card'){
   expect(body).toMatchObject({p_expected_owner:uid,p_front:front,p_back:back,p_path:{kind:'new',title:'Topology'}});
   created.push(body);
   if(created.length===1)return route.abort('connectionreset');
   expect(body).toEqual(created[0]);
   return answer({operationId:body.p_operation_id,status:'applied',noteNo:14,noteId:note,cardId:card,projectId:project,projectSlug:'topology',actionNo:1});
  }
  if(table==='rpc/start_study_target'){
   expect(body).toMatchObject({p_kind:'card',p_id:card});started=true;
   return answer({operationId:body.p_operation_id,status:'applied',runId:run,runVersion:1,actionNo:2});
  }
  if(table==='rpc/grade_study_run_item'){
   expect(body).toMatchObject({p_run:run,p_item:item,p_card:card,p_run_version:1,p_card_version:1,p_rating:3,p_next:{reps:1}});
   graded.push(body);
   if(graded.length===1)return route.abort('connectionreset');
   expect(body).toEqual(graded[0]);
   return answer({operationId:body.p_operation_id,status:'applied',runId:run,itemId:item,cardId:card,reviewId:44,runVersion:2,actionNo:3});
  }
  if(table==='rpc/lemma_plan_released')return answer(true);
  if(table==='rpc/study_run_item_available')return answer(true);
  if(table==='rpc/bootstrap'||table==='settings')return answer(settings);
  if(table==='rpc/home_summary'||table==='rpc/exam_home_summary')return answer({projects:[],current:null,proposals:0,activeSession:null,...(table==='rpc/exam_home_summary'?{exam:{sittings:[]}}:{})});
  if(table==='rpc/home_review_outlook')return answer({decks:[],forecast:[]});
  if(table==='rpc/search_cards_filtered_page')return answer(created.length?[{noteNo:14,front,projectSlug:'topology',status:'active',type:'basic',kind:'other',openComments:0}]:[]);
  if(table==='notes')return answer(req.headers().accept?.includes('object')?noteRow:[noteRow]);
  if(table==='cards')return answer([cardRow]);
  if(table==='projects')return answer(created.length?[{id:project,slug:'topology'}]:[]);
  if(table==='review_runs')return answer(started?[{id:run,position:graded.length?1:0,status:graded.length?'exhausted':'running',version:graded.length?2:1,
   filters:{target:{kind:'card',id:card},cardId:card},started_at:new Date().toISOString(),ended_at:graded.length?new Date().toISOString():null}]:[]);
  if(table==='review_run_items')return answer([{id:item,position:0,card_id:card,expected_card_version:1,state:graded.length?'graded':'pending',review_id:graded.length?44:null}]);
  if(req.method()!=='GET'&&!table.startsWith('rpc/'))throw Error('Unexpected fixture mutation '+table);
  return answer([]);
 });
 const route=at('/cards').replace('demo=1','demo=0').replace('flags=','flags=uiRepairV1,');
 await page.goto(route);
 await page.getByRole('button',{name:'Create a path and card',exact:true}).click();
 await page.getByLabel('Path name',{exact:true}).fill('Topology');
 await page.getByLabel('Front',{exact:true}).fill(front);await page.getByLabel('Back',{exact:true}).fill(back);
 await page.getByRole('button',{name:'Save card',exact:true}).click();
 await expect(page.getByText('The save could not be confirmed.',{exact:false})).toBeVisible();
 await page.reload();await page.getByRole('button',{name:'Retry saving card'}).click();
 await expect(page).toHaveURL(/#\/cards\/14$/);await expect(page.getByText(front,{exact:true}).first()).toBeVisible();
 await page.getByRole('button',{name:'Review now',exact:true}).click();
 await page.getByRole('button',{name:/Show answer/}).click();await expect(page.getByText(back,{exact:true})).toBeVisible();
 await page.getByRole('button',{name:/^Good/}).click();
 await expect(page.getByRole('button',{name:'Retry grade confirmation'})).toBeVisible();
 expect(graded).toHaveLength(1);
 await page.reload();
 await expect.poll(()=>graded.length).toBe(2);
 await expect(page.getByText(/Round saved. 1 graded/)).toBeVisible();
 expect(created).toHaveLength(2);expect(graded[1]).toEqual(graded[0]);
});

const authKey='sb-yemqnhnztlbyxmjxidis-auth-token';
const id=(n:number)=>'00000000-0000-4000-8000-'+String(n).padStart(12,'0');
const live=(path:string)=>at(path).replace('demo=1','demo=0').replace('flags=','flags=uiRepairV1,');
const studySettings={desired_retention:.9,new_per_day:20,reviews_per_day:200,learn_steps:'1m 10m',relearn_steps:'10m',
 rollover_hour:4,max_interval_days:36500,fuzz:false,load_balance:false,learn_ahead_minutes:20,macros:'',
 default_style:'socratic',mix_decks:true,preferred_chat:'claude',time_zone:'UTC',ui:{},version:1};
function authSession(ownerId:string){
 const expires=Math.floor(Date.now()/1000)+7200;
 const user={id:ownerId,email:ownerId+'@example.invalid',aud:'authenticated',role:'authenticated',app_metadata:{},user_metadata:{},created_at:NOW.toISOString()};
 const token=[{alg:'HS256',typ:'JWT'},{sub:ownerId,role:'authenticated',aud:'authenticated',exp:expires}]
  .map(value=>Buffer.from(JSON.stringify(value)).toString('base64url')).join('.')+'.fixture';
 return {user,access_token:token,refresh_token:'local-fixture',token_type:'bearer',expires_in:7200,expires_at:expires};
}

type ScopeKind='path'|'checkpoint'|'concept';
type WireCard={id:string;note_id:string;user_id:string;ord:number;version:number;state:number;due:string;stability:number;
 difficulty:number;last_review:string|null;step:number;reps:number;lapses:number};
type FixtureCard={card:WireCard;no:number;front:string;back:string;projectId:string;slug:string;checkpointId:string;conceptId:string};
type FixtureItem={id:string;position:number;card_id:string;expected_card_version:number;state:'pending'|'graded';review_id:number|null};
type FixtureRun={id:string;user_id:string;position:number;status:'running'|'paused'|'exhausted';version:number;
 filters:{target?:{kind:ScopeKind;id:string};targetLabel?:string};selected_deck_ids:string[];
 started_at:string;ended_at:string|null;items:FixtureItem[]};

/** Stateful PostgREST boundary: exercises the production adapter and persisted UI recovery.
 * Actual RLS, concurrent transactions and membership are independently tested by first-study*.mjs. */
async function reviewFixture(page:Page,options:{count:number;paused?:boolean;future?:boolean;loseGradeAck?:boolean;otherPath?:boolean;released?:boolean;reviewsPerDay?:number;
 legacyGradeError?:(cardId:string,rating:number)=>string|undefined|Promise<string|undefined>}){
 const ownerId=id(1),otherOwner=id(2),pathId=id(10),checkpointId=id(20),conceptId=id(30);
 const future=new Date(NOW.getTime()+90*86400000).toISOString();
 let session=authSession(ownerId),runNumber=100,reviewNumber=0;
 const runs:FixtureRun[]=[],gradeRequests:Record<string,unknown>[]=[],startRequests:Record<string,unknown>[]=[],exactReads:string[]=[];
 const receipts=new Map<string,Record<string,unknown>>();
 const previousCards=new Map<number,WireCard>();
 const records:FixtureCard[]=Array.from({length:options.count+(options.otherPath?1:0)},(_,index)=>{
  const other=index>=options.count;
  return {card:{id:id(1000+index),note_id:id(2000+index),user_id:ownerId,ord:1,version:1,state:2,
    due:options.future?future:NOW.toISOString(),stability:10,difficulty:5,last_review:new Date(NOW.getTime()-86400000).toISOString(),step:0,reps:3,lapses:0},
   no:100+index,front:(other?'Other path':'Topology')+' question '+(index+1),back:'Answer '+(index+1),
   projectId:other?id(11):pathId,slug:other?'algebra':'topology',checkpointId:other?id(22):index<4?checkpointId:id(21),
   conceptId:index<9?conceptId:id(31)};
 });
 const dueCards=()=>records.filter(row=>row.card.user_id===session.user.id&&row.card.due<=NOW.toISOString());
 const reviewsPerDay=options.reviewsPerDay??studySettings.reviews_per_day;
 const checkpointCode=(row:FixtureCard)=>row.checkpointId===id(21)?'CP2':'CP1';
 const choose=(decks:string[])=>dueCards().filter(row=>!decks.length||
  decks.includes('project:'+row.slug)||decks.includes('cp:'+row.slug+':'+checkpointCode(row))).slice(0,reviewsPerDay);
 const deckTree=(cards:FixtureCard[])=>['topology','algebra'].map(slug=>{
  const projectCards=cards.filter(row=>row.slug===slug);
  const children=['CP1','CP2'].map(code=>({key:'cp:'+slug+':'+code,label:code,
   due:projectCards.filter(row=>checkpointCode(row)===code).length,children:[]})).filter(child=>child.due>0);
  return {key:'project:'+slug,label:slug==='topology'?'Topology':'Algebra',due:projectCards.length,children};
 });
 function materialize(selected:FixtureCard[],filters:FixtureRun['filters']={},deckIds:string[]=[]):FixtureRun{
  const run:FixtureRun={id:id(runNumber++),user_id:session.user.id,position:0,status:'running',version:1,filters,
   selected_deck_ids:deckIds,
   started_at:NOW.toISOString(),ended_at:null,items:selected.map((row,position)=>({id:id(3000+runNumber*100+position),position,
    card_id:row.card.id,expected_card_version:row.card.version,state:'pending',review_id:null}))};
  runs.push(run);return run;
 }
 if(options.paused){
  const paused=materialize(records.filter(row=>row.projectId===pathId));
  paused.status='paused';paused.position=1;paused.version=3;paused.items[0].state='graded';paused.items[0].review_id=++reviewNumber;
  records[0].card.due=future;records[0].card.version++;
 }
 await page.addInitScript(({authKey,session})=>{
  if(!localStorage.getItem(authKey))localStorage.setItem(authKey,JSON.stringify(session));
 },{authKey,session});
 await page.route('**/auth/v1/**',route=>route.fulfill({json:session.user}));
 await page.route('**/rest/v1/**',async route=>{
  const request=route.request(),url=new URL(request.url()),table=url.pathname.split('/rest/v1/')[1];
  const body=request.postDataJSON(),reply=(json:unknown)=>route.fulfill({json});
  const rows=(values:Record<string,unknown>[])=>reply(request.headers().accept?.includes('vnd.pgrst.object')?values[0]??null:values);
  const selected=<T extends Record<string,unknown>>(values:T[])=>values.filter(row=>
   [...url.searchParams].every(([key,value])=>!value.startsWith('eq.')||String(row[key])===value.slice(3)));
  const visibleRuns=()=>runs.filter(run=>run.user_id===session.user.id);
  if(table==='rpc/lemma_plan_released')return reply(options.released??true);
  if(table==='rpc/bootstrap'||table==='settings')return reply({...studySettings,reviews_per_day:reviewsPerDay});
  if(table==='rpc/home_summary'||table==='rpc/exam_home_summary')return reply({projects:[],current:null,proposals:0,activeSession:null,...(table==='rpc/exam_home_summary'?{exam:{sittings:[]}}:{})});
  if(table==='rpc/home_review_outlook')return reply({decks:deckTree(choose([])),forecast:[]});
  if(table==='rpc/review_selection_decks')return reply(deckTree(dueCards()).filter(deck=>deck.due>0));
  if(table==='rpc/insights')return reply({});
  if(table==='rpc/review_items')return reply(choose(body.p_decks).map(row=>({cardId:row.card.id,version:row.card.version,noteId:row.card.note_id,noteNo:row.no,ord:1,
   type:'basic',kind:'other',front:row.front,back:row.back,projectSlug:row.slug,glyph:'',checkpointCode:checkpointCode(row),checkpointTitle:null,
   sessionNumber:null,sourceShort:null,pageLabel:null,state:{...row.card,lastReview:row.card.last_review}})));
  if(table==='rpc/search_cards_filtered_page')return reply(records.filter(row=>row.card.user_id===session.user.id).map(row=>({noteNo:row.no,
   front:row.front,projectSlug:row.slug,status:'active',type:'basic',kind:'other',openComments:0})));
  if(table==='rpc/next_study_due'){
   const waiting=records.filter(row=>row.card.user_id===session.user.id&&row.card.due>NOW.toISOString()).sort((a,b)=>a.card.due.localeCompare(b.card.due));
   const day=waiting[0]?.card.due.slice(0,10);
   return reply(day?{day,count:waiting.filter(row=>row.card.due.startsWith(day)).length}:null);
  }
  if(table==='rpc/start_study_target'){
   startRequests.push(body);
   const kind=body.p_kind as ScopeKind,scopeId=body.p_id as string;
   const chosen=dueCards().filter(row=>(kind==='path'?row.projectId:kind==='checkpoint'?row.checkpointId:row.conceptId)===scopeId);
   if(!chosen.length)return reply({operationId:body.p_operation_id,status:'empty'});
   const label=kind==='path'?(scopeId===pathId?'Topology':'Algebra'):kind==='checkpoint'?'Compactness checkpoint':'Compactness concept';
   const run=materialize(chosen,{target:{kind,id:scopeId},targetLabel:label});
   return reply({operationId:body.p_operation_id,status:'applied',runId:run.id,runVersion:run.version,actionNo:1});
  }
  if(table==='rpc/review_runs_command'||table==='rpc/review_runs_undo_last'){
   const command=body.p;
   let run:FixtureRun|undefined;
   if(command.operation==='start'){
    startRequests.push(command);
    const selectedDecks=command.patch.selected_deck_ids as string[];
    run=materialize(choose(selectedDecks).slice(0,command.patch.card_budget),command.patch.filters,selectedDecks);
   }else{
    run=visibleRuns().find(row=>row.id===command.target.id);
    expect(run).toBeDefined();expect(command.expectedVersion).toBe(run!.version);
    if(command.operation==='advance'){
     const item=run!.items[run!.position];
     expect(command.patch).toMatchObject({kind:'graded',item_id:item.id});
     expect(previousCards.get(command.patch.review_id)?.id).toBe(item.card_id);
     item.state='graded';item.review_id=command.patch.review_id;run!.position++;
     if(run!.position===run!.items.length){run!.status='exhausted';run!.ended_at=NOW.toISOString();}
    }else if(command.operation==='undo_last'){
     const item=run!.items[run!.position-1];
     expect(command.patch.item_id).toBe(item.id);
     const card=records.find(row=>row.card.id===item.card_id)!.card;
     Object.assign(card,previousCards.get(item.review_id!),{version:card.version+1});
     item.expected_card_version=card.version;item.state='pending';item.review_id=null;run!.position--;
    }else{
     expect(['pause','resume']).toContain(command.operation);
     run!.status=command.operation==='pause'?'paused':'running';
    }
    run!.version++;
   }
   return reply({status:'ok',actionNo:1,run,changed:[{resource:'review_runs',id:run!.id,version:run!.version}]});
  }
  if(table==='rpc/study_run_item_available'){
   const run=visibleRuns().find(row=>row.id===body.p_run),item=run?.items[run.position];
   return reply(!!item&&item.id===body.p_item&&item.card_id===body.p_card);
  }
  if(table==='rpc/record_review'){
   gradeRequests.push(body);
   const error=await options.legacyGradeError?.(body.p_card,body.p_rating);
   if(error)return route.fulfill({status:400,json:{message:error}});
   const card=records.find(row=>row.card.id===body.p_card)!.card;
   const {expected_version,...next}=body.p_next;
   expect(expected_version).toBe(card.version);
   previousCards.set(++reviewNumber,{...card});Object.assign(card,next,{version:card.version+1});
   return reply(reviewNumber);
  }
  if(table==='rpc/grade_study_run_item'){
   gradeRequests.push(body);
   const previous=receipts.get(body.p_operation_id);
   if(previous){expect(body).toEqual(gradeRequests.find(row=>row.p_operation_id===body.p_operation_id));return reply(previous);}
   const run=visibleRuns().find(row=>row.id===body.p_run),item=run?.items[run.position];
   expect(run).toBeDefined();expect(item).toBeDefined();
   expect(body).toMatchObject({p_run_version:run!.version,p_item:item!.id,p_card:item!.card_id,p_card_version:item!.expected_card_version});
   const card=records.find(row=>row.card.id===item!.card_id)!.card;
   expect(body.p_next.reps).toBe(card.reps+1);
   Object.assign(card,body.p_next,{version:card.version+1});
   item!.state='graded';item!.review_id=++reviewNumber;run!.position++;run!.version++;
   if(run!.position===run!.items.length){run!.status='exhausted';run!.ended_at=NOW.toISOString();}
   const receipt={operationId:body.p_operation_id,status:'applied',runId:run!.id,itemId:item!.id,cardId:card.id,
    reviewId:reviewNumber,runVersion:run!.version,actionNo:reviewNumber+10};
   receipts.set(body.p_operation_id,receipt);
   if(options.loseGradeAck&&gradeRequests.length===1)return route.abort('connectionreset');
   return reply(receipt);
  }
  if(table==='review_runs'){
   const found=selected(visibleRuns()).filter(run=>!url.searchParams.has('status')||['running','paused'].includes(run.status));
   return rows(found.slice(0,Number(url.searchParams.get('limit')??found.length)));
  }
  if(table==='review_run_items')return rows(selected(visibleRuns().flatMap(run=>run.items.map(item=>({...item,run_id:run.id})))));
  if(table==='cards'){
   if(url.searchParams.get('select')?.includes('notes!inner'))return reply([]);
   const found=selected(records.map(row=>row.card).filter(card=>card.user_id===session.user.id));
   if(url.searchParams.has('id'))exactReads.push(...found.map(card=>card.id));
   return rows(found);
  }
  if(table==='notes')return rows(selected(records.filter(row=>row.card.user_id===session.user.id).map(row=>({id:row.card.note_id,
   no:row.no,user_id:row.card.user_id,project_id:row.projectId,checkpoint_id:row.checkpointId,session_id:null,source_id:null,
   front:row.front,back:row.back,type:'basic',kind:'other',tags:[],status:'active',origin:'user',page_label:null}))));
  if(table==='projects')return rows(selected([{id:pathId,user_id:ownerId,slug:'topology',title:'Topology',status:'active'},
   {id:id(11),user_id:ownerId,slug:'algebra',title:'Algebra',status:'active'}].filter(row=>row.user_id===session.user.id)));
  if(table==='checkpoints')return rows(selected([{id:checkpointId,user_id:ownerId,code:'CP1'},{id:id(21),user_id:ownerId,code:'CP2'}]));
  if(request.method()!=='GET'&&request.method()!=='HEAD'&&!table.startsWith('rpc/'))throw Error('Unexpected fixture mutation '+table);
  return reply([]);
 });
 return {ownerId,otherOwner,pathId,checkpointId,conceptId,records,runs,gradeRequests,startRequests,exactReads,
  createRun:(start=0)=>materialize(records.slice(start)),
  reviewCount:()=>reviewNumber,
  async switchOwner(nextOwner:string){
   session=authSession(nextOwner);
   await page.evaluate(({authKey,session})=>{
    localStorage.setItem(authKey,JSON.stringify(session));
    const channel=new BroadcastChannel(authKey);channel.postMessage({event:'SIGNED_IN',session});channel.close();
   },{authKey,session});
  }};
}

test('legacy grade retry stays on the revealed card and clears when Undo restores the previous card',async({page})=>{
 let rejectAgain=true;
 const fixture=await reviewFixture(page,{count:3,released:false,
  legacyGradeError:(_card,rating)=>rating===1&&rejectAgain?'Could not save this Again grade':undefined});
 const run=fixture.createRun();
 await page.clock.setFixedTime(NOW);await page.goto(live('/review/run?run='+run.id));
 const question=page.getByRole('group',{name:'Question',exact:true});
 const retry=page.getByRole('button',{name:'Retry saving answer',exact:true});
 const reveal=page.getByRole('button',{name:'Show answer',exact:true});
 await expect(question).toHaveText('Topology question 1');
 await reveal.click();await page.getByRole('button',{name:/^Good/}).click();
 await expect(question).toHaveText('Topology question 2');
 await reveal.click();await page.getByRole('button',{name:/^Again/}).click();
 await expect(retry).toBeEnabled();
 await page.getByRole('button',{name:'Undo last answer'}).click();
 await expect(question).toHaveText('Topology question 1');
 await expect(reveal).toBeVisible();
 await expect(retry).toHaveCount(0);
 await expect(page.getByText('Could not save this Again grade',{exact:true})).toHaveCount(0);

 await reveal.click();await page.getByRole('button',{name:/^Again/}).click();
 await expect(retry).toBeEnabled();
 rejectAgain=false;
 await retry.click();
 await expect(question).toHaveText('Topology question 2');
 await expect(retry).toHaveCount(0);
 expect(fixture.gradeRequests.map(({p_card,p_rating})=>[p_card,p_rating])).toEqual([
  [run.items[0].card_id,3],[run.items[1].card_id,1],[run.items[0].card_id,1],[run.items[0].card_id,1],
 ]);
 expect(fixture.reviewCount()).toBe(2);
});

for(const rejected of [true,false]){
 test('a late legacy grade '+(rejected?'failure':'success')+' stays in its own round',async({page})=>{
  let respond!:()=>void;
  const response=new Promise<void>(resolve=>{respond=resolve;});
  const fixture=await reviewFixture(page,{count:4,released:false,legacyGradeError:async()=>{
   await response;return rejected?'Late error from the first round':undefined;
  }});
  const first=fixture.createRun(),next=fixture.createRun(2);
  await page.clock.setFixedTime(NOW);await page.goto(live('/review/run?run='+first.id));
  const question=page.getByRole('group',{name:'Question',exact:true});
  const reveal=page.getByRole('button',{name:'Show answer',exact:true});
  const again=page.getByRole('button',{name:/^Again/});
  try{
   await expect(question).toHaveText('Topology question 1');
   await reveal.click();await again.click();
   await expect.poll(()=>fixture.gradeRequests.length).toBe(1);
   await page.evaluate(id=>{location.hash='/review/run?run='+id;},next.id);
   await expect(question).toHaveText('Topology question 3');
   await reveal.click();
  }finally{respond();}
  await expect(again).toBeEnabled();
  await expect(question).toHaveText('Topology question 3');
  await expect(page.getByRole('button',{name:'Retry saving answer',exact:true})).toHaveCount(0);
  await expect(page.getByText('Late error from the first round',{exact:true})).toHaveCount(0);
  expect(first.position).toBe(rejected?0:1);
  expect(next.position).toBe(0);
 });
}

test('one signed-in due card starts from Review, grades once and stays complete after reload',async({page})=>{
 const fixture=await reviewFixture(page,{count:1});await page.clock.setFixedTime(NOW);await page.goto(live('/review'));
 await expect(page.getByLabel('Cards in this round')).toHaveText('1');
 await page.getByRole('button',{name:'Start review, 1 card',exact:true}).click();
 await expect(page.getByRole('progressbar',{name:'Review progress'})).toHaveText('1 of 1');
 await expect(page.getByRole('article',{name:'Review card'})).toContainText('Topology question 1');
 await page.keyboard.press('Space');await expect(page.getByText('Answer 1',{exact:true})).toBeVisible();await page.keyboard.press('3');
 await expect(page.getByRole('heading',{name:'Round complete'})).toBeVisible();
 await page.reload();await expect(page.getByRole('heading',{name:'Round complete'})).toBeVisible();
 expect(fixture.startRequests).toHaveLength(1);expect(fixture.gradeRequests).toHaveLength(1);expect(fixture.reviewCount()).toBe(1);
 expect(fixture.runs[0]).toMatchObject({position:1,status:'exhausted'});expect(fixture.records[0].card.reps).toBe(4);
});

for(const source of ['path link','deck picker','checkpoint picker']){
 test(`BUG1760 starts an eligible card beyond the global quota from the ${source}`,async({page})=>{
  const checkpoint=source==='checkpoint picker';
  const fixture=await reviewFixture(page,{count:checkpoint?5:2,otherPath:!checkpoint,reviewsPerDay:2});
  let release=()=>{};
  if(source==='deck picker'){
   const pending=new Promise<void>(resolve=>{release=resolve;});
   await page.route('**/rpc/review_items',async route=>{
    if(route.request().postDataJSON().p_decks.includes('project:algebra'))await pending;
    await route.fallback();
   });
  }
  await page.clock.setFixedTime(NOW);
  await page.goto(live(source==='path link'?'/review?path=algebra':'/review'));
  try{
   if(source!=='path link'){
    await expect(page.getByLabel('Cards in this round')).toHaveText('2');
    await page.getByRole('button',{name:'Customise this round'}).click();
    const picker=page.getByRole('dialog',{name:'Customise this round'});
    await picker.getByRole('switch',{name:checkpoint?'CP1 · 4 due':'Topology',exact:true}).uncheck();
    await picker.getByRole('button',{name:'Done'}).click();
   }
   if(source==='deck picker'){
    await expect(page.getByText('Loading selected cards…',{exact:true})).toBeVisible();
    await expect(page.getByRole('button',{name:'Start review, 2 cards',exact:true})).toBeDisabled();
   }
  }finally{release();}
  if(!checkpoint)await expect(page.getByRole('switch',{name:'Algebra · 1 due'})).toBeVisible();
  await expect(page.getByLabel('Cards in this round')).toHaveText('1');
  const start=page.getByRole('button',{name:'Start review, 1 card',exact:true});
  await expect(start).toBeEnabled();
  await start.click();
  await expect(page.getByRole('progressbar',{name:'Review progress'})).toHaveText('1 of 1');
  const card=fixture.records.at(-1)!;
  await expect(page.getByRole('article',{name:'Review card'})).toContainText(card.front);
  expect(fixture.startRequests).toEqual([expect.objectContaining({patch:expect.objectContaining({
   selected_deck_ids:[checkpoint?'cp:topology:CP2':'project:algebra'],card_budget:1,
  })})]);
  expect(fixture.runs[0].items.map(item=>item.card_id)).toEqual([card.card.id]);
  await page.reload();
  await expect(page.getByRole('article',{name:'Review card'})).toContainText(card.front);
 });
}

for(const autoStart of [false,true]){
 test(`BUG1760 opens a newly eligible path from a cached deck list (autostart=${autoStart})`,async({page})=>{
  const fixture=await reviewFixture(page,{count:2,otherPath:true,reviewsPerDay:2});
  const algebra=fixture.records[2];
  algebra.card.due=new Date(NOW.getTime()+7*86400000).toISOString();
  await page.clock.setFixedTime(NOW);
  await page.goto(live('/review'));
  await expect(page.getByRole('switch',{name:'Topology · 2 due'})).toBeVisible();
  await expect(page.getByRole('switch',{name:'Algebra · 1 due'})).toHaveCount(0);

  // A second session makes Algebra eligible while this tab's picker is still cached.
  algebra.card.due=NOW.toISOString();
  algebra.card.version++;
  await page.evaluate(hash=>{window.location.hash=hash;},'/review?path=algebra'+(autoStart?'&start=1':''));
  if(!autoStart){
   await expect(page.getByLabel('Cards in this round')).toHaveText('1');
   await page.getByRole('button',{name:'Start review, 1 card',exact:true}).click();
  }
  await expect(page.getByRole('article',{name:'Review card'})).toContainText(algebra.front);
  expect(fixture.runs).toHaveLength(1);
  expect(fixture.runs[0]).toMatchObject({selected_deck_ids:['project:algebra'],
   items:[{card_id:algebra.card.id,expected_card_version:algebra.card.version}]});
 });
}

for(const previous of ['customising the round','opening an empty path link']){
 test(`BUG1760 a new path link starts Algebra after ${previous} in the same tab`,async({page})=>{
  const fixture=await reviewFixture(page,{count:2,otherPath:true,reviewsPerDay:2});
  await page.clock.setFixedTime(NOW);
  if(previous==='customising the round'){
   await page.goto(live('/review'));
   await page.getByRole('button',{name:'Customise this round'}).click();
   const picker=page.getByRole('dialog',{name:'Customise this round'});
   await picker.getByRole('switch',{name:'Algebra',exact:true}).uncheck();
   await picker.getByRole('button',{name:'Done'}).click();
   await expect(page.getByRole('button',{name:'Start review, 2 cards',exact:true})).toBeEnabled();
  }else{
   await page.goto(live('/review?path=empty&start=1'));
   await expect(page.getByRole('button',{name:'Start review, 0 cards',exact:true})).toBeDisabled();
  }

  await page.evaluate(()=>{window.location.hash='/review?path=algebra&start=1';});
  const algebra=fixture.records[2];
  await expect(page.getByRole('article',{name:'Review card'})).toContainText(algebra.front);
  expect(fixture.runs).toHaveLength(1);
  expect(fixture.runs[0]).toMatchObject({selected_deck_ids:['project:algebra'],items:[{card_id:algebra.card.id}]});
 });
}

for(const autoStart of [false,true]){
 test(`BUG1760 revisit a previously empty Algebra path (autostart=${autoStart})`,async({page})=>{
  const fixture=await reviewFixture(page,{count:2,otherPath:true,reviewsPerDay:2});
  const algebra=fixture.records[2];
  algebra.card.due=new Date(NOW.getTime()+7*86400000).toISOString();
  await page.clock.setFixedTime(NOW);
  await page.goto(live('/review?path=algebra'));
  await expect(page.getByRole('button',{name:'Start review, 0 cards',exact:true})).toBeDisabled();
  await page.getByRole('link',{name:'Due',exact:true}).click();
  await expect(page.getByRole('button',{name:'Start review, 2 cards',exact:true})).toBeEnabled();

  algebra.card.due=NOW.toISOString();
  algebra.card.version++;
  await page.evaluate(hash=>{window.location.hash=hash;},'/review?path=algebra'+(autoStart?'&start=1':''));
  if(!autoStart){
   const start=page.getByRole('button',{name:'Start review, 1 card',exact:true});
   await expect(start).toBeEnabled();
   await start.click();
  }
  await expect(page.getByRole('article',{name:'Review card'})).toContainText(algebra.front);
  expect(fixture.runs).toHaveLength(1);
  expect(fixture.runs[0]).toMatchObject({selected_deck_ids:['project:algebra'],items:[{card_id:algebra.card.id}]});
 });
}

test('BUG1760 picker keeps a newly eligible linked path when adding another deck',async({page})=>{
 const fixture=await reviewFixture(page,{count:2,otherPath:true,reviewsPerDay:3});
 const algebra=fixture.records[2];
 algebra.card.due=new Date(NOW.getTime()+7*86400000).toISOString();
 await page.clock.setFixedTime(NOW);
 await page.goto(live('/review'));
 await expect(page.getByRole('switch',{name:'Topology · 2 due'})).toBeVisible();
 await expect(page.getByRole('switch',{name:'Algebra · 1 due'})).toHaveCount(0);
 algebra.card.due=NOW.toISOString();
 algebra.card.version++;
 await page.evaluate(()=>{window.location.hash='/review?path=algebra';});
 await expect(page.getByRole('button',{name:'Start review, 1 card',exact:true})).toBeEnabled();
 await page.getByRole('button',{name:'Customise this round'}).click();
 const picker=page.getByRole('dialog',{name:'Customise this round'});
 await expect(picker.getByRole('switch',{name:'Algebra',exact:true})).toBeChecked();
 await picker.getByRole('switch',{name:'Topology',exact:true}).check();
 await picker.getByRole('button',{name:'Done'}).click();
 const start=page.getByRole('button',{name:'Start review, 3 cards',exact:true});
 await expect(start).toBeEnabled();
 await start.click();
 await expect(page.getByRole('progressbar',{name:'Review progress'})).toHaveText('1 of 3');
 expect(fixture.runs[0].selected_deck_ids).toEqual(['project:topology','project:algebra']);
 expect(fixture.runs[0].items.map(item=>item.card_id)).toEqual(fixture.records.map(row=>row.card.id));
});

test('BUG1760 keeps an explicitly selected checkpoint when another becomes due before Start',async({page})=>{
 const fixture=await reviewFixture(page,{count:5,otherPath:true,reviewsPerDay:2});
 const selected=fixture.records[4]; // The only Topology CP2 card.
 const future=new Date(NOW.getTime()+86400000).toISOString();
 for(const row of fixture.records.slice(0,4))row.card.due=future;
 await page.clock.setFixedTime(NOW);
 await page.goto(live('/review?path=algebra'));
 await page.getByRole('button',{name:'Customise this round'}).click();
 const picker=page.getByRole('dialog',{name:'Customise this round'});
 await picker.getByRole('switch',{name:'Algebra',exact:true}).uncheck();
 const preview=page.waitForRequest(req=>new URL(req.url()).pathname.endsWith('/rpc/review_items'));
 await picker.getByRole('switch',{name:'CP2 · 1 due',exact:true}).check();
 const decks=(await preview).postDataJSON().p_decks;
 await picker.getByRole('button',{name:'Done'}).click();
 const start=page.getByRole('button',{name:'Start review, 1 card',exact:true});
 await expect(start).toBeEnabled();
 fixture.records[0].card.due=NOW.toISOString(); // CP1 now has priority in a whole-path query.
 await start.click();
 await expect(page.getByRole('article',{name:'Review card'})).toContainText(selected.front);
 expect(decks).toEqual(['cp:topology:CP2']);
 expect(fixture.runs[0].selected_deck_ids).toEqual(decks);
 expect(fixture.runs[0].items.map(item=>item.card_id)).toEqual([selected.card.id]);
});

test('BUG1760 keeps an explicitly selected path when a different path becomes due before Start',async({page})=>{
 const fixture=await reviewFixture(page,{count:2,otherPath:true,reviewsPerDay:1});
 const [topology,,algebra]=fixture.records;
 const future=new Date(NOW.getTime()+86400000).toISOString();
 for(const row of fixture.records.slice(0,2))row.card.due=future;
 await page.clock.setFixedTime(NOW);
 await page.goto(live('/review'));
 await page.getByRole('button',{name:'Customise this round'}).click();
 const picker=page.getByRole('dialog',{name:'Customise this round'});
 await expect(picker.getByRole('switch',{name:'Topology',exact:true})).toHaveCount(0);
 const path=picker.getByRole('switch',{name:'Algebra',exact:true});
 await path.uncheck();
 await expect(page.getByLabel('Cards in this round')).toHaveText('0');
 await path.check();
 await picker.getByRole('button',{name:'Done'}).click();
 const start=page.getByRole('button',{name:'Start review, 1 card',exact:true});
 await expect(start).toBeEnabled();
 topology.card.due=NOW.toISOString();
 await start.click();
 await expect(page.getByRole('article',{name:'Review card'})).toContainText(algebra.front);
 expect(fixture.runs[0]).toMatchObject({selected_deck_ids:['project:algebra'],items:[{card_id:algebra.card.id}]});
});

test('BUG1760 an empty path link cannot start an unrelated round before the study release is available',async({page})=>{
 const fixture=await reviewFixture(page,{count:2,otherPath:true,reviewsPerDay:2,released:false});
 fixture.records[2].card.due=new Date(NOW.getTime()+86400000).toISOString();
 await page.clock.setFixedTime(NOW);
 await page.goto(live('/review?path=algebra&start=1'));
 await expect(page.getByRole('switch',{name:'Topology · 2 due'})).toBeVisible();
 await expect(page.getByRole('button',{name:/^Start(?: review,)? 0 cards$/})).toBeDisabled();
 expect(fixture.startRequests).toHaveLength(0);
});

for(const entry of ['picker','path autostart']){
 test(`BUG1760 starts the selected Algebra card from the ${entry} with a paused round`,async({page})=>{
  const fixture=await reviewFixture(page,{count:2,otherPath:true,reviewsPerDay:2});
  await page.clock.setFixedTime(NOW);
  await page.goto(live('/review'));
  await page.getByRole('button',{name:'Start review, 2 cards',exact:true}).click();
  const face=page.getByRole('article',{name:'Review card'});
  await expect(face).toContainText(fixture.records[0].front);
  await page.getByRole('button',{name:'Leave',exact:true}).click();
  await expect(page.getByRole('button',{name:'Resume · 1 of 2',exact:true})).toBeVisible();
  if(entry==='picker'){
   await page.getByRole('button',{name:'Customise this round'}).click();
   const picker=page.getByRole('dialog',{name:'Customise this round'});
   await picker.getByRole('switch',{name:'Topology',exact:true}).uncheck();
   await picker.getByRole('button',{name:'Done'}).click();
   await expect(page.getByLabel('Cards in this round')).toHaveText('1');
   await page.getByRole('button',{name:'Start review, 1 card',exact:true}).click();
  }else await page.goto(live('/review?path=algebra&start=1'));
  const algebra=fixture.records.at(-1)!;
  await expect(face).toContainText(algebra.front);
  expect(fixture.runs[0]).toMatchObject({status:'paused',position:0});
  expect(fixture.runs[1]).toMatchObject({selected_deck_ids:['project:algebra'],items:[{card_id:algebra.card.id}]});
 });
}

test('BUG1760 reopens the admitted card when the selected queue changes order',async({page})=>{
 const fixture=await reviewFixture(page,{count:2,reviewsPerDay:1});
 const [earlier,admitted]=fixture.records;
 earlier.card.due=new Date(NOW.getTime()+86400000).toISOString();
 await page.clock.setFixedTime(NOW);
 await page.goto(live('/review?path=topology'));
 await page.getByRole('button',{name:'Start review, 1 card',exact:true}).click();
 const face=page.getByRole('article',{name:'Review card'});
 await expect(face).toContainText(admitted.front);
 expect(fixture.runs[0].items.map(item=>item.card_id)).toEqual([admitted.card.id]);

 // Another card in the same deck now takes the only slot in a fresh queue.
 earlier.card.due=NOW.toISOString();
 await page.reload();
 await expect(face).toContainText(admitted.front);
 await page.getByRole('button',{name:/Show answer/}).click();
 await page.getByRole('button',{name:/^Good/}).click();
 await expect.poll(()=>fixture.reviewCount()).toBe(1);
 expect(fixture.gradeRequests[0].p_card).toBe(admitted.card.id);
});

test('BUG1760 offers Skip before grading a saved live card rescheduled after admission',async({page})=>{
 const fixture=await reviewFixture(page,{count:1,reviewsPerDay:1});
 const [admitted]=fixture.records;
 await page.clock.setFixedTime(NOW);
 await page.goto(live('/review'));
 await page.getByRole('button',{name:'Start review, 1 card',exact:true}).click();
 await expect(page.getByRole('article',{name:'Review card'})).toContainText(admitted.front);

 // Simulate a manual reschedule of the admitted card in another session.
 admitted.card.due=new Date(NOW.getTime()+7*86400000).toISOString();
 admitted.card.version++;
 await page.reload();
 await expect(page.getByRole('button',{name:'Skip stale card'})).toBeVisible();
 await expect(page.getByRole('button',{name:/Show answer/})).toHaveCount(0);
 expect(fixture.gradeRequests).toHaveLength(0);
});

test('reloading before the first grade request reaches the server saves the selected grade once',async({page})=>{
 const fixture=await reviewFixture(page,{count:1});
 await page.clock.setFixedTime(NOW);
 await page.goto(live('/review/run?target=path&id='+fixture.pathId));
 await page.getByRole('button',{name:/Show answer/}).click();

 // Hold the account check that precedes the grade RPC until the original document unloads.
 const ownerUrl='**/auth/v1/user';
 let releaseOwnerCheck!:()=>void;
 const ownerCheck=new Promise<void>(resolve=>{releaseOwnerCheck=resolve;});
 await page.route(ownerUrl,async route=>{await ownerCheck;await route.fallback();},{times:1});
 const checkingOwner=page.waitForRequest(ownerUrl);
 try{
  await page.getByRole('button',{name:/^Good/}).click();
  await checkingOwner;
  await expect(page.getByRole('button',{name:'Retry grade confirmation'})).toHaveCount(0);
  await expect(page.getByText('Confirming your grade…',{exact:true})).toBeVisible();
  expect(fixture.gradeRequests).toHaveLength(0);
  await page.reload({waitUntil:'commit'});
 }finally{releaseOwnerCheck();}

 await expect(page.getByText('Round saved. 1 graded; 0 skipped.',{exact:true})).toBeVisible();
 expect(fixture.gradeRequests).toHaveLength(1);
 expect(fixture.gradeRequests[0]).toMatchObject({p_rating:3,p_item:fixture.runs[0].items[0].id});
 expect(fixture.reviewCount()).toBe(1);
 expect(fixture.records[0].card.reps).toBe(4);
});

test('a signed-in paused 23-card round resumes at the second item and retains progress through reload',async({page})=>{
 const fixture=await reviewFixture(page,{count:23,paused:true});await page.clock.setFixedTime(NOW);await page.goto(live('/review'));
 await page.getByRole('button',{name:'Resume · 2 of 23',exact:true}).click();
 await expect(page.getByRole('progressbar',{name:'Review progress'})).toHaveText('2 of 23');
 await expect(page.getByRole('article',{name:'Review card'})).toContainText('Topology question 2');
 await page.getByRole('button',{name:/Show answer/}).click();await page.getByRole('button',{name:/^Good/}).click();
 await expect(page.getByRole('progressbar',{name:'Review progress'})).toHaveText('3 of 23');
 await page.reload();await expect(page.getByRole('article',{name:'Review card'})).toContainText('Topology question 3');
 await expect(page.getByRole('progressbar',{name:'Review progress'})).toHaveAttribute('aria-valuenow','2');
 expect(fixture.runs[0].items[0]).toMatchObject({state:'graded',review_id:1});
 expect(fixture.runs[0].items[1]).toMatchObject({state:'graded',review_id:2});
 expect(fixture.gradeRequests).toHaveLength(1);expect(fixture.reviewCount()).toBe(2);
});

for(const [kind,label,count] of [['checkpoint','Compactness checkpoint',4],['concept','Compactness concept',9],['path','Topology',23]] as const)
 test('signed-in '+kind+' review keeps its named membership while another path is due',async({page})=>{
  const fixture=await reviewFixture(page,{count:23,otherPath:true});await page.clock.setFixedTime(NOW);
  const target=kind==='path'?fixture.pathId:kind==='checkpoint'?fixture.checkpointId:fixture.conceptId;
  await page.goto(live('/review/run?target='+kind+'&id='+target));
  await expect(page.getByText(label,{exact:true})).toBeVisible();
  await expect(page.getByRole('progressbar',{name:'Review progress'})).toHaveText('1 of '+count);
  await expect(page.getByRole('article',{name:'Review card'})).toContainText('Topology question 1');
  await page.getByRole('button',{name:/Show answer/}).click();await page.getByRole('button',{name:/^Good/}).click();
  await page.reload();
  await expect(page.getByRole('progressbar',{name:'Review progress'})).toHaveText('2 of '+count);
  await expect(page.getByRole('article',{name:'Review card'})).toContainText('Topology question 2');
  const snapshot=fixture.runs[0];expect(snapshot.items).toHaveLength(count);
  const members=fixture.records.filter(row=>(kind==='path'?row.projectId:kind==='checkpoint'?row.checkpointId:row.conceptId)===target).map(row=>row.card.id);
  expect(snapshot.items.map(item=>item.card_id)).toEqual(members);
  expect(fixture.exactReads.every(card=>members.includes(card))).toBe(true);
  expect(fixture.records.at(-1)!.card.reps).toBe(3);
 });

test('90 signed-in future cards show their next date without offering an empty first-card flow',async({page})=>{
 const fixture=await reviewFixture(page,{count:90,future:true});await page.clock.setFixedTime(NOW);await page.goto(live('/review'));
 await expect(page.getByText('Nothing due',{exact:true})).toBeVisible();
 await expect(page.locator('time[datetime="'+fixture.records[0].card.due.slice(0,10)+'"]')).toBeVisible();
 await expect(page.getByText(/Next review ·.*90 cards/)).toBeVisible();
 await expect(page.getByRole('link',{name:'Practice instead',exact:true})).toBeVisible();
 await expect(page.getByRole('button',{name:/Start review/})).toHaveCount(0);
 await expect(page.getByRole('button',{name:/Create (your first card|a path and card)/})).toHaveCount(0);
 await expect(page.getByRole('link',{name:/Create (your first card|a path and card)/})).toHaveCount(0);
 await page.reload();await expect(page.getByText(/Next review ·.*90 cards/)).toBeVisible();
 expect(fixture.startRequests).toHaveLength(0);expect(fixture.gradeRequests).toHaveLength(0);
});

test('an empty signed-in target stays empty instead of opening cards from another scope',async({page})=>{
 const fixture=await reviewFixture(page,{count:1,otherPath:true});await page.clock.setFixedTime(NOW);
 await page.goto(live('/review/run?target=checkpoint&id='+id(99)));
 await expect(page.getByRole('alert')).toHaveText('There are no eligible cards in this review selection.');
 await expect(page.getByRole('article',{name:'Review card'})).toHaveCount(0);
 await expect(page.getByRole('button',{name:/Show answer/})).toHaveCount(0);
 expect(fixture.runs).toHaveLength(0);expect(fixture.gradeRequests).toHaveLength(0);
});

test('a scoped link cannot resume an unrelated round before its release capability is available',async({page})=>{
 const fixture=await reviewFixture(page,{count:23,paused:true,otherPath:true,released:false});
 fixture.runs[0].status='running';await page.clock.setFixedTime(NOW);
 await page.goto(live('/review/run?target=path&id='+id(11)));
 await expect(page.getByRole('alert')).toHaveText('This review selection is not available yet. Reconnect and try again.');
 await expect(page.getByRole('article',{name:'Review card'})).toHaveCount(0);
 await expect(page.getByRole('progressbar',{name:'Review progress'})).toHaveCount(0);
 expect(fixture.startRequests).toHaveLength(0);expect(fixture.gradeRequests).toHaveLength(0);
});

test('changing signed-in scopes opens a separate frozen round and leaves the prior checkpoint intact',async({page})=>{
 const fixture=await reviewFixture(page,{count:23,otherPath:true});await page.clock.setFixedTime(NOW);
 await page.goto(live('/review/run?target=checkpoint&id='+fixture.checkpointId));
 await expect(page.getByRole('progressbar',{name:'Review progress'})).toHaveText('1 of 4');
 await page.getByRole('button',{name:/Show answer/}).click();await page.getByRole('button',{name:/^Good/}).click();
 await expect(page.getByRole('progressbar',{name:'Review progress'})).toHaveText('2 of 4');
 const first=fixture.runs[0],members=first.items.map(item=>item.card_id);
 await page.getByRole('button',{name:'Leave',exact:true}).click();
 await expect(page.getByRole('main',{name:'Review',exact:true})).toBeVisible();
 await page.evaluate(hash=>{window.location.hash=hash;},'/review/run?target=path&id='+id(11));
 await expect(page.getByText('Algebra',{exact:true})).toBeVisible();
 await expect(page.getByRole('progressbar',{name:'Review progress'})).toHaveText('1 of 1');
 await expect(page.getByRole('article',{name:'Review card'})).toContainText('Other path question 24');
 expect(fixture.runs).toHaveLength(2);expect(first).toMatchObject({position:1,status:'paused'});
 expect(first.items.map(item=>item.card_id)).toEqual(members);
 expect(fixture.runs[1].items[0].card_id).toBe(fixture.records.at(-1)!.card.id);
});

test('an account switch hides an uncertain grade and only its original owner can replay it',async({page})=>{
 const fixture=await reviewFixture(page,{count:1,loseGradeAck:true});await page.clock.setFixedTime(NOW);
 await page.goto(live('/review/run?target=path&id='+fixture.pathId));
 await page.getByRole('button',{name:/Show answer/}).click();await page.getByRole('button',{name:/^Good/}).click();
 await expect(page.getByRole('button',{name:'Retry grade confirmation'})).toBeVisible();
 const operation=fixture.gradeRequests[0],run=fixture.runs[0];
 await fixture.switchOwner(fixture.otherOwner);
 await expect(page.getByRole('heading',{name:'No review in progress'})).toBeVisible();
 await expect(page.getByRole('button',{name:'Retry grade confirmation'})).toHaveCount(0);
 await expect(page.getByText('Topology question 1',{exact:true})).toHaveCount(0);
 await page.reload();await expect(page.getByRole('heading',{name:'No review in progress'})).toBeVisible();
 expect(fixture.gradeRequests).toHaveLength(1);
 await fixture.switchOwner(fixture.ownerId);
 await expect(page.getByText('Round saved. 1 graded; 0 skipped.',{exact:true})).toBeVisible();
 expect(fixture.gradeRequests).toEqual([operation,operation]);expect(fixture.reviewCount()).toBe(1);
 expect(run.items[0]).toMatchObject({state:'graded',review_id:1});expect(fixture.records[0].card.reps).toBe(4);
});
