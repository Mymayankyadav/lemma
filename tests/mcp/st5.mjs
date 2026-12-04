// ST-5 SQL integration: run against isolated PostgreSQL, never the owner's data.
import assert from 'node:assert/strict'
import {readFile} from 'node:fs/promises'
const {PGlite}=await import(process.env.PGLITE_MODULE || '@electric-sql/pglite')
const db=new PGlite()
const owner='11111111-1111-1111-1111-111111111111'
const other='99999999-9999-9999-9999-999999999999'
const q=async(sql)=>(await db.query(sql)).rows
try {
 await db.exec([
  'create role authenticated; create role anon; create role service_role;',
  'create schema auth;',
  "create function auth.uid() returns uuid language sql as $$ select nullif(current_setting('test.uid',true),'')::uuid $$;",
  'grant usage on schema auth to authenticated;',
  'grant execute on function auth.uid() to authenticated;',
  'create table public.subjects(id uuid primary key,user_id uuid,name text,glyph text,hue text,position int);',
  'create table public.projects(id uuid primary key,user_id uuid,subject_id uuid,slug text,title text,status text,pinned boolean,system boolean,target_date date,target_label text,last_activity_at timestamptz);',
  'create table public.checkpoints(id uuid primary key,user_id uuid,project_id uuid,code text,title text,position int,status text,current_step int,steps jsonb,objective text,stage text,due_on date);',
  'create table public.checkpoint_prereqs(user_id uuid,checkpoint_id uuid,prereq_id uuid);',
  'create table public.notes(id uuid primary key,user_id uuid,project_id uuid,checkpoint_id uuid,no bigint,front text,back text,type text,kind text,status text);',
  'create table public.cards(id uuid primary key,user_id uuid,note_id uuid,state int,due timestamptz);',
  'create table public.sessions(id uuid primary key,user_id uuid,project_id uuid,checkpoint_id uuid,number int,resume_step int,resume_question text,last_activity_at timestamptz,state text,started_at timestamptz,minutes int);',
  'create table public.sources(id uuid primary key,user_id uuid,project_id uuid,title text,position int);',
  'create table public.card_comments(id uuid primary key,user_id uuid,note_id uuid,status text);',
  'create table public.settings(user_id uuid primary key,reviews_per_day int,new_per_day int,time_zone text,rollover_hour int);',
  'create table public.reviews(id uuid primary key,user_id uuid,state_before int,undone_at timestamptz,reviewed_at timestamptz,rating int,confidence text,duration_ms int);',
  'create table public.proposals(id uuid primary key,user_id uuid,status text);',
  'create table public.session_events(id uuid primary key,user_id uuid,kind text,outcome text,created_at timestamptz);',
  'create table public.concepts(id uuid primary key,user_id uuid,name text);',
  'create table public.misconceptions(id uuid primary key,user_id uuid,concept_id uuid,label text,times int);',
  'grant usage on schema public to authenticated;',
  'grant select on all tables in schema public to authenticated;'
 ].join('\n'))
 // The review_items RPC returns the existing ReviewItem/CardState contract.
 // Keep the isolated schema faithful to those columns before loading SQL.
 await db.exec([
  'alter table public.notes add column session_id uuid, add column source_id uuid, add column concept_id uuid, add column page_label text;',
  'alter table public.cards add column ord integer default 0, add column stability real default 0, add column difficulty real default 0, add column last_review timestamptz, add column step integer default 0, add column reps integer default 0, add column lapses integer default 0;',
  'alter table public.sources add column short text;',
  'alter table public.concepts add column slug text;'
 ].join('\n'))
 for(const name of ['subjects','projects','checkpoints','checkpoint_prereqs','notes','cards','sessions','sources','card_comments','settings','reviews','proposals','session_events','concepts','misconceptions']){
  await db.exec('alter table public.'+name+' enable row level security; create policy owner_read on public.'+name+' for select to authenticated using(user_id=(select auth.uid()));')
 }
 await db.exec(await readFile(new URL('../../supabase/migrations/20261031012600_st5_paged_reads.sql',import.meta.url),'utf8'))
 await db.exec(await readFile(new URL('../../supabase/migrations/20261105153000_fix_review_items_prequota.sql',import.meta.url),'utf8'))
 await db.exec(await readFile(new URL('../../supabase/migrations/20261102104500_notification_review_items.sql',import.meta.url),'utf8'))
 await db.exec(await readFile(new URL('../../supabase/migrations/20261031142000_fix_524_deleted_cards_page.sql',import.meta.url),'utf8'))
 await db.exec(await readFile(new URL('../../supabase/migrations/20261031124500_home_review_outlook.sql',import.meta.url),'utf8'))
 await db.exec(await readFile(new URL('../../supabase/migrations/20261218022500_bug_1760_review_selection_decks.sql',import.meta.url),'utf8'))
 await db.exec([
  "insert into public.subjects values ('22222222-2222-2222-2222-222222222222','11111111-1111-1111-1111-111111111111','Algebra','∫','amber',0),('66666666-6666-6666-6666-666666666666','99999999-9999-9999-9999-999999999999','Private','X','slate',0);",
  "insert into public.projects values ('33333333-3333-3333-3333-333333333333','11111111-1111-1111-1111-111111111111','22222222-2222-2222-2222-222222222222','algebra','Algebra','active',true,false,'2027-01-01','Exam',now()),('44444444-4444-4444-4444-444444444444','11111111-1111-1111-1111-111111111111','22222222-2222-2222-2222-222222222222','archive','Archive','archived',false,false,null,null,now()-interval '1 day'),('55555555-5555-5555-5555-555555555555','11111111-1111-1111-1111-111111111111','22222222-2222-2222-2222-222222222222','system','System','active',false,true,null,null,now()),('66666666-6666-6666-6666-666666666666','99999999-9999-9999-9999-999999999999','66666666-6666-6666-6666-666666666666','private','Private','active',false,false,null,null,now());",
  'insert into public.checkpoints values '+
   "('77777777-7777-7777-7777-777777777771','11111111-1111-1111-1111-111111111111','33333333-3333-3333-3333-333333333333','CP1','Start',1,'demonstrated',1,'[\"Read\"]','Definitions'),"+
   "('77777777-7777-7777-7777-777777777772','11111111-1111-1111-1111-111111111111','33333333-3333-3333-3333-333333333333','CP2','Groups',2,'in_progress',2,'[\"Read\",\"Prove\",\"Practice\"]','Prove closure'),"+
   "('77777777-7777-7777-7777-777777777773','11111111-1111-1111-1111-111111111111','33333333-3333-3333-3333-333333333333','CP3','Rings',3,'not_started',0,'[\"Read\"]','Study rings');",
  "insert into public.checkpoint_prereqs values('11111111-1111-1111-1111-111111111111','77777777-7777-7777-7777-777777777773','77777777-7777-7777-7777-777777777772');",
  "insert into public.sources(id,user_id,project_id,title,position) values('aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaab','11111111-1111-1111-1111-111111111111','33333333-3333-3333-3333-333333333333','Textbook',0);",
  "insert into public.sessions(id,user_id,project_id,checkpoint_id,number,resume_step,resume_question,last_activity_at,state) values('aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa','11111111-1111-1111-1111-111111111111','33333333-3333-3333-3333-333333333333','77777777-7777-7777-7777-777777777772',3,2,'Why closure?',now(),'open');",
  "insert into public.notes(id,user_id,project_id,checkpoint_id,no,front,back,type,kind,status) values('88888888-8888-8888-8888-888888888881','11111111-1111-1111-1111-111111111111','33333333-3333-3333-3333-333333333333','77777777-7777-7777-7777-777777777772',12,'A % literal','Back with _ literal','basic','theorem','active'),('88888888-8888-8888-8888-888888888882','11111111-1111-1111-1111-111111111111','33333333-3333-3333-3333-333333333333',null,13,'Fresh note','Answer','basic','why','active'),('88888888-8888-8888-8888-888888888883','99999999-9999-9999-9999-999999999999','66666666-6666-6666-6666-666666666666',null,14,'Private %','Hidden','basic','why','active');",
  "insert into public.cards(id,user_id,note_id,state,due) values('bbbbbbbb-bbbb-bbbb-bbbb-bbbbbbbbbbb1','11111111-1111-1111-1111-111111111111','88888888-8888-8888-8888-888888888881',2,now()-interval '1 hour'),('bbbbbbbb-bbbb-bbbb-bbbb-bbbbbbbbbbb2','11111111-1111-1111-1111-111111111111','88888888-8888-8888-8888-888888888882',0,now()),('bbbbbbbb-bbbb-bbbb-bbbb-bbbbbbbbbbb3','99999999-9999-9999-9999-999999999999','88888888-8888-8888-8888-888888888883',2,now()-interval '1 hour');",
  "insert into public.card_comments values('cccccccc-cccc-cccc-cccc-cccccccccccc','11111111-1111-1111-1111-111111111111','88888888-8888-8888-8888-888888888881','open');",
  "insert into public.settings values('11111111-1111-1111-1111-111111111111',200,20,'UTC',4),('99999999-9999-9999-9999-999999999999',200,20,'UTC',4);",
  "insert into public.proposals values('dddddddd-dddd-dddd-dddd-dddddddddddd','11111111-1111-1111-1111-111111111111','pending');"
 ].join('\n'))
 await db.exec("select set_config('test.uid','"+owner+"',false); set role authenticated;")
 const outlook=(await q('select public.home_review_outlook() as data'))[0].data
 assert.equal(outlook.forecast.length,7,'forecast is seven bounded days')
 assert.equal(outlook.decks.length,1,'deck tree excludes archived, system and foreign projects')
 assert.equal(outlook.forecast[0].due,1,'due review card counts on today')
 assert.equal(outlook.forecast.reduce((n,d)=>n+d.due,0),1,'new and private cards excluded')
 console.log('PASS FIX-484b one owner-scoped review outlook RPC with seven-day forecast')
 const summaries=(await q('select public.project_summaries() item')).map(x=>x.item)
 assert.equal(summaries.length,2)
 const project=summaries.find(x=>x.slug==='algebra')
 assert.equal(project.total,3);assert.equal(project.done,1)
 assert.equal(project.current.code,'CP2');assert.equal(project.current.stepsTotal,3)
 assert.equal(project.cardsCount,2);assert.deepEqual(project.sourceTitles,['Textbook'])
 // Unstaged plans must be grouped by checkpoint order, not returned as 36 ticks.
 assert.deepEqual(project.stageProgress.map(x=>x.label),['CP1–CP3'])
 assert.equal(project.stageProgress[0].done,1)
 assert.equal(project.stageProgress[0].total,3)
 assert.equal(project.stageProgress[0].schedule,'unscheduled')
 assert.equal(project.scheduleHeadline,'Dates planned')
 // Explicit stages keep their names and include overdue counts without extra RPCs.
 await db.exec('reset role')
 await db.exec("update public.checkpoints set stage=case when code in ('CP1','CP2') then 'Basics' else 'Rings' end, due_on=case when code='CP3' then current_date-1 else current_date+2 end where project_id='33333333-3333-3333-3333-333333333333'")
 await db.exec('set role authenticated')
 const staged=(await q('select public.project_summaries() item')).map(x=>x.item).find(x=>x.slug==='algebra')
 assert.deepEqual(staged.stageProgress.map(x=>x.label),['Basics','Rings'])
 assert.deepEqual(staged.stageProgress.map(x=>x.total),[2,1])
 assert.deepEqual(staged.stageProgress.map(x=>x.done),[1,0])
 assert.deepEqual(staged.stageProgress.map(x=>x.schedule),['dated','behind'])
 assert.equal(staged.stageProgress[1].overdue,1)
 assert.equal(staged.scheduleHeadline,'1 overdue')
 assert.equal(summaries.some(x=>x.slug==='system'||x.slug==='private'),false)
 console.log('PASS ST-5 project summaries, checkpoint progress, counts and RLS')
 const percent=(await q("select public.search_cards_page('%',null,50,0) item")).map(x=>x.item)
 assert.deepEqual(percent.map(x=>x.noteNo),[12]);assert.equal(percent[0].openComments,1)
 const underscore=(await q("select public.search_cards_page('_',null,50,0) item")).map(x=>x.item)
 assert.deepEqual(underscore.map(x=>x.noteNo),[12])
 assert.equal((await q("select count(*)::int n from public.search_cards_page('',null,50,50)"))[0].n,0)
 console.log('PASS ST-5 literal search, comments and bounded pages')

 // D6: filters run in SQL *before* paging, and never return another owner.
 const filtered=(args)=>q('select public.search_cards_filtered_page('+args+') item')
 const pageAll=(await filtered("'',null,null,null,null,null,0")).map(x=>x.item)
 assert.deepEqual(pageAll.map(x=>x.noteNo),[13,12])
 assert.deepEqual((await filtered("'%',null,null,null,null,null,0")).map(x=>x.item.noteNo),[12])
 assert.deepEqual((await filtered("'',null,'CP2',null,null,null,0")).map(x=>x.item.noteNo),[12])
 assert.deepEqual((await filtered("'',null,null,0,null,null,0")).map(x=>x.item.noteNo),[13])
 assert.deepEqual((await filtered("'',null,null,2,null,null,0")).map(x=>x.item.noteNo),[12])
 assert.deepEqual((await filtered("'',null,null,null,'active',true,0")).map(x=>x.item.noteNo),[12])
 assert.deepEqual((await filtered("'',null,null,null,'active',false,0")).map(x=>x.item.noteNo),[13])
 assert.deepEqual((await filtered("'',null,null,null,'suspended',null,0")).map(x=>x.item.noteNo),[])
 assert.deepEqual((await filtered("'',null,null,null,null,null,1")).map(x=>x.item.noteNo),[12])
 assert.deepEqual((await filtered("'','private',null,null,null,null,0")).map(x=>x.item.noteNo),[])
 await db.exec("select set_config('test.uid','"+other+"',false)")
 assert.deepEqual((await filtered("'',null,null,null,null,null,0")).map(x=>x.item.noteNo),[14])
 await db.exec("select set_config('test.uid','"+owner+"',false)")
 console.log('PASS ST-5 filtered card pages, stable offsets and owner isolation')

 const home=(await q('select public.home_summary() result'))[0].result
 assert.deepEqual(home.projects.map(x=>x.slug),['algebra'])
 assert.equal(home.due,2);assert.equal(home.pendingProposals,1)
 assert.equal(home.resume.checkpointCode,'CP2');assert.equal(home.resume.step,2)
 assert.equal(home.resume.question,'Why closure?');assert.equal(home.resume.objective,'Prove closure')
 console.log('PASS ST-5 Today resume, due quotas and archive exclusion')
 const deck=(await q('select public.deck_tree() item')).map(x=>x.item)
 assert.equal(deck.length,1)
 assert.equal(deck[0].key,'project:algebra')
 assert.equal(deck[0].due,2)
 assert.deepEqual(deck[0].children.map(x=>x.key),['cp:algebra:CP2'])
 assert.deepEqual(deck[0].children.map(x=>x.due),[1])
 console.log('PASS ST-5 deck hierarchy, daily due counts and unassigned notes')
 // Review must fetch only the selected daily queue, not the 30,000-card
 // library or historical review rows. Filters apply before daily quotas.
 const review=async(args)=>q('select public.review_items('+args+') item')
 const queue=(await review("array[]::text[],null,null,true,false")).map(x=>x.item)
 assert.deepEqual(queue.map(x=>x.noteNo),[12,13])
 assert.equal(queue[0].projectSlug,'algebra')
 assert.equal(queue[0].checkpointCode,'CP2')
 assert.equal(queue[0].state.state,2)
 assert.equal(queue[0].state.step,0)
 assert.equal(queue[1].state.state,0)
 assert.equal(queue[0].front,'A % literal')
 assert.deepEqual((await review("array['cp:algebra:CP2'],null,null,true,false")).map(x=>x.item.noteNo),[12])
 assert.deepEqual((await review("array[]::text[],null,null,false,false")).map(x=>x.item.noteNo),[12])
 assert.deepEqual((await review("array[]::text[],null,null,true,true")).map(x=>x.item.noteNo),[13])
 assert.deepEqual((await review("array[]::text[],null,'missing',true,false")).map(x=>x.item.noteNo),[])
 await db.exec("select set_config('test.uid','"+other+"',false)")
 assert.deepEqual((await review("array[]::text[],null,null,true,false")).map(x=>x.item.noteNo),[14])
 await db.exec("select set_config('test.uid','"+owner+"',false)")
 // Two scheduled siblings from one note must yield one review item.
 await db.exec('reset role')
 await db.exec("insert into public.cards(id,user_id,note_id,state,due) values('bbbbbbbb-bbbb-bbbb-bbbb-bbbbbbbbbbb6','"+owner+"','88888888-8888-8888-8888-888888888881',2,now()-interval '2 hours')")
 await db.exec('set role authenticated')
 const siblingSafe=(await review("array[]::text[],null,null,true,false")).map(x=>x.item)
 assert.deepEqual(siblingSafe.map(x=>x.noteNo),[12,13])
 assert.equal(siblingSafe.filter(x=>x.noteNo===12).length,1)
  console.log('PASS ST-5 bounded Review queue, filters, state and owner isolation')


 await db.exec('reset role')
 await db.exec("update public.settings set reviews_per_day=1,new_per_day=0 where user_id='"+owner+"'")
 await db.exec('set role authenticated')
 assert.equal((await q('select public.home_summary() result'))[0].result.due,1)
 assert.equal((await review("array[]::text[],null,null,true,false")).length,1)
 await db.exec("select set_config('test.uid','"+other+"',false)")
 const privateHome=(await q('select public.home_summary() result'))[0].result
 assert.deepEqual(privateHome.projects.map(x=>x.slug),['private'])
 assert.equal(privateHome.pendingProposals,0);assert.equal(privateHome.due,1)
 const privateOutlook=(await q('select public.home_review_outlook() as data'))[0].data
 assert.deepEqual(privateOutlook.decks.map(x=>x.key),['project:private'],
  'cross-owner outlook must not expose the other owner deck')
 console.log('PASS ST-5 review caps and cross-owner isolation')

 // Scale regression: 100 unstaged checkpoints must produce 13 bounded groups,
 // not 100 barcode ticks or a second checkpoint download.
 await db.exec('reset role')
 await db.exec([
  "insert into public.projects values ('12121212-1212-1212-1212-121212121212','11111111-1111-1111-1111-111111111111','22222222-2222-2222-2222-222222222222','long-plan','Long plan','active',false,false,null,null,now());",
  "insert into public.checkpoints(id,user_id,project_id,code,title,position,status,current_step,steps,objective) select md5('stress-cp-'||n::text)::uuid,'11111111-1111-1111-1111-111111111111','12121212-1212-1212-1212-121212121212','CP'||n,'Checkpoint '||n,n,'not_started',0,jsonb_build_array('Read'),'Study' from generate_series(1,100) n;"
 ].join('\n'))
 await db.exec("select set_config('test.uid','"+owner+"',false); set role authenticated;")
 const longPlan=(await q('select public.project_summaries() item')).map(x=>x.item).find(x=>x.slug==='long-plan')
 assert.equal(longPlan.total,100)
 assert.equal(longPlan.stageProgress.length,13)
 assert.equal(longPlan.stageProgress[0].label,'CP1–CP8')
 assert.equal(longPlan.stageProgress.at(-1).label,'CP97–CP100')
 assert.ok(longPlan.stageProgress.every(x=>x.total<=8))
 await db.exec('reset role')
 await db.exec("update public.checkpoints set stage='Stage ' || (1 + floor((position-1)/7))::int where project_id='12121212-1212-1212-1212-121212121212'")
 await db.exec('set role authenticated')
 const stagedLong=(await q('select public.project_summaries() item')).map(x=>x.item).find(x=>x.slug==='long-plan')
 assert.equal(stagedLong.stageProgress.length,15)
 assert.equal(stagedLong.stageProgress[0].label,'Stage 1')
 assert.equal(stagedLong.stageProgress.at(-1).label,'Stage 15')
 console.log('PASS ST-5 100-checkpoint automatic groups and 15-stage summaries')

 // Populate historical metrics only after the earlier Today/deck quota assertions.
 await db.exec('reset role')
 await db.exec([
  "insert into public.sessions(id,user_id,project_id,checkpoint_id,number,resume_step,resume_question,last_activity_at,state,started_at,minutes) values('aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaa1','11111111-1111-1111-1111-111111111111','33333333-3333-3333-3333-333333333333',null,4,null,null,now(),'ended',now()-interval '10 minutes',45);",
  "insert into public.reviews values('bbbbbbbb-bbbb-bbbb-bbbb-bbbbbbbbbbb4','11111111-1111-1111-1111-111111111111',2,null,now()-interval '10 minutes',3,'sure',1800),('bbbbbbbb-bbbb-bbbb-bbbb-bbbbbbbbbbb5','99999999-9999-9999-9999-999999999999',2,null,now()-interval '10 minutes',1,'guess',2000);",
  "insert into public.session_events values('eeeeeeee-eeee-eeee-eeee-eeeeeeeeeeee','11111111-1111-1111-1111-111111111111','evidence','demonstrated',now()-interval '10 minutes');",
  "insert into public.concepts(id,user_id,name) values('ffffffff-ffff-ffff-ffff-ffffffffffff','11111111-1111-1111-1111-111111111111','Groups');",
  "insert into public.misconceptions values('eeeeeeee-eeee-eeee-eeee-eeeeeeeeeeef','11111111-1111-1111-1111-111111111111','ffffffff-ffff-ffff-ffff-ffffffffffff','Closure',3);"
 ].join('\n'))
 await db.exec("select set_config('test.uid','"+owner+"',false); set role authenticated;")
 const insights=(await q('select public.insights(7) result'))[0].result
 assert.equal(insights.days,7)
 assert.equal(insights.reviewDays.length,7)
 assert.equal(insights.reviews,1);assert.equal(insights.right,1)
 assert.equal(insights.reviewDays.reduce((sum,d)=>sum+d.good,0),1)
 assert.deepEqual(insights.calibration.map(x=>x.confidence),['sure','unsure','guess'])
 assert.deepEqual(insights.calibration.map(x=>x.total),[1,0,0])
 assert.equal(insights.sessions,1);assert.equal(insights.minutes,45)
 assert.equal(insights.typicalSession,45)
 assert.equal(insights.subjectMinutes.length,1)
 assert.equal(insights.subjectMinutes[0].subject.name,'Algebra')
 assert.equal(insights.subjectMinutes[0].minutes,45)
 assert.equal(insights.checkpointDays.length,28)
 assert.equal(insights.checkpointDays.reduce((sum,d)=>sum+d.demonstrated,0),1)
 assert.deepEqual(insights.mostRevisited,{label:'Closure',times:3,conceptName:'Groups'})
 assert.equal((await q('select public.insights(900) result'))[0].result.reviewDays.length,90)
 await db.exec("select set_config('test.uid','"+other+"',false)")
 const otherInsights=(await q('select public.insights(7) result'))[0].result
 assert.equal(otherInsights.reviews,1);assert.equal(otherInsights.right,0)
 assert.equal(otherInsights.sessions,0);assert.equal(otherInsights.minutes,0)
 assert.equal(otherInsights.mostRevisited,null)
 assert.deepEqual(otherInsights.subjectMinutes,[])
 console.log('PASS ST-5 bounded Insights aggregates, study metrics and owner isolation')

 // Large library: pagination is capped at 50, ordered consistently, and
 // does not fetch the remaining 70 rows until requested.
 await db.exec('reset role')
 await db.exec("insert into public.notes(id,user_id,project_id,checkpoint_id,no,front,back,type,kind,status) "+
  "select md5('st5-page-note-'||n::text)::uuid,'"+owner+"','12121212-1212-1212-1212-121212121212',null,1000+n,"+
  "'Paged card '||n,'Answer','basic','why','active' from generate_series(1,120) n")
 await db.exec("select set_config('test.uid','"+owner+"',false); set role authenticated;")
 const pageAt=async(offset)=>(await q("select public.search_cards_filtered_page('', 'long-plan', null, null, null, null, "+offset+") item")).map(x=>x.item)
 const firstPage=await pageAt(0),secondPage=await pageAt(50),thirdPage=await pageAt(100)
 assert.deepEqual([firstPage.length,secondPage.length,thirdPage.length,(await pageAt(150)).length],[50,50,20,0])
 assert.equal(firstPage[0].noteNo,1120)
 assert.equal(firstPage.at(-1).noteNo,1071)
 assert.equal(secondPage[0].noteNo,1070)
 assert.equal(thirdPage.at(-1).noteNo,1001)
 console.log('PASS ST-5 120-card library uses stable bounded 50-row pages')
 // AUDIT #524 regression-first: soft-deleted notes must never occupy default
 // pages; suspended notes remain visible in All. The 55 tombstones outnumber
 // a full page, so filtering after LIMIT/OFFSET would yield sparse pages.
 await db.exec('reset role')
 await db.exec("insert into public.notes(id,user_id,project_id,checkpoint_id,no,front,back,type,kind,status) "+
  "select md5('st5-deleted-note-'||n::text)::uuid,'"+owner+"','12121212-1212-1212-1212-121212121212',null,2000+n,"+
  "'Deleted card '||n,'Hidden','basic','why','deleted' from generate_series(1,55) n")
 await db.exec("insert into public.notes(id,user_id,project_id,checkpoint_id,no,front,back,type,kind,status) "+
  "values(md5('st5-suspended-note')::uuid,'"+owner+"','12121212-1212-1212-1212-121212121212',null,2100,"+
  "'Suspended card','Retained','basic','why','suspended')")
 await db.exec('set role authenticated')
 const defaultDense=[await pageAt(0),await pageAt(50),await pageAt(100)]
 assert.deepEqual(defaultDense.map(page=>page.length),[50,50,21],
  'default All must filter deleted notes before paging')
 assert.equal(defaultDense[0][0].noteNo,2100,
  'suspended notes remain visible in All')
 assert.equal(defaultDense[0][1].noteNo,1120)
 assert.equal(defaultDense[1][0].noteNo,1071)
 assert.equal(defaultDense[2].at(-1).noteNo,1001)
 assert.ok(defaultDense.flat().every(note=>note.status!=='deleted'))
 const deletedPage=async(offset)=>(await filtered("'','long-plan',null,null,'deleted',null,"+offset)).map(x=>x.item)
 assert.deepEqual([(await deletedPage(0)).length,(await deletedPage(50)).length],[50,5])
 assert.ok((await deletedPage(0)).every(note=>note.status==='deleted'))
 assert.deepEqual((await filtered("'Deleted card','long-plan',null,null,null,null,0")).map(x=>x.item),[])
 assert.deepEqual((await filtered("'','long-plan',null,null,'suspended',null,0")).map(x=>x.item.noteNo),[2100])
 assert.equal((await filtered("'','long-plan',null,null,'active',null,0")).length,50)
 assert.equal((await filtered("'','long-plan',null,null,'active',null,100")).length,20)
 await db.exec("select set_config('test.uid','"+other+"',false)")
 assert.deepEqual((await deletedPage(0)).map(x=>x.noteNo),[])
 await db.exec("select set_config('test.uid','"+owner+"',false)")
 console.log('PASS AUDIT #524 deleted-note exclusion, dense 50-row paging and explicit status isolation')






 // ST-5/E1 extreme-library acceptance: even with 60 active projects and
 // 100 checkpoints each, Today and Insights must transfer < 200 kB.
 // Build the fixture in the isolated PostgreSQL database, never production.
 await db.exec('reset role')
 await db.exec([
  "insert into public.projects(id,user_id,subject_id,slug,title,status,pinned,system,last_activity_at) select md5('st5-scale-project-'||n)::uuid,'"+owner+"','22222222-2222-2222-2222-222222222222','scale-'||n,'Scale project '||n,'active',false,false,now() from generate_series(1,58) n;",
  "insert into public.checkpoints(id,user_id,project_id,code,title,position,status,current_step,steps,objective) select md5('st5-scale-checkpoint-'||p.n||'-'||c.n)::uuid,'"+owner+"',md5('st5-scale-project-'||p.n)::uuid,'CP'||c.n,'Checkpoint '||c.n,c.n,'not_started',0,jsonb_build_array('Read'),'Study' from generate_series(1,58) p(n) cross join generate_series(1,100) c(n);"
 ].join('\n'))
 await db.exec("select set_config('test.uid','"+owner+"',false); set role authenticated;")
 const scaleSummaries=(await q('select public.project_summaries() item')).map(x=>x.item)
 assert.equal(scaleSummaries.filter(x=>x.status==='active').length,60)
 assert.ok(scaleSummaries.filter(x=>x.slug.startsWith('scale-')).every(x=>x.stageProgress.length===13))
 const scaleHome=(await q('select public.home_summary() result'))[0].result
 assert.equal(scaleHome.projects.length,60)
 assert.ok(Buffer.byteLength(JSON.stringify(scaleHome),'utf8')<200000,
  'Today aggregate must transfer under 200 kB')
 assert.ok(!scaleHome.projects.some(x=>'sourceTitles' in x),
  'Today excludes source-title arrays')
 // A project may have 100 checkpoints but zero due. The deck RPC must
 // return only due checkpoint children, not download the entire plan tree.
 const scaleDeck=(await q('select public.deck_tree() item')).map(x=>x.item)
 assert.equal(scaleDeck.length,60)
 assert.ok(scaleDeck.every(p=>p.children.every(c=>c.due>0)))
 assert.ok(scaleDeck.filter(p=>p.key.startsWith('project:scale-'))
  .every(p=>p.children.length===0))
 assert.ok(Buffer.byteLength(JSON.stringify(scaleDeck),'utf8')<200000,
  'Review deck tree must remain bounded for 60 projects / 6,000 checkpoints')
 const scaleOutlook=(await q('select public.home_review_outlook() as data'))[0].data
 assert.equal(scaleOutlook.forecast.length,7)
 assert.ok(Buffer.byteLength(JSON.stringify(scaleOutlook),'utf8')<200000,
  'Today outlook aggregate must remain under 200 kB at 60 projects / 6,000 checkpoints')
 const scaleQueue=(await q("select public.review_items(array[]::text[],null,null,true,false) item")).map(x=>x.item)
 assert.ok(scaleQueue.length<=1, 'Review queue respects the daily quota')
 assert.ok(Buffer.byteLength(JSON.stringify(scaleQueue),'utf8')<200000,
  'Review queue must not transfer 30,000 card bodies')
  const scaleInsights=(await q('select public.insights(90) result'))[0].result
 assert.ok(Buffer.byteLength(JSON.stringify(scaleInsights),'utf8')<200000,
  'Insights aggregate must transfer under 200 kB')
 console.log('PASS ST-5 60-project/5,900-checkpoint aggregate transfer budgets')


 // NOTIF-7a: a notification's one-shot N read must not be pre-truncated by
 // the saved reviews_per_day=3 goal. Ordinary Start stays at three, and
 // neither path changes settings or fetches another owner's cards.
 await db.exec('reset role')
 // Earlier Insights assertions deliberately inserted a same-day answer;
 // isolate this queue-contract fixture from that completed scenario.
 await db.exec("update public.reviews set undone_at=now() where user_id='"+owner+"' and undone_at is null")
 await db.exec("update public.settings set reviews_per_day=3,new_per_day=0 where user_id='"+owner+"'")
 await db.exec(
  "insert into public.notes(id,user_id,project_id,checkpoint_id,no,front,back,type,kind,status) "+
  "select md5('notif7-note-'||n)::uuid,'"+owner+"','33333333-3333-3333-3333-333333333333',null,3000+n,"+
  "'Notification review '||n,'Answer','basic','why','active' from generate_series(1,5) n"
 )
 await db.exec(
  "insert into public.cards(id,user_id,note_id,state,due) "+
  "select md5('notif7-card-'||n)::uuid,'"+owner+"',md5('notif7-note-'||n)::uuid,2,now()-interval '1 hour' "+
  "from generate_series(1,5) n"
 )
 await db.exec("select set_config('test.uid','"+owner+"',false); set role authenticated;")
 const ordinaryThree=(await review("array[]::text[],null,null,true,false")).map(x=>x.item)
 const oneShot=async(count,decks="array[]::text[]")=>
  (await q("select public.notification_review_items("+count+","+decks+",null,null,true,false) item")).map(x=>x.item)
 const notifiedFive=await oneShot(5)
 assert.equal(ordinaryThree.length,3,'ordinary Start retains the saved quota')
 assert.equal(notifiedFive.length,5,'Review 5 bypasses only the one-shot daily review quota')
 assert.deepEqual(notifiedFive.slice(0,3).map(x=>x.cardId),ordinaryThree.map(x=>x.cardId),
  'the notification round preserves the ordinary due-order prefix')
 assert.equal((await oneShot(0)).length,1,'invalid zero request is bounded to one')
 assert.deepEqual((await oneShot(5,"array['project:algebra']")).map(x=>x.cardId),
  notifiedFive.map(x=>x.cardId),'project filter retains the original queue order')
 assert.deepEqual(await oneShot(5,"array['project:private']"),[],
  'a filter for another owner never leaks private cards')
 assert.equal((await q("select reviews_per_day n from public.settings where user_id='"+owner+"'"))[0].n,3,
  'notification read never persists a daily quota override')
 await db.exec("select set_config('test.uid','"+other+"',false)")
 const foreignRound=await oneShot(5)
 assert.ok(foreignRound.length<=1)
 assert.ok(foreignRound.every(x=>x.projectSlug==='private'),
  'auth.uid owner isolation holds for notification rounds')
 await db.exec("select set_config('test.uid','"+owner+"',false)")
 await db.exec('reset role')
 // More than 50 eligible notes prove that even a malicious oversized
 // p_count cannot transfer a 30k-card library to the browser.
 await db.exec(
  "insert into public.notes(id,user_id,project_id,checkpoint_id,no,front,back,type,kind,status) "+
  "select md5('notif7-scale-note-'||n)::uuid,'"+owner+"','33333333-3333-3333-3333-333333333333',null,4000+n,"+
  "'Extra due '||n,'Answer','basic','why','active' from generate_series(1,60) n"
 )
 await db.exec(
  "insert into public.cards(id,user_id,note_id,state,due) "+
  "select md5('notif7-scale-card-'||n)::uuid,'"+owner+"',md5('notif7-scale-note-'||n)::uuid,2,now()-interval '1 hour' "+
  "from generate_series(1,60) n"
 )
 await db.exec('set role authenticated')
 assert.equal((await oneShot(500)).length,50,'SQL caps even oversized requests at 50')
 assert.equal((await oneShot(50)).length,50)
 assert.equal((await oneShot(-2)).length,1,'negative requests cannot become unbounded')
 assert.equal((await review("array[]::text[],null,null,true,false")).length,3,
  'the ordinary RPC remains capped after a notification read')
 const grant=(await q("select prosecdef as definer from pg_proc where oid='public.notification_review_items(integer,text[],uuid,text,boolean,boolean)'::regprocedure"))[0]
 assert.equal(grant.definer,false,'notification RPC must run as security invoker')
 assert.equal((await q("select has_function_privilege('anon','public.notification_review_items(integer,text[],uuid,text,boolean,boolean)','EXECUTE') allowed"))[0].allowed,false)

 // AUDIT #746 regression: a filtered deck must receive its own first five
 // eligible cards, even when many earlier-priority cards exist in project A.
 // The filter must run before DISTINCT ON, new-card quota and p_count LIMIT.
 const projectB='abababab-abab-abab-abab-abababababab'
 const checkpointB='bcbcbcbc-bcbc-bcbc-bcbc-bcbcbcbcbcbc'
 const sessionB='cdcdcdcd-cdcd-cdcd-cdcd-cdcdcdcdcdcd'
 const conceptB='dededede-dede-dede-dede-dededededede'
 await db.exec('reset role')
 await db.exec(
  "insert into public.projects(id,user_id,subject_id,slug,title,status,pinned,system,last_activity_at) values('"+
  projectB+"','"+owner+"','22222222-2222-2222-2222-222222222222','notif-b','Notification B','active',false,false,now())"
 )
 await db.exec(
  "insert into public.checkpoints(id,user_id,project_id,code,title,position,status,current_step,steps,objective) values('"+
  checkpointB+"','"+owner+"','"+projectB+"','CP1','B checkpoint',1,'in_progress',0,'[]','Review')"
 )
 await db.exec(
  "insert into public.sessions(id,user_id,project_id,number,state,started_at,last_activity_at) values('"+
  sessionB+"','"+owner+"','"+projectB+"',1,'open',now(),now())"
 )
 await db.exec(
  "insert into public.concepts(id,user_id,name,slug) values('"+
  conceptB+"','"+owner+"','Notification concept','notif-topic')"
 )
 await db.exec(
  "insert into public.notes(id,user_id,project_id,checkpoint_id,no,front,back,type,kind,status,session_id,concept_id) "+
  "select md5('notif7-b-note-'||n)::uuid,'"+owner+"','"+projectB+"','"+checkpointB+"',5000+n,"+
  "'Project B due '||n,'Answer','basic','why','active','"+sessionB+"','"+conceptB+"' "+
  "from generate_series(1,5) n"
 )
 await db.exec(
  "insert into public.cards(id,user_id,note_id,state,due) "+
  "select md5('notif7-b-card-'||n)::uuid,'"+owner+"',md5('notif7-b-note-'||n)::uuid,2,now()-interval '10 minutes' "+
  "from generate_series(1,5) n"
 )
 await db.exec('set role authenticated')
 const filteredB=await oneShot(5,"array['project:notif-b']")
 assert.equal(filteredB.length,5,'project B has five due even after A fills the unfiltered first 50')
 assert.ok(filteredB.every(x=>x.projectSlug==='notif-b'))
 assert.deepEqual((await oneShot(5,"array['cp:notif-b:CP1']")).map(x=>x.cardId),
  filteredB.map(x=>x.cardId),'checkpoint filter is applied before N')
 const sessionBItems=(await q("select public.notification_review_items(5,array[]::text[],'"+
  sessionB+"',null,true,false) item")).map(x=>x.item)
 assert.deepEqual(sessionBItems.map(x=>x.cardId),filteredB.map(x=>x.cardId),
  'session filter is applied before N')
 const conceptBItems=(await q("select public.notification_review_items(5,array[]::text[],null,'notif-topic',true,false) item")).map(x=>x.item)
 assert.deepEqual(conceptBItems.map(x=>x.cardId),filteredB.map(x=>x.cardId),
  'concept filter is applied before N')
 await db.exec('reset role')
 await db.exec("update public.settings set new_per_day=5 where user_id='"+owner+"'")
 await db.exec(
  "insert into public.notes(id,user_id,project_id,checkpoint_id,no,front,back,type,kind,status) "+
  "select md5('notif7-new-note-'||n)::uuid,'"+owner+"','"+projectB+"','"+checkpointB+"',6000+n,"+
  "'Fresh B '||n,'Answer','basic','why','active' from generate_series(1,5) n"
 )
 await db.exec(
  "insert into public.cards(id,user_id,note_id,state,due) "+
  "select md5('notif7-new-card-'||n)::uuid,'"+owner+"',md5('notif7-new-note-'||n)::uuid,0,now() "+
  "from generate_series(1,5) n"
 )
 await db.exec('set role authenticated')
 const newOnly=(await q("select public.notification_review_items(5,array[]::text[],null,null,true,true) item")).map(x=>x.item)
 assert.equal(newOnly.length,5,'newOnly selects five eligible new cards after mature cards')
 assert.ok(newOnly.every(x=>x.state.state===0))
 const matureOnly=(await q("select public.notification_review_items(5,array[]::text[],null,null,false,false) item")).map(x=>x.item)
 assert.equal(matureOnly.length,5)
 assert.ok(matureOnly.every(x=>x.state.state!==0),'includeNew=false excludes fresh cards before N')
 await db.exec("select set_config('test.uid','"+other+"',false)")
 assert.deepEqual(await oneShot(5,"array['project:notif-b']"),[],
  'other owner cannot select project B by its public slug')
 await db.exec("select set_config('test.uid','"+owner+"',false)")
 // BUG #843: the ordinary daily quota must be applied AFTER all filters.
 // Project A has >50 earlier due cards; project B still has five matching
 // mature cards and five fresh cards. A three-card daily cap must choose
 // three matching B cards, not spend the cap on filtered-out A cards.
 const dailyB=(await review("array['project:notif-b'],null,null,false,false")).map(x=>x.item)
 assert.deepEqual(dailyB.map(x=>x.cardId),filteredB.slice(0,3).map(x=>x.cardId),
  'BUG #843: a deck gets three matching reviews even when earlier cards fill the global quota')
 const dailyCp=(await review("array['cp:notif-b:CP1'],null,null,false,false")).map(x=>x.item)
 assert.deepEqual(dailyCp.map(x=>x.cardId),dailyB.map(x=>x.cardId),
  'BUG #843: checkpoint filtering happens before the daily cap')
 const dailySession=(await review("array[]::text[],'"+sessionB+"',null,false,false")).map(x=>x.item)
 assert.deepEqual(dailySession.map(x=>x.cardId),dailyB.map(x=>x.cardId),
  'BUG #843: session filtering happens before the daily cap')
 const dailyConcept=(await review("array[]::text[],null,'notif-topic',false,false")).map(x=>x.item)
 assert.deepEqual(dailyConcept.map(x=>x.cardId),dailyB.map(x=>x.cardId),
  'BUG #843: concept filtering happens before the daily cap')
 const freshB=(await review("array['project:notif-b'],null,null,true,true")).map(x=>x.item)
 assert.equal(freshB.length,3,'BUG #843: new-only chooses matching new cards before the cap')
 assert.ok(freshB.every(x=>x.projectSlug==='notif-b' && x.state.state===0))
 assert.deepEqual((await review("array['project:notif-b'],null,null,false,false")).map(x=>x.item.cardId),
  dailyB.map(x=>x.cardId),'BUG #843: exclude-new does not consume quota with new cards')
 const legacyDecks=(await q('select public.deck_tree() item')).map(x=>x.item)
 assert.equal(legacyDecks.find(deck=>deck.key==='project:notif-b').due,0,
  'the unfiltered review quota was spent on the earlier path')
 const selectionDecks=async()=>(await q('select public.review_selection_decks() items'))[0].items
 assert.deepEqual((await selectionDecks()).find(deck=>deck.key==='project:notif-b'),{
  key:'project:notif-b',label:'Notification B',glyph:'∫',level:0,due:10,children:[
   {key:'cp:notif-b:CP1',label:'B checkpoint',glyph:'∫',level:1,due:10,children:[]},
  ],
 },'BUG1760: the picker exposes a path and checkpoint outside the global quota')
 assert.equal((await selectionDecks()).find(deck=>deck.key==='project:algebra').due,67,
  'eligible siblings of one note count once in the picker')
 assert.equal((await q("select has_function_privilege('anon','public.review_selection_decks()','EXECUTE') allowed"))[0].allowed,false)
 await db.exec("select set_config('test.uid','"+other+"',false)")
 assert.deepEqual((await review("array['project:notif-b'],null,null,true,false")).map(x=>x.item),[],
  'BUG #843: pre-quota filters cannot leak another owner\'s deck')
 assert.deepEqual((await selectionDecks()).map(deck=>deck.key),['project:private'],
  'BUG1760: the picker exposes only the current owner\'s eligible decks')
 await db.exec("select set_config('test.uid','"+owner+"',false)")
 console.log('PASS BUG #843 ordinary Review filters before daily quotas and owner isolation')
 
 console.log('PASS NOTIF-7a audit multi-project deck/checkpoint/session/concept/new-only filters before N, owner isolation')

 console.log('PASS NOTIF-7a one-shot 5 vs daily 3, owner isolation, stable prefix, SQL 50 cap and unchanged settings')

 await db.exec('reset role')
 await db.query('update public.settings set new_per_day=0 where user_id=$1',[owner])
 await db.exec('set role authenticated')
 assert.equal((await selectionDecks()).find(deck=>deck.key==='project:notif-b').due,5,
  'new-only candidates stay out of the picker when the new-card quota is spent')
 await db.exec('reset role')
 await db.query(`insert into public.reviews(id,user_id,state_before,reviewed_at)
  select md5('bug1760-answered-'||n)::uuid,$1,2,now() from generate_series(1,3) n`,[owner])
 await db.exec('set role authenticated')
 assert.deepEqual(await selectionDecks(),[],'the picker is empty when all review slots have been used')
 console.log('PASS BUG1760 Review picker eligibility before shared quota, daily limits and owner isolation')
} finally {await db.close()}
