-- Run on an isolated branch database. Every fixture and mutation rolls back.
begin;
create extension if not exists pgtap with schema extensions;
set local search_path = public, extensions, pg_catalog;
select plan(47);
select gen_random_uuid() as owner, gen_random_uuid() as main_client, gen_random_uuid() as worker_client,
  gen_random_uuid() as manager_client, gen_random_uuid() as other_client \gset
insert into auth.users(id) values (:'owner');
insert into auth.oauth_clients(id) values (:'main_client'), (:'worker_client'),
 (:'manager_client'), (:'other_client');
insert into public.life_clients(user_id,oauth_client_id,label,status) values
 (:'owner',:'main_client','Main fixture','active'),
 (:'owner',:'worker_client','Worker fixture','active'),
 (:'owner',:'manager_client','Manager fixture','active'),
 (:'owner',:'other_client','Other fixture','active');
select id as main_registered from public.life_clients where user_id=:'owner' and oauth_client_id=:'main_client' \gset
select public.drive_task_create(:'owner','Read','Plan without browser',null,clock_timestamp()+interval '1 day') as task \gset
select public.drive_task_invite(:'owner',:'task',null,'main','{}','source',null) as invite \gset
select public.drive_task_join(:'owner',:'task',:'main_client',:'invite','Main','{}') as member \gset
select ok(exists(select 1 from lemma_life.drive_tasks t where t.ref=:'task' and t.state='planning'
  and not exists(select 1 from lemma_life.drive_task_sessions s where s.task_id=t.id)), 'Owner creates a task without a browser session');
select ok(not exists(select 1 from unnest(array['anon','authenticated']) as roles(r)
 cross join unnest(array['drive_tasks','drive_task_sessions','drive_task_participants','drive_task_grants','drive_task_invitations']) as tables(t)
 cross join unnest(array['INSERT','UPDATE','DELETE','TRUNCATE']) as privileges(p)
 where has_table_privilege(r,'lemma_life.'||t,p)), 'No direct task writes for anon or authenticated');
select ok(not has_function_privilege('authenticated','public.drive_task_confirm_participant(uuid,text,text,boolean)','EXECUTE')
 and not has_function_privilege('anon','public.drive_task_stop(uuid,text,text)','EXECUTE')
 and has_function_privilege('service_role','public.drive_task_confirm_participant(uuid,text,text,boolean)','EXECUTE'),'Only the service may activate participants or stop a task');
select ok(public.drive_task_join(:'owner',:'task',:'other_client',:'invite','Again','{}') is null,'Invitation is single use');
select ok(public.drive_task_member(:'owner',:'task',:'main_client') is null,'Reservation is not membership');
select ok(public.drive_task_confirm_participant(:'owner',:'task',:'member',true),'Owner confirmation activates');
select is(public.drive_task_member(:'owner',:'task',:'main_client')->>'role','main','Confirmed main member');
select public.drive_task_invite(:'owner',:'task',:'main_client','worker',array['file_fixture_1'],'derived',:'member') as worker_invite \gset
select public.drive_task_join(:'owner',:'task',:'worker_client',:'worker_invite','Worker','{}') as worker \gset
select ok(public.drive_task_confirm_participant(:'owner',:'task',:'worker',true),'Owner confirms the worker');
select is(public.drive_task_member(:'owner',:'task',:'worker_client')->>'reports_to',:'member','Worker reports to Main');
select public.drive_task_grant(:'owner',:'task',:'worker',0,'file','file_fixture_2','read',clock_timestamp()+interval '1 hour') as grant_ref \gset
select ok(public.drive_task_revoke_grant(:'owner',:'task',:'grant_ref'),'Owner revokes a specific grant');
select throws_ok(format('select public.drive_task_grant(%L,%L,%L,1,''file'',''file_fixture_2'',''read'',clock_timestamp()+interval ''1 hour'')',:'owner',:'task',:'worker'),'42501',null,'Future-generation grant is refused');
select ok(public.drive_task_revoke(:'owner',:'task',:'worker'),'Owner revokes the worker');
select ok(public.drive_task_member(:'owner',:'task',:'worker_client') is null,'Revoked worker reads nothing');
select ok(not exists(select 1 from lemma_life.drive_task_grants g join lemma_life.drive_task_participants m on m.id=g.participant_id where m.ref=:'worker' and g.revoked is null),'Revocation ends all worker grants');
select public.drive_task_invite(:'owner',:'task',:'main_client','reviewer','{}',null,null) as expired_invite \gset
update lemma_life.drive_task_invitations set expires=clock_timestamp()-interval '1 second' where reference_hash=sha256(convert_to(:'expired_invite','UTF8'));
select ok(public.drive_task_join(:'owner',:'task',:'other_client',:'expired_invite','Expired','{}') is null,'Expired invitation is refused');
select ok(exists(select 1 from lemma_life.drive_task_invitations where reference_hash=sha256(convert_to(:'expired_invite','UTF8')) and retired is not null),'Expired invitation is retired');
-- Separate planning task: expire reservations without phone intervention.
select public.drive_task_create(:'owner','Expiry','Replace expired reservations',null,clock_timestamp()+interval '1 day') as expiry_task \gset
select public.drive_task_invite(:'owner',:'expiry_task',null,'reviewer','{}',null,null) as old_review_invite \gset
select public.drive_task_join(:'owner',:'expiry_task',:'other_client',:'old_review_invite','Old reviewer','{}') as old_review \gset
select ok(:'old_review' is not null,'Reviewer reserves before expiry');
select public.drive_task_invite(:'owner',:'expiry_task',null,'main','{}',null,null) as old_main_invite \gset
select public.drive_task_join(:'owner',:'expiry_task',:'main_client',:'old_main_invite','Old Main','{}') as old_main \gset
select ok(:'old_main' is not null,'Main reserves before expiry');
select public.drive_task_invite(:'owner',:'expiry_task',null,'security','{}',null,null) as old_unused_invite \gset
update lemma_life.drive_task_invitations set expires=clock_timestamp()-interval '1 second'
 where reference_hash in (sha256(convert_to(:'old_review_invite','UTF8')),sha256(convert_to(:'old_main_invite','UTF8')),sha256(convert_to(:'old_unused_invite','UTF8')));
select public.drive_task_invite(:'owner',:'expiry_task',null,'reviewer','{}',null,null) as fresh_review_invite \gset
select coalesce(public.drive_task_join(:'owner',:'expiry_task',:'other_client',:'fresh_review_invite','Fresh reviewer','{}'),'unavailable') as fresh_review \gset
select isnt(:'fresh_review'::text,'unavailable'::text,'Fresh reviewer reservation succeeds');
select ok(public.drive_task_confirm_participant(:'owner',:'expiry_task',:'fresh_review',true),'Fresh reviewer confirmation succeeds');
select ok((select count(*)=3 from lemma_life.drive_task_invitations where reference_hash in (sha256(convert_to(:'old_review_invite','UTF8')),sha256(convert_to(:'old_main_invite','UTF8')),sha256(convert_to(:'old_unused_invite','UTF8'))) and retired is not null),'Join retires all expired outstanding invitations');
select ok((select count(*)=2 from lemma_life.drive_task_participants where ref in (:'old_review',:'old_main') and state='expired' and ended is not null and epoch=2),'Both old requested participants expire');
select public.drive_task_invite(:'owner',:'expiry_task',null,'main','{}',null,null) as fresh_main_invite \gset
select coalesce(public.drive_task_join(:'owner',:'expiry_task',:'main_client',:'fresh_main_invite','Fresh Main','{}'),'unavailable') as fresh_main \gset
select isnt(:'fresh_main'::text,'unavailable'::text,'Fresh Main reservation succeeds');
select ok(public.drive_task_confirm_participant(:'owner',:'expiry_task',:'fresh_main',true),'Fresh Main confirmation succeeds');
insert into public.app_devices(user_id,device_key,label,platform) values(:'owner',gen_random_uuid()::text,'Fixture phone','android') returning id as phone \gset
insert into public.life_device_keys(user_id,app_device_id,label,purpose,public_key,key_id)
 values(:'owner',:'phone','Fixture key','device',decode('0272018ba017553f5adb736cf3813311c3c18eb36d084c7839857b54069c6f4d0c','hex'),
 '4fe13802f8783a959aba73af3d7e5ce11d8136c5e055fd133e058f686e01d23a') returning id as device_key \gset
insert into public.life_policy(user_id,enabled,generation) values(:'owner',true,0);
insert into public.life_browser_sessions(user_id,device_id,device_key_id,generation,mode,client_id,task,state,expires_at)
 values(:'owner',:'phone',:'device_key',0,'drive',:'main_registered','Fixture session','active',clock_timestamp()+interval '10 minutes') returning id as browser \gset
select public.drive_task_invite(:'owner',:'task',:'main_client','reviewer','{}',null,null) as pending_invite \gset
select public.drive_task_join(:'owner',:'task',:'other_client',:'pending_invite','Pending reviewer','{}') as pending \gset
select public.drive_task_grant(:'owner',:'task',:'member',0,'file','file_fixture_3','read',clock_timestamp()+interval '1 hour') as old_grant \gset
select is(public.drive_task_session_start(:'owner',:'task',:'main_client',:'browser'),1,'Start first task session');
select throws_ok(format('select public.drive_task_session_start(%L,%L,%L,%L)',:'owner',:'task',:'main_client',:'browser'),'23505',null,'One active session only');
select ok(exists(select 1 from lemma_life.drive_task_grants where ref=:'old_grant' and revoked is not null),'Start invalidates all old grants');
select ok(not public.drive_task_confirm_participant(:'owner',:'task',:'pending',true),'Start invalidates pending reservation');
select throws_ok(format('select public.drive_task_approve_output(%L,%L,%L,0,''source'')',:'owner',:'task',:'member'),'42501',null,'Old output approval cannot be replayed');
select ok(public.drive_task_session_end(:'owner',:'task',:'main_client','Owner ended'),'Session end works');
select is(public.drive_task_session_start(:'owner',:'task',:'main_client',:'browser'),3,'Later task session gets fresh generation');
select ok(not exists(select 1 from lemma_life.drive_task_grants g join lemma_life.drive_tasks t on t.id=g.task_id where t.ref=:'task' and g.revoked is null),'No grants carried into later session');
select ok(public.drive_task_stop(:'owner',:'task','Stopped'),'Stop closes task');
select ok(public.drive_task_member(:'owner',:'task',:'main_client') is null,'Stopped task has no member');
select ok(exists(select 1 from lemma_life.drive_tasks where ref=:'task' and state='closed' and generation=4),'Stop increments revocation generation');
select ok(not exists(select 1 from lemma_life.drive_task_sessions s join lemma_life.drive_tasks t on t.id=s.task_id where t.ref=:'task' and s.ended is null),'Stop ends every session');
select ok(not exists(select 1 from lemma_life.drive_task_participants p join lemma_life.drive_tasks t on t.id=p.task_id where t.ref=:'task' and p.state in ('active','requested')),'Stop ends every active or requested participant');
select throws_ok(format('select public.drive_task_invite(%L,%L,null,''main'',''{}'',null,null)',:'owner',:'task'),'42501',null,'Invite refused after Stop');
select throws_ok(format('select public.drive_task_join(%L,%L,%L,%L,''Late'',''{}'')',:'owner',:'task',:'other_client',:'pending_invite'),'42501',null,'Join refused after Stop');
select throws_ok(format('select public.drive_task_confirm_participant(%L,%L,%L,true)',:'owner',:'task',:'pending'),'42501',null,'Confirmation refused after Stop');
select throws_ok(format('select public.drive_task_revoke(%L,%L,%L)',:'owner',:'task',:'member'),'42501',null,'Revoke refused after Stop');
select throws_ok(format('select public.drive_task_session_start(%L,%L,%L,%L)',:'owner',:'task',:'main_client',:'browser'),'42501',null,'Start refused after Stop');
select throws_ok(format('select public.drive_task_session_end(%L,%L,%L,''late'')',:'owner',:'task',:'main_client'),'42501',null,'End refused after Stop');
select throws_ok(format('select public.drive_task_grant(%L,%L,%L,4,''file'',''file_fixture_3'',''read'',clock_timestamp()+interval ''1 hour'')',:'owner',:'task',:'member'),'42501',null,'Grant refused after Stop');
select throws_ok(format('select public.drive_task_revoke_grant(%L,%L,%L)',:'owner',:'task',:'old_grant'),'42501',null,'Grant revoke refused after Stop');
select throws_ok(format('select public.drive_task_approve_output(%L,%L,%L,4,''source'')',:'owner',:'task',:'member'),'42501',null,'Output approval refused after Stop');
select throws_ok(format('select public.drive_task_stop(%L,%L,''again'')',:'owner',:'task'),'42501',null,'Second Stop refuses a new action');
select * from finish();
rollback;
