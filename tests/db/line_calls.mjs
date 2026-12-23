import assert from 'node:assert/strict';
import {randomUUID as uuid} from 'node:crypto';
import {openReaderDb} from '../mcp/sql/fixtures/reader.mjs';

const f = await openReaderDb(process.env.NOTIF_TEST_DATABASE_URL, {connector: true});
const {db, q, value} = f;
const service = run => f.as(null, run, 'service_role');
try {
  const {owner, project} = await f.student('line-owner');
  const {owner: other} = await f.student('line-other');
  const phone = uuid(), tablet = uuid(), client = uuid(), oauth = uuid();
  const session = uuid(), second = uuid(), thirdParty = uuid();
  const actor = [owner, oauth, thirdParty, Math.floor(Date.now() / 1000) + 3600];
  await db.exec(`create table auth.sessions (id uuid primary key,user_id uuid references auth.users(id),
    oauth_client_id uuid,not_after timestamptz);
    alter table auth.oauth_clients add column client_uri text`);
  await q(`insert into auth.oauth_clients(id,client_name,client_uri) values ($1,'ChatGPT','https://claude.ai/app')`, [oauth]);
  await q(`insert into auth.sessions(id,user_id,oauth_client_id) values ($1,$2,null),($3,$4,null),($5,$2,$6)`,
    [session,owner,second,other,thirdParty,oauth]);
  await q(`insert into public.life_policy(user_id,enabled) values ($1,true)`,[owner]);
  await q(`insert into public.life_clients(user_id,id,oauth_client_id,label,status)
    values ($1,$2,$3,'ChatGPT','active')`,[owner,client,oauth]);
  await q(`update public.settings set flags='{"driveTasks":true,"researchRuns":true}' where user_id=$1`,[owner]);
  async function app(user,run,id = user === owner ? session : second) {
    const claims = {iss:'https://yemqnhnztlbyxmjxidis.supabase.co/auth/v1',sub:user,role:'authenticated',
      aud:'authenticated',is_anonymous:false,session_id:id,...(id === thirdParty && {client_id:oauth})};
    await q("select set_config('request.jwt.claims',$1,false)",[JSON.stringify(claims)]);
    try { return await f.as(user,run); }
    finally { await q("select set_config('request.jwt.claims','',false)"); }
  }
  const grant = scope => value(`with r as (
    insert into public.life_access_requests(user_id,client_id,scope,requested_seconds,generation,created_at,deadline_at,decision,decided_at)
      values ($1,$2,$3,600,0,now(),now()+interval '1 hour','approved',clock_timestamp()) returning id
  ) insert into public.life_grants(user_id,request_id,client_id,scope,generation,issued_at,expires_at)
    select $1,id,$2,$3,0,now(),now()+interval '10 minutes' from r returning id as value`,[owner,client,scope]);
  const deviceKey = 'p256v1:AnIBi6AXVT9a23Ns84EzEcPBjrNtCEx4OYV7VAacb00M';
  const approval = 'p256v1:A2sX0fLhLEJH-Lzm5WOkQPJ3A32BLeszoPShOUXYmMKW';
  await q(`insert into public.app_devices(user_id,id,device_key,platform,label)
    values ($1,$2,$3,'android','Phone'),($1,$4,'test-tablet','web','Tablet')`,[owner,phone,deviceKey,tablet]);
  await app(owner, async () => {
    await q(`select public.life_register_device_key($1,'device',$2)`,[phone,deviceKey]);
    await q('select public.register_app_device_approval($1,$2,$3,1)',[phone,deviceKey,approval]);
  });
  const browser = mode => value(`insert into public.life_browser_sessions(user_id,device_id,client_id,generation,
    task,mode,state,expires_at) values ($1,$2,$3,0,'Plan',$4,'active',now()+interval '25 minutes') returning id as value`,
    [owner,phone,client,mode]);
  await q(`insert into auth.oauth_authorizations(authorization_id,user_id,client_id,status,redirect_uri,created_at,expires_at)
    values ($1,$2,$3,'approved','https://claude.ai/callback',now(),now()+interval '5 minutes')`,[uuid(),owner,oauth]);
  const caller=(op,id=null,place=null,words=null,listener=null,browser=null,event=null,person=owner)=>
    app(person,()=>value('select public.life_line_owner($1,$2,$3,$4,$5,$6,$7) as value',
      [op,id,place,words,listener,browser,event]));
  const exchange=(op,call=null,message=null,reply=null,as=actor)=>service(()=>
    value('select public.life_line_exchange($1,$2,$3,$4,$5,$6,$7,$8,$9) as value',
      [...as,uuid(),op,call,message,reply]));
  const fire=(op,id=null,trigger=null,cipher=null,sessionId=session)=>service(()=>value(
    'select public.life_line_fire($1,$2,$3,$4,$5,$6) as value',[owner,sessionId,op,id,trigger,cipher]));
  const turn=(key,finish=false,who=actor)=>service(()=>value('select public.life_line_turn($1,$2,$3,$4,$5,$6) as value',
    [...who,key,finish]));
  const expireHeartbeat=id=>q(`update lemma_life.line_calls set heartbeat=clock_timestamp()-interval '1 second'
    where user_id=$1 and id=$2`,[owner,id]);
  assert.equal((await caller('status')).status,'unavailable');
  await q(`update public.settings set flags=flags||'{"lineLook":true,"life":true}' where user_id=$1`,[owner]);
  assert.equal((await exchange('listen')).code,'denied');
  assert.deepEqual(await turn(uuid()),{status:'ordinary'},'no call, no new authority');
  const propose=await grant('life.propose');
  assert.equal((await caller('cloud',null,'today','pending')).status,'setup');
  assert.equal((await exchange('listen')).status,'listening');
  assert.deepEqual(await turn(uuid()),{status:'ordinary'},'listening alone does not start a call');
  const status=await caller('status');
  assert.equal(status.listeners[0].assistant,'claude');
  const listener=status.listeners[0].id;
  const otherSession=uuid();
  await q('insert into auth.sessions(id,user_id,oauth_client_id) values ($1,$2,$3)',[otherSession,owner,oauth]);
  const sibling=[owner,oauth,otherSession,actor[3]];
  const open=()=>caller('use',null,'today','My line',listener);
  assert.equal((await caller('use',null,'private','never',listener)).status,'unavailable');
  const first=await open();
  assert.equal(first.status,'waiting');
  assert.deepEqual(await turn(uuid()),{status:'ordinary'},'waiting for join');
  assert.equal(first.line.taken,false);
  assert.equal((await open()).status,'busy');
  assert.equal((await caller('status',first.id,null,null,null,null,null,other)).status,'unavailable');
  assert.equal((await exchange('join',first.id,null,null,sibling)).code,'denied');
  assert.equal((await exchange('listen')).call_id,first.id);
  assert.equal((await exchange('join',first.id)).status,'joined');
  assert.equal((await exchange('join',first.id)).code,'denied');
  assert.equal((await caller('status',first.id)).assistant,'claude');
  assert.deepEqual(await turn(uuid(),false,sibling),{status:'ordinary'},'same client, different session');
  assert.equal((await turn(uuid())).status,'refused');
  const line=await exchange('next',first.id);
  assert.equal(line.text,'My line');
  assert.equal(line.place,'today');
  assert.equal((await exchange('next',first.id,null,null,sibling)).code,'denied');
  const key=uuid();
  assert.deepEqual(await turn(key),{status:'taken',place:'today'});
  assert.equal((await turn(uuid())).status,'refused');
  assert.equal((await turn(key,true)).status,'finished');
  assert.equal((await exchange('reply',first.id,line.message_id,{text:'Consider',steps:['Review it']})).status,'answered');
  assert.deepEqual((await caller('status',first.id)).line.reply,{text:'Consider',steps:['Review it']});
  assert.equal((await exchange('next',first.id)).status,'listening');
  console.log('PASS one chosen listener, one call, grant, place, owner and reply');

  const phoneKey=await value(`select key_id as value from public.life_device_keys where user_id=$1 and purpose='device'`,[owner]);
  async function attach(mode){
    const id=await browser(mode),scope=mode==='watch'?'life.watch':'life.browser',permission=await grant(scope);
    await q('insert into lemma_life.browser_attachment_versions(user_id,session_id,version) values ($1,$2,1)',[owner,id]);
    await q(`insert into lemma_life.browser_bindings(user_id,session_id,client_id,scope,grant_id,attachment_version)
      values ($1,$2,$3,$4,$5,1)`,[owner,id,client,scope,permission]);
    return id;
  }
  const record=(id,event,place='web',device=phone)=>service(()=>value(`select public.life_cobrowse_record_owner_message(
    $1,$2,$3,$4,0,1,$5,$6,$7,sha256('message'::bytea)) as value`,
    [owner,session,id,device,phoneKey,event,{text:'Please check',capture_ids:[],place}]));
  const next=(id,who=actor)=>service(()=>value(
    'select public.life_browser_next($1,$2,$3,$4,$5,$6,1000) as value',[...who,uuid(),id]));
  const watch=await attach('watch'),event=uuid();
  assert.equal(await record(watch,event),false);
  assert.equal((await caller('bind',first.id,'web',null,null,watch)).status,'bound');
  assert.equal(await record(watch,event,'web',tablet),false);
  assert.equal(await record(watch,event,'private'),false);
  assert.equal(await record(watch,event),true);
  assert.equal((await next(watch,sibling)).code,'denied');
  assert.equal((await caller('start',first.id,'task','Please check',null,watch,event)).status,'unavailable');
  assert.equal((await caller('send',first.id,'web','Other text',null,watch,event)).status,'unavailable');
  assert.equal((await caller('send',first.id,'web','Please check',null,watch,event)).status,'joined');
  assert.equal((await exchange('next',first.id)).session,watch);
  assert.equal((await caller('send',first.id,'web','Please check',null,watch,event)).status,'unavailable');
  const projection=await next(watch);
  assert.equal(projection.value.payload.messages[0].place,'web');
  assert.equal(projection.value.payload.messages[0].id,event);
  assert.equal((await next(watch)).code,'denied');
  await q(`insert into public.life_browser_events(user_id,session_id,kind,payload)
    values ($1,$2,'page','{"profile":"private"}')`,[owner,watch]);
  assert.equal((await turn(uuid())).status,'refused');
  assert.equal((await caller('bind',first.id,'web',null,null,watch)).status,'unavailable');
  assert.equal(await record(watch,uuid()),false);

  const drive=await attach('drive'),start=uuid();
  assert.equal((await caller('bind',first.id,'web',null,null,drive)).status,'bound');
  assert.equal(await record(drive,start),true);
  assert.equal((await caller('send',first.id,'task','Please check',null,drive,start)).status,'unavailable');
  assert.equal((await caller('start',first.id,'task','Please check',null,drive,start)).status,'joined');
  assert.equal((await exchange('next',first.id)).session,drive);
  const step=uuid();
  assert.equal((await turn(step)).place,'task');
  const queued=await caller('send',first.id,'tutor','Show me the next step');
  assert.equal(queued.busy,true);
  assert.equal(queued.work_paused,true);
  assert.equal((await exchange('next',first.id)).status,'busy');
  assert.equal((await turn(step,true)).status,'finished');
  assert.equal((await exchange('next',first.id)).place,'tutor');
  assert.equal((await caller('resume',first.id,'task','Please check',null,watch,uuid())).status,'unavailable');
  const resume=uuid();
  assert.equal(await record(drive,resume),true);
  assert.equal((await caller('start',first.id,'task','Please check',null,drive,resume)).status,'unavailable');
  assert.equal((await caller('resume',first.id,'task','Please check',null,drive,resume)).work_paused,false);
  assert.equal((await exchange('next',first.id)).session,drive);
  assert.equal((await exchange('leave',first.id)).status,'left');
  assert.equal((await next(drive)).code,'denied');
  assert.equal((await caller('status',first.id)).status,'left');
  assert.deepEqual(await turn(uuid()),{status:'refused'},'late request after leave');
  await expireHeartbeat(first.id);
  assert.deepEqual(await turn(uuid()),{status:'ordinary'},'leave heartbeat elapsed');
  assert.equal((await next(drive)).code,'denied','an ended binding stays closed');
  // The replacement is a separate OAuth chat of the same client. It must
  // join and bind before it can take a new line, never the old chat's lines.
  assert.equal((await exchange('listen',null,null,null,sibling)).status,'listening');
  const replacement=(await caller('status')).listeners.find(x=>x.id!==listener);
  const secondCall=await caller('use',null,'web',null,replacement.id);
  assert.equal((await exchange('join',secondCall.id,null,null,sibling)).status,'joined');
  assert.equal((await next(drive,sibling)).code,'denied');
  assert.equal((await caller('bind',secondCall.id,'web',null,null,drive)).status,'bound');
  assert.equal((await next(drive,sibling)).code,'denied');
  const secondEvent=uuid();
  assert.equal(await record(drive,secondEvent),true);
  assert.equal((await caller('send',secondCall.id,'web','Please check',null,drive,secondEvent)).status,'joined');
  assert.equal((await exchange('next',secondCall.id,null,null,sibling)).session,drive);
  assert.equal((await next(drive)).code,'denied');
  assert.deepEqual((await next(drive,sibling)).value.payload.messages.map(m=>m.id),[secondEvent]);
  assert.equal((await caller('cancel',secondCall.id)).status,'cancelled');
  assert.equal((await exchange('next',secondCall.id,null,null,sibling)).code,'denied');
  assert.deepEqual(await turn(uuid(),false,sibling),{status:'refused'},'late request after cancellation');
  assert.deepEqual(await turn(uuid()),{status:'ordinary'},'only the cancelled session is held');
  await expireHeartbeat(secondCall.id);
  assert.deepEqual(await turn(uuid(),false,sibling),{status:'ordinary'},'cancellation heartbeat elapsed');
  assert.equal((await next(drive,sibling)).code,'denied','a cancelled binding stays closed');
  console.log('PASS call attach, private refusal, signed carrier, chat isolation, Drive Start, queue and pause');

  await exchange('listen');
  const missing=await open();
  // Simulate elapsed time for the whole session, preserving choice order.
  await q(`update lemma_life.line_calls set opened_at=opened_at-interval '121 seconds'
    where user_id=$1 and owner_session=$2`,[owner,session]);
  const nobody=await caller('status',missing.id);
  assert.equal(nobody.status,'nobody');
  assert.deepEqual(await turn(uuid()),{status:'ordinary'},'a missed call never joined');
  assert.equal(nobody.line.words,'My line');
  assert.equal(nobody.line.taken,false);
  assert.equal((await caller('status')).line.id,nobody.line.id);
  const anotherOwnerSession=uuid();
  await q('insert into auth.sessions(id,user_id) values ($1,$2)',[anotherOwnerSession,owner]);
  const otherDevice=await app(owner,()=>value("select public.life_line_owner('status') as value"),anotherOwnerSession);
  assert.equal(otherDevice.line,undefined);
  assert.equal((await exchange('join',missing.id)).code,'denied');
  const setup=()=>fire('setup',null,'trig_example','sealed'.repeat(15));
  assert.equal((await fire('setup',null,'../anything','sealed'.repeat(15))).status,'unavailable');
  assert.equal((await setup()).status,'configured');
  const cloud=await caller('cloud',null,'life','Cloud line');
  assert.equal(JSON.stringify(cloud).includes('sealed'),false);
  assert.equal((await exchange('join',cloud.id)).code,'denied');
  assert.equal((await fire('claim',cloud.id,null,null,thirdParty)).status,'unavailable');
  assert.equal((await fire('claim',cloud.id)).status,'claimed');
  assert.equal((await fire('claim',cloud.id)).status,'unavailable');
  assert.equal((await exchange('join',cloud.id)).status,'joined');
  assert.equal((await exchange('next',cloud.id)).text,'Cloud line');
  await q(`update lemma_life.line_calls set heartbeat=now()-interval '1 second' where id=$1`,[cloud.id]);
  assert.deepEqual(await turn(uuid()),{status:'ordinary'},'expired heartbeat ends a joined call');
  assert.equal((await caller('status',cloud.id)).status,'left');
  assert.equal((await caller('status')).line,undefined,'never restore an older draft after a newer choice');
  const stale=await open();
  assert.equal((await exchange('join',stale.id)).status,'joined');
  await q(`update auth.sessions set not_after=now()-interval '1 second' where id=$1`,[session]);
  assert.deepEqual(await turn(uuid()),{status:'refused'},'owner session expired inside heartbeat');
  await q('update auth.sessions set not_after=null where id=$1',[session]);
  assert.equal((await caller('status',stale.id)).status,'left');
  await expireHeartbeat(stale.id);
  assert.deepEqual(await turn(uuid()),{status:'ordinary'},'owner expiry heartbeat elapsed');
  console.log('PASS ordinary grants outside joined calls, late request hold and closed browser binding');
  const again=await caller('cloud',null,'today','Once');
  assert.equal((await fire('claim',again.id)).status,'claimed');
  assert.equal((await fire('often',again.id)).status,'often');
  assert.equal((await caller('cloud',null,'life','Once')).status,'often');
  assert.equal((await caller('status')).limited,true);
  assert.equal((await caller('status')).retry_at,undefined);
  assert.equal((await caller('remove')).configured,false);
  assert.equal((await caller('status')).configured,false);
  assert.equal((await caller('cloud',null,'life','Once')).status,'setup');
  // A question is a separate Owner gesture in the chosen app. Attaching
  // the returned run and creating it must succeed or fail together.
  const question='How did tree cover change?';
  const options={depth:'quick',prefer:['https://trees.example.org'],avoid:[],visible:false};
  const startArgs={...options,question};
  const searchLine=(id,plan=options)=>app(owner,()=>value(
    "select public.life_line_owner('send',$1,'research',$2,p_research=>$3) as value",[id,question,plan]));
  const searchStatus=(id,message,own=session)=>app(owner,()=>value(
    "select public.life_line_owner('status',$1,p_message=>$2) as value",[id,message]),own);
  const research=(op,args,key=uuid(),message=null,who=actor)=>service(()=>value(
    'select public.life_line_research($1,$2,$3,$4,$5,$6,$7,$8) as value',[...who,key,op,args,message]));
  assert.equal((await research('start',startArgs,uuid(),uuid())).code,'refused');
  assert.equal((await caller('use',null,'research',question,listener)).status,'unavailable');
  await exchange('listen');
  const choice=await open();
  assert.equal((await searchLine(choice.id)).status,'unavailable');
  assert.equal((await exchange('join',choice.id)).status,'joined');
  const ordinaryLine=await exchange('next',choice.id);
  const otherKey=uuid();
  assert.equal((await turn(otherKey)).place,'today');
  assert.equal((await research('start',startArgs,otherKey,ordinaryLine.message_id)).code,'refused');
  assert.equal((await turn(otherKey,true)).status,'finished');
  await q(`update public.settings set flags=flags||'{"researchRuns":false}' where user_id=$1`,[owner]);
  assert.equal((await searchLine(choice.id)).status,'unavailable');
  await q(`update public.settings set flags=flags||'{"researchRuns":true}' where user_id=$1`,[owner]);
  assert.equal((await searchLine(choice.id,{...options,prefer:['file:///dev/null']})).status,'unavailable');
  assert.equal((await caller('place',choice.id,'research')).status,'unavailable');
  assert.equal((await caller('send',choice.id,'research',question,null,drive,uuid())).status,'unavailable');
  const request=await searchLine(choice.id);
  assert.equal(request.status,'joined');
  const message=request.line.id;
  assert.equal(request.line.run_id,undefined);
  assert.equal((await research('start',startArgs,uuid(),message)).code,'refused');
  const picked=await exchange('next',choice.id);
  assert.equal(picked.place,'research');
  assert.equal(picked.text,question);
  assert.equal(picked.message_id,message);
  assert.deepEqual(picked.research,options);
  const noGrant=uuid();
  assert.equal((await turn(noGrant)).research_message,message);
  assert.equal((await research('start',startArgs,noGrant,message)).code,'denied');
  assert.equal((await turn(noGrant,true)).status,'finished');
  await grant('life.lookup');
  const startKey=uuid();
  assert.equal((await turn(startKey)).research_message,message);
  assert.equal((await research('start',startArgs,startKey,message,sibling)).code,'refused');
  assert.equal((await research('start',startArgs,uuid(),message)).code,'refused');
  assert.equal((await research('start',startArgs,startKey,uuid())).code,'refused');
  assert.equal((await research('start',{...startArgs,depth:'deep'},startKey,message)).code,'refused');
  assert.equal((await research('start',{...startArgs,question:'different'},startKey,message)).code,'refused');
  const started=await research('start',startArgs,startKey,message);
  assert.equal(started.ok,true);
  const run_id=started.run.run_id;
  assert.deepEqual(started.run.budget,{minutes:5,pages:10});
  assert.equal((await research('start',startArgs,startKey,message)).code,'refused');
  assert.equal((await turn(startKey,true)).status,'finished');
  assert.equal((await searchStatus(choice.id,message)).line.run_id,run_id);
  assert.equal((await searchStatus(choice.id,message,anotherOwnerSession)).line,undefined);
  const secondKey=uuid();
  assert.equal((await turn(secondKey)).research_message,undefined);
  assert.equal((await research('start',startArgs,secondKey,message)).code,'refused');
  assert.equal((await turn(secondKey,true)).status,'finished');
  const elsewhere=await caller('send',choice.id,'life','Now plan');
  assert.equal(elsewhere.line.run_id,undefined);
  assert.equal((await searchStatus(choice.id,message)).line.run_id,run_id);
  assert.equal((await exchange('next',choice.id)).place,'life');
  const planKey=uuid();
  assert.equal((await turn(planKey)).place,'life');
  for(const op of ['plan','status','add_source','note','report','finish','stop']) {
    assert.deepEqual(await research(op,{run_id}),{status:'continue',run_id});
  }
  assert.equal((await research('status',{run_id:uuid()})).code,'refused');
  assert.equal((await research('status',{run_id},uuid(),null,sibling)).code,'refused');
  assert.equal((await research('status',{run_id},uuid(),null,[other,oauth,thirdParty,actor[3]])).code,'refused');
  assert.equal((await turn(planKey,true)).status,'finished');
  assert.equal((await caller('status',choice.id)).busy,false);
  assert.equal((await research('note',{run_id})).status,'continue');
  assert.equal((await caller('status',choice.id)).busy,false);
  assert.equal((await caller('cancel',choice.id)).status,'cancelled');
  assert.equal((await research('start',startArgs,uuid(),message)).code,'refused');
  assert.equal((await research('status',{run_id})).status,'continue');
  assert.equal((await searchStatus(choice.id,message)).line.run_id,run_id);
  await exchange('listen');
  const newer=await open();
  assert.equal((await exchange('join',newer.id)).status,'joined');
  assert.equal((await research('status',{run_id})).code,'refused');
  assert.equal((await caller('cancel',newer.id)).status,'cancelled');
  const control=op=>service(()=>value('select public.life_research_control($1,$2,$3,$4) as value',
    [owner,session,run_id,op]));
  assert.equal((await control('stop')).ok,true);
  assert.equal((await control('delete')).ok,true);
  assert.equal((await research('status',{run_id})).code,'refused');
  console.log('PASS chosen research Start, same-line binding, existing grant, independent continuation and owner Stop');

  await q('update public.life_grants set revoked_at=clock_timestamp() where id=$1',[propose]);
  assert.equal((await exchange('listen')).code,'denied');
  console.log('PASS nobody came, unclaimed words retained, removal, stale session, one fire and throttling');
} finally {
  await db.close();
}
