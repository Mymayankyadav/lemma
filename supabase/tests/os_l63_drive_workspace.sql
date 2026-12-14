begin;
select life_test.search_grant(life_test.id('owner')) as setup \gset
select oauth_client_id as client from public.life_clients where user_id=life_test.id('owner') and status='active' limit 1 \gset
set local role service_role;
select public.drive_task_create(life_test.id('owner'),'Files','Review files',null,clock_timestamp()+interval '1 day') as task \gset
select public.drive_task_invite(life_test.id('owner'),:'task',null,'main','{}','source',null) as invite \gset
select public.drive_task_join(life_test.id('owner'),:'task',:'client',:'invite','Main','{}') as member \gset
select public.drive_task_confirm_participant(life_test.id('owner'),:'task',:'member',true);
select public.drive_file_offer(life_test.id('owner'),:'task',:'client','source.pdf',repeat('a',64),100,'application/pdf','source')->>'version' as version \gset
select life_test.denies(format('select public.drive_file_admit(life_test.id(''owner''),%L,%L,%L,repeat(''a'',64),100)',:'task',:'client',:'version'));
select life_test.ok(public.drive_file_read(life_test.id('owner'),:'task',:'client',:'version') is null,'Staging cannot be read');
select life_test.ok(public.drive_task_approve_output(life_test.id('owner'),:'task',:'member',0,null),'Owner revokes output approval');
select life_test.denies(format('select public.drive_file_offer(life_test.id(''owner''),%L,%L,''late.pdf'',repeat(''a'',64),100,''application/pdf'',''source'')',:'task',:'client'));
reset role;
update lemma_life.drive_task_file_versions set staged=clock_timestamp()-interval '16 minutes',expires=clock_timestamp()-interval '1 minute' where ref=:'version';
set local role service_role;
select life_test.ok(exists(select 1 from jsonb_array_elements(public.drive_workspace_cleanup_candidates()) c where c->>'version'=:'version' and c->>'kind'='staging'),'Expired staging is a cleanup candidate');
select life_test.ok(public.drive_file_read(life_test.id('owner'),:'task',:'client',:'version') is null,'Expired file cannot be read');
rollback;
