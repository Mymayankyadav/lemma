begin;
create extension if not exists pgtap with schema extensions;
set local search_path=public,extensions,pg_catalog;
select plan(13);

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
select ok(public.drive_chat_request_worker(owner_id,oauth_id,task_ref,0,1,'worker','{}','derived'),'Main can request an invitation') from task;
select is((select count(*) from lemma_life.drive_task_invitations),0::bigint,'no chat-issued invitation');
select ok(not has_function_privilege('authenticated','public.drive_issue_worker(uuid,text,jsonb)','EXECUTE')
 and not has_function_privilege('service_role','public.drive_issue_worker(uuid,text,jsonb)','EXECUTE'),
 'issuance only via the signed phone operation');
select ok(public.drive_task_stop(owner_id,task_ref,'Stop'),'owner Stop') from task;
select throws_ok($test$select public.drive_chat_context(owner_id,oauth_id,task_ref,0,1,null) from task$test$,
 '42501','Task unavailable','Stop closes calls');
select * from finish();
rollback;
