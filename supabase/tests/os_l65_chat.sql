begin;
create extension if not exists pgtap with schema extensions;
set local search_path=public,extensions,pg_catalog;
select plan(50);

create temp table chat as select gen_random_uuid() owner_id,gen_random_uuid() client_id,
  gen_random_uuid() oauth_id,gen_random_uuid() session_id,gen_random_uuid() request_id;
insert into auth.users(id) select owner_id from chat;
insert into auth.oauth_clients(id) select oauth_id from chat;
insert into auth.sessions(id,user_id,oauth_client_id) select session_id,owner_id,oauth_id from chat;
insert into public.life_policy(user_id,enabled) select owner_id,true from chat;
insert into public.life_clients(user_id,id,oauth_client_id,label,status) select owner_id,client_id,oauth_id,'Test','active' from chat;
select is(public.drive_chat_admit(owner_id,oauth_id,session_id,extract(epoch from now())::bigint+300,
 gen_random_uuid(),'drive_task','create',true),'denied','flag defaults off') from chat;
insert into public.settings(user_id,flags) select owner_id,'{"driveTasks":true}' from chat
 on conflict(user_id) do update set flags=excluded.flags;
select is(public.drive_chat_admit(owner_id,oauth_id,session_id,extract(epoch from now())::bigint+300,
 request_id,'drive_task','create',true),'allowed','current verified chat may create without a device') from chat;
create temp table task as select *, public.drive_chat_create(owner_id,oauth_id,session_id,extract(epoch from now())::bigint+300,
 request_id,null,'Compare forms','Count the questions')->>'task_ref' as task_ref from chat;
select is(public.drive_task_member(owner_id,task_ref,oauth_id)->>'role','main','creator becomes Main') from task;
select is(public.drive_chat_context(owner_id,oauth_id,task_ref,0,1,null)->>'public_brief','Count the questions','brief visible') from task;
select is(public.drive_chat_context(owner_id,oauth_id,task_ref,0,1,null)->>'phone','false','no device assumed') from task;
select throws_ok($test$select public.drive_chat_context(owner_id,oauth_id,task_ref,1,1,null) from task$test$,
 '42501','Stale participant','future generation refused');
select throws_ok($test$select public.drive_chat_context(owner_id,oauth_id,task_ref,0,2,null) from task$test$,
 '42501','Stale participant','wrong participant epoch refused');
select throws_ok($test$select public.drive_chat_context(owner_id,gen_random_uuid(),task_ref,0,1,null) from task$test$,
 '42501','Task membership required','non-member refused');
-- Register two real device keys. Registration alone is not a report.
insert into auth.sessions(id,user_id) select gen_random_uuid(),owner_id from task returning id sid \gset
create temp table phones as
 with devices as (
  insert into public.app_devices(user_id,device_key,label,platform)
   select owner_id,gen_random_uuid()::text,name,'android' from task cross join (values('First'),('Second')) f(name)
   returning user_id,id,label
 ), points as (
  select *,decode(case label when 'First' then '02' else '03' end||
   '72018ba017553f5adb736cf3813311c3c18eb36d084c7839857b54069c6f4d0c','hex') as point from devices
 ), keys as (
  insert into public.life_device_keys(user_id,app_device_id,label,purpose,public_key,key_id)
   select user_id,id,label,'device',point,lemma_life.compressed_p256_key_id(point) from points
   returning user_id,app_device_id,id,label,key_id
 )
 select user_id,app_device_id,id,label,key_id,:'sid'::uuid sid from keys;
create function pg_temp.report(features text[]) returns boolean language sql as $$
 select public.drive_report_capabilities(user_id,sid,app_device_id,id,gen_random_uuid(),clock_timestamp(),features)
 from phones where label='First'
$$;
create function pg_temp.receive(device text,op text,details jsonb) returns jsonb language sql as $$
 with inputs as (
  select user_id,sid,jsonb_build_object('task',task_ref,'domain','lemma.drive-device.v1','device_id',app_device_id,
   'statement_id',gen_random_uuid(),'expires_at',clock_timestamp()+interval '2 minutes','key_id',key_id,
   'action',op,'args',details) stmt from phones cross join task where label=device
 )
 select case when op='events' then public.drive_phone_action(user_id,sid,stmt)
  else public.drive_phone_workers(user_id,sid,stmt) end from inputs
$$;
-- Capture the validated context and advance authoritative state between
-- admission and the service call. The task remains live throughout.
create temp table expected as select *,public.drive_chat_context(owner_id,oauth_id,task_ref,0,1,null) ctx from task;
create function pg_temp.perform_chat(op text,args jsonb) returns jsonb language sql as $$
 select public.drive_chat_perform(owner_id,oauth_id,task_ref,(ctx->>'generation')::int,(ctx->>'epoch')::int,
    ctx->>'ref',ctx->>'role',op,args) from expected
$$;
select ok(not has_function_privilege('authenticated','public.drive_chat_perform(uuid,uuid,text,integer,integer,text,text,text,jsonb)','EXECUTE')
 and has_function_privilege('service_role','public.drive_chat_perform(uuid,uuid,text,integer,integer,text,text,text,jsonb)','EXECUTE'),
 'the guarded dispatcher is restricted to the service');
select throws_ok($q$select public.drive_chat_perform(owner_id,oauth_id,task_ref,0,1,
 'previous_actor','main','drive_file_list','{}') from expected$q$,
 '42501','Stale participant','the previous participant identity cannot reuse the current epoch');
-- The captured context, participant, epoch and task stay unchanged while
-- the newest report changes. Each negative call must leave no work behind.
create function pg_temp.ask() returns jsonb language sql as $$
 select pg_temp.perform_chat('drive_task_event_post',jsonb_build_object('p_mentions','[]'::jsonb,
  'p_body',jsonb_build_object('kind','ask_owner','id',gen_random_uuid(),'question','Continue?',
   'choices','[]'::jsonb,'allow_text',true,'expires_in',120)))
$$;
create function pg_temp.worker_request() returns jsonb language sql as $$
 select pg_temp.perform_chat('drive_chat_request_worker','{"p_role":"worker","p_inputs":[],"p_output":"derived"}')
$$;
select is(pg_temp.perform_chat('drive_task_event_post','{"p_mentions":[],"p_body":{"kind":"message","text":"Planning"}}')
 #>>'{body,text}','Planning','no device report needed to say');
select is(pg_temp.perform_chat('drive_task_event_post','{"p_mentions":[],"p_body":{"kind":"report","claim":"Planning"}}')
 #>>'{body,claim}','Planning','no device report needed to report');
savepoint missing_report;
select throws_ok($q$select public.drive_chat_request_worker(owner_id,oauth_id,task_ref,0,1,'worker','{}','derived') from task$q$,
 'LD065','Phone update required','a direct worker request checks the latest report');
select throws_ok('select pg_temp.worker_request()','LD065','Phone update required','no worker accepted without a report');
select throws_ok('select pg_temp.ask()','LD065','Phone update required','no Owner question accepted without a report');
select ok(not exists(select from lemma_life.drive_worker_requests)
 and not exists(select from lemma_life.drive_event_feed where kind='question'),
 'missing reports create no request or question');
rollback to missing_report;
select ok(pg_temp.report(array['drive_task_v1']),'a verified current key reports support');
update expected set ctx=public.drive_chat_context(owner_id,oauth_id,task_ref,0,1,null);
select is((select ctx->'phone' from expected),'true'::jsonb,'the captured context advertises a capable phone');
select ok(pg_temp.report(array['tab_profiles_v1']),'a newer report withdraws only task support');
savepoint withdrawn;
select throws_ok('select pg_temp.worker_request()','LD065','Phone update required','a newer report blocks pending workers');
select throws_ok('select pg_temp.ask()','LD065','Phone update required','a newer report blocks the guarded Owner question');
select ok(not exists(select from lemma_life.drive_worker_requests)
 and not exists(select from lemma_life.drive_event_feed where kind='question')
 and not exists(select from lemma_life.drive_task_invitations)
 and not exists(select from public.life_device_commands where user_id=(select owner_id from task)),
 'withdrawal leaves no work, invitation, question or command');
rollback to withdrawn;
select ok(pg_temp.report(array['drive_task_v1']),'a fresh verified report restores support');
select ok(public.drive_chat_request_worker(owner_id,oauth_id,task_ref,0,1,'worker','{}','derived'),'Main can request an invitation') from task;
select is((select count(*) from lemma_life.drive_task_invitations),0::bigint,'no chat-issued invitation');
select ok(not has_function_privilege('authenticated','public.drive_issue_worker(uuid,text,jsonb)','EXECUTE')
 and not has_function_privilege('service_role','public.drive_issue_worker(uuid,text,jsonb)','EXECUTE'),
 'issuance only via the signed phone operation');
select is(pg_temp.perform_chat('drive_chat_request_worker','{"p_role":"worker","p_inputs":[],"p_output":"derived"}'),
 'true'::jsonb,'the locked Main can request a worker');
select is(pg_temp.perform_chat('drive_task_member','{}')->>'role','main','live member remains available');
select is(pg_temp.perform_chat('drive_task_event_post','{"p_mentions":[],"p_body":{"kind":"message","text":"Received"}}')#>>'{body,text}',
 'Received','a task-wide message can be posted with the locked context');
select jsonb_build_object('kind','ask_owner','id',gen_random_uuid(),'question','Continue?',
 'choices','[]'::jsonb,'allow_text',true,'expires_in',120) step \gset
select pg_temp.perform_chat('drive_task_event_post',jsonb_build_object('p_body',:'step'::jsonb,'p_mentions','[]'::jsonb)) posted \gset
select is(:'posted'::jsonb->'to','["owner"]'::jsonb,'the guarded question reaches only the Owner');
select is((select carrier from lemma_life.drive_event_feed where body->>'id'=:'step'::jsonb->>'id'),
 jsonb_build_object('kind','waiting_for_owner','payload',:'step'::jsonb),'the database preserves the exact Companion step');
-- Even while planning, a supported sibling phone cannot lend authority.
select throws_ok($q$select pg_temp.receive('Second','status','{}')$q$,
 '42501','Phone update required','a second unsupported phone cannot see pending workers');
select throws_ok($q$select pg_temp.receive('Second','events','{"after":0}')$q$,
 '42501','Phone update required','a second unsupported phone cannot receive the question');
select pg_temp.receive('First','status','{}')->0 proposal \gset
select is(:'proposal'::jsonb->>'role','worker','the supported planning phone sees the pending request');
select throws_ok(format($q$select pg_temp.receive('Second','invite',%L)$q$,:'proposal'),
 '42501','Phone update required','an unsupported phone cannot issue even with the exact proposal');
select ok(not exists(select from lemma_life.drive_task_invitations)
 and exists(select from lemma_life.drive_worker_requests where issued is null),
 'a refused issuance does not consume the request');
select ok(pg_temp.receive('First','events',jsonb_build_object('after',(:'posted'::jsonb->>'sequence')::bigint-1))
 #>>'{0,carrier,payload,id}'=(:'step'::jsonb->>'id'),'the supported phone receives the guarded question');
select ok(pg_temp.receive('First','invite',:'proposal')?'invitation','the supported phone can issue the invitation');
select ok(jsonb_array_length(pg_temp.perform_chat('drive_task_events_read','{"p_after":0}'))>=1,'read with the same context');
select is(pg_temp.perform_chat('drive_file_list','{}'),'[]'::jsonb,'active file list uses the same guard');
select throws_ok($test$select pg_temp.perform_chat('drive_task_stop','{}')$test$,
 '42501','Unavailable operation','no arbitrary owner operation');
update lemma_life.drive_tasks set generation=generation+1 where ref=(select task_ref from task);
select throws_ok($test$select pg_temp.perform_chat('drive_task_event_post',
 '{"p_mentions":[],"p_body":{"kind":"message","text":"Late"}}')$test$,
 '42501','Stale participant','a new generation denies a task-wide post');
select throws_ok($test$select pg_temp.perform_chat('drive_task_events_read','{"p_after":0}')$test$,
 '42501','Stale participant','the old generation cannot read events');
select throws_ok($test$select pg_temp.perform_chat('drive_file_offer','{}')$test$,
 '42501','Stale participant','a late file offer cannot mutate the new generation');
select ok(not exists(select 1 from lemma_life.drive_event_feed where body->>'text'='Late'),'no late event was written');
update expected set ctx=public.drive_chat_context(owner_id,oauth_id,task_ref,1,1,null);
update lemma_life.drive_task_participants set epoch=epoch+1 where ref=(select ctx->>'ref' from expected);
select throws_ok($test$select pg_temp.perform_chat('drive_file_list','{}')$test$,
 '42501','Stale participant','an epoch change alone denies the workspace');
select throws_ok($test$select pg_temp.perform_chat('drive_file_admit','{}')$test$,
 '42501','Stale participant','an epoch change denies admission after storage verification');
select throws_ok($test$select pg_temp.perform_chat('drive_security_review','{}')$test$,
 '42501','Stale participant','an epoch change denies Security review');
select ok(public.drive_task_stop(owner_id,task_ref,'Stop'),'owner Stop') from task;
select throws_ok($test$select public.drive_chat_context(owner_id,oauth_id,task_ref,0,1,null) from task$test$,
 '42501','Task unavailable','Stop closes calls');
select * from finish();
rollback;
