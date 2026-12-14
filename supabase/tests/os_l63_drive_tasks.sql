begin;
select life_test.search_grant(life_test.id('owner')) as setup \gset
select oauth_client_id as client from public.life_clients where user_id=life_test.id('owner') and status='active' limit 1 \gset
set local role service_role;
select public.drive_task_create(life_test.id('owner'),'Read','Plan without browser',null,clock_timestamp()+interval '1 day') as task \gset
select public.drive_task_invite(life_test.id('owner'),:'task',null,'main','{}',null,null) as invite \gset
select public.drive_task_join(life_test.id('owner'),:'task',:'client',:'invite','Main','{}') as member \gset
select life_test.ok(public.drive_task_join(life_test.id('owner'),:'task',:'client',:'invite','Again','{}') is null,'Invitation is single use');
select life_test.ok(public.drive_task_member(life_test.id('owner'),:'task',:'client') is null,'Reservation is not membership');
select life_test.ok(public.drive_task_confirm_participant(life_test.id('owner'),:'task',:'member',true),'Owner confirmation activates');
select life_test.ok(public.drive_task_member(life_test.id('owner'),:'task',:'client')->>'role'='main','Confirmed member');
select life_test.ok(public.drive_task_revoke(life_test.id('owner'),:'task',:'member'),'Revocation');
select life_test.ok(public.drive_task_member(life_test.id('owner'),:'task',:'client') is null,'Revoked member reads nothing');
select life_test.ok(public.drive_task_stop(life_test.id('owner'),:'task','Stopped'),'Stop closes task');
select life_test.denies(format('select public.drive_task_invite(life_test.id(''owner''),%L,null,''main'',''{}'',null,null)',:'task'));
reset role;
select life_test.ok(not has_table_privilege('anon','lemma_life.drive_tasks','INSERT') and not has_table_privilege('authenticated','lemma_life.drive_tasks','UPDATE'),'No direct writes');
rollback;
