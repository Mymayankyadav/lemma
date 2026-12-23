import {checkGuide} from './line_guide.mjs';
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
  const watch = await browser('watch'), drive = await browser('drive');
  const assistant = (id, device = phone) => value('select public.life_browser_assistant($1,$2) as value',[id,device]);
  assert.equal(await app(owner,() => assistant(watch)),'other');
  await q(`insert into auth.oauth_authorizations(authorization_id,user_id,client_id,status,redirect_uri,created_at,expires_at)
    values ($1,$2,$3,'approved','https://external.example/callback',now(),now()+interval '5 minutes')`,[uuid(),owner,oauth]);
  const redirect = address => q('update auth.oauth_authorizations set redirect_uri=$2 where client_id=$1',[oauth,address]);
  for (const [address,expected] of [['https://external.example/callback','other'],['https://chatgpt.com/callback','chatgpt'],
    ['https://localhost.example/callback','other'],['https://localhost@bad.example','other'],
    ['http://localhost:4567/callback','claude'],['http://[::1]:4000/','claude'],['http://127.0.0.1/callback','claude']]) {
    await redirect(address);
    assert.equal(await app(owner,() => assistant(watch)),expected);
  }
  assert.equal(await app(owner,() => assistant(watch)),'claude');
  assert.equal(await app(owner,() => assistant(drive,tablet)),null);
  assert.equal(await app(other,() => assistant(watch)),null);
  assert.equal(await app(owner,() => assistant(drive),thirdParty),null);
  for (const [address, expected] of [['https://CHATGPT.com:443/path','chatgpt'],
    ['https://claude.ai.example.org','other'],['https://claude.ai@other.example','other'],['http://chatgpt.com','other']]) {
    await q('update auth.oauth_clients set client_uri=$1 where id=$2',[address,oauth]);
    assert.equal(await app(owner,() => assistant(drive)),expected);
  }
  await q(`update public.life_browser_sessions set ended_at=now(),end_reason='done' where id=$1`,[watch]);
  assert.equal(await app(owner,() => assistant(watch)),null);

  const send = url => value('select public.page_send($1,$2,$3) as value',[tablet,url,'Limits']);
  const open = (id,device=tablet) => value('select public.page_open($1,$2) as value',[device,id]);
  const url = 'https://math.example.org/path?q=1';
  await assert.rejects(app(other,() => send(url)),{code:'42501'});
  for (const invalid of ['file:///etc','http://:80/','https://site:wrong/', 'https://user@site.test/','https://','https://a.test/#x\nhttps://b.test',
    'http://'+'x'.repeat(1994)]) await assert.rejects(app(owner,() => send(invalid)),{code:'23514'});
  const id = await app(owner,() => send(url));
  assert.deepEqual(await app(other,() => q('select * from public.page_inbox($1)',[tablet])),[]);
  assert.equal(await app(other,() => open(id)),null);
  assert.equal(await app(owner,() => open(id,phone)),null);
  assert.equal(await app(owner,() => open(id)),url);
  assert.equal(await app(owner,() => open(id)),null);
  await app(owner,async () => {
    for (let i=1; i<20; i++) await send('http://math.example.org/'+i);
    assert.equal((await q('select * from public.page_inbox($1)',[tablet])).length,19);
  });
  await assert.rejects(app(owner,() => send(url)),{code:'54000'});
  await q(`update public.page_sends set created_at=now()-interval '24 hours'`);
  assert.deepEqual(await app(owner,() => q('select * from public.page_inbox($1)',[tablet])),[]);
  await q(`update lemma_life.page_send_times set sent_at=now()-interval '1 hour'`);
  await q('select lemma_life.purge_page_sends()');
  assert.equal(await value('select count(*)::int as value from public.page_sends'),0);
  const pending = await app(owner,() => send(url));
  await q(`update public.settings set notify='{"enabled":true}' where user_id=$1`,[owner]);
  await q(`insert into public.device_push_tokens(user_id,device_key,token) values
    ($1,$2,repeat('a',25)),($1,'test-tablet',repeat('b',25))`,[owner,deviceKey]);
  const facts = () => service(() => value('select public.page_notice_facts($1) as value',[owner]));
  const claim = user => value('select public.page_notice_claim($1,$2) as value',[user,pending]);
  assert.equal((await facts()).pending,String(pending));
  await assert.rejects(app(owner,() => claim(owner)),{code:'42501'});
  assert.equal(await service(() => claim(other)),null);
  await q(`insert into public.notify_holds(user_id,scope,"until") values ($1,'page',now()+interval '1 hour')`,[owner]);
  assert.equal(await service(() => claim(owner)),null);
  await q('delete from public.notify_holds where user_id=$1',[owner]);
  const notice = await service(() => claim(owner));
  assert.equal(notice.id,String(pending));
  assert.equal(notice.token,'b'.repeat(25));
  assert.equal('address' in notice,false);
  assert.equal(await service(() => claim(owner)),null);
  assert.equal((await facts()).history.length,1);
  assert.equal(await app(owner,() => open(pending)),url);
  assert.equal((await facts()).history.length,1);

  const minute = () => service(()=>q('select * from public.page_notice_pending()'));
  const first = await app(owner,()=>send(url)), secondSend = await app(owner,()=>send(url));
  const ids = [String(first),String(secondSend)];
  await assert.rejects(app(owner,()=>q('select * from public.page_notice_pending()')),{code:'42501'});
  for (const settings of [{enabled:false},{enabled:true,mode:'off'},{enabled:true,kinds:{page:false}}]) {
    await q('update public.settings set notify=$2 where user_id=$1',[owner,settings]);
    assert.deepEqual(await minute(),[]);
    assert.equal(await service(()=>value('select public.page_notice_claim($1,$2) as value',[owner,first])),null);
  }
  const quiet = {start:'22:00',end:'07:00'};
  await q('update public.settings set notify=$2 where user_id=$1',[owner,{enabled:true,mode:'daily',quiet}]);
  for (const scope of ['all','page','page:'+first]) {
    await q(`insert into public.notify_holds(user_id,scope,"until") values ($1,$2,now()+interval '1 hour')`,[owner,scope]);
    assert.equal((await minute()).length,scope==='page:'+first?1:0);
    assert.equal(await service(()=>value('select public.page_notice_claim($1,$2) as value',[owner,first])),null);
    await q('delete from public.notify_holds where user_id=$1',[owner]);
  }
  assert.deepEqual(await minute(),ids.map(send_id=>({owner_id:owner,send_id})));
  for (const id of ids) {
    const page = await service(()=>value('select public.page_notice_claim($1,$2) as value',[owner,id]));
    assert.equal(page.id,id);
    assert.deepEqual(page.quiet,quiet);
    assert.equal('address' in page,false);
  }
  assert.deepEqual(await minute(),[]);

  await q(`insert into public.checkpoints(user_id,project_id,title,code,position,objective,criterion,steps,current_step)
    values ($1,$2,'One two three four five six seven eight nine ten eleven twelve thirteen','CP1',1,
      'Covering spaces','Proof','["Maps","Lifting"]',1)`,[owner,project]);
  const next = () => q('select * from public.study_next_step()');
  assert.deepEqual(await app(owner,next),[{name:'Lifting',topic:'One two three four five six seven eight nine ten eleven twelve'}]);
  assert.deepEqual(await app(other,next),[]);
  const proposal = await value(`insert into public.life_proposals(user_id,kind,title,payload)
    values ($1,'collection','Limits','{"rows":[{"title":"Limits","url":"https://example.test/limits"},
      {"title":"Proofs","note":"Next"}]}') returning id as value`,[owner]);
  const set = await app(owner,() => value('select public.life_save_collection($1) as value',[proposal]));
  const reference = await value('select reference_id as value from public.life_collection_rows where collection_id=$1 and position=1',[set]);
  for (const on of [true,false]) {
    await app(owner,() => q("select public.life_collection_reference_status($1,$2,'prepared',$3)",[set,reference,on]));
    assert.deepEqual(await app(owner,() => q('select id,title,pages::text,ready::text from public.life_sets_ready()')),
      [{id:set,title:'Limits',pages:'1',ready:on?'1':'0'}]);
  }
  assert.deepEqual(await app(other,() => q('select * from public.life_sets_ready()')),[]);

  const point = (key, button) => service(() => value('select public.life_line_point($1,$2,$3,$4,$5,$6) as value',[...actor,key,button]));
  const read = (seen=null) => q('select * from public.life_line_pointer($1)',[seen]);
  assert.equal((await point(uuid(),'web')).code,'denied');
  await grant('life.propose');
  const pointer = uuid();
  assert.equal((await point(pointer,'web')).ok,true);
  await assert.rejects(point(uuid(),'#arbitrary-selector'),{code:'22023'});
  assert.deepEqual(await app(other,() => read(pointer)),[]);
  assert.deepEqual(await app(owner,() => read(uuid())),[{id:pointer,button:'web'}]);
  assert.deepEqual(await app(owner,() => read(pointer)),[]);

  await checkGuide({value,q,owner,client,actor,grant,service,browser,app});
  await checkDrive();
  await checkFindings();
  for (const table of ['public.page_sends','lemma_life.page_send_times','public.life_research_findings',
    'lemma_life.drive_source_lines','lemma_life.line_points']) {
    for (const role of ['anon','authenticated']) {
      assert.equal(await value(`select has_table_privilege($1,$2,'INSERT,UPDATE,DELETE,TRUNCATE') as value`,[role,table]),false);
    }
  }
  console.log('PASS Line owner, device, quota, study, collections, points, tasks, sources, helper decisions and findings');

  async function checkDrive() {
    const task = uuid(), helper = uuid(), file = uuid(), version = uuid();
    await q(`insert into lemma_life.drive_tasks(id,ref,user_id,title,goal,state,generation,retention_until)
      values ($1,'lineTask',$2,'Read pages','Compare','active',1,now()+interval '1 day')`,[task,owner]);
    await q(`insert into lemma_life.drive_task_sessions(task_id,browser_session_ref,generation,owner_signed)
      values ($1,$2,1,true)`,[task,drive]);
    await q(`insert into lemma_life.drive_task_transient(task_id,generation,tab_ref,category,ref,payload,expires)
      values ($1,1,'tab1','tab','tab1','{"site":"https://math.example","profile":"personal"}',now()+interval '1 minute'),
        ($1,1,'tab2','tab','tab2','{"site":"https://private.example","profile":"private"}',now()+interval '1 minute')`,[task]);
    const tasks = () => q('select * from public.life_web_tasks()');
    assert.deepEqual(await app(other,tasks),[]);
    const [item] = await app(owner,tasks);
    assert.equal(item.name,'Read pages');
    assert.equal(item.state,'active');
    assert.deepEqual(item.pages,['https://math.example']);
    await assert.rejects(app(owner,() => q("update lemma_life.drive_tasks set state='paused' where id=$1",[task])),{code:'42501'});
    await q(`insert into lemma_life.drive_task_participants(id,ref,task_id,principal,role,display_name,state,joined)
      values ($1,'lineHelper',$2,$3,'workspace','Checker','active',now())`,[helper,task,oauth]);
    await q(`insert into lemma_life.drive_task_invitations(task_id,generation,role,reference_hash,reserved_by,consumed)
      values ($1,1,'workspace',sha256('invite'),$2,now())`,[task,helper]);
    await q(`insert into lemma_life.drive_task_files(id,ref,task_id,name,state)
      values ($1,'lineFile',$2,'test.pdf','admitted')`,[file,task]);
    await q(`insert into lemma_life.drive_task_file_versions(id,ref,task_id,file_id,version,sha256,size,mime,purpose,offered_by,
      generation,staging_path,object_path,staged,admitted,admitted_by,expires)
      values ($1,'lineVersion',$2,$3,1,repeat('1',64),100,'application/pdf','source',$4,1,
        'staged','admitted',now(),now(),$4,now()+interval '5 minutes')`,[version,task,file,helper]);
    await q(`insert into lemma_life.drive_device_capabilities(user_id,device_id,device_key_id,reported_at,request_id,capabilities)
      select user_id,app_device_id,id,now(),gen_random_uuid(),array['drive_task_v1'] from public.life_device_keys
      where user_id=$1 and purpose='device'`,[owner]);
    const enrollment = await value('select id as value from public.app_device_approval_keys where device_id=$1',[phone]);
    const authority = await value('select public.drive_device_authority($1,$2,$3,$4) as value',[owner,session,phone,enrollment]);
    const digest = await value(`select lemma_life.drive_participant_digest(t,m) as value from lemma_life.drive_tasks t
      join lemma_life.drive_task_participants m on m.task_id=t.id where m.id=$1`,[helper]);
    // Same post-verification service boundary as the signed owner transport.
    const decide = action => service(() => value('select public.drive_helper_file($1,$2,$3) as value',[owner,session,{
      domain:'drive-participant-v1',action,ref:'lineHelper',revision:1,digest,generation:1,task:'lineTask',
      device_id:phone,enrollment_id:enrollment,key_id:authority.keyId,statement_id:uuid(),
      expires_at:new Date(Date.now()+60_000).toISOString(),
      scope:{resource:'file',resource_ref:'lineFile',access:'read',file_version:1}}]));
    const canRead = () => service(() => value(`select public.drive_file_read($1,'lineTask',$2,'lineVersion') is not null as value`,[owner,oauth]));
    const append = async (source, page=1) => {
      const key=uuid();
      await q(`insert into lemma_life.drive_tool_receipts(user_id,request_key,oauth_client,tool,operation,outcome)
        values ($1,$2,$3,'drive_workspace','offer','allowed')`,[owner,key,oauth]);
      return service(() => value(`select public.drive_add_source_line($1,$2,'lineTask',1,1,$3,$4,$5,'A statement') as value`,
        [owner,oauth,key,source,page]));
    };
    assert.equal(await canRead(),false);
    await assert.rejects(append('lineVersion'),{code:'42501'});
    assert.equal((await decide('grant_scope')).accepted,true);
    assert.equal(await canRead(),true);
    await assert.rejects(append(null),{code:'42501'});
    await assert.rejects(append('lineVersion',0),{code:'23514'});
    assert.equal(await append('lineVersion',2),1);
    const lines = () => q("select * from public.life_source_lines('lineTask')");
    assert.deepEqual(await app(other,lines),[]);
    assert.deepEqual(await app(owner,lines),[{position:1,line:'A statement',file_ref:'lineFile',version_ref:'lineVersion',page:2}]);
    assert.equal((await decide('revoke_file_read')).accepted,true);
    assert.equal(await canRead(),false);
    await assert.rejects(append('lineVersion'),{code:'42501'});
  }

  async function checkFindings() {
    await grant('life.lookup');
    const run = await value(`insert into public.life_research_runs(owner_id,question,depth,budget,state,phase,deadline_at)
      values ($1,'How many?','quick','{"pages":10,"minutes":5}','running','reading',now()+interval '5 minutes')
      returning id as value`,[owner]);
    const source = await value(`insert into public.life_research_sources(run_id,requested_url,url,visited_urls,lease_expires_at)
      values ($1,$2,$2,array[$2],now()+interval '1 minute') returning id as value`,[run,url]);
    const finding = {line:'No response',confidence:'did_not_open'};
    const result = await service(() => value(`select public.life_research_finding($1,$2,$3,$4,$5,'add_source',$6) as value`,
      [...actor,uuid(),{run_id:run,reservation_id:source,url,status:'skipped',title:'Limits',finding}]));
    assert.equal(result.ok,true);
    const findings = () => q('select * from public.life_research_findings');
    assert.deepEqual(await app(other,findings),[]);
    assert.deepEqual(await app(owner,findings),[{run_id:run,source_id:source,...finding}]);
    await assert.rejects(q("update public.life_research_findings set line=repeat('a',121)"),{code:'23514'});
    await assert.rejects(q("update public.life_research_findings set confidence='unverified'"),{code:'23514'});
    await q('delete from public.life_research_runs where id=$1',[run]);
    assert.deepEqual(await app(owner,findings),[]);
  }
} finally {
  await db.close();
}
