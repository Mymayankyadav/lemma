-- Persistent setup for the two-connection Forget/claim regression. The runner
-- drops the disposable database after the concurrent transactions finish.
create table life_test.lookup_race as select *,null::uuid as approval,null::uuid as task,
  '99000000-0000-4000-8000-000000000001'::uuid as phone from life_test.security_chat;
grant select,update on life_test.lookup_race to authenticated,service_role;
begin;
set local role authenticated;
select life_test.claim('security-fixture');
select life_test.ok(public.life_command(jsonb_build_object('operationId',gen_random_uuid(),'resource','life_sites',
  'operation','save','patch','{"origin":"https://reference.fixture.invalid","label":"Lookup race fixture"}'::jsonb))->>'status' = 'applied',
  'the race fixture uses an owner-connected SiteRecipe origin');
select life_test.ok(public.life_lookup_source_register(phone,'lookup-race','search','recipe-fixture','Lookup race fixture',
  'https://reference.fixture.invalid'),'the race fixture registers its source') from life_test.lookup_race;
commit;

with approved as (
  insert into public.life_access_requests(user_id,client_id,scope,requested_seconds,generation,created_at,deadline_at,decision,decided_at)
    select owner,(chat->>'client')::uuid,'life.lookup',900,0,now(),now()+interval '10 minutes','approved',clock_timestamp()
      from life_test.lookup_race
    returning user_id,id,client_id,scope
)
insert into public.life_grants(user_id,request_id,client_id,scope,generation,issued_at,expires_at)
  select user_id,id,client_id,scope,0,now(),now()+interval '15 minutes' from approved;

begin;
set local role service_role;
update life_test.lookup_race set approval = (public.life_mcp_request_access(owner,(chat->>'oauth')::uuid,
  (chat->>'session')::uuid,extract(epoch from now()+interval '2 minutes')::bigint,gen_random_uuid(),
  '{"op":"request","kind":"lookup","sources":["lookup-race"],"purpose":"Concurrent Forget fixture"}')#>>'{value,requestId}')::uuid;
select life_test.ok(public.life_phone_decide_access(owner,phone,approval,true,null),
  'the fake phone approves the race window') from life_test.lookup_race;
update life_test.lookup_race set task = (public.life_lookup_begin(owner,(chat->>'oauth')::uuid,(chat->>'session')::uuid,
  extract(epoch from now()+interval '2 minutes')::bigint,gen_random_uuid(),'lookup-race','search','[]')->>'taskId')::uuid;
select life_test.ok(task is not null,'the race fixture queues a real Lookup command') from life_test.lookup_race;
commit;
