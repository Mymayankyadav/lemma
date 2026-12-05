-- Run after the Life migrations in the disposable OS-F1 harness.
begin;
create schema vault;
create table vault.decrypted_secrets(name text,decrypted_secret text);
insert into vault.decrypted_secrets values ('push_shared_secret','disposable-fixture-secret');
create schema net;
create temp table life_stop_wake(body jsonb);
create function net.http_post(url text,body jsonb default '{}',params jsonb default '{}',headers jsonb default '{}',
  timeout_milliseconds integer default 5000) returns bigint language sql as $$
  insert into pg_temp.life_stop_wake(body) values (body) returning 1::bigint
$$;
create table if not exists public.calendar_blocks (
  id uuid primary key default gen_random_uuid(), user_id uuid not null, kind text not null,
  title text not null, starts_at timestamptz not null, ends_at timestamptz not null, status text not null
);
create temp table mcp_profile_fixture as
  select life_test.id('owner') as owner, life_test.search_grant(life_test.id('owner')) as chat,
    gen_random_uuid() as receipt, gen_random_uuid() as memory, gen_random_uuid() as hidden,
    gen_random_uuid() as phone, gen_random_uuid() as other_phone;
grant select on mcp_profile_fixture to authenticated,service_role;

insert into public.life_activity_items(user_id,dedupe_key,kind,title,summary,expires_at)
  select owner,'mine','note','Ledger item','Example summary',now()+interval '1 day' from mcp_profile_fixture;
insert into public.life_activity_items(user_id,dedupe_key,kind,title,expires_at)
  values (life_test.id('other'),'other','note','Other ledger entry',now()+interval '1 day');
insert into public.memory_categories(user_id,id,label,chat_readable)
  select owner,memory,'Shared',true from mcp_profile_fixture union all
  select owner,hidden,'Private',false from mcp_profile_fixture;
insert into public.memories(user_id,title,body,category_id)
  select owner,'Ledger memory','Example memory',memory from mcp_profile_fixture union all
  select owner,'Ledger hidden','Private memory',hidden from mcp_profile_fixture;
insert into public.memories(user_id,title,body,category_id,updated_at)
  select owner,'Handbook',repeat('notes ',40)||'meridian and thermos',memory,'2026-01-16'::timestamptz from mcp_profile_fixture union all
  select owner,'Field notes','meridian guide for a thermos',memory,'2026-01-17'::timestamptz from mcp_profile_fixture union all
  select owner,'Hidden guide','meridian and thermos',hidden,'2026-01-17'::timestamptz from mcp_profile_fixture;

with approved as (
  insert into public.life_access_requests(user_id,client_id,scope,requested_seconds,generation,created_at,deadline_at,decision,decided_at)
  select owner,(chat->>'client')::uuid,s.scope,600,0,now(),now()+interval '1 hour','approved',clock_timestamp()
  from mcp_profile_fixture cross join (values ('life.context.read'),('life.propose')) s(scope)
  returning id,user_id,client_id,scope
)
insert into public.life_grants(user_id,request_id,client_id,scope,generation,issued_at,expires_at)
  select user_id,id,client_id,scope,0,now(),now()+interval '10 minutes' from approved;

create function pg_temp.mcp(tool text,args jsonb,call_id uuid default gen_random_uuid())
returns jsonb language sql as $$
  select public.life_mcp_call(owner,(chat->>'oauth')::uuid,(chat->>'session')::uuid,
    extract(epoch from now()+interval '1 minute')::bigint,call_id,tool,args)
  from mcp_profile_fixture
$$;

set local role authenticated;
select life_test.claim('owner',true);
select life_test.ok((select count(*) from public.life_activity_items) = 0
  and (select count(*) from public.memories) = 0 and (select count(*) from public.life_grants) = 0
  and (select count(*) from public.life_proposals) = 0, 'OAuth cannot read Life tables');
select life_test.denies($call$select pg_temp.mcp('life_search','{"query":"ledger"}')$call$);

set local role service_role;
select life_test.ok((pg_temp.mcp('life_search','{"query":"ledger","limit":1}',receipt)#>'{value,items,0}') ? 'handle',
  'authorized search returns an opaque handle') from mcp_profile_fixture;
select life_test.ok((select count(*) from public.life_grant_uses where request_key = receipt and decision = 'served') = 1,
  'search result has exactly one transaction receipt') from mcp_profile_fixture;
select life_test.ok(jsonb_array_length(pg_temp.mcp('life_search','{"query":"ledger"}')#>'{value,items}') = 2,
  'search filters cross-owner and disabled memory categories');
with first_page as (
  select pg_temp.mcp('life_search','{"query":"meridian thermos","kinds":["memory"],"category":"shared","limit":1}') -> 'value' as result
), second_page as (
  select result as first_result,pg_temp.mcp('life_search',jsonb_build_object('query','meridian thermos',
    'kinds',jsonb_build_array('memory'),'category','shared','limit',1,'cursor',result->>'nextCursor'))->'value' as result
  from first_page
)
select life_test.ok(first_result#>>'{items,0,title}' in ('Handbook','Field notes')
  and result#>>'{items,0,title}' in ('Handbook','Field notes')
  and result#>>'{items,0,title}' <> first_result#>>'{items,0,title}' and not result ? 'nextCursor',
  'the memory ranker finds full-body matches, honors chat access, and pages in rank order') from second_page;
select life_test.ok(pg_temp.mcp('life_search','{"query":"meridian thermos","kinds":["memory"],"since":"2026-01-17T00:00:00Z"}')
  #>>'{value,items,0,title}' = 'Field notes','ranked memory search retains date filtering');
select life_test.ok(pg_temp.mcp('life_get','{"handle":"activity:missing"}')->>'code' = 'refused',
  'get fails closed on a bad handle');
select life_test.ok(pg_temp.mcp('life_get',jsonb_build_object('handle',
  pg_temp.mcp('life_search','{"query":"ledger","kinds":["activity"]}')#>>'{value,items,0,handle}'))
  #>>'{value,item,title}' = 'Ledger item','get retrieves the scoped item by its search handle');
select life_test.ok(result#>'{value,sections}' ? 'calendar' and result#>'{value,phone}' = '{"reachable":false}'::jsonb,
  'context includes the requested sections and the phone reachability field')
  from (select pg_temp.mcp('life_context','{"sections":["activity","calendar"]}') as result) context;
select life_test.ok(pg_temp.mcp('propose','{"kind":"note","payload":{"title":"Draft note"},"reason":"Review"}')
  #>>'{value,status}' = 'pending', 'proposals are pending');
select life_test.ok(pg_temp.mcp('access','{"op":"status"}')#>>'{value,state}' = 'active',
  'client can see its own access status');

reset role;
create function pg_temp.audit_failure() returns trigger language plpgsql as $$
begin
  raise exception 'Test receipt failed' using errcode = '23514';
end $$;
create trigger profile_test_receipt_failure before insert on public.life_grant_uses
  for each row execute function pg_temp.audit_failure();
set local role service_role;
select life_test.denies($call$select pg_temp.mcp('propose','{"kind":"note","payload":{"title":"Rolled back"},"reason":"Test"}')$call$,
  '23514');
reset role;
drop trigger profile_test_receipt_failure on public.life_grant_uses;
select life_test.ok(not exists (select 1 from public.life_proposals where title = 'Rolled back'),
  'audit failure rolls back the proposed write');
create temp table no_grant_caller as
  select owner,gen_random_uuid() as oauth_id,gen_random_uuid() as session_id from mcp_profile_fixture;
grant select on no_grant_caller to service_role;
insert into auth.oauth_clients(id) select oauth_id from no_grant_caller;
insert into public.life_clients(user_id,oauth_client_id,label,status) select owner,oauth_id,'Scope-less client','active' from no_grant_caller;
insert into auth.sessions(id,user_id,oauth_client_id) select session_id,owner,oauth_id from no_grant_caller;
insert into public.app_devices(user_id,id,device_key,platform,label,last_seen_at)
  select owner,phone,'profile-phone','android','Profile phone',now()-interval '2 minutes' from mcp_profile_fixture
  union all select life_test.id('other'),other_phone,'other-phone','android','Other phone',now() from mcp_profile_fixture;
set local role authenticated;
select life_test.claim('owner');
select public.life_register_device_key(phone,'device',:'a5_public_key') from mcp_profile_fixture;
select life_test.claim('other');
select public.life_register_device_key(other_phone,'device',:'a5_public_key') from mcp_profile_fixture;
set local role service_role;
select life_test.ok(pg_temp.mcp('life_context','{}')#>>'{value,phone,reachable}' = 'false',
  'the owner context ignores another account and a stale phone');
reset role;
update public.app_devices d set last_seen_at = clock_timestamp() from mcp_profile_fixture f
  where (d.user_id,d.id) = (f.owner,f.phone);
set local role service_role;
select life_test.ok(pg_temp.mcp('life_context','{}')#>>'{value,phone,reachable}' = 'true'
  and pg_temp.mcp('access','{"op":"status"}')#>>'{value,phone,reachable}' = 'true',
  'context and access status show the recently active owner phone');
select life_test.ok(public.life_mcp_call(owner,oauth_id,session_id,extract(epoch from now()+interval '1 minute')::bigint,
  gen_random_uuid(),'access','{"op":"status"}')#>>'{value,phone,reachable}' = 'false',
  'a client with no active grant cannot observe the phone') from no_grant_caller;
reset role;
with denied as (
  insert into public.life_access_requests(user_id,client_id,scope,requested_seconds,generation,created_at,deadline_at,decision,decided_at)
    select n.owner,c.id,'life.context.read',600,0,now(),now()+interval '10 minutes','denied',clock_timestamp()
    from no_grant_caller n join public.life_clients c on (c.user_id,c.oauth_client_id) = (n.owner,n.oauth_id)
  returning id,user_id,client_id,scope
)
insert into public.life_grants(user_id,request_id,client_id,scope,generation,issued_at,expires_at)
  select user_id,id,client_id,scope,0,now(),now()+interval '10 minutes' from denied;
set local role service_role;
select life_test.ok(output#>'{value,grants}' = '[]'::jsonb and output#>>'{value,phone,reachable}' = 'false',
  'a grant without an approved request cannot expose phone activity')
  from no_grant_caller cross join lateral (select public.life_mcp_call(owner,oauth_id,session_id,
    extract(epoch from now()+interval '1 minute')::bigint,gen_random_uuid(),'access','{"op":"status"}') as output) status;
reset role;
update public.life_device_keys k set revoked_at = clock_timestamp() from mcp_profile_fixture f
  where (k.user_id,k.app_device_id) = (f.owner,f.phone);
set local role service_role;
select life_test.ok(pg_temp.mcp('life_context','{}')#>>'{value,phone,reachable}' = 'false',
  'a revoked device key no longer contributes to phone reachability');
select life_test.ok(public.life_mcp_call(owner,oauth_id,session_id,extract(epoch from now()+interval '1 minute')::bigint,
  gen_random_uuid(),'access','{"op":"stop"}')->>'code' = 'denied','an active client with no approved grant cannot stop other clients')
  from no_grant_caller;
select life_test.ok(pg_temp.mcp('access','{"op":"stop"}')#>>'{value,stopped}' = 'true','OAuth Stop is scope-reducing');
select life_test.ok(pg_temp.mcp('life_search','{"query":"ledger"}')->>'code' = 'denied',
  'the same OAuth session cannot read following Stop');
reset role;
select life_test.ok((select count(*) from public.life_grant_uses) = (select count(*) from lemma_life.mcp_call_details),
  'all tool calls have one root receipt and call details');
select life_test.ok((select body->'lifeStop' from life_stop_wake) = jsonb_build_object('owner',owner,'epoch','1'),
  'the OAuth Stop enqueues its committed epoch for FCM') from mcp_profile_fixture;
set local role authenticated;
select life_test.claim('other');
select public.life_stop_all();
reset role;
select life_test.ok((select count(*) from life_stop_wake where body#>>'{lifeStop,owner}' = life_test.id('other')::text) = 1,
  'first-party Stop enqueues the same phone signal');
set local role service_role;
select life_test.ok(public.life_push_stop(owner,'1') and not public.life_push_stop(owner,'0'),
  'the push sender checks the current stopped epoch') from mcp_profile_fixture;
rollback;
\echo OS-L16 Life gateway transactions, grant audits, OAuth RLS and Stop passed
