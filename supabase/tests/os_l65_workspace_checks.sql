begin;
create extension if not exists pgtap with schema extensions;
set local search_path=public,extensions,pg_catalog;
select plan(10);
select gen_random_uuid() owner_id,gen_random_uuid() main_client,gen_random_uuid() workspace_client,
 gen_random_uuid() reviewer_client \gset
insert into auth.users(id) values(:'owner_id');
insert into auth.oauth_clients(id) values(:'main_client'),(:'workspace_client'),(:'reviewer_client');
insert into public.life_policy(user_id,enabled) values(:'owner_id',true);
insert into public.settings(user_id,flags) values(:'owner_id','{"driveTasks":true}') on conflict(user_id) do update set flags=excluded.flags;
insert into public.life_clients(user_id,oauth_client_id,label,status) values
 (:'owner_id',:'main_client','Main','active'),(:'owner_id',:'workspace_client','Manager','active'),
 (:'owner_id',:'reviewer_client','Reviewer','active');
select public.drive_task_create(:'owner_id','Filing','File checks','Public',now()+interval '2 days') task_ref \gset
select id task_id from lemma_life.drive_tasks where ref=:'task_ref' \gset
insert into lemma_life.drive_task_participants(task_id,principal,role,display_name,state,joined) values
 (:'task_id',:'main_client','main','Main','active',now()),(:'task_id',:'workspace_client','workspace','Manager','active',now()),
 (:'task_id',:'reviewer_client','reviewer','Reviewer','active',now());
update lemma_life.drive_task_participants set output_kind='derived',output_generation=0 where task_id=:'task_id' and role='main';
select public.drive_file_offer(:'owner_id',:'task_ref',:'main_client','notes',repeat('a',64),4,'text/plain','derived');
select v.ref version_ref,v.staging_path,v.object_path,f.ref file_ref from lemma_life.drive_task_file_versions v
 join lemma_life.drive_task_files f on f.id=v.file_id where v.task_id=:'task_id' \gset
select is(public.drive_chat_file_check(:'owner_id',:'workspace_client',:'task_ref',0,1,null,null,null,null),null::jsonb,
 'unstaged offer stays hidden');
insert into storage.objects(bucket_id,name,metadata) values('drive-workspace',:'staging_path','{"size":4,"mimetype":"text/plain"}');
select is(public.drive_chat_file_check(:'owner_id',:'workspace_client',:'task_ref',0,1,null,null,null,null)->>'stage','admission',
 'verified Workspace Manager receives admission');
select is(public.drive_chat_file_check(:'owner_id',:'workspace_client',:'task_ref',0,1,:'version_ref',1,repeat('b',64),'accept'),null::jsonb,
 'digest binds exact offer');
select is(public.drive_chat_file_check(:'owner_id',:'workspace_client',:'task_ref',0,1,:'version_ref',1,repeat('a',64),'accept')->>'decision',
 'accept','manager can request service admission');
select is((select admitted from lemma_life.drive_task_file_versions where ref=:'version_ref'),null::timestamptz,
 'the decision cannot write a version');
insert into storage.objects(bucket_id,name,metadata) values('drive-workspace',:'object_path','{"size":4,"mimetype":"text/plain"}');
select ok(public.drive_file_admit(:'owner_id',:'task_ref',:'workspace_client',:'version_ref',repeat('a',64),4),'service admits verified bytes');
select is(public.drive_chat_file_check(:'owner_id',:'reviewer_client',:'task_ref',0,1,null,null,null,null),null::jsonb,
 'no item without a file read grant');
insert into lemma_life.drive_task_grants(task_id,participant_id,resource,resource_ref,access,expires,generation)
 select task_id,id,'file',:'file_ref','read',now()+interval '1 minute',0 from lemma_life.drive_task_participants
 where task_id=:'task_id' and role='reviewer';
select is(public.drive_chat_file_check(:'owner_id',:'reviewer_client',:'task_ref',0,1,null,null,null,null)->>'stage','review',
 'reviewer receives only the granted admitted file');
select is(public.drive_chat_file_check(:'owner_id',:'reviewer_client',:'task_ref',0,1,:'version_ref',1,repeat('a',64),'reject')->>'decision',
 'reject','independent reviewer check');
select is(public.drive_chat_file_check(:'owner_id',:'reviewer_client',:'task_ref',0,1,:'version_ref',1,repeat('a',64),'accept'),null::jsonb,
 'a different second decision cannot overwrite a check');
select * from finish();
rollback;
