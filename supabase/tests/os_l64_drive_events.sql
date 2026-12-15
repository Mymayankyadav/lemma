-- Run on an isolated branch database. Every fixture and mutation rolls back.
begin;
create extension if not exists pgtap with schema extensions;
set local search_path = public, extensions, pg_catalog;
select plan(38);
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
select public.drive_task_invite(:'owner',:'task',:'main_client','worker',array['file_fixture_1'],'derived',:'member') as worker_invite \gset
select public.drive_task_join(:'owner',:'task',:'worker_client',:'worker_invite','Worker','{}') as worker \gset
select ok(public.drive_task_confirm_participant(:'owner',:'task',:'worker',true),'Owner confirms the worker');
insert into public.app_devices(user_id,device_key,label,platform) values(:'owner',gen_random_uuid()::text,'Fixture phone','android') returning id as phone \gset
insert into public.life_device_keys(user_id,app_device_id,label,purpose,public_key,key_id)
 values(:'owner',:'phone','Fixture key','device',decode('0272018ba017553f5adb736cf3813311c3c18eb36d084c7839857b54069c6f4d0c','hex'),
 '4fe13802f8783a959aba73af3d7e5ce11d8136c5e055fd133e058f686e01d23a') returning id as device_key \gset
insert into public.life_policy(user_id,enabled,generation) values(:'owner',true,0);
insert into public.life_browser_sessions(user_id,device_id,device_key_id,generation,mode,client_id,task,state,expires_at)
 values(:'owner',:'phone',:'device_key',0,'drive',:'main_registered','Fixture session','active',clock_timestamp()+interval '10 minutes') returning id as browser \gset
select public.drive_task_invite(:'owner',:'task',:'main_client','worker','{}','derived',:'member') as second_invite \gset
select public.drive_task_join(:'owner',:'task',:'other_client',:'second_invite','Second','{}') as second_ref \gset
select public.drive_task_confirm_participant(:'owner',:'task',:'second_ref',true);
select public.drive_task_session_start(:'owner',:'task',:'main_client',:'browser');
select throws_ok(format('select public.drive_task_event_post(%L,%L,%L,%L,array[''worker''],null,null,null)',
 :'owner',:'task',:'main_client','{"kind":"message","text":"Hi"}'),'42501',null,'Two workers make role mention ambiguous');
select count(*) as grants_before from lemma_life.drive_task_grants \gset
select public.drive_task_event_post(:'owner',:'task',:'main_client','{"kind":"message","text":"Job A"}',array[:'worker'],null,null,null);
select public.drive_task_event_post(:'owner',:'task',:'main_client','{"kind":"message","text":"Job B"}',array['Second'],null,null,null);
select public.drive_task_event_post(:'owner',:'task',:'main_client','{"kind":"message","text":"Other"}','{}',null,null,null);
select is((select count(*) from lemma_life.drive_task_grants),:'grants_before'::bigint,'Mentions leave grants unchanged');
select is(jsonb_array_length(public.drive_task_events_read(:'owner',:'task',:'worker_client',0)),1,'Worker sees only one job');
select is(public.drive_task_events_read(:'owner',:'task',:'worker_client',0)#>>'{0,body,text}','Job A','Worker sees only its addressed event');
select ok(public.drive_task_tab(:'owner',:'task',1,'t1','{"profile":"private","tab_version":1}'),'Private tab opens');
select throws_ok(format('select public.drive_task_event_post(%L,%L,%L,%L,''{}'',''t1'',''personal'',1)',
 :'owner',:'task',:'main_client','{"kind":"message","text":"Wrong profile"}'),'P0001',null,'Profile mismatch is refused');
select throws_ok(format('select public.drive_task_event_post(%L,%L,%L,%L,''{}'',''t1'',''private'',1)',
 :'owner',:'task',:'worker_client','{"kind":"question","id":"259aeaf1-a81d-4318-96e1-bf475d013def","question":"Which photo?","choices":[],"allow_text":true,"expires_in":60}'),
 'P0001','Expected Companion step','Raw questions cannot bypass Companion delivery');
select throws_ok(format('select public.drive_task_event_post(%L,%L,%L,%L,''{}'',''t1'',''private'',1)',
 :'owner',:'task',:'worker_client','{"kind":"ask_owner","tab_ref":"t2","id":"259aeaf1-a81d-4318-96e1-bf475d013def","question":"Which photo?","choices":[],"allow_text":true,"expires_in":60}'),
 'P0001','Invalid Companion question','Carrier tab must match the signed snapshot');
select public.drive_task_event_post(:'owner',:'task',:'worker_client','{"kind":"ask_owner","tab_ref":"t1","id":"259aeaf1-a81d-4318-96e1-bf475d013def","question":"Which photo?","choices":[],"allow_text":true,"expires_in":60}','{}','t1','private',1);
select public.drive_task_events_read(:'owner',:'task',null,0)->3 as delivered \gset
select is(:'delivered'::jsonb->>'from',:'worker','Owner sees the actual worker');
select is(:'delivered'::jsonb->'carrier',
 '{"kind":"waiting_for_owner","payload":{"kind":"ask_owner","tab_ref":"t1","id":"259aeaf1-a81d-4318-96e1-bf475d013def","question":"Which photo?","choices":[],"allow_text":true,"expires_in":60}}'::jsonb,
 'Owner receives the single-step question through the Companion channel');
select ok(not (public.drive_task_events_read(:'owner',:'task',:'worker_client',0)->1?'carrier'),'Only the Owner receives the pending instruction');
select is((select count(*) from lemma_life.cobrowse_question_delivery where session_id=:'browser'),0::bigint,'No Private payload in ordinary delivery');
select is((select count(*) from lemma_life.cobrowse_owner_questions where session_id=:'browser'),0::bigint,'No durable Private question registration');
select throws_ok(format('select public.drive_task_event_post(%L,%L,null,%L,array[%L],''t1'',''private'',1)',
 :'owner',:'task','{"kind":"answer","answer_to":"259aeaf1-a81d-4318-96e1-bf475d013def","text":"The first"}',:'member'),
 'P0001','Question unavailable','An answer cannot be redirected to Main');
select public.drive_task_event_post(:'owner',:'task',null,'{"kind":"answer","answer_to":"259aeaf1-a81d-4318-96e1-bf475d013def","text":"The first"}','{}','t1','private',1);
select is(public.drive_task_events_read(:'owner',:'task',null,0)#>>'{3,carrier,kind}','owner_message','The phone no longer receives an answered question as pending');
select is(public.drive_task_events_read(:'owner',:'task',:'worker_client',0)#>>'{2,body,text}','The first','Answer routes to the worker');
select is(jsonb_array_length(public.drive_task_events_read(:'owner',:'task',:'other_client',0)),1,'Other worker cannot see the conversation');
select is(public.drive_task_events_read(:'owner',:'task',:'worker_client',0)#>'{2,carrier}',
 '{"kind":"owner_message","payload":{"text":"The first","capture_ids":[],"answer_to":"259aeaf1-a81d-4318-96e1-bf475d013def"}}'::jsonb,
 'Only the worker gets the Owner message with its original question UUID');
select throws_ok(format('select public.drive_task_event_post(%L,%L,null,%L,''{}'',''t1'',''private'',1)',
 :'owner',:'task','{"kind":"answer","answer_to":"259aeaf1-a81d-4318-96e1-bf475d013def","text":"The second"}'),
 'P0001','Question unavailable','An answered UUID cannot be used twice');
select is((select count(*) from public.life_browser_events where session_id=:'browser' and kind in ('owner_message','waiting_for_owner')),0::bigint,'No Private payload in the attached browser feed');

select is((select count(*) from lemma_life.drive_task_events),3::bigint,'No private event reached the durable thread');
select is((select relpersistence::text from pg_class where oid='lemma_life.drive_task_transient'::regclass),'u','Transient rows are unlogged');
select public.drive_task_tab(:'owner',:'task',1,'t1','{"profile":"private","tab_version":2}');
select is(jsonb_array_length(public.drive_task_events_read(:'owner',:'task',:'worker_client',0)),1,'A new Private version cannot read the previous carrier');
select public.drive_task_tab(:'owner',:'task',1,'t1',null);
select lemma_life.drive_sweep_transient();
select is((select count(*) from lemma_life.drive_task_transient),0::bigint,'Closing destroys private rows before the next sweep');
select public.drive_task_tab(:'owner',:'task',1,'t2','{"profile":"private","tab_version":1}');
select public.drive_task_event_post(:'owner',:'task',:'main_client','{"kind":"message","text":"Transient"}','{}','t2','private',1);
update lemma_life.drive_task_transient set expires=now()-interval '1 minute' where category='tab';
select is(lemma_life.drive_sweep_transient(),2::bigint,'Sweep removes a timed-out tab and all its events');
select public.drive_task_tab(:'owner',:'task',1,'t3','{"profile":"private","tab_version":1}');
select public.drive_task_tab(:'owner',:'task',1,'t5','{"profile":"personal","tab_version":1}');
select public.drive_task_event_post(:'owner',:'task',:'worker_client','{"kind":"ask_owner","tab_ref":"t5","id":"cf15c252-a282-400a-aa6e-b8b0da16bf47","question":"Which document?","choices":[],"allow_text":true,"expires_in":900}','{}','t5','personal',1);
select is(public.drive_task_events_read(:'owner',:'task',null,0)#>>'{3,carrier,payload,tab_ref}','t5','The original Personal tab receives its own question');
select public.drive_task_tab(:'owner',:'task',1,'t5','{"profile":"personal","tab_version":1}');
select is(public.drive_task_events_read(:'owner',:'task',null,0)#>>'{3,carrier,payload,tab_ref}','t5','Refreshing the same tab retains its question');
select public.drive_task_tab(:'owner',:'task',1,'t5',null);
select public.drive_task_tab(:'owner',:'task',1,'t5','{"profile":"personal","tab_version":1}');
select is(jsonb_array_length(public.drive_task_events_read(:'owner',:'task',null,0)),3,'A replacement tab with identical ref and version cannot revive the question');
select throws_ok(format('select public.drive_task_event_post(%L,%L,null,%L,''{}'',''t5'',''personal'',1)',
 :'owner',:'task','{"kind":"answer","answer_to":"cf15c252-a282-400a-aa6e-b8b0da16bf47","text":"Passport"}'),
 'P0001','Question unavailable','Replacement tab cannot answer the old question in the same generation');
select public.drive_task_session_end(:'owner',:'task',:'main_client','Done');
select is((select count(*) from lemma_life.drive_task_transient),0::bigint,'Drive end deletes transient state');
select public.drive_task_session_start(:'owner',:'task',:'main_client',:'browser');
select public.drive_task_tab(:'owner',:'task',3,'t5','{"profile":"personal","tab_version":1}');
select is(jsonb_array_length(public.drive_task_events_read(:'owner',:'task',null,0)),3,'A reused tab ref cannot recover an old question');
select throws_ok(format('select public.drive_task_event_post(%L,%L,null,%L,''{}'',''t5'',''personal'',3)',
 :'owner',:'task','{"kind":"answer","answer_to":"cf15c252-a282-400a-aa6e-b8b0da16bf47","text":"Passport"}'),
 'P0001','Question unavailable','The next generation cannot answer the old Personal question');
select public.drive_task_tab(:'owner',:'task',3,'t4','{"profile":"private","tab_version":1}');
select public.drive_task_event_post(:'owner',:'task',:'worker_client','{"kind":"ask_owner","id":"4559ae7f-7d79-4525-89eb-61023a813d06","question":"Which month?","choices":[],"allow_text":true,"expires_in":120}','{}',null,null,null);
select is(public.drive_task_events_read(:'owner',:'task',null,0)#>>'{3,carrier,payload,kind}','ask_owner','The task-only question uses the same carrier');
update lemma_life.drive_task_events set expires=clock_timestamp()-interval '1 second' where kind='question';
select throws_ok(format('select public.drive_task_event_post(%L,%L,null,%L,''{}'',null,null,null)',
 :'owner',:'task','{"kind":"answer","answer_to":"4559ae7f-7d79-4525-89eb-61023a813d06","text":"May"}'),
 'P0001','Question unavailable','Expired questions do not accept late replies');
select public.drive_task_stop(:'owner',:'task','Stopped');
select is((select count(*) from lemma_life.drive_task_transient),0::bigint,'Stop deletes transient state');
select is((select count(*) from lemma_life.drive_task_events),5::bigint,'Durable task events survive Stop');
select is((select count(*) from lemma_life.drive_task_events where kind='message'),3::bigint,'Every pre-existing ordinary message survived Stop');
select * from finish();
rollback;
