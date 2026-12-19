-- Exercise the event writers and both reads in one disposable transaction.
begin;
create extension if not exists pgtap with schema extensions;
set local search_path = public, extensions, pg_catalog;
select plan(16);
select gen_random_uuid() as owner, gen_random_uuid() as client \gset
insert into auth.users(id) values (:'owner');
insert into auth.oauth_clients(id) values (:'client');
insert into public.life_clients(user_id,oauth_client_id,label,status)
 values (:'owner',:'client','Main fixture','active') returning id as registered \gset
select public.drive_task_create(:'owner','Read','Plan without browser',null,clock_timestamp()+interval '1 day') as task \gset
select public.drive_task_invite(:'owner',:'task',null,'main','{}','source',null) as invite \gset
select public.drive_task_join(:'owner',:'task',:'client',:'invite','Main','{}') as member \gset
select public.drive_task_confirm_participant(:'owner',:'task',:'member',true);

-- JSON containment distinguishes an explicit null from an absent field.
select public.drive_task_event_post(:'owner',:'task',:'client',
 '{"kind":"ask_owner","id":"870688cf-7852-4a60-bf1c-8a0daa2a818a","question":"Which month?","choices":[],"allow_text":true,"expires_in":600}',
 '{}',null,null,null);
select public.drive_task_events_read(:'owner',:'task',null,0)->0 as planning \gset
select ok(:'planning'::jsonb @> '{"generation":null,"tab_version":null}', 'Planning before a session has two explicit nulls');

insert into public.app_devices(user_id,device_key,label,platform)
 values(:'owner',gen_random_uuid()::text,'Fixture phone','android') returning id as phone \gset
insert into public.life_device_keys(user_id,app_device_id,label,purpose,public_key,key_id)
 values(:'owner',:'phone','Fixture key','device',decode('0272018ba017553f5adb736cf3813311c3c18eb36d084c7839857b54069c6f4d0c','hex'),
 '4fe13802f8783a959aba73af3d7e5ce11d8136c5e055fd133e058f686e01d23a') returning id as device_key \gset
insert into public.life_policy(user_id,enabled,generation) values(:'owner',true,0);
insert into public.life_browser_sessions(user_id,device_id,device_key_id,generation,mode,client_id,task,state,expires_at)
 values(:'owner',:'phone',:'device_key',0,'drive',:'registered','Fixture session','active',clock_timestamp()+interval '10 minutes')
 returning id as browser \gset
select public.drive_task_session_start(:'owner',:'task',:'client',:'browser');

-- Keep both documents live, with distinct versions. The current tab alone
-- cannot supply the binding of the older question.
select public.drive_task_tab(:'owner',:'task',1,'p','{"profile":"personal","tab_version":7}');
select public.drive_task_event_post(:'owner',:'task',:'client',
 '{"kind":"ask_owner","id":"ad26ac6b-3102-4dc5-ab64-1b17c91d1ee4","question":"Which day?","choices":[],"allow_text":true,"expires_in":600,"tab_ref":"p"}',
 '{}','p','personal',1) as personal_post \gset
select public.drive_task_tab(:'owner',:'task',1,'q','{"profile":"private","tab_version":11}');
select public.drive_task_event_post(:'owner',:'task',:'client',
 '{"kind":"ask_owner","id":"e9ce46da-43be-4dd2-a2b7-e008a3ebc66b","question":"Which time?","choices":[],"allow_text":true,"expires_in":600,"tab_ref":"q"}',
 '{}','q','private',1) as private_post \gset
select public.drive_task_event_post(:'owner',:'task',:'client',
 '{"kind":"ask_owner","id":"ac37b9a0-cd6e-45bd-ba3a-b88bd91f8540","question":"Which city?","choices":[],"allow_text":true,"expires_in":600}',
 '{}',null,null,null);
select public.drive_task_events_read(:'owner',:'task',null,0) as feed,
 public.drive_task_events_read(:'owner',:'task',:'client',0) as authored \gset
select is(jsonb_array_length(:'feed'::jsonb),4,'Owner reads all four questions in sequence');
select is(:'feed'::jsonb->0,:'planning'::jsonb,'Starting a session cannot bind a planning question');
select ok(:'feed'::jsonb->3 @> '{"generation":null,"tab_version":null}', 'Tabless with a live current tab still has explicit nulls');
select ok(not (:'feed'::jsonb->3 ?| array['tab_ref','profile']), 'No tab metadata leaks onto the tabless question');
select ok(:'feed'::jsonb->1 @> '{"generation":1,"tab_version":7}', 'Personal returns its original numeric pair');
select ok(:'feed'::jsonb->2 @> '{"generation":1,"tab_version":11}', 'Private returns its original numeric pair');

-- Check each original field against the write receipt plus the actual
-- timestamp and delivery from the corresponding store.
select created_at as personal_time,carrier as personal_carrier
 from lemma_life.drive_task_events where sequence=(:'personal_post'::jsonb->>'sequence')::bigint \gset
select created_at as private_time,payload->'carrier' as private_carrier
 from lemma_life.drive_task_transient where category='event' and ref=:'private_post'::jsonb->>'sequence' \gset
select is((:'feed'::jsonb->1)-array['generation','tab_version'],
 :'personal_post'::jsonb||jsonb_build_object('created_at',:'personal_time'::timestamptz,'carrier',:'personal_carrier'::jsonb),
 'Every prior Personal field and carrier is unchanged');
select is((:'feed'::jsonb->2)-array['generation','tab_version'],
 :'private_post'::jsonb||jsonb_build_object('created_at',:'private_time'::timestamptz,'carrier',:'private_carrier'::jsonb),
 'Every prior Private field and carrier is unchanged');
select is(:'authored'::jsonb->1,:'personal_post'::jsonb||jsonb_build_object('created_at',:'personal_time'::timestamptz),
 'Personal participant read has its old shape');
select is(:'authored'::jsonb->2,:'private_post'::jsonb||jsonb_build_object('created_at',:'private_time'::timestamptz),
 'Private participant read has its old shape');
select ok(not exists(select 1 from lemma_life.drive_task_events where sequence=(:'private_post'::jsonb->>'sequence')::bigint),
 'The Private question stays out of durable history');

-- The existing reply has no tab version. The answer is unchanged for both
-- readers and the former question is no longer actionable.
select public.drive_task_event_post(:'owner',:'task',null,
 '{"kind":"answer","answer_to":"e9ce46da-43be-4dd2-a2b7-e008a3ebc66b","text":"Two"}','{}','q','private',1);
select (:'feed'::jsonb#>>'{3,sequence}')::bigint as cursor \gset
select public.drive_task_events_read(:'owner',:'task',null,:cursor)->0 as answer \gset
select is(:'answer'::jsonb#>>'{carrier,payload,text}','Two','The reply still uses the Owner message carrier');
select ok(not (:'answer'::jsonb ?| array['generation','tab_version']),'An answer gains no new keys');
select is(:'answer'::jsonb,public.drive_task_events_read(:'owner',:'task',:'client',:cursor)->0,'Both readers get the same answer');
select throws_ok(format('select public.drive_task_event_post(%L,%L,null,%L,''{}'',''q'',''private'',1)',
 :'owner',:'task','{"kind":"answer","answer_to":"e9ce46da-43be-4dd2-a2b7-e008a3ebc66b","text":"Three"}'),
 'P0001','Question unavailable','The existing duplicate answer check still applies');
select * from finish();
rollback;
