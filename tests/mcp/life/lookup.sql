begin;
create temp table lookup_test as select *,null::uuid as approval,null::uuid as task,
  '99000000-0000-4000-8000-000000000001'::uuid as phone from life_test.security_chat;
grant select,update on lookup_test to service_role;
insert into lemma_life.lookup_recipes(user_id,source,action,device_id,recipe_ref,label)
  select owner,'sample-shop','search',phone,'sample-search','Sample shop' from lookup_test;
with approved as (
  insert into public.life_access_requests(user_id,client_id,scope,requested_seconds,generation,created_at,deadline_at,decision,decided_at)
    select owner,(chat->>'client')::uuid,'life.lookup',900,0,now(),now()+interval '10 minutes','approved',clock_timestamp() from lookup_test
  returning user_id,id,client_id,scope
)
insert into public.life_grants(user_id,request_id,client_id,scope,generation,issued_at,expires_at)
  select user_id,id,client_id,scope,0,now(),now()+interval '15 minutes' from approved;

create function pg_temp.lookup_begin(source text,op text default 'search')
returns jsonb language sql as $$
  select public.life_lookup_begin(owner,(chat->>'oauth')::uuid,(chat->>'session')::uuid,
    extract(epoch from now()+interval '2 minutes')::bigint,gen_random_uuid(),source,op,'[]')
  from lookup_test
$$;
create function pg_temp.lookup_read()
returns jsonb language sql as $$
  select public.life_lookup_release(owner,(chat->>'oauth')::uuid,(chat->>'session')::uuid,
    extract(epoch from now()+interval '2 minutes')::bigint,gen_random_uuid(),task,
    public.life_lookup_poll(owner,(chat->>'oauth')::uuid,(chat->>'session')::uuid,
      extract(epoch from now()+interval '2 minutes')::bigint,task)->'result',true)
  from lookup_test
$$;

set local role service_role;
select life_test.ok(public.life_mcp_status(owner,(chat->>'oauth')::uuid,(chat->>'session')::uuid,
  extract(epoch from now()+interval '2 minutes')::bigint,gen_random_uuid())#>>'{value,sources,0,source}' = 'sample-shop',
  'access status lists the available recipes') from lookup_test;
select life_test.ok(pg_temp.lookup_begin('unknown')#>>'{details,reason}' = 'unknown_recipe','unknown recipe refused');
update lookup_test set approval = (public.life_mcp_request_access(owner,(chat->>'oauth')::uuid,(chat->>'session')::uuid,
  extract(epoch from now()+interval '2 minutes')::bigint,gen_random_uuid(),
  '{"op":"request","kind":"lookup","sources":["sample-shop"],"minutes":15,"purpose":"Lookup test"}')#>>'{value,requestId}')::uuid;
select life_test.ok(public.life_push_request(owner,approval)->>'kind' = 'access_request','lookup requests send the approval kind')
  from lookup_test;
select life_test.ok(pg_temp.lookup_begin('sample-shop')->>'code' = 'waiting_for_owner','standing consent does not open a lookup window');
reset role;
update public.life_access_requests set created_at = now()-interval '11 minutes',deadline_at = now()-interval '1 minute'
  where id = (select approval from lookup_test);
set local role service_role;
select life_test.ok(pg_temp.lookup_begin('sample-shop')->>'code' = 'expired','an approval timeout does not queue work');
select life_test.ok(not public.life_phone_decide_access(owner,phone,approval,true,null),'the fake phone cannot approve an expired request') from lookup_test;
update lookup_test set approval = (public.life_mcp_request_access(owner,(chat->>'oauth')::uuid,(chat->>'session')::uuid,
  extract(epoch from now()+interval '2 minutes')::bigint,gen_random_uuid(),
  '{"op":"request","kind":"lookup","sources":["sample-shop"],"minutes":15,"purpose":"Lookup test"}')#>>'{value,requestId}')::uuid;
select life_test.ok(public.life_phone_decide_access(owner,phone,approval,true,null),'the authenticated phone approves the new window') from lookup_test;
update lookup_test set task = (pg_temp.lookup_begin('sample-shop')->>'taskId')::uuid;
select life_test.ok(pg_temp.lookup_read()#>>'{value,handle}' = task::text,'task handle is available while the phone works') from lookup_test;
select life_test.ok(public.life_lookup_claim(owner,phone,task)->>'recipe_id' = 'sample-search',
  'the fake phone claims the fixed recipe and inputs') from lookup_test;
select life_test.ok(public.life_lookup_complete(owner,phone,task,'{"outcome":"done","summary":"Example shop content"}'),
  'the phone posts its projection') from lookup_test;
select life_test.ok(pg_temp.lookup_read()#>>'{value,wire,summary}' = 'Example shop content','transaction releases the verified result');
select life_test.ok(pg_temp.lookup_begin('sample-shop') ? 'taskId','the window accepts another reserved call') from generate_series(1,11);
select life_test.ok(pg_temp.lookup_begin('sample-shop')->>'code' = 'budget_exceeded','the window budget is enforced atomically');
rollback;
\echo OS-L21 recipe list, approval timeout, durable tasks and budgets passed
