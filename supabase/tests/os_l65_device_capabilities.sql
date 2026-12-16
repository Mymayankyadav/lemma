begin;
create extension if not exists pgtap with schema extensions;
set local search_path=public,extensions,pg_catalog;
select plan(14);
select gen_random_uuid() owner_id,gen_random_uuid() other_owner \gset
insert into auth.users(id) values(:'owner_id'),(:'other_owner');
insert into auth.sessions(id,user_id) values(gen_random_uuid(),:'owner_id') returning id sid \gset
insert into public.app_devices(user_id,device_key,label,platform) values(:'owner_id',gen_random_uuid()::text,'Fixture phone','android')
 returning id phone \gset
insert into public.life_device_keys(user_id,app_device_id,label,purpose,public_key,key_id)
 values(:'owner_id',:'phone','Device','device',decode('0272018ba017553f5adb736cf3813311c3c18eb36d084c7839857b54069c6f4d0c','hex'),
 '4fe13802f8783a959aba73af3d7e5ce11d8136c5e055fd133e058f686e01d23a') returning id key \gset
select is(public.drive_capability_authority(:'owner_id',gen_random_uuid(),:'phone'),null::jsonb,'unknown session fails closed');
update auth.sessions set not_after=now()-interval '1 minute' where id=:'sid';
select is(public.drive_capability_authority(:'owner_id',:'sid',:'phone'),null::jsonb,'expired session fails closed');
update auth.sessions set not_after=null,oauth_client_id=gen_random_uuid() where id=:'sid';
select is(public.drive_capability_authority(:'owner_id',:'sid',:'phone'),null::jsonb,'OAuth session is not an owner phone session');
update auth.sessions set oauth_client_id=null where id=:'sid';
select public.drive_task_create(:'owner_id','Read','Planning',null,now()+interval '1 day') task \gset
select ok(not lemma_life.drive_task_phone(t),'no report means unsupported') from lemma_life.drive_tasks t where ref=:'task';
select is(public.drive_capability_authority(:'other_owner',:'sid',:'phone'),null::jsonb,'another owner cannot report');
select is(public.drive_report_capabilities(:'owner_id',:'sid',:'phone',gen_random_uuid(),gen_random_uuid(),now(),'{}'),
 null::boolean,'a replaced key cannot update capabilities');
select is(public.drive_report_capabilities(:'owner_id',:'sid',:'phone',:'key',gen_random_uuid(),now()-interval '2 seconds',array['tab_profiles_v1']),
 false,'missing flag returns false without suppressing the signed report');
select ok(not lemma_life.drive_task_phone(t),'tab profiles do not confer task support') from lemma_life.drive_tasks t where ref=:'task';
insert into public.settings(user_id,flags) values(:'owner_id','{"driveTasks":false}') on conflict(user_id) do update set flags=excluded.flags;
select is(public.drive_report_capabilities(:'owner_id',:'sid',:'phone',:'key',gen_random_uuid(),now()-interval '1 second','{}'),
 false,'explicit false returned');
update public.settings set flags='{"driveTasks":true}' where user_id=:'owner_id';
select is(public.drive_report_capabilities(:'owner_id',:'sid',:'phone',:'key',gen_random_uuid(),now(),array['drive_task_v1']),
 true,'opt-in returned independently');
select is(public.drive_report_capabilities(:'owner_id',:'sid',:'phone',:'key',gen_random_uuid(),now()-interval '1 second','{}'),
 null::boolean,'older report cannot override the newest report');
select is((select capabilities from lemma_life.drive_device_capabilities where user_id=:'owner_id'),array['drive_task_v1'],
 'latest report replaces, never unions, capabilities');
select ok(lemma_life.drive_task_phone(t),'signed task support accepted') from lemma_life.drive_tasks t where ref=:'task';
select ok(not has_table_privilege('authenticated','lemma_life.drive_device_capabilities','INSERT,UPDATE,DELETE,TRUNCATE')
 and not has_function_privilege('authenticated','public.drive_report_capabilities(uuid,uuid,uuid,uuid,uuid,timestamptz,text[])','EXECUTE'),
 'client cannot write capabilities directly');
select * from finish();
rollback;
