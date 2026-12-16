import assert from 'node:assert/strict';
import {randomUUID} from 'node:crypto';
import {setImmediate} from 'node:timers/promises';

// Use independent psql sessions in the same disposable database as pgTAP.
// Do not assume how quickly either session starts or when it reaches a lock.
export async function verifyDriveChatLocks(psql,connect){
 const owner=randomUUID(),client=randomUUID(),session=randomUUID(),key=randomUUID();
 const task=psql(`
  insert into auth.users(id) values('${owner}');
  insert into auth.oauth_clients(id) values('${client}');
  insert into auth.sessions(id,user_id,oauth_client_id) values('${session}','${owner}','${client}');
  insert into public.life_policy(user_id,enabled) values('${owner}',true);
  insert into public.settings(user_id,flags) values('${owner}','{"driveTasks":true}')
    on conflict(user_id) do update set flags=excluded.flags;
  insert into public.life_clients(user_id,oauth_client_id,label,status) values('${owner}','${client}','Main','active');
  select public.drive_chat_admit('${owner}','${client}','${session}',extract(epoch from now())::bigint+300,
    '${key}','drive_task','create',true);
  select public.drive_chat_create('${owner}','${client}','${session}',extract(epoch from now())::bigint+300,
    '${key}',null,'Compare forms','Count the questions')->>'task_ref';
 `).trim().split('\n').at(-1);
 assert.match(task,/^[A-Za-z0-9_-]{8,96}$/);
 const identity=`'${owner}','${client}','${task}'`;
 const member=psql(`select public.drive_task_member('${owner}','${task}','${client}')->>'ref';`).trim();
 assert.match(member,/^[A-Za-z0-9_-]{8,96}$/);
 const run=(name,sql,hold=false)=>{
  const child=connect();
  let output='',error='';
  child.stdout.setEncoding('utf8').on('data',chunk=>{output+=chunk});
  child.stderr.setEncoding('utf8').on('data',chunk=>{error+=chunk});
  const result=new Promise((resolve,reject)=>{
   child.once('error',reject);
   child.once('close',code=>resolve({code,output:output.trim(),error}));
  });
  child.stdin.write(`set application_name='${name}'; set statement_timeout='25s';
    set idle_in_transaction_session_timeout='30s';\n${sql}\n`);
  if(!hold)child.stdin.end();
  return {child,result};
 };
 const waitFor=async predicate=>{
  const deadline=Date.now()+10_000;
  while(Date.now()<deadline){
   if(psql('select exists ('+predicate+');').trim()==='t')return;
   await setImmediate();
  }
  assert.fail('Did not observe expected PostgreSQL state: '+predicate);
 };
 const phone=randomUUID();
 const device=psql(`
  insert into auth.sessions(id,user_id) values('${phone}','${owner}');
  insert into public.app_devices(user_id,device_key,label,platform)
   values('${owner}',gen_random_uuid()::text,'Test','android') returning id;`).trim();
 const enrollment=psql(`
  with k as (select decode('0272018ba017553f5adb736cf3813311c3c18eb36d084c7839857b54069c6f4d0c','hex') point)
  insert into public.life_device_keys(user_id,app_device_id,label,purpose,public_key,key_id)
   select '${owner}','${device}','Test','device',point,lemma_life.compressed_p256_key_id(point) from k returning id;`).trim();
 const report=features=>`select public.drive_report_capabilities('${owner}','${phone}','${device}','${enrollment}',
    gen_random_uuid(),clock_timestamp(),'${features}')`;
 assert.equal(psql(report('{drive_task_v1}')+';').trim(),'t');
 // Hold a newer report uncommitted while the old snapshot still advertises a
 // capable phone. The guarded call must wait and re-evaluate the locked row.
 for(const [generation,operation,transition] of [
  [0,'drive_chat_request_worker',report('{}')],
  [0,'drive_task_event_post',`update lemma_life.drive_tasks set generation=1 where ref='${task}'`],
  [1,'drive_file_list',`update lemma_life.drive_task_participants set epoch=2 where ref='${member}'`],
 ]){
  const context=JSON.parse(psql(`select public.drive_chat_context(${identity},${generation},1,null);`));
  assert.equal(context.ref,member);
  assert.equal(context.role,'main');
  assert.equal(context.generation,generation);
  assert.equal(context.epoch,1);
  const withdrawal=operation==='drive_chat_request_worker';
  if(withdrawal)assert.equal(context.phone,true);
  const writer='change-'+randomUUID(),reader='call-'+randomUUID();
  const change=run(writer,`begin; ${transition};`,true);
  let call;
  try{
   await waitFor(`select from pg_stat_activity where application_name='${writer}' and state='idle in transaction'
     and query like '%${withdrawal?'drive_report_capabilities':'update lemma_life.'}%'`);
   const args=withdrawal?{p_role:'worker',p_inputs:[],p_output:'derived'}:
     operation==='drive_task_event_post'?{p_mentions:[],p_body:{kind:'message',text:'Late'}}:{};
   call=run(reader,`\\set VERBOSITY verbose
   select public.drive_chat_perform(${identity},${context.generation},${context.epoch},
     '${member}','main','${operation}','${JSON.stringify(args)}');`);
   await waitFor(`select from pg_stat_activity r join pg_stat_activity w on w.pid=any(pg_blocking_pids(r.pid))
     where r.application_name='${reader}' and w.application_name='${writer}' and r.wait_event_type='Lock'`);
   change.child.stdin.end('commit;\n');
   const committed=await change.result;
   assert.equal(committed.code,0,committed.error);
   const denied=await call.result;
   assert.equal(denied.code,3,denied.error);
   assert.match(denied.error,withdrawal?/LD065: Phone update required/:/42501: Stale participant/);
   if(withdrawal)assert.equal(psql(`select count(*) from lemma_life.drive_worker_requests r
     join lemma_life.drive_tasks t on r.task_id=t.id where t.ref='${task}';`).trim(),'0');
   assert.equal(denied.output,'');
   assert.equal(psql(`select count(*) from lemma_life.drive_event_feed e join lemma_life.drive_tasks t
    on t.id=e.task_id where t.ref='${task}' and e.body->>'text'='Late';`).trim(),'0');
   console.log('PASS '+operation+' waited for the concurrent transition and denied the stale call');
  }finally{
   if(!change.child.stdin.writableEnded)change.child.stdin.end('rollback;\n');
   await Promise.allSettled([change.result,call?.result]);
  }
 }
}
