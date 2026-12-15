-- Isolated branch database only. Storage metadata fixtures model API removal;
-- the account-delete edge must separately test the real Storage API sweep.
begin;
create extension if not exists pgtap with schema extensions;
set local search_path=public,extensions,pg_catalog;
select plan(12);
select gen_random_uuid() as planning_owner,gen_random_uuid() as workspace_owner,
 gen_random_uuid() as other_owner \gset
insert into auth.users(id) values (:'planning_owner'),(:'workspace_owner'),(:'other_owner');
select public.drive_task_create(:'planning_owner','Plan','No browser',null,clock_timestamp()+interval '1 day') as planning_task \gset
select public.drive_task_create(:'workspace_owner','Workspace','Files',null,clock_timestamp()+interval '1 day') as workspace_task \gset
select public.drive_task_create(:'other_owner','Other','Keep',null,clock_timestamp()+interval '1 day') as other_task \gset
select id as workspace_id from lemma_life.drive_tasks where ref=:'workspace_task' \gset
select id as other_id from lemma_life.drive_tasks where ref=:'other_task' \gset

insert into lemma_life.drive_task_participants(task_id,principal,role,display_name,state,joined)
 values(:'workspace_id','owner','main','Main','active',clock_timestamp()) returning id as main_id \gset
insert into lemma_life.drive_task_participants(task_id,principal,role,display_name,reports_to,state,joined)
 values(:'workspace_id','worker_fixture','worker','Worker',:'main_id','active',clock_timestamp()) returning id as worker_id \gset
insert into lemma_life.drive_task_participants(task_id,principal,role,display_name,state,joined)
 values(:'workspace_id','manager_fixture','workspace','Manager','active',clock_timestamp()) returning id as manager_id \gset
insert into lemma_life.drive_task_sessions(task_id,generation,browser_session_ref)
 values(:'workspace_id',0,'browser_fixture');
insert into lemma_life.drive_task_invitations(task_id,generation,role,reports_to,reference_hash,reserved_by)
 values(:'workspace_id',0,'worker',:'main_id',sha256(convert_to('account-delete-fixture','UTF8')),:'worker_id');
insert into lemma_life.drive_task_files(task_id,name,state)
 values(:'workspace_id','file.txt','admitted') returning id as file_id,ref as file_ref \gset
insert into lemma_life.drive_task_grants(task_id,participant_id,resource,resource_ref,access,expires,generation)
 values(:'workspace_id',:'worker_id','file',:'file_ref','read',clock_timestamp()+interval '1 hour',0);
insert into lemma_life.drive_task_file_versions(task_id,file_id,version,sha256,size,mime,purpose,offered_by,generation,
 staging_path,object_path,staged,admitted,admitted_by,expires)
 values(:'workspace_id',:'file_id',1,repeat('a',64),5,'text/plain','source',:'worker_id',0,
 'staging/'||:'workspace_task'||'/'||:'file_ref'||'/version_fixture',
 'admitted/'||:'workspace_task'||'/'||:'file_ref'||'/version_fixture',
 clock_timestamp(),clock_timestamp(),:'manager_id',clock_timestamp()+interval '24 hours')
 returning staging_path as stage_path,object_path as admitted_path \gset
insert into storage.objects(bucket_id,name,metadata) values
 ('drive-workspace',:'stage_path',jsonb_build_object('size',5,'mimetype','text/plain')),
 ('drive-workspace',:'admitted_path',jsonb_build_object('size',5,'mimetype','text/plain')),
 ('drive-workspace','staging/'||:'other_task'||'/other_file/other_version',jsonb_build_object('size',5,'mimetype','text/plain'));

set local role service_role;
select public.lemma_begin_account_delete(:'planning_owner');
select public.lemma_purge_account_rows(:'planning_owner')->>'status' as planning_status \gset
reset role;
select is(:'planning_status'::text,'purged'::text,'Planning task owner row purge succeeds');
select lives_ok(format('delete from auth.users where id=%L',:'planning_owner'),'Planning task owner Auth hard delete succeeds');
select ok(not exists(select 1 from lemma_life.drive_tasks where ref=:'planning_task'),'Planning task is gone');

set local role service_role;
select public.lemma_begin_account_delete(:'workspace_owner');
select public.lemma_account_drive_storage_roots(:'workspace_owner')::text as roots \gset
reset role;
select is(:'roots'::text[],array['admitted/'||:'workspace_task','staging/'||:'workspace_task'],'Only the deleting owner has both Storage roots');
select ok(not has_function_privilege('authenticated','public.lemma_account_drive_storage_roots(uuid)','EXECUTE')
 and not has_function_privilege('anon','public.lemma_account_drive_storage_roots(uuid)','EXECUTE'),'Storage roots are service-only');
select set_config('os_l63.test_owner',:'workspace_owner',true);
set local role service_role;
do $pending$
begin
 perform public.lemma_purge_account_rows(current_setting('os_l63.test_owner')::uuid);
 raise exception 'Purge unexpectedly succeeded before Storage cleanup';
exception when sqlstate '55000' then
 null;
end
$pending$;
reset role;
select ok(exists(select 1 from lemma_life.drive_task_file_versions where task_id=:'workspace_id'),'Failed purge preserves path ownership');
select throws_ok(format('insert into storage.objects(bucket_id,name) values(%L,%L)','drive-workspace','staging/'||:'workspace_task'||'/file_fixture/late_version'),'42501',null,'Late workspace object writes are blocked');
-- Fixture-only metadata removal simulates a completed Storage API sweep.
delete from storage.objects where bucket_id='drive-workspace' and name in (:'stage_path',:'admitted_path');
set local role service_role;
select public.lemma_purge_account_rows(:'workspace_owner')->>'status' as workspace_status \gset
select public.lemma_purge_account_rows(:'workspace_owner')->>'status' as retry_status \gset
reset role;
select is(:'workspace_status'::text,'purged'::text,'Workspace owner row purge succeeds after both objects are removed');
select is(:'retry_status'::text,'purged'::text,'Workspace owner purge is retryable');
select lives_ok(format('delete from auth.users where id=%L',:'workspace_owner'),'Workspace owner Auth hard delete succeeds');
select ok(not exists(select 1 from lemma_life.drive_tasks where id=:'workspace_id')
 and not exists(select 1 from lemma_life.drive_task_sessions where task_id=:'workspace_id')
 and not exists(select 1 from lemma_life.drive_task_participants where task_id=:'workspace_id')
 and not exists(select 1 from lemma_life.drive_task_grants where task_id=:'workspace_id')
 and not exists(select 1 from lemma_life.drive_task_invitations where task_id=:'workspace_id')
 and not exists(select 1 from lemma_life.drive_task_files where task_id=:'workspace_id')
 and not exists(select 1 from lemma_life.drive_task_file_versions where task_id=:'workspace_id')
 and not exists(select 1 from storage.objects where bucket_id='drive-workspace' and name in (:'stage_path',:'admitted_path')),
 'Entire Drive graph and both workspace paths are gone');
select ok(exists(select 1 from auth.users where id=:'other_owner')
 and exists(select 1 from lemma_life.drive_tasks where id=:'other_id')
 and exists(select 1 from storage.objects where bucket_id='drive-workspace' and name='staging/'||:'other_task'||'/other_file/other_version'),
 'Other account and workspace object survive');
select * from finish();
rollback;
