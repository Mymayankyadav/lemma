-- Run on an isolated branch database. Every fixture and mutation rolls back.
begin;
create extension if not exists pgtap with schema extensions;
set local search_path = public, extensions, pg_catalog;
select plan(32);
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
select public.drive_task_confirm_participant(:'owner',:'task',:'member',true);
insert into public.app_devices(user_id,device_key,label,platform) values(:'owner',gen_random_uuid()::text,'Fixture phone','android') returning id as phone \gset
insert into public.life_device_keys(user_id,app_device_id,label,purpose,public_key,key_id)
 values(:'owner',:'phone','Fixture key','device',decode('0272018ba017553f5adb736cf3813311c3c18eb36d084c7839857b54069c6f4d0c','hex'),
 '4fe13802f8783a959aba73af3d7e5ce11d8136c5e055fd133e058f686e01d23a') returning id as device_key \gset
insert into public.life_policy(user_id,enabled,generation) values(:'owner',true,0);
insert into public.life_browser_sessions(user_id,device_id,device_key_id,generation,mode,client_id,task,state,expires_at)
 values(:'owner',:'phone',:'device_key',0,'drive',:'main_registered','Fixture session','active',clock_timestamp()+interval '10 minutes') returning id as browser \gset
select public.drive_task_session_start(:'owner',:'task',:'main_client',:'browser');
insert into auth.sessions(id,user_id) values(gen_random_uuid(),:'owner') returning id as sid \gset
insert into public.app_device_approval_keys(user_id,device_id,approval_key,revision) values
 (:'owner',:'phone','p256v1:A2sX0fLhLEJH-Lzm5WOkQPJ3A32BLeszoPShOUXYmMKW',1) returning id as enrollment \gset
select ok(public.drive_device_authority(:'owner',:'sid',:'phone',:'enrollment') is null,'Flag off by default');
insert into public.settings(user_id,flags) values(:'owner','{"driveTasks":true}');
select public.drive_device_authority(:'owner',:'sid',:'phone',:'enrollment')->>'keyId' as approval_key \gset
select public.drive_device_authority(:'owner',:'sid',:'phone',null)->>'keyId' as transport_key \gset
select isnt(:'transport_key'::text,:'approval_key'::text,'Distinct approval and transport keys');
select ok(not has_function_privilege('authenticated','public.drive_owner_apply(uuid,uuid,jsonb)','EXECUTE')
 and not has_function_privilege('anon','public.drive_phone_execution(uuid,uuid,jsonb)','EXECUTE'),'No client decision RPC');
select id as tid from lemma_life.drive_tasks where ref=:'task' \gset
select id as mid from lemma_life.drive_task_participants where ref=:'member' \gset
insert into lemma_life.drive_task_files(task_id,name,state) values(:'tid','transcript.pdf','admitted') returning ref as file_ref,id as fid \gset
insert into lemma_life.drive_task_file_versions(task_id,file_id,version,sha256,size,mime,purpose,offered_by,generation,staging_path,object_path,staged,admitted,admitted_by,expires)
 values(:'tid',:'fid',1,repeat('a',64),100,'application/pdf','source',:'mid',1,'staging/one','admitted/one',now(),now(),:'mid',now()+interval '1 hour');
select public.drive_task_grant(:'owner',:'task',:'member',1,'file',:'file_ref','upload',now()+interval '10 minutes');
select '{"profile":"personal","tab_version":1,"site":"https://fixture.invalid","frame":"top","recipient":"admissions","field":"transcript"}'::jsonb as snapshot \gset
select public.drive_task_tab(:'owner',:'task',1,'t1',:'snapshot');
select :'snapshot'::jsonb||jsonb_build_object('tab_ref','t1','generation',1,'file_ref',:'file_ref','file_version',1) as binding \gset
select public.drive_task_request(:'owner',:'task',:'main_client',:'binding','send','screen_lock',now()+interval '3 minutes') as req \gset
select jsonb_build_object('task',:'task','domain','drive-decision-v1','action','approve','statement_id',gen_random_uuid(),
 'device_id',:'phone','key_id',:'approval_key','enrollment_id',:'enrollment','generation',1,'expires_at',now()+interval '2 minutes') as auth \gset
select :'req'::jsonb||'{"kind":"request_security","trigger":"owner_request"}' as review \gset
select public.drive_security_nominate(:'owner',:'task',:'main_client',:'review') as expired \gset
update lemma_life.drive_security_nominations set expires=now()-interval '1 second';
select ok(public.drive_security_join(:'owner',:'task',:'worker_client',:'expired'::jsonb->>'invitation') is null,'Expired invitation refused');
select public.drive_security_nominate(:'owner',:'task',:'main_client',:'review') as invitation \gset
select ok(public.drive_security_join(:'owner',:'task',:'main_client',:'invitation'::jsonb->>'invitation') is null,'Main cannot reserve Security');
select ok(public.drive_security_join(:'owner',:'task',:'worker_client',:'invitation'::jsonb->>'invitation') is not null,'Separate identity can reserve');
select ok(public.drive_security_join(:'owner',:'task',:'other_client',:'invitation'::jsonb->>'invitation') is null,'Second reservation refused');
select is((select review from lemma_life.drive_task_requests where ref=:'req'::jsonb->>'ref'),'held','Request on hold');
select public.drive_security_status(:'owner',:'task',:'phone') as status \gset
select :'auth'::jsonb||jsonb_build_object('domain','security-appointment-v1','action','confirm','ref',:'status'::jsonb->>'ref',
 'revision',:'status'::jsonb->'revision','digest',:'status'::jsonb->>'digest') as confirm \gset
select public.drive_security_apply(:'owner',:'sid',:'confirm') as appointment \gset
select is(:'appointment'::jsonb->>'state','confirmed','One phone confirmation activates one assignment');
select throws_ok(format('select public.drive_security_review(%L,%L,%L,null)',:'owner',:'task',:'worker_client'),'42501',null,'Preview is not a release');
select public.drive_security_apply(:'owner',:'sid',:'confirm'::jsonb||'{"action":"replace"}');
select throws_ok(format('select public.drive_security_apply(%L,%L,%L)',:'owner',:'sid',:'confirm'),'42501',null,'Replacement refuses old confirmation');
select public.drive_security_nominate(:'owner',:'task',:'main_client',:'review') as new_invite \gset
select ok(public.drive_security_join(:'owner',:'task',:'other_client',:'invitation'::jsonb->>'invitation') is null,'Replacement needs fresh invitation');
select public.drive_security_join(:'owner',:'task',:'other_client',:'new_invite'::jsonb->>'invitation');
select public.drive_security_status(:'owner',:'task',:'phone') as next_status \gset
select ok((:'next_status'::jsonb->>'epoch')::int > (:'status'::jsonb->>'epoch')::int,'Epoch advances');
select :'confirm'::jsonb||jsonb_build_object('ref',:'next_status'::jsonb->>'ref','revision',:'next_status'::jsonb->'revision',
 'digest',:'next_status'::jsonb->>'digest','statement_id',gen_random_uuid()) as fresh_confirm \gset
select public.drive_security_apply(:'owner',:'sid',:'fresh_confirm') as replacement \gset
select :'auth'::jsonb||jsonb_build_object('domain','security-case-release-v1','action','release',
 'ref',:'replacement'::jsonb#>>'{case,ref}','revision',1,'digest',:'replacement'::jsonb#>>'{case,digest}') as release \gset
select throws_ok(format('select public.drive_security_apply(%L,%L,%L)',:'owner',:'sid',:'release'::jsonb||jsonb_build_object('digest',repeat('f',64))),'P0001',null,'Wrong preview digest refused');
select public.drive_security_apply(:'owner',:'sid',:'release');
select public.drive_security_review(:'owner',:'task',:'other_client',null) as released \gset
select ok(:'released'::jsonb->'case'=:'replacement'::jsonb#>'{case,preview}','Exact preview released');
select ok(:'released'::text !~ 'fixture.invalid|transcript|admissions|https:','Case has no target, URL, name or file');
select jsonb_build_object('kind','assess','ref',:'released'::jsonb->>'ref','revision',1,'assessment','no_objection') as answer \gset
savepoint fact;
select public.drive_security_review(:'owner',:'task',:'other_client',:'answer'::jsonb||'{"assessment":"need_fact","fact":"destination"}');
select public.drive_security_status(:'owner',:'task',:'phone') as clarification \gset
select is(:'clarification'::jsonb#>>'{case,state}','clarification','A missing fact asks the Owner for clarification');
select is(:'clarification'::jsonb#>>'{case,preview,unknowns,0}','destination','Only the enumerated fact enters the next preview');
select throws_ok(format('select public.drive_security_review(%L,%L,%L,null)',:'owner',:'task',:'other_client'),'42501',null,'A clarification needs a new signed release');
select public.drive_security_apply(:'owner',:'sid',:'release'::jsonb||jsonb_build_object('digest',:'clarification'::jsonb#>>'{case,digest}','revision',2));
select throws_ok(format('select public.drive_security_review(%L,%L,%L,%L)',:'owner',:'task',:'other_client',
 :'answer'::jsonb||'{"revision":2,"assessment":"need_fact","fact":"destination"}'),'P0001',null,'Second clarification refused');
rollback to fact;
savepoint concern;
select public.drive_security_review(:'owner',:'task',:'other_client',:'answer'::jsonb||'{"assessment":"concern"}');
select is((select state from lemma_life.drive_task_requests where ref=:'req'::jsonb->>'ref'),'cancelled','Concern stops the version');
rollback to concern;
savepoint owner_only;
select public.drive_security_review(:'owner',:'task',:'other_client',:'answer'::jsonb||'{"assessment":"owner_only"}');
select is((select review from lemma_life.drive_task_requests where ref=:'req'::jsonb->>'ref'),'blocked','Owner only ends automation');
rollback to owner_only;
select throws_ok(format('select public.drive_security_review(%L,%L,%L,%L)',:'owner',:'task',:'other_client',
 :'answer'::jsonb||'{"extra":"ignored?"}'),'P0001',null,'Malformed response cannot clear review');
select throws_ok(format('select public.drive_security_review(%L,%L,%L,%L)',:'owner',:'task',:'main_client',:'answer'),'42501',null,'Holding the case reference is insufficient');
savepoint expire;
update lemma_life.drive_security_cases set deadline=now()-interval '1 second' where state='released';
select throws_ok(format('select public.drive_security_review(%L,%L,%L,%L)',:'owner',:'task',:'other_client',:'answer'),'42501',null,'Late assessment refused');
rollback to expire;
savepoint revoked;
select public.drive_security_apply(:'owner',:'sid',:'fresh_confirm'::jsonb||'{"action":"revoke"}');
select throws_ok(format('select public.drive_security_review(%L,%L,%L,%L)',:'owner',:'task',:'other_client',:'answer'),'42501',null,'Revocation wins over pending claim');
rollback to revoked;
select public.drive_security_review(:'owner',:'task',:'other_client',:'answer') as first_receipt \gset
select is(public.drive_security_review(:'owner',:'task',:'other_client',:'answer'),:'first_receipt'::jsonb,'Retry gets original receipt');
select throws_ok(format('select public.drive_security_review(%L,%L,%L,%L)',:'owner',:'task',:'other_client',:'answer'::jsonb||'{"assessment":"concern"}'),'23505',null,'Different answer conflicts');
select is((select state from lemma_life.drive_task_requests where ref=:'req'::jsonb->>'ref'),'waiting','No objection still waits for Owner');
select is((select review from lemma_life.drive_task_requests where ref=:'req'::jsonb->>'ref'),'satisfied','Only the review is satisfied');
select ok(not exists(select 1 from lemma_life.drive_task_claims),'No dispatch after favorable review');
select ok(not exists(select 1 from lemma_life.drive_task_transient where category='case'),'Case deleted after completion');
select * from finish();
rollback;
