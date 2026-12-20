-- Run on an isolated branch database. Every fixture and mutation rolls back.
begin;
create extension if not exists pgtap with schema extensions;
set local search_path = public, extensions, pg_catalog;
select plan(103);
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
-- OS-L65 supplies this table. The fixture follows the actual capability
-- interface when the branch is stacked without OS-L65.
do $$begin
 if to_regclass('lemma_life.drive_device_capabilities') is null then
  create table lemma_life.drive_device_capabilities(user_id uuid,device_id uuid,device_key_id uuid,
    reported_at timestamptz,request_id uuid,capabilities text[]);
  revoke insert, update, delete, truncate on lemma_life.drive_device_capabilities from anon,authenticated;
 end if;
end$$;
insert into lemma_life.drive_device_capabilities(user_id,device_id,device_key_id,reported_at,request_id,capabilities)
 values(:'owner',:'phone',:'device_key',clock_timestamp(),gen_random_uuid(),array['tab_profiles_v1','drive_task_v1']);
select public.drive_phone_action(:'owner',:'sid',jsonb_build_object('task',:'task','domain','lemma.drive-device.v1',
 'action','session_start','statement_id',gen_random_uuid(),'device_id',:'phone','key_id',:'transport_key',
 'expires_at',now()+interval '2 minutes','args',jsonb_build_object('generation',0,'browser_session_ref',:'browser')));
select id as tid from lemma_life.drive_tasks where ref=:'task' \gset
select id as mid from lemma_life.drive_task_participants where ref=:'member' \gset
insert into lemma_life.drive_task_files(task_id,name,state) values(:'tid','transcript.pdf','admitted') returning ref as file_ref,id as fid \gset
insert into lemma_life.drive_task_file_versions(task_id,file_id,version,sha256,size,mime,purpose,offered_by,generation,staging_path,object_path,staged,admitted,admitted_by,expires)
 values(:'tid',:'fid',1,repeat('a',64),100,'application/pdf','source',:'mid',1,'staging/one','admitted/one',now(),now(),:'mid',now()+interval '1 hour');
select public.drive_task_grant(:'owner',:'task',:'member',1,'file',:'file_ref','upload',now()+interval '10 minutes');
select '{"profile":"personal","tab_version":1,"site":"https://fixture.invalid","frame":"top","recipient":"admissions","field":"transcript"}'::jsonb as snapshot \gset
select public.drive_task_tab(:'owner',:'task',1,'t1',:'snapshot'::jsonb||'{"policy_facts":[]}');
select :'snapshot'::jsonb||jsonb_build_object('tab_ref','t1','generation',1,'file_ref',:'file_ref','file_version',1) as binding \gset
select jsonb_build_object('task',:'task','domain','drive-decision-v1','action','approve','statement_id',gen_random_uuid(),
 'device_id',:'phone','key_id',:'approval_key','enrollment_id',:'enrollment','generation',1,'expires_at',now()+interval '2 minutes') as auth \gset
select jsonb_build_object('resource','file','resource_ref',:'file_ref','file_version',1,'access','upload') as scope \gset
select :'auth'::jsonb||jsonb_build_object('domain','drive-participant-v1','action','grant_scope',
 'ref',p.ref,'revision',p.epoch,'digest',lemma_life.drive_participant_digest(t,p),'scope',:'scope'::jsonb,'statement_id',gen_random_uuid()) as current_scope
 from lemma_life.drive_tasks t join lemma_life.drive_task_participants p on p.task_id=t.id where t.id=:'tid' and p.id=:'mid' \gset
select public.drive_owner_apply(:'owner',:'sid',:'current_scope')->>'grant' as exact_grant \gset
select public.drive_owner_apply(:'owner',:'sid',:'current_scope'::jsonb||jsonb_build_object('statement_id',gen_random_uuid(),
 'scope',jsonb_build_object('resource','site','resource_ref',:'browser','site','https://fixture.invalid','access','read_page')))->>'grant' as request_site_grant \gset
select public.drive_task_request(:'owner',:'task',:'main_client',:'binding','send','screen_lock',now()+interval '3 minutes') as req \gset
select :'snapshot'::jsonb||jsonb_build_object('recipient',:'req'::jsonb->>'ref') as snapshot \gset
select :'req'::jsonb||'{"kind":"request_security","trigger":"owner_request"}' as review \gset
select throws_ok(format('select public.drive_security_nominate(%L,%L,%L,%L)',:'owner',:'task',:'main_client',:'review'),
 '42501',null,'An inert proposal does not invite Security');
select public.drive_task_tab(:'owner',:'task',1,'t1',:'snapshot'::jsonb||
 jsonb_build_object('policy_request',:'req'::jsonb,'policy_facts','[]'::jsonb));
select is(public.drive_security_policy(:'owner',:'task',:'main_client',:'review')->'policy_facts','[]'::jsonb,'Explicit native classification on the exact live snapshot');
select throws_ok(format('select public.drive_security_nominate(%L,%L,%L,%L)',:'owner',:'task',:'main_client',:'review'::jsonb||'{"policy_facts":[]}'),'42501',null,'Chat cannot supply trusted facts');
savepoint requester_roles;
insert into lemma_life.drive_task_participants(task_id,principal,role,display_name,state,joined,reports_to) values
 (:'tid',:'other_client','reviewer','Reviewer','active',clock_timestamp(),null),
 (:'tid',:'manager_client','workspace','Manager','active',clock_timestamp(),null),
 (:'tid',:'worker_client','worker','Worker','active',clock_timestamp(),:'mid');
select throws_ok(format('select public.drive_security_policy(%L,%L,%L,%L)',:'owner',:'task',p.principal,:'review'),
 '42501','Review unavailable',p.role||' cannot claim an Owner request during policy evaluation')
 from lemma_life.drive_task_participants p where p.task_id=:'tid' and p.role in ('worker','reviewer','workspace') order by p.role;
select throws_ok(format('select public.drive_security_nominate(%L,%L,%L,%L)',:'owner',:'task',p.principal,:'review'),
 '42501','Review unavailable',p.role||' cannot issue an Owner request during nomination')
 from lemma_life.drive_task_participants p where p.task_id=:'tid' and p.role in ('worker','reviewer','workspace') order by p.role;
savepoint explicit_review;
select is(public.drive_security_nominate(:'owner',:'task',:'worker_client',
 :'review'::jsonb||'{"trigger":"untrusted_influence"}')->>'state','invited','A worker may request review of untrusted influence');
rollback to explicit_review;
select is(public.drive_security_nominate(:'owner',:'task',:'other_client',
 :'review'::jsonb||'{"trigger":"combined_disclosure"}')->>'state','invited','A Reviewer may request review of combined disclosure');
rollback to explicit_review;
select is(public.drive_security_nominate(:'owner',:'task',:'manager_client',
 :'review'::jsonb||'{"trigger":"conflicting_evidence"}')->>'state','invited','A Workspace Manager may raise conflicting evidence');
rollback to explicit_review;
update public.life_clients set status='disabled' where user_id=:'owner' and oauth_client_id=:'main_client';
select throws_ok(format('select public.drive_security_nominate(%L,%L,%L,%L)',:'owner',:'task',:'main_client',:'review'),
 '42501','Task membership required','A disabled Main connection cannot request review as the Owner');
rollback to requester_roles;
savepoint no_site;
update lemma_life.drive_task_grants set expires=now()-interval '1 second' where ref=:'request_site_grant';
select throws_ok(format('select public.drive_security_nominate(%L,%L,%L,%L)',:'owner',:'task',:'main_client',:'review'),
 '42501',null,'An expired site scope cannot invite Security');
rollback to no_site;
savepoint deny;
select public.drive_task_tab(:'owner',:'task',1,'t1',:'snapshot'::jsonb||'{"policy_facts":["raw_secrets","payment"]}');
select throws_ok(format('select public.drive_security_nominate(%L,%L,%L,%L)',:'owner',:'task',:'main_client',:'review'),'42501',null,'Deny never invites Security');
select ok(not exists(select 1 from lemma_life.drive_security_nominations),'Deny did not allocate an invitation');
rollback to deny;
savepoint own;
select public.drive_task_tab(:'owner',:'task',1,'t1',:'snapshot'::jsonb||'{"policy_facts":["submission"]}');
select throws_ok(format('select public.drive_security_nominate(%L,%L,%L,%L)',:'owner',:'task',:'main_client',:'review'),'42501',null,'Owner-only never invites Security');
select ok(not exists(select 1 from lemma_life.drive_security_nominations),'Owner-only did not allocate an invitation');
rollback to own;
savepoint absent;
select public.drive_task_tab(:'owner',:'task',1,'t1',:'snapshot');
select throws_ok(format('select public.drive_security_nominate(%L,%L,%L,%L)',:'owner',:'task',:'main_client',:'review'),'42501',null,'Unclassified snapshot cannot invite');
rollback to absent;
savepoint unknown;
select public.drive_task_tab(:'owner',:'task',1,'t1',:'snapshot'::jsonb||'{"policy_facts":["not_known"]}');
select throws_ok(format('select public.drive_security_nominate(%L,%L,%L,%L)',:'owner',:'task',:'main_client',:'review'),'42501',null,'Unknown classification cannot invite');
rollback to unknown;
savepoint newer;
select public.drive_task_tab(:'owner',:'task',1,'t1',:'snapshot'::jsonb||'{"tab_version":2,"policy_facts":[]}');
select throws_ok(format('select public.drive_security_nominate(%L,%L,%L,%L)',:'owner',:'task',:'main_client',:'review'),'42501',null,'New snapshot does not classify old version');
rollback to newer;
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
savepoint activate;
select public.drive_task_tab(:'owner',:'task',1,'t1',:'snapshot'::jsonb||'{"policy_facts":["order"]}');
select throws_ok(format('select public.drive_security_apply(%L,%L,%L)',:'owner',:'sid',:'confirm'),'42501',null,'Owner-only change blocks activation');
rollback to activate;
savepoint no_capability;
delete from lemma_life.drive_device_capabilities where device_id=:'phone';
select throws_ok(format('select public.drive_security_apply(%L,%L,%L)',:'owner',:'sid',:'confirm'),
 '42501','Phone update required','Security confirmation requires a current signed report');
rollback to no_capability;
select public.drive_security_apply(:'owner',:'sid',:'confirm') as appointment \gset
select is(:'appointment'::jsonb->>'state','confirmed','One phone confirmation activates one assignment');
select throws_ok(format('select public.drive_security_review(%L,%L,%L,null)',:'owner',:'task',:'worker_client'),'42501',null,'Preview is not a release');
select public.drive_security_nominate(:'owner',:'task',:'main_client',:'review') as reused \gset
select is(:'reused'::jsonb->>'ref',:'appointment'::jsonb->>'ref','Identical scope and revision reuse the current assignment');
select ok(not (:'reused'::jsonb?'invitation'),'Reuse never issues another invitation');
select is((select count(*) from lemma_life.drive_security_appointments where task_id=:'tid' and state='active'),
 1::bigint,'Reusing an active appointment preserves one active epoch');
select ok((select expires<=activated_at+interval '15 minutes' from lemma_life.drive_security_appointments
 where task_id=:'tid' and state='active'),'An active appointment cannot silently renew past fifteen minutes');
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
savepoint unavailable_release;
delete from lemma_life.drive_device_capabilities where device_id=:'phone';
select throws_ok(format('select public.drive_security_apply(%L,%L,%L)',:'owner',:'sid',:'release'),
 '42501','Phone update required','A capability downgrade prevents case release');
rollback to unavailable_release;
select public.drive_security_apply(:'owner',:'sid',:'release');
select public.drive_security_review(:'owner',:'task',:'other_client',null) as released \gset
select ok(:'released'::jsonb->'case'=:'replacement'::jsonb#>'{case,preview}','Exact preview released');
select ok(:'released'::text !~ 'fixture.invalid|transcript|admissions|https:','Case has no target, URL, name or file');
select jsonb_build_object('kind','assess','ref',:'released'::jsonb->>'ref','revision',1,'assessment','no_objection') as answer \gset
select ok((select deadline<=released_at+interval '2 minutes' from lemma_life.drive_security_cases
 where task_id=:'tid' and state='released'),'The response deadline is at most two minutes after release');
savepoint principal_disabled;
update public.life_clients set status='disabled' where user_id=:'owner' and oauth_client_id=:'other_client';
select throws_ok(format('select public.drive_security_review(%L,%L,%L,%L)',:'owner',:'task',:'other_client',:'answer'),
 '42501',null,'An assessor who lost the verified connection cannot clear review');
select lemma_life.drive_security_sweep();
select ok(not exists(select 1 from lemma_life.drive_task_transient where task_id=:'tid' and category='case'),
 'Loss of verification removes the transient preview');
rollback to principal_disabled;
savepoint goal_changed;
update lemma_life.drive_tasks set goal_revision=goal_revision+1 where id=:'tid';
select throws_ok(format('select public.drive_security_review(%L,%L,%L,%L)',:'owner',:'task',:'other_client',:'answer'),
 '42501',null,'An earlier goal revision cannot authorize the new task');
rollback to goal_changed;
savepoint reassess;
select public.drive_task_tab(:'owner',:'task',1,'t1',:'snapshot'::jsonb||'{"policy_facts":["untrusted_only"]}');
select throws_ok(format('select public.drive_security_review(%L,%L,%L,%L)',:'owner',:'task',:'other_client',:'answer'),'42501',null,'A new Deny fact blocks even a favorable assessment');
rollback to reassess;
savepoint fact;
select public.drive_security_review(:'owner',:'task',:'other_client',:'answer'::jsonb||'{"assessment":"need_fact","fact":"destination"}');
select :'answer'::jsonb||'{"assessment":"need_fact","fact":"destination"}'::jsonb as ask_fact \gset
select is(public.drive_security_review(:'owner',:'task',:'other_client',:'ask_fact'),
 (select jsonb_build_object('receipt_ref',receipt_ref) from lemma_life.drive_security_claims where task_id=:'tid'),
 'The active assessor recovers the original clarification receipt');
select ok((select lemma_life.drive_security_receipt(t,:'other_client',:'ask_fact',true) is null
 from lemma_life.drive_tasks t where id=:'tid'),'The completed-only path cannot access an active assignment');
savepoint cancelled_fact;
select public.drive_security_apply(:'owner',:'sid',:'fresh_confirm'::jsonb||'{"action":"revoke"}');
select throws_ok(format('select public.drive_security_review(%L,%L,%L,%L)',:'owner',:'task',:'other_client',:'ask_fact'),
 '42501',null,'Revoking the appointment blocks even its previously accepted clarification');
rollback to cancelled_fact;
select public.drive_security_status(:'owner',:'task',:'phone') as clarification \gset
select is(:'clarification'::jsonb#>>'{case,state}','clarification','A missing fact asks the Owner for clarification');
select is(:'clarification'::jsonb#>>'{case,preview,unknowns,0}','destination','Only the enumerated fact enters the next preview');
select throws_ok(format('select public.drive_security_review(%L,%L,%L,null)',:'owner',:'task',:'other_client'),'42501',null,'A clarification needs a new signed release');
select :'release'::jsonb||jsonb_build_object('digest',:'clarification'::jsonb#>>'{case,digest}','revision',2) as early_release \gset
select throws_ok(format('select public.drive_security_apply(%L,%L,%L)',:'owner',:'sid',:'early_release'),'P0001',null,'Cannot release the unanswered preview');
select jsonb_build_object('device_id',:'phone','statement_id',gen_random_uuid(),'task',:'task','key_id',:'transport_key',
 'domain','lemma.drive-device.v1','action','say','expires_at',clock_timestamp()+interval '1 minute',
 'args',jsonb_build_object('to','[]'::jsonb,'body',jsonb_build_object('kind','answer','text','Yes','answer_to',:'clarification'::jsonb#>>'{case,answer_to}'))) as reply \gset
select throws_ok(format('select public.drive_phone_action(%L,%L,%L)',:'owner',:'sid',
 jsonb_set(:'reply','{args,body,answer_to}',to_jsonb(gen_random_uuid()))),'P0001',null,'A different UUID cannot answer this case');
select throws_ok(format('select public.drive_phone_action(%L,%L,%L)',:'owner',:'sid',
 jsonb_set(:'reply','{args,body,text}','"Yes and extra text"')),'42501',null,'No free-text evidence');
select throws_ok(format('select lemma_life.drive_security_answer(t,gen_random_uuid(),%L) from lemma_life.drive_tasks t where id=%L',
 :'reply'::jsonb->'args',:'tid'),'42501',null,'Other device cannot answer');
savepoint late_answer;
update lemma_life.drive_security_appointments set expires=now()-interval '1 second' where state='active';
select throws_ok(format('select public.drive_phone_action(%L,%L,%L)',:'owner',:'sid',:'reply'),'42501',null,'Appointment expiry prevents a late answer');
rollback to late_answer;
savepoint changed;
select public.drive_task_tab(:'owner',:'task',1,'t1',:'snapshot'::jsonb||'{"policy_facts":[],"tab_version":2}');
select throws_ok(format('select public.drive_phone_action(%L,%L,%L)',:'owner',:'sid',:'reply'),'42501',null,'Stale target cannot receive a clarification');
rollback to changed;
savepoint negative;
select public.drive_phone_action(:'owner',:'sid',jsonb_set(:'reply','{args,body,text}','"No"'));
select is((select state from lemma_life.drive_task_requests where ref=:'req'::jsonb->>'ref'),'cancelled','A negative answer blocks this version');
select ok((select lemma_life.drive_security_receipt(t,:'other_client',:'ask_fact',true) is null
 from lemma_life.drive_tasks t where id=:'tid'),'A negative Owner reply leaves no completed assessment to recover');
select throws_ok(format('select public.drive_security_review(%L,%L,%L,%L)',:'owner',:'task',:'other_client',:'ask_fact'),
 '42501',null,'The earlier clarification cannot be replayed after a negative answer');
rollback to negative;
select public.drive_security_apply(:'owner',:'sid',:'early_release'::jsonb||'{"action":"handle_myself"}');
select ok((select lemma_life.drive_security_receipt(t,:'other_client',:'ask_fact',true) is null
 from lemma_life.drive_tasks t where id=:'tid'),'Owner takeover leaves no completed assessment to recover');
select throws_ok(format('select public.drive_security_review(%L,%L,%L,%L)',:'owner',:'task',:'other_client',:'ask_fact'),
 '42501',null,'Taking over on the phone retires the clarification receipt');
rollback to negative;
select is(public.drive_phone_action(:'owner',:'sid',:'reply')->>'state','preview','An affirmative answer builds a second preview');
select throws_ok(format('select public.drive_phone_action(%L,%L,%L)',:'owner',:'sid',
 :'reply'::jsonb||jsonb_build_object('statement_id',gen_random_uuid())),'P0001',null,'A new statement cannot reuse an answered question');
select ok(not exists(select 1 from lemma_life.drive_event_feed where task_id=:'tid'),'No case question or answer appears in chat');
select public.drive_security_status(:'owner',:'task',:'phone') as updated \gset
select is(:'updated'::jsonb#>>'{case,preview,target_relation}','expected_site','Owner confirmation changes the destination relation');
select isnt(:'updated'::jsonb#>>'{case,digest}',:'clarification'::jsonb#>>'{case,digest}','New evidence changes the preview digest');
select throws_ok(format('select public.drive_security_apply(%L,%L,%L)',:'owner',:'sid',:'early_release'),'P0001',null,'Earlier preview digest cannot release the answered version');
select throws_ok(format('select public.drive_security_review(%L,%L,%L,%L)',:'owner',:'task',:'other_client',
 :'answer'::jsonb||'{"revision":2}'),'42501',null,'Second assessment waits for a separately signed release');
select public.drive_security_apply(:'owner',:'sid',:'release'::jsonb||jsonb_build_object('digest',:'updated'::jsonb#>>'{case,digest}','revision',2));
select is(public.drive_security_review(:'owner',:'task',:'other_client',null)->'case',:'updated'::jsonb#>'{case,preview}','Assessor sees exactly the clarified preview');
select throws_ok(format('select public.drive_security_review(%L,%L,%L,%L)',:'owner',:'task',:'other_client',
 :'answer'::jsonb||'{"revision":2,"assessment":"need_fact","fact":"destination"}'),'P0001',null,'Second clarification refused');
select :'answer'::jsonb||'{"revision":2}' as final_answer \gset
select public.drive_security_review(:'owner',:'task',:'other_client',:'final_answer') as final_receipt \gset
select is((select lemma_life.drive_security_receipt(t,:'other_client',:'final_answer',true)
 from lemma_life.drive_tasks t where id=:'tid'),:'final_receipt'::jsonb,'A completed second revision has its own recoverable receipt');
select ok((select lemma_life.drive_review_allows(t,r) from lemma_life.drive_tasks t
 join lemma_life.drive_requests_all r on r.task_id=t.id where t.id=:'tid' and r.ref=:'req'::jsonb->>'ref'),
 'Only the separately released final assessment can satisfy the original action');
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
select is((select state from lemma_life.drive_task_participants where ref=:'next_status'::jsonb->>'candidate'),
 'revoked','Explicit revocation remains distinct from automatic completion');
rollback to revoked;
select public.drive_security_review(:'owner',:'task',:'other_client',:'answer') as first_receipt \gset
select is(public.drive_security_review(:'owner',:'task',:'other_client',:'answer'),:'first_receipt'::jsonb,'Retry gets original receipt');
select throws_ok(format('select public.drive_security_review(%L,%L,%L,%L)',:'owner',:'task',:'other_client',:'answer'::jsonb||'{"assessment":"concern"}'),'23505',null,'Different answer conflicts');
select is((select state from lemma_life.drive_task_participants where ref=:'next_status'::jsonb->>'candidate'),
 'closed','Automatic completion closes the one-case participant');
select ok(public.drive_task_member(:'owner',:'task',:'other_client') is null,'A receipt retry cannot revive membership');
select throws_ok(format('select public.drive_security_review(%L,%L,%L,null)',:'owner',:'task',:'other_client'),
 '42501',null,'The closed participant cannot fetch a case');
select throws_ok(format('select public.drive_security_review(%L,%L,%L,%L)',:'owner',:'task',:'main_client',:'answer'),
 '42501',null,'The task Main cannot fetch another principal’s receipt');
select is((select count(*) from lemma_life.drive_security_claims where task_id=:'tid'),1::bigint,'Replays never write another claim');
savepoint retry_gate;
update public.life_clients set status='disabled' where user_id=:'owner' and oauth_client_id=:'other_client';
select throws_ok(format('select public.drive_security_review(%L,%L,%L,%L)',:'owner',:'task',:'other_client',:'answer'),
 '42501',null,'Disabled assessor cannot recover a receipt');
rollback to retry_gate;
update lemma_life.drive_task_participants set state='revoked' where ref=:'next_status'::jsonb->>'candidate';
select throws_ok(format('select public.drive_security_review(%L,%L,%L,%L)',:'owner',:'task',:'other_client',:'answer'),
 '42501',null,'Revoked participant cannot recover a receipt');
rollback to retry_gate;
update lemma_life.drive_tasks set goal_revision=goal_revision+1 where id=:'tid';
select throws_ok(format('select public.drive_security_review(%L,%L,%L,%L)',:'owner',:'task',:'other_client',:'answer'),
 '42501',null,'Changed task revision blocks recovery');
rollback to retry_gate;
update lemma_life.drive_tasks set generation=generation+1 where id=:'tid';
select throws_ok(format('select public.drive_security_review(%L,%L,%L,%L)',:'owner',:'task',:'other_client',:'answer'),
 '42501',null,'Changed generation blocks recovery');
rollback to retry_gate;
select public.drive_task_stop(:'owner',:'task','Stop');
select throws_ok(format('select public.drive_security_review(%L,%L,%L,%L)',:'owner',:'task',:'other_client',:'answer'),
 '42501',null,'Stop blocks receipt recovery');
rollback to retry_gate;
select is((select state from lemma_life.drive_task_requests where ref=:'req'::jsonb->>'ref'),'waiting','No objection still waits for Owner');
select is((select review from lemma_life.drive_task_requests where ref=:'req'::jsonb->>'ref'),'satisfied','Only the review is satisfied');
select ok(not exists(select 1 from lemma_life.drive_task_claims),'No dispatch after favorable review');
select ok(not exists(select 1 from lemma_life.drive_task_transient where category='case'),'Case deleted after completion');
select ok(exists(select 1 from lemma_life.drive_security_audit where task_id=:'tid'
 and decision='no_objection' and actor_ref=:'next_status'::jsonb->>'candidate' and rule_version=1
 and scope_class='single_case' and receipt_ref=:'first_receipt'::jsonb->>'receipt_ref'),
 'Audit records the verified assessor, decision, rule, scope and linked receipt');
savepoint prohibited_approval;
select public.drive_task_tab(:'owner',:'task',1,'t1',:'snapshot'::jsonb||'{"policy_facts":["final_declaration"]}');
select throws_ok(format('select public.drive_owner_apply(%L,%L,%L)',:'owner',:'sid',:'auth'::jsonb||:'req'::jsonb),'42501',null,'New Owner-only rule blocks approval after favorable review');
rollback to prohibited_approval;
select public.drive_owner_apply(:'owner',:'sid',:'auth'::jsonb||:'req'::jsonb);
select public.drive_task_tab(:'owner',:'task',1,'t1',:'snapshot'::jsonb||'{"policy_facts":["payment"]}');
select throws_ok(format('select public.drive_phone_execution(%L,%L,%L)',:'owner',:'sid',
 (:'auth'::jsonb-'enrollment_id')||:'req'::jsonb||jsonb_build_object('domain','lemma.drive-device.v1','key_id',:'transport_key','action','claim')),
 '42501',null,'A new payment fact after approval prevents the execution claim');
select * from finish();
rollback;
