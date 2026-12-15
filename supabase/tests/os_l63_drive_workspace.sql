-- Run on an isolated branch database. Every fixture and mutation rolls back.
begin;
create extension if not exists pgtap with schema extensions;
set local search_path = public, extensions, pg_catalog;
select plan(65);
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
select ok(public.drive_task_confirm_participant(:'owner',:'task',:'member',true),'Main confirmed');
select public.drive_task_invite(:'owner',:'task',:'main_client','workspace','{}',null,null) as manager_invite \gset
select public.drive_task_join(:'owner',:'task',:'manager_client',:'manager_invite','Workspace','{}') as manager \gset
select ok(public.drive_task_confirm_participant(:'owner',:'task',:'manager',true),'Workspace manager confirmed');
select public.drive_task_invite(:'owner',:'task',:'main_client','worker','{}','derived',:'member') as worker_invite \gset
select public.drive_task_join(:'owner',:'task',:'worker_client',:'worker_invite','Worker','{}') as worker \gset
select ok(public.drive_task_confirm_participant(:'owner',:'task',:'worker',true),'Worker confirmed');
select public.drive_task_invite(:'owner',:'task',:'main_client','worker','{}',null,:'member') as other_invite \gset
select public.drive_task_join(:'owner',:'task',:'other_client',:'other_invite','Other worker','{}') as other_member \gset
select ok(public.drive_task_confirm_participant(:'owner',:'task',:'other_member',true),'Other worker confirmed');
select ok(not exists(select 1 from unnest(array['anon','authenticated']) as roles(r)
 cross join unnest(array['drive_task_files','drive_task_file_versions']) as tables(t)
 cross join unnest(array['INSERT','UPDATE','DELETE','TRUNCATE']) as privileges(p)
 where has_table_privilege(r,'lemma_life.'||t,p)),'No direct workspace writes');
select ok(exists(select 1 from storage.buckets where id='drive-workspace' and public=false and file_size_limit=20971520),'Bucket is private and capped at 20 MiB');
select public.drive_file_offer(:'owner',:'task',:'main_client','source.pdf',repeat('a',64),100,'application/pdf','source') as staged_offer \gset
select (:'staged_offer'::jsonb->>'version') as version \gset
select throws_ok(format('select public.drive_file_admit(%L,%L,%L,%L,repeat(''a'',64),100)',:'owner',:'task',:'main_client',:'version'),'42501',null,'Non-manager cannot admit');
select ok(public.drive_file_read(:'owner',:'task',:'main_client',:'version') is null,'Staging cannot be read');
select ok(exists(select 1 from lemma_life.drive_task_file_versions where ref=:'version' and expires-staged=interval '15 minutes'),'Stage expires after exactly 15 minutes');
select ok(not exists(select 1 from jsonb_array_elements(public.drive_workspace_cleanup_candidates()) c where c->>'version'=:'version'),'Live stage is not a cleanup candidate');
select is((select version from lemma_life.drive_task_file_versions where ref=:'version'),1,'New file starts at version one');
select ok(public.drive_file_upload_target(:'version') is not null,'New offer authorizes staging');
select is((public.drive_file_upload_target(:'version')->>'expires')::timestamptz,(select expires from lemma_life.drive_task_file_versions where ref=:'version'),'Upload signing cannot outlive staging');
select ok(not has_function_privilege('anon','public.drive_file_upload_target(text)','EXECUTE')
 and not has_function_privilege('authenticated','public.drive_file_upload_target(text)','EXECUTE')
 and has_function_privilege('service_role','public.drive_file_upload_target(text)','EXECUTE'),'Only service may resolve upload targets');
select ok(public.drive_task_approve_output(:'owner',:'task',:'member',0,null),'Owner revokes output approval');
select ok(public.drive_file_upload_target(:'version') is null,'Revoked output approval refuses upload signing');
select throws_ok(format('select public.drive_file_offer(%L,%L,%L,''late.pdf'',repeat(''a'',64),100,''application/pdf'',''source'')',:'owner',:'task',:'main_client'),'42501',null,'Revoked output approval refuses new offers');
update lemma_life.drive_task_file_versions set staged=clock_timestamp()-interval '16 minutes',expires=clock_timestamp()-interval '1 minute' where ref=:'version';
select ok(exists(select 1 from jsonb_array_elements(public.drive_workspace_cleanup_candidates()) c where c->>'version'=:'version' and c->>'kind'='staging'),'Expired staging is a cleanup candidate');
select ok(public.drive_file_read(:'owner',:'task',:'main_client',:'version') is null,'Expired stage cannot be read');
select ok(public.drive_file_upload_target(:'version') is null,'Expired stage refuses upload signing');
select public.drive_file_offer(:'owner',:'task',:'worker_client','worker.txt',repeat('b',64),5,'text/plain','derived') as live_offer \gset
select (:'live_offer'::jsonb->>'version') as live_version, (:'live_offer'::jsonb->>'file') as live_file \gset
select public.drive_file_admission_candidate(:'owner',:'task',:'manager_client',:'live_version') as candidate \gset
insert into storage.objects(bucket_id,name,metadata) values('drive-workspace',:'candidate'::jsonb->>'object_path',jsonb_build_object('size',5,'mimetype','text/plain'));
select ok(not public.drive_file_admit(:'owner',:'task',:'manager_client',:'live_version',repeat('c',64),5),'Wrong hash is refused');
select ok(not public.drive_file_admit(:'owner',:'task',:'manager_client',:'live_version',repeat('b',64),6),'Wrong size is refused');
-- Model a stale list from the old staged expiry while an earlier admission
-- transaction has not yet committed its new retention deadline.
select staged::text as before_stage,expires::text as before_expiry from lemma_life.drive_task_file_versions where ref=:'live_version' \gset
update lemma_life.drive_task_file_versions set staged=clock_timestamp()-interval '16 minutes',expires=clock_timestamp()-interval '1 minute' where ref=:'live_version';
select coalesce((select c->>'path' from jsonb_array_elements(public.drive_workspace_cleanup_candidates()) c where c->>'version'=:'live_version' and c->>'kind'='object'),'missing') as stale_path \gset
select isnt(:'stale_path'::text,'missing'::text,'Old staged expiry produced an object candidate');
update lemma_life.drive_task_file_versions set staged=:'before_stage',expires=:'before_expiry' where ref=:'live_version';
select ok(public.drive_file_admit(:'owner',:'task',:'manager_client',:'live_version',repeat('b',64),5),'Manager admits matching object');
select ok(public.drive_workspace_cleanup_claim(:'live_version',:'stale_path') is null,'Stale object candidate cannot claim admitted version');
select ok(exists(select 1 from storage.objects where bucket_id='drive-workspace' and name=:'stale_path'),'Admitted object stays after stale candidate is refused');
select ok(exists(select 1 from lemma_life.drive_task_file_versions where ref=:'live_version' and expires-admitted=interval '24 hours'),'Admitted version expires 24 hours after admission');
select (select admitted::text from lemma_life.drive_task_file_versions where ref=:'live_version') as original_admission \gset
select ok(public.drive_file_admit(:'owner',:'task',:'manager_client',:'live_version',repeat('b',64),5),'Authorized admission retry succeeds');
select is((select admitted::text from lemma_life.drive_task_file_versions where ref=:'live_version'),:'original_admission','Retry does not extend retention or change admission time');
select ok(not public.drive_file_admit(:'owner',:'task',:'manager_client',:'live_version',repeat('c',64),5),'Already admitted version still refuses incorrect hash');
select ok(public.drive_file_read(:'owner',:'task',:'other_client',:'live_version') is null,'Worker cannot read another job file outside grant');
select public.drive_task_grant(:'owner',:'task',:'worker',0,'file',:'live_file','read',clock_timestamp()+interval '1 hour') as live_grant \gset
select ok(public.drive_file_read(:'owner',:'task',:'worker_client',:'live_version') is not null,'Live read grant permits this file');
select is((public.drive_file_read(:'owner',:'task',:'worker_client',:'live_version')->>'expires')::timestamptz,
 (select expires from lemma_life.drive_task_grants where ref=:'live_grant'),'Read signing deadline is bounded by its grant');
select throws_ok(format('select public.drive_file_offer(%L,%L,%L,''worker.txt'',repeat(''b'',64),5,''text/plain'',''derived'',%L)',:'owner',:'task',:'worker_client',:'live_file'),'42501',null,'Read grant cannot append a version');
select throws_ok(format('select public.drive_file_offer(%L,%L,%L,''worker.txt'',repeat(''b'',64),5,''text/plain'',''derived'',%L)',:'owner',:'task',:'other_client',:'live_file'),'42501',null,'Other worker cannot append');
select (clock_timestamp()+interval '30 seconds')::text as upload_expiry \gset
select public.drive_task_grant(:'owner',:'task',:'worker',0,'file',:'live_file','upload',:'upload_expiry') as upload_grant \gset
select public.drive_file_offer(:'owner',:'task',:'worker_client','worker.txt',repeat('c',64),5,'text/plain','derived',:'live_file') as second_offer \gset
select (:'second_offer'::jsonb->>'version') as second_version \gset
select is(:'second_offer'::jsonb->>'file',:'live_file','Append preserves file identity');
select is((select version from lemma_life.drive_task_file_versions where ref=:'second_version'),2,'Append stages version two');
select is((:'second_offer'::jsonb->>'authorization_expires')::timestamptz,:'upload_expiry'::timestamptz,'Offer authorization capped by upload grant');
select is((public.drive_file_upload_target(:'second_version')->>'expires')::timestamptz,:'upload_expiry'::timestamptz,'Upload signing recheck returns grant deadline');
select ok(public.drive_task_revoke_grant(:'owner',:'task',:'upload_grant'),'Upload grant revoked');
select ok(public.drive_file_upload_target(:'second_version') is null,'Revoked upload grant refuses signing');
select throws_ok(format('select public.drive_file_offer(%L,%L,%L,''worker.txt'',repeat(''b'',64),5,''text/plain'',''derived'',%L)',:'owner',:'task',:'worker_client',:'live_file'),'42501',null,'Revoked upload grant refuses append');
select public.drive_task_grant(:'owner',:'task',:'other_member',0,'file',:'live_file','offer',clock_timestamp()+interval '1 hour') as offer_grant \gset
select public.drive_file_offer(:'owner',:'task',:'other_client','worker.txt',repeat('d',64),5,'text/plain','derived',:'live_file') as third_offer \gset
select (:'third_offer'::jsonb->>'version') as third_version \gset
select is((select version from lemma_life.drive_task_file_versions where ref=:'third_version'),3,'Offer grant also stages the next version');
update lemma_life.drive_task_grants set expires=clock_timestamp()-interval '1 second' where ref=:'offer_grant';
select ok(public.drive_file_upload_target(:'third_version') is null,'Expired offer grant refuses signing');
select throws_ok(format('select public.drive_file_offer(%L,%L,%L,''worker.txt'',repeat(''b'',64),5,''text/plain'',''derived'',%L)',:'owner',:'task',:'other_client',:'live_file'),'42501',null,'Expired offer grant refuses append');
select ok(public.drive_task_revoke_grant(:'owner',:'task',:'live_grant'),'Grant revoked');
select ok(public.drive_file_read(:'owner',:'task',:'worker_client',:'live_version') is null,'Revoked grant immediately refuses new reads');
select public.drive_task_grant(:'owner',:'task',:'worker',0,'file',:'live_file','read',clock_timestamp()+interval '1 hour') as expired_read_grant \gset
update lemma_life.drive_task_grants set expires=clock_timestamp()-interval '1 second' where ref=:'expired_read_grant';
select ok(public.drive_file_read(:'owner',:'task',:'worker_client',:'live_version') is null,'Expired read grant refuses new reads');
select public.drive_task_grant(:'owner',:'task',:'worker',0,'file',:'live_file','read',clock_timestamp()+interval '1 hour') as fresh_grant \gset
update lemma_life.drive_task_file_versions set staged=clock_timestamp()-interval '24 hours 2 minutes',
 admitted=clock_timestamp()-interval '24 hours 1 minute',expires=clock_timestamp()-interval '1 minute' where ref=:'live_version';
select ok(public.drive_file_read(:'owner',:'task',:'worker_client',:'live_version') is null,'Expired admitted version is unreadable despite live grant');
select ok(exists(select 1 from jsonb_array_elements(public.drive_workspace_cleanup_candidates()) c where c->>'version'=:'live_version' and c->>'kind'='object'),'Admitted version is cleanup candidate after 24 hours');
-- A claimed version cannot be admitted even if its former deadline were live.
select public.drive_file_offer(:'owner',:'task',:'worker_client','cleanup.txt',repeat('e',64),5,'text/plain','derived') as cleanup_offer \gset
select :'cleanup_offer'::jsonb->>'version' as cleanup_version \gset
select object_path as cleanup_path,staged::text as cleanup_staged,expires::text as cleanup_expires from lemma_life.drive_task_file_versions where ref=:'cleanup_version' \gset
insert into storage.objects(bucket_id,name,metadata) values('drive-workspace',:'cleanup_path',jsonb_build_object('size',5,'mimetype','text/plain'));
update lemma_life.drive_task_file_versions set staged=clock_timestamp()-interval '16 minutes',expires=clock_timestamp()-interval '1 minute' where ref=:'cleanup_version';
select coalesce(public.drive_workspace_cleanup_claim(:'cleanup_version',:'cleanup_path'),gen_random_uuid()) as cleanup_token \gset
select ok(exists(select 1 from lemma_life.drive_task_file_versions where ref=:'cleanup_version' and cleanup_claim=:'cleanup_token'),'Cleanup claims expired version');
select ok(public.drive_workspace_cleanup_claim(:'cleanup_version',:'cleanup_path') is null,'Second cleanup cannot claim a busy version');
update lemma_life.drive_task_file_versions set staged=:'cleanup_staged',expires=:'cleanup_expires' where ref=:'cleanup_version';
select ok(public.drive_file_admission_candidate(:'owner',:'task',:'manager_client',:'cleanup_version') is null,'Claimed version is not an admission candidate');
select ok(not public.drive_file_admit(:'owner',:'task',:'manager_client',:'cleanup_version',repeat('e',64),5),'Admission refuses claimed version under row lock');
update lemma_life.drive_task_file_versions set staged=clock_timestamp()-interval '16 minutes',expires=clock_timestamp()-interval '1 minute' where ref=:'cleanup_version';
select ok(not public.drive_workspace_cleanup_result(:'cleanup_version',:'cleanup_path',true,gen_random_uuid()),'Unclaimed cleanup result is refused');
select ok(public.drive_workspace_cleanup_result(:'cleanup_version',:'cleanup_path',false,:'cleanup_token'),'Failed delete releases claim');
select ok(exists(select 1 from lemma_life.drive_task_file_versions where ref=:'cleanup_version' and cleanup_claim is null and delete_attempts=1),'Failure increments attempts and releases claim');
select coalesce(public.drive_workspace_cleanup_claim(:'cleanup_version',:'cleanup_path'),gen_random_uuid()) as retry_token \gset
delete from storage.objects where bucket_id='drive-workspace' and name=:'cleanup_path';
select ok(public.drive_workspace_cleanup_result(:'cleanup_version',:'cleanup_path',true,:'retry_token'),'Successful retry completes claim');
select ok(public.drive_task_stop(:'owner',:'task','Stopped'),'Stop closes workspace task');
select throws_ok(format('select public.drive_file_upload_target(%L)',:'second_version'),'42501',null,'Upload signing refused after Stop');
select throws_ok(format('select public.drive_file_offer(%L,%L,%L,''late.txt'',repeat(''b'',64),5,''text/plain'',''derived'',%L)',:'owner',:'task',:'worker_client',:'live_file'),'42501',null,'Append refused after Stop');
select throws_ok(format('select public.drive_file_offer(%L,%L,%L,''late.txt'',repeat(''b'',64),5,''text/plain'',''derived'')',:'owner',:'task',:'worker_client'),'42501',null,'Offer refused after Stop');
select throws_ok(format('select public.drive_file_admit(%L,%L,%L,%L,repeat(''b'',64),5)',:'owner',:'task',:'manager_client',:'live_version'),'42501',null,'Admit refused after Stop');
select throws_ok(format('select public.drive_file_read(%L,%L,%L,%L)',:'owner',:'task',:'worker_client',:'live_version'),'42501',null,'Read refused after Stop');
select throws_ok(format('select public.drive_file_list(%L,%L,%L)',:'owner',:'task',:'worker_client'),'42501',null,'List refused after Stop');
select * from finish();
rollback;
