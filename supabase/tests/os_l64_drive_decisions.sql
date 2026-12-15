-- Run on an isolated branch database. Every fixture and mutation rolls back.
begin;
create extension if not exists pgtap with schema extensions;
set local search_path = public, extensions, pg_catalog;
select plan(139);
select ok((select count(*)=4 and bool_and(has_function_privilege('service_role',p.oid,'EXECUTE')
 and not has_function_privilege('anon',p.oid,'EXECUTE') and not has_function_privilege('authenticated',p.oid,'EXECUTE'))
 from pg_proc p where p.pronamespace='public'::regnamespace and p.proname in
 ('drive_file_offer','drive_file_read','drive_file_list','drive_file_upload_target')),
 'All four compatible file RPCs retain OS-L63 service-only execution');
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
-- The new native path cannot silently take over an L63 agent-originated
-- session. Signing happens upstream and is exercised against migrated SQL
-- in events.test.mjs with independent P-256 device and approval keys.
select jsonb_build_object('task',:'task','domain','lemma.drive-device.v1','action','session_end',
 'statement_id',gen_random_uuid(),'device_id',:'phone','key_id',:'transport_key','expires_at',now()+interval '2 minutes',
 'args',jsonb_build_object('generation',1,'browser_session_ref',:'browser')) as finish_drive \gset
savepoint legacy_drive;
select public.drive_task_session_start(:'owner',:'task',:'main_client',:'browser');
select throws_ok(format('select public.drive_phone_action(%L,%L,%L)',:'owner',:'sid',:'finish_drive'),
 '42501',null,'Cannot unlink a session lacking a signed Owner start');
rollback to legacy_drive;
select public.drive_phone_action(:'owner',:'sid',jsonb_set(:'finish_drive','{args,generation}','0')||
 jsonb_build_object('action','session_start','statement_id',gen_random_uuid()));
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
select is((select lemma_life.drive_site_scope_ref(t,:'mid',:'browser','https://fixture.invalid')
 from lemma_life.drive_tasks t where id=:'tid'),:'request_site_grant','The live scope identifies the exact site grant');
savepoint second_site_grant;
select public.drive_owner_apply(:'owner',:'sid',:'current_scope'::jsonb||jsonb_build_object('statement_id',gen_random_uuid(),
 'scope',jsonb_build_object('resource','site','resource_ref',:'browser','site','https://fixture.invalid','access','read_page')))->>'grant' as additional_site_grant \gset
select is((select lemma_life.drive_site_scope_ref(t,:'mid',:'browser','https://fixture.invalid')
 from lemma_life.drive_tasks t where id=:'tid'),:'request_site_grant','A parallel approval keeps the earlier live authorization stable');
update lemma_life.drive_task_grants set revoked=clock_timestamp() where ref=:'request_site_grant';
select is((select lemma_life.drive_site_scope_ref(t,:'mid',:'browser','https://fixture.invalid')
 from lemma_life.drive_tasks t where id=:'tid'),:'additional_site_grant','Withdrawal changes which grant can authorize future work');
rollback to second_site_grant;
savepoint site_required;
update lemma_life.drive_task_grants set revoked=clock_timestamp() where ref=:'request_site_grant';
select throws_ok(format('select public.drive_task_request(%L,%L,%L,%L,%L,%L,now()+interval ''3 minutes'')',
 :'owner',:'task',:'main_client',:'binding','send','screen_lock'),'42501',null,'An exact live site grant is required for staging');
rollback to site_required;
savepoint file_required;
update lemma_life.drive_task_grants set revoked=clock_timestamp() where ref=:'exact_grant';
select throws_ok(format('select public.drive_task_request(%L,%L,%L,%L,%L,%L,now()+interval ''3 minutes'')',
 :'owner',:'task',:'main_client',:'binding','send','screen_lock'),'42501',null,'Legacy file grants alone cannot stage an approved send');
rollback to file_required;
select public.drive_task_request(:'owner',:'task',:'main_client',:'binding','send','screen_lock',now()+interval '3 minutes') as req \gset
select :'snapshot'::jsonb||jsonb_build_object('recipient',:'req'::jsonb->>'ref') as snapshot \gset
select :'auth'::jsonb||:'req'::jsonb as statement \gset
savepoint replaced_before_classification;
select public.drive_task_tab(:'owner',:'task',1,'t1',null);
select is((select state from lemma_life.drive_task_requests where task_id=:'tid' and ref=:'req'::jsonb->>'ref'),
 'stale','Closing the tab invalidates an inert Personal proposal');
select public.drive_task_tab(:'owner',:'task',1,'t1',:'snapshot');
select public.drive_owner_apply(:'owner',:'sid',:'current_scope'::jsonb||jsonb_build_object('statement_id',gen_random_uuid(),
 'scope',jsonb_build_object('resource','site','resource_ref',:'browser','site','https://fixture.invalid','access','read_page')));
select is((select lemma_life.drive_phone_status(t,:'phone',:'sid')->'pending_classifications'
 from lemma_life.drive_tasks t where id=:'tid'),'[]'::jsonb,'Reusing the tab ref and version with a fresh grant does not revive the proposal');
select throws_ok(format('select public.drive_task_tab(%L,%L,1,%L,%L)',:'owner',:'task','t1',:'snapshot'::jsonb||
 jsonb_build_object('policy_facts','[]'::jsonb,'policy_request',:'req'::jsonb)),
 '42501',null,'Classification from a replaced tab is refused');
rollback to replaced_before_classification;
savepoint revoked_before_classification;
update lemma_life.drive_task_grants set revoked=clock_timestamp() where ref=:'exact_grant';
select is((select state from lemma_life.drive_task_requests where task_id=:'tid' and ref=:'req'::jsonb->>'ref'),
 'stale','Revocation invalidates a staged send before classification');
rollback to revoked_before_classification;
savepoint before_classification;
update lemma_life.drive_task_grants set expires=now()-interval '1 second' where ref=:'request_site_grant';
select throws_ok(format('select public.drive_task_tab(%L,%L,1,%L,%L)',:'owner',:'task','t1',:'snapshot'::jsonb||
 jsonb_build_object('policy_facts','[]'::jsonb,'policy_request',:'req'::jsonb)),
 '42501',null,'An expired site scope blocks classification');
rollback to before_classification;
select ok((select lemma_life.drive_phone_status(t,:'phone',:'sid')->'requests'='[]'::jsonb and
 lemma_life.drive_phone_status(t,:'phone',:'sid')#>>'{pending_classifications,0,digest}'=:'req'::jsonb->>'digest'
 from lemma_life.drive_tasks t where id=:'tid'),'Bare page facts only stage an inert proposal');
select throws_ok(format('select public.drive_owner_apply(%L,%L,%L)',:'owner',:'sid',:'statement'),
 '42501',null,'The Owner cannot approve an unclassified proposal');
select throws_ok(format('select public.drive_phone_execution(%L,%L,%L)',:'owner',:'sid',
 (:'statement'::jsonb-'enrollment_id')||jsonb_build_object('domain','lemma.drive-device.v1',
 'key_id',:'transport_key','action','claim')),'42501',null,'Unclassified request cannot be claimed');
select throws_ok(format('select public.drive_task_tab(%L,%L,1,%L,%L)',:'owner',:'task','t1',:'snapshot'::jsonb||
 jsonb_build_object('policy_facts','[]'::jsonb,'policy_request',:'req'::jsonb||'{"revision":2}')),
 '42501',null,'Unknown policy revision refused');
select throws_ok(format('select public.drive_task_tab(%L,%L,1,%L,%L)',:'owner',:'task','t1',:'snapshot'::jsonb||
 jsonb_build_object('policy_facts','[]'::jsonb,'policy_request',:'req'::jsonb||jsonb_build_object('digest',repeat('f',64)))),
 '42501',null,'A classification for another digest is refused');
select throws_ok(format('select public.drive_task_tab(%L,%L,1,%L,%L)',:'owner',:'task','t1',:'snapshot'::jsonb||
 jsonb_build_object('field','different','policy_facts','[]'::jsonb,'policy_request',:'req'::jsonb)),
 '42501',null,'A classification for another target field is refused');
select throws_ok(format('select public.drive_task_tab(%L,%L,1,%L,%L)',:'owner',:'task','t1',:'snapshot'::jsonb||
 jsonb_build_object('recipient','old_request','policy_facts','[]'::jsonb,'policy_request',:'req'::jsonb)),
 '42501',null,'The recipient must equal this request identifier');
select throws_ok(format('select public.drive_task_tab(%L,%L,1,%L,%L)',:'owner',:'task','t1',:'snapshot'::jsonb||
 jsonb_build_object('frame','https://child.example.org','policy_facts','[]'::jsonb,'policy_request',:'req'::jsonb)),
 '42501',null,'The frame must match this request');
select public.drive_task_tab(:'owner',:'task',1,'t1',:'snapshot'::jsonb||
 jsonb_build_object('policy_request',:'req'::jsonb,'policy_facts','[]'::jsonb));
savepoint before_approval;
update lemma_life.drive_task_grants set revoked=clock_timestamp() where ref=:'request_site_grant';
select throws_ok(format('select public.drive_owner_apply(%L,%L,%L)',:'owner',:'sid',:'statement'),
 '42501',null,'A revoked exact site scope blocks approval');
rollback to before_approval;
savepoint first_main;
select public.drive_task_create(:'owner','Companion','Find a programme',null,now()+interval '1 day') as companion \gset
select jsonb_build_object('domain','lemma.drive-device.v1','device_id',:'phone','key_id',:'transport_key',
 'statement_id',gen_random_uuid(),'expires_at',now()+interval '1 minute','action','invite','task',:'companion',
 'args','{"role":"main","inputs":[],"output":null,"reports_to":null}'::jsonb) as invite_main \gset
select throws_ok(format('select public.drive_phone_workers(%L,%L,%L)',:'owner',:'sid',jsonb_set(:'invite_main','{args,inputs}','["photo_001"]')),
 '42501',null,'A Main invite never transfers files');
select throws_ok(format('select public.drive_phone_workers(%L,%L,%L)',:'owner',:'sid',jsonb_set(:'invite_main','{args,output}','"source"')),
 '42501',null,'A Main invite never grants an output');
select throws_ok(format('select public.drive_phone_workers(%L,%L,%L)',:'owner',:'sid',jsonb_set(:'invite_main','{args,reports_to}','"manager_001"')),
 '42501',null,'No reporting line can be asserted for Main');
select public.drive_phone_workers(:'owner',:'sid',:'invite_main') as issued_main \gset
select ok((:'issued_main'::jsonb->>'expires_at')::timestamptz>now(),'Main invitation has the authoritative expiry');
select public.drive_task_join(:'owner',:'companion',:'other_client',:'issued_main'::jsonb->>'invitation','Ari','{}') as queued \gset
select is((select state from lemma_life.drive_task_participants where ref=:'queued'),'requested','A verified join waits for the Owner');
select throws_ok(format('select public.drive_phone_workers(%L,%L,%L)',:'owner',:'sid',:'invite_main'::jsonb||
 jsonb_build_object('statement_id',gen_random_uuid())),'42501',null,'Requested Main blocks a second invitation');
select public.drive_owner_apply(:'owner',:'sid',:'auth'::jsonb||jsonb_build_object('task',t.ref,'generation',t.generation,
 'domain','drive-participant-v1','ref',p.ref,'revision',p.epoch,'digest',lemma_life.drive_participant_digest(t,p),
 'action','confirm','statement_id',gen_random_uuid()))
 from lemma_life.drive_task_participants p join lemma_life.drive_tasks t on t.id=p.task_id where p.ref=:'queued';
select is((select state from lemma_life.drive_task_participants where ref=:'queued'),'active','Only per-use confirmation activates Main');
select throws_ok(format('select public.drive_phone_workers(%L,%L,%L)',:'owner',:'sid',:'invite_main'::jsonb||
 jsonb_build_object('statement_id',gen_random_uuid())),'42501',null,'Active Main blocks another invitation');
rollback to first_main;
select set_config('request.jwt.claims',jsonb_build_object('iss','https://yemqnhnztlbyxmjxidis.supabase.co/auth/v1',
 'aud','authenticated','role','authenticated','is_anonymous',false,'sub',:'owner','session_id',:'sid')::text,true);
set local role authenticated;
select preview as card from public.approval_inbox where family='drive_request' \gset
reset role;
select ok(:'card'::jsonb->>'action'='open_phone' and :'card'::jsonb->>'id'=:'req'::jsonb->>'ref'
 and :'card'::jsonb->>'digest'=:'req'::jsonb->>'digest','Inbox opens the same signed phone card');
savepoint missing_capability;
delete from lemma_life.drive_device_capabilities where device_id=:'phone';
select throws_ok(format('select public.drive_owner_apply(%L,%L,%L)',:'owner',:'sid',:'statement'),
 '42501','Phone update required','An absent capability report blocks signed decisions');
rollback to missing_capability;
savepoint stale_reservation;
update lemma_life.drive_task_invitations set retired=clock_timestamp() where reserved_by=:'mid';
select ok((select lemma_life.drive_participant_digest(t,p) is null from lemma_life.drive_tasks t
 join lemma_life.drive_task_participants p on p.task_id=t.id where t.id=:'tid' and p.id=:'mid'),
 'A retired invitation cannot become a direct Main verification');
rollback to stale_reservation;
savepoint native_scopes;
select public.drive_task_session_end(:'owner',:'task',null,'Close legacy session');
select :'finish_drive'::jsonb||jsonb_build_object('action','session_start','args',
 jsonb_build_object('generation',2,'browser_session_ref',:'browser')) as start_drive \gset
select throws_ok(format('select public.drive_phone_action(%L,%L,%L)',:'owner',:'sid',jsonb_set(:'start_drive','{args,generation}','0')),
 '42501',null,'Stale task generation refused before starting');
select throws_ok(format('select public.drive_phone_action(%L,%L,%L)',:'owner',:'sid',jsonb_set(:'start_drive','{device_id}',to_jsonb(gen_random_uuid()))),
 '42501',null,'Another device cannot start this Drive');
savepoint unrelated;
update public.life_browser_sessions set mode='watch' where id=:'browser';
select throws_ok(format('select public.drive_phone_action(%L,%L,%L)',:'owner',:'sid',:'start_drive'),
 '42501',null,'A Watch cannot stand in for the Owner Drive');
rollback to unrelated;
savepoint old_policy;
update public.life_policy set generation=generation+1 where user_id=:'owner';
select throws_ok(format('select public.drive_phone_action(%L,%L,%L)',:'owner',:'sid',:'start_drive'),
 '42501',null,'A stale browser generation also fails closed');
rollback to old_policy;
select is(public.drive_phone_action(:'owner',:'sid',:'start_drive'),'{"generation":3,"state":"active"}'::jsonb,
 'Only the current enrolled phone links its active Drive');
select jsonb_build_object('resource','file','resource_ref',:'file_ref','file_version',1,'access','upload') as scope \gset
select :'auth'::jsonb||jsonb_build_object('domain','drive-participant-v1','action','grant_scope','generation',3,
 'ref',p.ref,'revision',p.epoch,'digest',lemma_life.drive_participant_digest(t,p),'scope',:'scope'::jsonb) as approve_scope
 from lemma_life.drive_tasks t join lemma_life.drive_task_participants p on p.task_id=t.id where t.id=:'tid' and p.id=:'mid' \gset
select throws_ok(format('select public.drive_owner_apply(%L,%L,%L)',:'owner',:'sid',:'approve_scope'::jsonb||'{"ref":"not_a_member"}'),
 'P0001',null,'A non-participant never receives a grant');
select throws_ok(format('select public.drive_owner_apply(%L,%L,%L)',:'owner',:'sid',:'approve_scope'::jsonb||'{"generation":1}'),
 'P0001',null,'An earlier generation cannot issue grants');
select throws_ok(format('select public.drive_owner_apply(%L,%L,%L)',:'owner',:'sid',jsonb_set(:'approve_scope','{scope,file_version}','2')),
 '42501',null,'An absent version is refused');
select throws_ok(format('select public.drive_owner_apply(%L,%L,%L)',:'owner',:'sid',jsonb_set(:'approve_scope','{scope,access}','"offer"')),
 '42501',null,'A file scope never grants append permission');
select throws_ok(format('select public.drive_owner_apply(%L,%L,%L)',:'owner',:'sid',:'approve_scope'::jsonb||jsonb_build_object('expires_at',now()-interval '1 minute')),
 '42501',null,'Expired authorization cannot issue a grant');
select public.drive_owner_apply(:'owner',:'sid',:'approve_scope')->>'grant' as upload_grant \gset
select ref as v_one,id as v_one_id from lemma_life.drive_task_file_versions where file_id=:'fid' and version=1 \gset
select ok((select lemma_life.drive_file_scope_live(t,:'mid',:'v_one_id','upload') from lemma_life.drive_tasks t where id=:'tid'),
 'An exact upload is authorized for the approved version');
select throws_ok(format('select public.drive_owner_apply(%L,%L,%L)',:'owner',:'sid',:'approve_scope'),
 '23505',null,'Grant signatures are single-use');
select ok(public.drive_file_read(:'owner',:'task',:'main_client',:'v_one') is null,
 'Upload permission discloses no file content');
select throws_ok(format('select public.drive_file_offer(%L,%L,%L,%L,%L,%s,%L,%L,%L)',:'owner',:'task',:'main_client',
 'other.pdf',repeat('b',64),100,'application/pdf','source',:'file_ref'),
 '42501',null,'A grant for sending cannot append a version');
select public.drive_owner_apply(:'owner',:'sid',jsonb_set(:'approve_scope','{scope,access}','"read"')||
 jsonb_build_object('statement_id',gen_random_uuid()))->>'grant' as read_grant \gset
select is(public.drive_file_read(:'owner',:'task',:'main_client',:'v_one')->>'path','admitted/one','Read opens that exact version');
select is((select expires from lemma_life.drive_task_grants where ref=:'read_grant'),
 (select expires_at from public.life_browser_sessions where id=:'browser'),'Expiry cannot outlive the signed browser session');
savepoint expired_scope;
update lemma_life.drive_task_grants set expires=now()-interval '1 minute' where ref=:'read_grant';
select ok(public.drive_file_read(:'owner',:'task',:'main_client',:'v_one') is null,'Expired grants cannot mint a fresh URL');
rollback to expired_scope;
savepoint browser_ended;
update public.life_browser_sessions set ended_at=now(),end_reason='owner' where id=:'browser';
select ok(public.drive_file_read(:'owner',:'task',:'main_client',:'v_one') is null,'Early browser end closes read before grant expiration');
rollback to browser_ended;
insert into lemma_life.drive_task_file_versions(task_id,file_id,version,sha256,size,mime,purpose,offered_by,generation,staging_path,object_path,staged,admitted,admitted_by,expires)
 values(:'tid',:'fid',2,repeat('b',64),101,'application/pdf','source',:'mid',3,'staging/two','admitted/two',now(),now(),:'mid',now()+interval '1 hour') returning ref as v_two \gset
select ok(public.drive_file_read(:'owner',:'task',:'main_client',:'v_two') is null,'A signed grant for v1 cannot read v2');
select is(jsonb_array_length(public.drive_file_list(:'owner',:'task',:'main_client')),1,'Version list discloses only the signed version');
select public.drive_task_tab(:'owner',:'task',3,'t1',:'snapshot'::jsonb||'{"site":"https://apply.example.org","policy_facts":[],"profile":"private"}');
select :'approve_scope'::jsonb||jsonb_build_object('statement_id',gen_random_uuid(),'scope',jsonb_build_object(
 'resource','site','resource_ref',:'browser','site','https://apply.example.org','access','read_page')) as approve_site \gset
select throws_ok(format('select public.drive_owner_apply(%L,%L,%L)',:'owner',:'sid',jsonb_set(:'approve_site','{scope,resource_ref}','"t1"')),
 '42501',null,'Tab refs are never site resources');
select throws_ok(format('select public.drive_owner_apply(%L,%L,%L)',:'owner',:'sid',jsonb_set(:'approve_site','{scope,site}','"https://fees.example.org"')),
 '42501',null,'Same registrable domain on a different origin cannot be granted');
select public.drive_owner_apply(:'owner',:'sid',:'approve_site')->>'grant' as site_grant \gset
select ok((select lemma_life.drive_site_scope_live(t,:'mid',:'browser','https://apply.example.org')
 from lemma_life.drive_tasks t where id=:'tid'),'Only this live signed origin is granted');
select ok(not (select lemma_life.drive_site_scope_live(t,:'mid',:'browser','https://fees.example.org')
 from lemma_life.drive_tasks t where id=:'tid'),'Sibling origins cannot reuse a grant');
select ok(not exists(select 1 from lemma_life.drive_task_grants g where to_jsonb(g)::text like '%example.org%'),
 'Private origin never enters the durable grant');
select public.drive_task_tab(:'owner',:'task',3,'t1',null);
select ok(not exists(select 1 from lemma_life.drive_task_transient where task_id=:'tid' and ref=:'site_grant'),
 'Closing the guarded tab erases its scope');
select throws_ok(format('select public.drive_phone_action(%L,%L,%L)',:'owner',:'sid',:'finish_drive'::jsonb||jsonb_build_object('statement_id',gen_random_uuid())),
 '42501',null,'Stale end cannot unlink the current session');
select is(public.drive_phone_action(:'owner',:'sid',jsonb_set(:'finish_drive','{args,generation}','3')||
 jsonb_build_object('statement_id',gen_random_uuid())),'{"generation":4,"state":"paused"}'::jsonb,'End advances the task generation');
select ok(not exists(select 1 from lemma_life.drive_task_grants where task_id=:'tid' and revoked is null),'All previous grants revoked at session end');
rollback to native_scopes;

savepoint missing_task;
update lemma_life.drive_device_capabilities set capabilities=array['tab_profiles_v1'] where device_id=:'phone';
select throws_ok(format('select public.drive_owner_apply(%L,%L,%L)',:'owner',:'sid',:'statement'),
 '42501','Phone update required','A profiles-only phone cannot approve');
select throws_ok(format('select public.drive_owner_apply(%L,%L,%L)',:'owner',:'sid',:'statement'::jsonb||
 '{"domain":"drive-participant-v1","action":"confirm"}'),
 '42501','Phone update required','A participant operation also requires the current report');
select (:'statement'::jsonb-'enrollment_id')||jsonb_build_object('domain','lemma.drive-device.v1','key_id',:'transport_key',
 'action','status','args','{}'::jsonb) as task_status \gset
select throws_ok(format('select public.drive_phone_workers(%L,%L,%L)',:'owner',:'sid',:'task_status'),
 '42501','Phone update required','Pending-worker lookup requires task support');
select throws_ok(format('select public.drive_phone_action(%L,%L,%L)',:'owner',:'sid',:'task_status'),
 '42501','Phone update required','Status cannot bypass the capability check');
select is(lemma_life.drive_require_device(:'owner',:'sid',:'task_status'::jsonb||'{"action":"stop"}',false),:'phone'::uuid,
 'The enrolled device can still stop after a capability downgrade');
rollback to missing_task;
select is(public.drive_phone_action(:'owner',:'sid',:'task_status')->>'browser_session_ref',:'browser',
 'Only the active browser session is projected to its phone');
savepoint end_session;
select public.drive_task_session_end(:'owner',:'task',:'main_client','Fixture end');
select is(public.drive_phone_action(:'owner',:'sid',:'task_status'::jsonb||jsonb_build_object('statement_id',gen_random_uuid()))->>'browser_session_ref',null::text,
 'A later phone status has no ended session reference');
rollback to end_session;
savepoint separate_features;
update lemma_life.drive_device_capabilities set capabilities=array['drive_task_v1'] where device_id=:'phone';
select is(lemma_life.drive_require_device(:'owner',:'sid',:'statement',true),:'phone'::uuid,
 'The task capability is negotiated separately from tab opening');
rollback to separate_features;
select is(public.drive_owner_apply(:'owner',:'sid',:'statement')->>'outcome','approved','Phone signs one approval');
select is(public.drive_owner_apply(:'owner',:'sid',:'statement'::jsonb||jsonb_build_object('statement_id',gen_random_uuid(),'action','deny'))->>'outcome','approved','Inbox and chat return same decision');
set local role authenticated;
select count(*) as open_cards from public.approval_inbox where family='drive_request' \gset
reset role;
select is(:'open_cards'::int,0,'No stale action or Inbox history after a decision');
select is((select count(*) from lemma_life.drive_task_decisions),1::bigint,'Second decision never inserted');
select throws_ok(format('select public.drive_owner_apply(%L,%L,%L)',:'owner',:'sid',:'statement'::jsonb||jsonb_build_object('digest',repeat('f',64))),'42501',null,'Another digest refused');
select (:'statement'::jsonb-'enrollment_id')||jsonb_build_object('domain','lemma.drive-device.v1','key_id',:'transport_key','action','claim') as claim_statement \gset
savepoint changed_browser_policy;
update public.life_policy set generation=generation+1 where user_id=:'owner';
select throws_ok(format('select public.drive_phone_execution(%L,%L,%L)',:'owner',:'sid',:'claim_statement'),
 '42501',null,'An old Drive cannot dispatch after the Life policy generation changes');
rollback to changed_browser_policy;
savepoint before_claim_removed_key;
update public.app_device_approval_keys set retired_at=clock_timestamp() where id=:'enrollment';
select throws_ok(format('select public.drive_phone_execution(%L,%L,%L)',:'owner',:'sid',:'claim_statement'),
 '42501',null,'Rotating the approval key blocks a fresh claim');
rollback to before_claim_removed_key;
savepoint before_claim;
update lemma_life.drive_task_grants set expires=now()-interval '1 second' where ref=:'request_site_grant';
select throws_ok(format('select public.drive_phone_execution(%L,%L,%L)',:'owner',:'sid',:'claim_statement'),
 '42501',null,'An expired site scope blocks dispatch after approval');
rollback to before_claim;
savepoint no_claim;
delete from lemma_life.drive_device_capabilities where device_id=:'phone';
select throws_ok(format('select public.drive_phone_execution(%L,%L,%L)',:'owner',:'sid',:'claim_statement'),
 '42501','Phone update required','Execution rechecks capabilities after approval');
rollback to no_claim;
select public.drive_phone_execution(:'owner',:'sid',:'claim_statement')->>'claim' as ticket \gset
select throws_ok(format('select public.drive_phone_execution(%L,%L,%L)',:'owner',:'sid',:'claim_statement'),'42501',null,'Second claim refused');
select :'claim_statement'::jsonb||jsonb_build_object('claim',:'ticket','action','read_by_claim') as read_claim \gset
select ok(not has_function_privilege('authenticated','public.drive_claim_file(uuid,uuid,jsonb,boolean)','EXECUTE')
 and not has_function_privilege('anon','public.drive_claim_file(uuid,uuid,jsonb,boolean)','EXECUTE'),'No direct read-by-claim authority');
select throws_ok(format('select public.drive_claim_file(%L,%L,%L,false)',:'owner',:'sid',:'read_claim'::jsonb||
 jsonb_build_object('claim',gen_random_uuid())),'42501',null,'A different claim never opens bytes');
select throws_ok(format('select public.drive_claim_file(%L,%L,%L,false)',:'owner',:'sid',:'read_claim'::jsonb||
 jsonb_build_object('device_id',gen_random_uuid())),'42501',null,'The original claiming phone is required');
select throws_ok(format('select public.drive_claim_file(%L,%L,%L,false)',:'owner',:'sid',:'read_claim'::jsonb||
 '{"generation":9}'),'42501',null,'Stale generation refused for claim read');
select throws_ok(format('select public.drive_claim_file(%L,%L,%L,false)',:'owner',:'sid',:'read_claim'::jsonb||
 jsonb_build_object('digest',repeat('b',64))),'42501',null,'Request digest cannot change during claim read');
savepoint missing_key;
update public.app_device_approval_keys set retired_at=clock_timestamp() where id=:'enrollment';
select throws_ok(format('select public.drive_claim_file(%L,%L,%L,true)',:'owner',:'sid',:'read_claim'),
 '42501',null,'Retirement of the original approval key cancels release');
rollback to missing_key;
savepoint changed_artifact;
update lemma_life.drive_task_file_versions set sha256=repeat('b',64) where file_id=:'fid';
select throws_ok(format('select public.drive_claim_file(%L,%L,%L,true)',:'owner',:'sid',:'read_claim'),
 '42501',null,'A changed artifact digest refuses release');
rollback to changed_artifact;
savepoint expired_request;
update lemma_life.drive_task_requests set expires=now()-interval '1 minute' where task_id=:'tid';
select throws_ok(format('select public.drive_claim_file(%L,%L,%L,true)',:'owner',:'sid',:'read_claim'),
 '42501',null,'A past request deadline blocks release');
rollback to expired_request;
savepoint revoked_site;
update lemma_life.drive_task_grants set revoked=clock_timestamp() where ref=:'request_site_grant';
select throws_ok(format('select public.drive_claim_file(%L,%L,%L,true)',:'owner',:'sid',:'read_claim'),
 '42501',null,'A revoked site scope blocks release even after claiming');
rollback to revoked_site;
savepoint revoked_grant;
update lemma_life.drive_task_grants set revoked=clock_timestamp() where ref=:'exact_grant';
select throws_ok(format('select public.drive_claim_file(%L,%L,%L,true)',:'owner',:'sid',:'read_claim'),
 '42501',null,'A revoked file scope blocks release despite a legacy grant');
rollback to revoked_grant;
savepoint changed_tab;
select public.drive_task_tab(:'owner',:'task',1,'t2',:'snapshot'::jsonb||'{"policy_facts":[]}');
select throws_ok(format('select public.drive_claim_file(%L,%L,%L,true)',:'owner',:'sid',:'read_claim'),
 '42501',null,'Same origin on another tab cannot borrow this claim');
rollback to changed_tab;
select is(public.drive_claim_file(:'owner',:'sid',:'read_claim',false)->>'sha256',repeat('a',64),'Only the pinned artifact authorizes URL minting');
select is(public.drive_claim_file(:'owner',:'sid',:'read_claim',true)->>'path','admitted/one','Only one release after checking the live claim again');
select throws_ok(format('select public.drive_claim_file(%L,%L,%L,true)',:'owner',:'sid',:'read_claim'),
 '42501',null,'A second release after a crash cannot cause a second upload');
select ok((select lemma_life.drive_phone_status(t,:'phone',:'sid')#>>'{requests,0,claim}'=:'ticket' and
 lemma_life.drive_phone_status(t,:'phone',:'sid')#>>'{requests,0,released}'='true' from lemma_life.drive_tasks t where id=:'tid'),
 'An enrolled phone recovers the original claim and release marker without storing local history');
select throws_ok(format('select public.drive_phone_execution(%L,%L,%L)',:'owner',:'sid',:'read_claim'::jsonb||
 '{"action":"receipt","outcome":"confirmed","policy_facts":[]}'),'42501',null,'A signature alone cannot prove file assignment');
select throws_ok(format('select public.drive_phone_execution(%L,%L,%L)',:'owner',:'sid',:'read_claim'::jsonb||
 '{"action":"receipt","outcome":"confirmed","policy_facts":[],"evidence":{"name":"other.pdf","size":100}}'),
 '42501',null,'A different file name never confirms this upload');
select throws_ok(format('select public.drive_phone_execution(%L,%L,%L)',:'owner',:'sid',:'read_claim'::jsonb||
 '{"action":"receipt","outcome":"confirmed","policy_facts":[],"evidence":{"name":"transcript.pdf","size":101}}'),
 '42501',null,'A different file size never confirms this upload');
select :'claim_statement'::jsonb||jsonb_build_object('action','receipt','claim',:'ticket','outcome','uncertain') as receipt \gset
select is(public.drive_phone_execution(:'owner',:'sid',:'receipt')->>'outcome','uncertain','Uncertain receipt recorded');
select throws_ok(format('select public.drive_phone_execution(%L,%L,%L)',:'owner',:'sid',:'claim_statement'),'42501',null,'Never retry uncertain execution');
savepoint reconcile_revoked;
update lemma_life.drive_task_grants set revoked=clock_timestamp() where ref=:'request_site_grant';
select ok((select not (lemma_life.drive_phone_status(t,:'phone',:'sid')#>'{requests,0}')?'claim'
 from lemma_life.drive_tasks t where id=:'tid'),'A revoked assignment cannot be recovered as live authority');
select throws_ok(format('select public.drive_phone_execution(%L,%L,%L)',:'owner',:'sid',:'receipt'::jsonb||
 '{"action":"reconcile","outcome":"confirmed","policy_facts":[],"evidence":{"name":"transcript.pdf","size":100}}'),
 '42501',null,'Reconciliation cannot confirm after site revocation');
rollback to reconcile_revoked;
select is(public.drive_phone_execution(:'owner',:'sid',:'receipt'::jsonb||'{"action":"reconcile","outcome":"confirmed","policy_facts":[],"evidence":{"name":"transcript.pdf","size":100,"acknowledgement":"Received"}}')->>'outcome','confirmed','Reconciliation on original claim');
select is((select count(*) from lemma_life.drive_task_claims),1::bigint,'No second dispatch on reconciliation');
-- The first assignment is complete. A second input on the same document
-- can be proposed without a tab reset but cannot inherit the first proof.
savepoint next_input;
select :'binding'::jsonb||'{"frame":"https://forms.example.org","field":"photo"}' as next_binding \gset
select public.drive_task_request(:'owner',:'task',:'main_client',:'next_binding','send','screen_lock',now()+interval '3 minutes') as next_request \gset
select is((select state from lemma_life.drive_task_requests where ref=:'next_request'::jsonb->>'ref'),'classifying',
 'A different input on the same document starts inert');
select throws_ok(format('select public.drive_task_tab(%L,%L,1,%L,%L)',:'owner',:'task','t1',:'snapshot'::jsonb||
 jsonb_build_object('recipient',:'next_request'::jsonb->>'ref','policy_request',:'next_request'::jsonb,'policy_facts','[]'::jsonb)),
 '42501',null,'The previous frame and field cannot authorize the second input');
select public.drive_task_tab(:'owner',:'task',1,'t1',:'snapshot'::jsonb||'{"frame":"https://forms.example.org","field":"photo"}'||
 jsonb_build_object('recipient',:'next_request'::jsonb->>'ref','policy_request',:'next_request'::jsonb,'policy_facts','[]'::jsonb));
select is((select state from lemma_life.drive_task_requests where ref=:'next_request'::jsonb->>'ref'),'waiting',
 'Only a new signed classification of that exact target makes it actionable');
rollback to next_input;
select public.drive_task_request(:'owner',:'task',:'main_client',:'binding','send','screen_lock',now()+interval '3 minutes') as first \gset
select public.drive_task_request(:'owner',:'task',:'main_client',:'binding','send','screen_lock',now()+interval '3 minutes',:'first'::jsonb->>'ref') as replaced \gset
select public.drive_task_tab(:'owner',:'task',1,'t1',:'snapshot'::jsonb||
 jsonb_build_object('recipient',:'replaced'::jsonb->>'ref','policy_request',:'replaced'::jsonb,'policy_facts','[]'::jsonb));
select is((:'replaced'::jsonb->>'revision')::int,2,'Replacement has next revision');
select throws_ok(format('select public.drive_owner_apply(%L,%L,%L)',:'owner',:'sid',:'auth'::jsonb||:'first'::jsonb),'42501',null,'Old signed revision refused');
savepoint admitted_new_version;
select is((select state from lemma_life.drive_task_requests where ref=:'replaced'::jsonb->>'ref' and revision=2),'waiting','The classified replacement is still live before a file change');
insert into lemma_life.drive_task_file_versions(task_id,file_id,version,sha256,size,mime,purpose,offered_by,generation,staging_path,object_path,staged,admitted,admitted_by,expires)
 values(:'tid',:'fid',2,repeat('b',64),100,'application/pdf','source',:'mid',1,'staging/two','admitted/two',now(),now(),:'mid',now()+interval '1 hour');
select is((select state from lemma_life.drive_task_requests where ref=:'replaced'::jsonb->>'ref' and revision=2),'stale','New file version stales the pending request');
select throws_ok(format('select public.drive_owner_apply(%L,%L,%L)',:'owner',:'sid',:'auth'::jsonb||:'replaced'::jsonb),'42501',null,'No approval or send after version change');
rollback to admitted_new_version;
select public.drive_task_tab(:'owner',:'task',1,'t2',:'snapshot'::jsonb||'{"profile":"private","policy_facts":[]}');
select public.drive_owner_apply(:'owner',:'sid',:'current_scope'::jsonb||jsonb_build_object('statement_id',gen_random_uuid(),
 'scope',jsonb_build_object('resource','site','resource_ref',:'browser','site','https://fixture.invalid','access','read_page')));
-- Classify each supported operation on a real Private binding.
savepoint private_routes;
create function pg_temp.classified_route(owner_id uuid,task_ref text,client_id uuid,b jsonb,operation text)
returns text language plpgsql as $$
declare req jsonb;
begin
 req:=public.drive_task_request(owner_id,task_ref,client_id,b,operation,'screen_lock',now()+interval '3 minutes');
 perform public.drive_task_tab(owner_id,task_ref,1,'t2',(b-array['tab_ref','generation','file_ref','file_version'])||
   jsonb_build_object('policy_request',req,'policy_facts','[]'::jsonb));
 return (select review from lemma_life.drive_requests_all where ref=req->>'ref');
end
$$;
select is(pg_temp.classified_route(:'owner',:'task',:'main_client',
 :'binding'::jsonb||'{"tab_ref":"t2","profile":"private"}',op),expected,
 'Private '||op||' has review state '||expected) from (values
 ('save','held'),('add','held'),('export','held'),('read_access','unneeded')) expected_routes(op,expected);
select jsonb_build_object('kind','request_security','ref',ref,'revision',revision,'digest',digest) as read_review
 from lemma_life.drive_requests_all where task_id=:'tid' and effect='read_access' and state='waiting' \gset
select throws_ok(format('select public.drive_security_nominate(%L,%L,%L,%L)',:'owner',:'task',:'main_client',
 :'read_review'::jsonb||'{"trigger":"private_transfer"}'),'42501',null,'A caller cannot label a Private read as a transfer');
savepoint explicit_request;
select public.drive_security_nominate(:'owner',:'task',:'main_client',:'read_review'::jsonb||'{"trigger":"combined_disclosure"}');
select is((select review from lemma_life.drive_requests_all where ref=:'read_review'::jsonb->>'ref'),
 'held','An explicit combined disclosure request raises a Routine read');
rollback to explicit_request;
select public.drive_security_nominate(:'owner',:'task',:'main_client',:'read_review'::jsonb||'{"trigger":"untrusted_influence"}');
select is((select review from lemma_life.drive_requests_all where ref=:'read_review'::jsonb->>'ref'),
 'held','An explicit untrusted influence request raises a Routine read');
rollback to explicit_request;
select public.drive_security_nominate(:'owner',:'task',:'main_client',:'read_review'::jsonb||'{"trigger":"conflicting_evidence"}');
select is((select review from lemma_life.drive_requests_all where ref=:'read_review'::jsonb->>'ref'),
 'held','An explicit conflicting evidence request raises a Routine read');
rollback to private_routes;
select public.drive_task_request(:'owner',:'task',:'main_client',:'binding'::jsonb||'{"tab_ref":"t2","profile":"private"}','send','screen_lock',now()+interval '3 minutes') as private_req \gset
select public.drive_task_tab(:'owner',:'task',1,'t2',:'snapshot'::jsonb||'{"profile":"private"}'||
 jsonb_build_object('recipient',:'private_req'::jsonb->>'ref','policy_request',:'private_req'::jsonb,'policy_facts','[]'::jsonb));
select is((select review from lemma_life.drive_requests_all where ref=:'private_req'::jsonb->>'ref'),
 'held','A Private send is held before any review request');
select throws_ok(format('select public.drive_owner_apply(%L,%L,%L)',:'owner',:'sid',:'auth'::jsonb||:'private_req'::jsonb),
 'P0001','Review required','The Owner cannot approve a held transfer');
select throws_ok(format('select public.drive_phone_execution(%L,%L,%L)',:'owner',:'sid',:'claim_statement'::jsonb||:'private_req'::jsonb),
 '42501','Execution authority expired','A held transfer cannot be claimed');
select :'snapshot'::jsonb||'{"profile":"private"}'||jsonb_build_object('recipient',:'private_req'::jsonb->>'ref',
 'policy_request',:'private_req'::jsonb,'policy_facts','[]'::jsonb) verified_private \gset
select public.drive_task_tab(:'owner',:'task',1,'t2',:'verified_private');
select is((select review from lemma_life.drive_requests_all where ref=:'private_req'::jsonb->>'ref'),
 'held','A signed classification retry cannot clear the hold');
select :'private_req'::jsonb||'{"kind":"request_security","trigger":"untrusted_influence"}' private_review \gset
select is(public.drive_security_policy(:'owner',:'task',:'main_client',:'private_review')->>'derived_trigger',
 'private_transfer','The exact signed profile and effect determine the transfer');
savepoint private_blockers;
select public.drive_task_tab(:'owner',:'task',1,'t2',:'verified_private'::jsonb||'{"policy_facts":["raw_secrets"]}');
select throws_ok(format('select public.drive_security_nominate(%L,%L,%L,%L)',:'owner',:'task',:'main_client',:'private_review'),
 '42501',null,'Deny takes precedence over a derived transfer');
rollback to private_blockers;
select public.drive_task_tab(:'owner',:'task',1,'t2',:'verified_private'::jsonb||'{"policy_facts":["payment"]}');
select throws_ok(format('select public.drive_security_nominate(%L,%L,%L,%L)',:'owner',:'task',:'main_client',:'private_review'),
 '42501',null,'Owner only takes precedence over a derived transfer');
rollback to private_blockers;
select public.drive_security_nominate(:'owner',:'task',:'main_client',:'private_review') private_invite \gset
select is((select trigger_reason from lemma_life.drive_security_nominations where ref=:'private_invite'::jsonb->>'ref'),
 'private_transfer','Nomination cannot relabel a Private transfer');
select public.drive_security_join(:'owner',:'task',:'other_client',:'private_invite'::jsonb->>'invitation');
select public.drive_security_status(:'owner',:'task',:'phone') private_status \gset
select public.drive_security_apply(:'owner',:'sid',:'auth'::jsonb||jsonb_build_object(
 'domain','security-appointment-v1','action','confirm','statement_id',gen_random_uuid(),
 'ref',:'private_status'::jsonb->>'ref','revision',:'private_status'::jsonb->'revision','digest',:'private_status'::jsonb->>'digest')) private_case \gset
select public.drive_security_apply(:'owner',:'sid',:'auth'::jsonb||jsonb_build_object(
 'domain','security-case-release-v1','action','release','statement_id',gen_random_uuid(),
 'ref',:'private_case'::jsonb#>>'{case,ref}','revision',1,'digest',:'private_case'::jsonb#>>'{case,digest}'));
select public.drive_security_review(:'owner',:'task',:'other_client',jsonb_build_object(
 'kind','assess','ref',:'private_case'::jsonb#>>'{case,ref}','revision',1,'assessment','no_objection'));
select is((select review from lemma_life.drive_requests_all where ref=:'private_req'::jsonb->>'ref'),
 'satisfied','A verified assessment satisfies this exact Private revision');
savepoint changed_review;
update lemma_life.drive_tasks set goal_revision=goal_revision+1 where id=:'tid';
select throws_ok(format('select public.drive_owner_apply(%L,%L,%L)',:'owner',:'sid',:'auth'::jsonb||:'private_req'::jsonb),
 'P0001','Review required','An earlier task revision cannot satisfy a new approval');
rollback to changed_review;
select public.drive_task_request(:'owner',:'task',:'main_client',:'binding'::jsonb||'{"tab_ref":"t2","profile":"private"}',
 'send','screen_lock',now()+interval '3 minutes',:'private_req'::jsonb->>'ref') private_replacement \gset
select public.drive_task_tab(:'owner',:'task',1,'t2',:'verified_private'::jsonb||
 jsonb_build_object('policy_request',:'private_replacement'::jsonb));
select is((select review from lemma_life.drive_requests_all where ref=:'private_req'::jsonb->>'ref' and revision=2),
 'held','A replacement cannot reuse the first revision’s assessment');
rollback to changed_review;
select public.drive_owner_apply(:'owner',:'sid',:'auth'::jsonb||:'private_req'::jsonb);
savepoint post_approval;
update lemma_life.drive_tasks set goal_revision=goal_revision+1 where id=:'tid';
select throws_ok(format('select public.drive_phone_execution(%L,%L,%L)',:'owner',:'sid',:'claim_statement'::jsonb||:'private_req'::jsonb),
 '42501','Execution authority expired','A prior assessment cannot support a claim on a changed task revision');
rollback to post_approval;
select public.drive_phone_execution(:'owner',:'sid',:'claim_statement'::jsonb||:'private_req'::jsonb)->>'claim' as private_claim \gset
savepoint post_claim;
update lemma_life.drive_tasks set goal_revision=goal_revision+1 where id=:'tid';
select throws_ok(format('select public.drive_claim_file(%L,%L,%L,false)',:'owner',:'sid',
 :'read_claim'::jsonb||:'private_req'::jsonb||jsonb_build_object('claim',:'private_claim')),
 '42501',null,'A previous assessment cannot release claim bytes after the task changes');
rollback to post_claim;
select public.drive_phone_execution(:'owner',:'sid',:'receipt'::jsonb||:'private_req'::jsonb||jsonb_build_object('claim',:'private_claim'));
select is((select count(*) from lemma_life.drive_task_transient where tab_ref='t2'),6::bigint,'Private tab, site scope, request, decision, claim and receipt are all transient');
select public.drive_task_tab(:'owner',:'task',1,'t2',null);
select ok(not exists(select 1 from lemma_life.drive_task_transient where tab_ref='t2')
 and not exists(select 1 from lemma_life.drive_task_requests where ref=:'private_req'::jsonb->>'ref')
 and not exists(select 1 from lemma_life.drive_task_receipts where claim=:'private_claim'),'Nothing private remains');
select is((select count(*) from lemma_life.drive_action_audit where task_id=:'tid' and kind='send'),7::bigint,'Each decision, claim, receipt or reconciliation writes one audit entry');
select ok(not exists(select 1 from lemma_life.drive_action_audit a where a.registrable_domain is not null
 or to_jsonb(a)::text ~ 'fixture.invalid|transcript|admissions|private|https:'),
 'A full site cannot stand in for a registrable domain and the private audit holds no page or file data');
select * from finish();
rollback;
