-- OS-F10K storage regression: executed only in the disposable Life fixture.
begin;
insert into public.ai_tags(user_id,id,name)
  select id,'10000000-0000-0000-0000-000000000001','Seminar' from life_test.owners;
insert into public.ai_runs(user_id,run_id,client,trigger)
  select id,'20000000-0000-0000-0000-000000000001','chatgpt','schedule' from life_test.owners;
insert into public.ai_item_tags(user_id,item_ref,tag_id,source,removed)
  select id,'mail:30000000-0000-0000-0000-000000000001','10000000-0000-0000-0000-000000000001','owner',true from life_test.owners;
insert into public.ai_item_state(user_id,item_ref,state,run_id,lease_id,lease_until)
  select id,'mail:30000000-0000-0000-0000-000000000001','leased',
    '20000000-0000-0000-0000-000000000001',gen_random_uuid(),statement_timestamp()+interval '15 minutes' from life_test.owners;
insert into public.ai_watches(user_id,title,criteria)
  select id,'Seminar watch','Seminar announcements' from life_test.owners;
insert into public.approval_policies(user_id,family,kind,origin,mode,created_from)
  select id,'life','task','mail','auto','settings' from life_test.owners;
insert into public.ai_processing_settings(user_id,paused)
  select id,false from life_test.owners;

-- Test actual ACLs (not only RLS's denial of a particular row).
select life_test.ok((select relrowsecurity from pg_class where oid='public.ai_tags'::regclass), 'ai_tags: RLS enabled');
select life_test.ok(not exists (
  select 1 from unnest(array['anon','authenticated']) as r(role_name)
  cross join unnest(array['INSERT','UPDATE','DELETE','TRUNCATE']) as p(privilege_name)
  where has_table_privilege(r.role_name,'public.ai_tags',p.privilege_name)
), 'ai_tags: browser write privileges revoked');
select life_test.ok((select relrowsecurity from pg_class where oid='public.ai_runs'::regclass), 'ai_runs: RLS enabled');
select life_test.ok(not exists (
  select 1 from unnest(array['anon','authenticated']) as r(role_name)
  cross join unnest(array['INSERT','UPDATE','DELETE','TRUNCATE']) as p(privilege_name)
  where has_table_privilege(r.role_name,'public.ai_runs',p.privilege_name)
), 'ai_runs: browser write privileges revoked');
select life_test.ok((select relrowsecurity from pg_class where oid='public.ai_item_tags'::regclass), 'ai_item_tags: RLS enabled');
select life_test.ok(not exists (
  select 1 from unnest(array['anon','authenticated']) as r(role_name)
  cross join unnest(array['INSERT','UPDATE','DELETE','TRUNCATE']) as p(privilege_name)
  where has_table_privilege(r.role_name,'public.ai_item_tags',p.privilege_name)
), 'ai_item_tags: browser write privileges revoked');
select life_test.ok((select relrowsecurity from pg_class where oid='public.ai_item_state'::regclass), 'ai_item_state: RLS enabled');
select life_test.ok(not exists (
  select 1 from unnest(array['anon','authenticated']) as r(role_name)
  cross join unnest(array['INSERT','UPDATE','DELETE','TRUNCATE']) as p(privilege_name)
  where has_table_privilege(r.role_name,'public.ai_item_state',p.privilege_name)
), 'ai_item_state: browser write privileges revoked');
select life_test.ok((select relrowsecurity from pg_class where oid='public.ai_watches'::regclass), 'ai_watches: RLS enabled');
select life_test.ok(not exists (
  select 1 from unnest(array['anon','authenticated']) as r(role_name)
  cross join unnest(array['INSERT','UPDATE','DELETE','TRUNCATE']) as p(privilege_name)
  where has_table_privilege(r.role_name,'public.ai_watches',p.privilege_name)
), 'ai_watches: browser write privileges revoked');
select life_test.ok((select relrowsecurity from pg_class where oid='public.approval_policies'::regclass), 'approval_policies: RLS enabled');
select life_test.ok(not exists (
  select 1 from unnest(array['anon','authenticated']) as r(role_name)
  cross join unnest(array['INSERT','UPDATE','DELETE','TRUNCATE']) as p(privilege_name)
  where has_table_privilege(r.role_name,'public.approval_policies',p.privilege_name)
), 'approval_policies: browser write privileges revoked');
select life_test.ok((select relrowsecurity from pg_class where oid='public.ai_processing_settings'::regclass), 'ai_processing_settings: RLS enabled');
select life_test.ok(not exists (
  select 1 from unnest(array['anon','authenticated']) as r(role_name)
  cross join unnest(array['INSERT','UPDATE','DELETE','TRUNCATE']) as p(privilege_name)
  where has_table_privilege(r.role_name,'public.ai_processing_settings',p.privilege_name)
), 'ai_processing_settings: browser write privileges revoked');

-- Direct insert attempts must fail for both browser roles, not just updates.
set local role authenticated;
select life_test.claim('owner');
select life_test.denies('insert into public.ai_tags default values');
select life_test.denies('insert into public.ai_runs default values');
select life_test.denies('insert into public.ai_item_tags default values');
select life_test.denies('insert into public.ai_item_state default values');
select life_test.denies('insert into public.ai_watches default values');
select life_test.denies('insert into public.approval_policies default values');
select life_test.denies('insert into public.ai_processing_settings default values');
select life_test.ok((select count(*)=1 and bool_and(user_id=life_test.id('owner')) from public.ai_tags), 'ai_tags: first owner reads only own row');
select life_test.denies('update public.ai_tags set user_id=user_id');
select life_test.denies('delete from public.ai_tags');
select life_test.denies('truncate public.ai_tags');
select life_test.ok((select count(*)=1 and bool_and(user_id=life_test.id('owner')) from public.ai_runs), 'ai_runs: first owner reads only own row');
select life_test.denies('update public.ai_runs set user_id=user_id');
select life_test.denies('delete from public.ai_runs');
select life_test.denies('truncate public.ai_runs');
select life_test.ok((select count(*)=1 and bool_and(user_id=life_test.id('owner')) from public.ai_item_tags), 'ai_item_tags: first owner reads only own row');
select life_test.denies('update public.ai_item_tags set user_id=user_id');
select life_test.denies('delete from public.ai_item_tags');
select life_test.denies('truncate public.ai_item_tags');
select life_test.ok((select count(*)=1 and bool_and(user_id=life_test.id('owner')) from public.ai_item_state), 'ai_item_state: first owner reads only own row');
select life_test.denies('update public.ai_item_state set user_id=user_id');
select life_test.denies('delete from public.ai_item_state');
select life_test.denies('truncate public.ai_item_state');
select life_test.ok((select count(*)=1 and bool_and(user_id=life_test.id('owner')) from public.ai_watches), 'ai_watches: first owner reads only own row');
select life_test.denies('update public.ai_watches set user_id=user_id');
select life_test.denies('delete from public.ai_watches');
select life_test.denies('truncate public.ai_watches');
select life_test.ok((select count(*)=1 and bool_and(user_id=life_test.id('owner')) from public.approval_policies), 'approval_policies: first owner reads only own row');
select life_test.denies('update public.approval_policies set user_id=user_id');
select life_test.denies('delete from public.approval_policies');
select life_test.denies('truncate public.approval_policies');
select life_test.ok((select count(*)=1 and bool_and(user_id=life_test.id('owner')) from public.ai_processing_settings), 'ai_processing_settings: first owner reads only own row');
select life_test.denies('update public.ai_processing_settings set user_id=user_id');
select life_test.denies('delete from public.ai_processing_settings');
select life_test.denies('truncate public.ai_processing_settings');

select set_config('lemma.source','spoofed',true);
select set_config('lemma.tool','spoofed',true);
select set_config('lemma.summary','spoofed',true);
select life_test.ok(public.ai_set_paused(true), 'pause via owner command');
select life_test.ok((select paused from public.ai_processing_settings), 'pause persisted');
select life_test.ok(current_setting('lemma.source',true)='app' and current_setting('lemma.tool',true)='ai_set_paused'
  and current_setting('lemma.summary',true)='Change AI processing pause', 'owner provenance reset');
select life_test.claim('other');
select life_test.ok((select count(*)=1 and bool_and(user_id=life_test.id('other')) from public.ai_tags), 'ai_tags: second owner reads only own row');
select life_test.ok((select count(*)=1 and bool_and(user_id=life_test.id('other')) from public.ai_runs), 'ai_runs: second owner reads only own row');
select life_test.ok((select count(*)=1 and bool_and(user_id=life_test.id('other')) from public.ai_item_tags), 'ai_item_tags: second owner reads only own row');
select life_test.ok((select count(*)=1 and bool_and(user_id=life_test.id('other')) from public.ai_item_state), 'ai_item_state: second owner reads only own row');
select life_test.ok((select count(*)=1 and bool_and(user_id=life_test.id('other')) from public.ai_watches), 'ai_watches: second owner reads only own row');
select life_test.ok((select count(*)=1 and bool_and(user_id=life_test.id('other')) from public.approval_policies), 'approval_policies: second owner reads only own row');
select life_test.ok((select count(*)=1 and bool_and(user_id=life_test.id('other')) from public.ai_processing_settings), 'ai_processing_settings: second owner reads only own row');
select life_test.ok(not (select paused from public.ai_processing_settings), 'pause did not affect another owner');
select life_test.claim('owner',true);
select life_test.ok(not exists (select 1 from public.ai_tags), 'ai_tags: OAuth client cannot read owner data');
select life_test.ok(not exists (select 1 from public.ai_runs), 'ai_runs: OAuth client cannot read owner data');
select life_test.ok(not exists (select 1 from public.ai_item_tags), 'ai_item_tags: OAuth client cannot read owner data');
select life_test.ok(not exists (select 1 from public.ai_item_state), 'ai_item_state: OAuth client cannot read owner data');
select life_test.ok(not exists (select 1 from public.ai_watches), 'ai_watches: OAuth client cannot read owner data');
select life_test.ok(not exists (select 1 from public.approval_policies), 'approval_policies: OAuth client cannot read owner data');
select life_test.ok(not exists (select 1 from public.ai_processing_settings), 'ai_processing_settings: OAuth client cannot read owner data');
select life_test.denies('select public.ai_set_paused(false)');
reset role;
set local role anon;
select life_test.ok(not exists (select 1 from public.ai_tags), 'ai_tags: anon cannot read');
select life_test.ok(not exists (select 1 from public.ai_runs), 'ai_runs: anon cannot read');
select life_test.ok(not exists (select 1 from public.ai_item_tags), 'ai_item_tags: anon cannot read');
select life_test.ok(not exists (select 1 from public.ai_item_state), 'ai_item_state: anon cannot read');
select life_test.ok(not exists (select 1 from public.ai_watches), 'ai_watches: anon cannot read');
select life_test.ok(not exists (select 1 from public.approval_policies), 'approval_policies: anon cannot read');
select life_test.ok(not exists (select 1 from public.ai_processing_settings), 'ai_processing_settings: anon cannot read');
select life_test.denies('select public.ai_set_paused(false)');
reset role;

-- Composite owner FK, range and tombstone constraints are checked even for a trusted writer.
insert into public.ai_tags(user_id,id,name) values (life_test.id('other'),'10000000-0000-0000-0000-000000000002','Private tag');
select life_test.denies($q$insert into public.ai_item_tags(user_id,item_ref,tag_id,source)
  values (life_test.id('owner'),'mail:30000000-0000-0000-0000-000000000001','10000000-0000-0000-0000-000000000002','rule')$q$,'23503');
select life_test.denies($q$insert into public.ai_item_tags(user_id,item_ref,tag_id,source,confidence)
  values (life_test.id('owner'),'mail:30000000-0000-0000-0000-000000000002','10000000-0000-0000-0000-000000000001','ai',1.1)$q$,'23514');
select life_test.denies($q$insert into public.ai_item_tags(user_id,item_ref,tag_id,source,removed)
  values (life_test.id('owner'),'mail:30000000-0000-0000-0000-000000000002','10000000-0000-0000-0000-000000000001','rule',true)$q$,'23514');
select life_test.denies($q$insert into public.approval_policies(user_id,family,kind,origin,mode,created_from)
  values (life_test.id('owner'),'access','grant','mail','auto','settings')$q$,'23514');
select life_test.denies($q$insert into public.approval_policies(user_id,family,kind,origin,mode,created_from)
  values (life_test.id('owner'),'browser','step','mail','auto_and_tell','settings')$q$,'23514');
select life_test.denies($q$insert into public.approval_policies(user_id,family,kind,origin,mode,created_from)
  values (life_test.id('owner'),'life','task','mail','ask','settings')$q$,'23505');
rollback;
