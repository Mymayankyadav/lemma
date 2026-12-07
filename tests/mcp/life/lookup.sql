begin;
create temp table lookup_test as select *,null::uuid as approval,null::uuid as task,null::uuid as site_id,gen_random_uuid() as revoked_session,
  gen_random_uuid() as other_phone,
  '99000000-0000-4000-8000-000000000001'::uuid as phone from life_test.security_chat;
grant select,update on lookup_test to service_role,authenticated;
set local role authenticated;
select life_test.claim('security-fixture');
select life_test.ok(not public.life_lookup_source_register(phone,'sample-shop','search','recipe-fixture','Sample shop',
  'https://reference.fixture.invalid'),'a recipe cannot register before the owner connects its exact origin') from lookup_test;
select life_test.ok(public.life_command(jsonb_build_object('operationId',gen_random_uuid(),'resource','life_sites',
  'operation','save','patch','{"origin":"https://reference.fixture.invalid","label":"Reference fixture"}'::jsonb))->>'status' = 'applied',
  'the owner connects the fixed SiteRecipe fixture origin');
update lookup_test set site_id = (select id from public.life_sites where origin = 'https://reference.fixture.invalid');
select life_test.ok(public.life_lookup_source_register(phone,'sample-shop','search','recipe-fixture','Sample shop',
  'https://reference.fixture.invalid'),
  'the first-party enrolled phone registers source metadata') from lookup_test;
select life_test.claim('security-fixture',true);
select life_test.denies($sql$select public.life_lookup_source_register(phone,'oauth-write','search','invalid','Invalid',
  'https://reference.fixture.invalid')
  from lookup_test$sql$);
set local role service_role;
select life_test.ok(public.life_mcp_request_access(owner,(chat->>'oauth')::uuid,(chat->>'session')::uuid,
  extract(epoch from now()+interval '2 minutes')::bigint,gen_random_uuid(),jsonb_build_object(
    'op','request','kind','lookup','sources',jsonb_build_array(source),'purpose','Unauthorized source query')) = '{"code":"denied"}'::jsonb,
  'a client without Lookup permission cannot distinguish known and unknown sources')
  from lookup_test cross join (values ('sample-shop'),('unknown')) sources(source);
reset role;
select life_test.ok(not exists (select 1 from lemma_life.mcp_access_details d where d.user_id = f.owner)
  and not exists (select 1 from lemma_life.lookup_tasks t where t.user_id = f.owner),
  'unauthorized source queries create neither approvals nor device work') from lookup_test f;
with approved as (
  insert into public.life_access_requests(user_id,client_id,scope,requested_seconds,generation,created_at,deadline_at,decision,decided_at)
    select owner,(chat->>'client')::uuid,'life.lookup',3600,0,now(),now()+interval '10 minutes','approved',clock_timestamp() from lookup_test
  returning user_id,id,client_id,scope
)
insert into public.life_grants(user_id,request_id,client_id,scope,generation,issued_at,expires_at)
  select user_id,id,client_id,scope,0,now(),now()+interval '60 minutes' from approved;
select life_test.ok((select expires_at-issued_at from public.life_grants g where (g.user_id,g.scope) = (f.owner,'life.lookup')) =
  interval '15 minutes','the existing OAuth consent writer cannot silently widen its 15-minute standing permission') from lookup_test f;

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
create function pg_temp.lookup_command()
returns jsonb language sql as $$
  select public.life_phone_result_authority(f.owner,o.session_id,f.task)->'command'
    from lookup_test f join life_test.owners o on o.id = f.owner
$$;
create function pg_temp.lookup_result(result jsonb,p_signature bytea default decode('3006020101020102','hex'),
  version_delta bigint default 0,key_override text default null)
returns boolean language sql as $$
  select public.life_record_phone_result(f.owner,o.session_id,f.task,coalesce(key_override,k.key_id),date_trunc('second',c.claimed_at),
    result->>'outcome',result,c.version+version_delta,sha256(convert_to(result::text,'UTF8')),p_signature)
    from lookup_test f join life_test.owners o on o.id = f.owner
    join public.life_device_keys k on (k.user_id,k.app_device_id,k.purpose) = (f.owner,f.phone,'device')
    join public.life_device_commands c on (c.user_id,c.id) = (f.owner,f.task)
$$;

set local role service_role;
select life_test.ok(public.life_mcp_status(owner,(chat->>'oauth')::uuid,(chat->>'session')::uuid,
  extract(epoch from now()+interval '2 minutes')::bigint,gen_random_uuid())#>>'{value,sources,0,source}' = 'sample-shop',
  'access status lists the available recipes') from lookup_test;
select life_test.ok(pg_temp.lookup_begin('unknown')#>>'{details,reason}' = 'unknown_recipe','unknown recipe refused');
savepoint lookup_notice_retry;
reset role;
do $$
declare
  fixture lookup_test;
  attempt record;
  reply jsonb;
  request_ref uuid;
  call_key uuid;
begin
  select * into strict fixture from lookup_test;
  for attempt in select * from (values (false,true),(false,false),(true,true),(true,true),(true,false))
    scenarios(cooldown_elapsed,notice_due)
  loop
    if attempt.cooldown_elapsed then
      update lemma_life.mcp_access_details set lookup_notice_attempted_at = clock_timestamp()-interval '21 seconds'
        where (user_id,request_id) = (fixture.owner,request_ref);
    end if;
    call_key := gen_random_uuid();
    reply := public.life_lookup_begin(fixture.owner,(fixture.chat->>'oauth')::uuid,(fixture.chat->>'session')::uuid,
      extract(epoch from now()+interval '2 minutes')::bigint,call_key,'sample-shop','search','[]');
    request_ref := coalesce(request_ref,(reply#>>'{details,requestId}')::uuid);
    perform life_test.ok(reply->>'code' = 'waiting_for_owner' and (reply#>>'{details,requestId}')::uuid = request_ref
      and coalesce((reply#>>'{details,notify}')::boolean,false) = attempt.notice_due,
      'automatic Lookup retries use the same pending request, with a cooldown and three total attempts');
    perform life_test.ok((select count(*) from public.life_grant_uses u where (u.user_id,u.request_key) = (fixture.owner,call_key)) = 1,
      'each requesting lookup keeps one audit receipt');
  end loop;
  perform life_test.ok((select count(*) from lemma_life.mcp_access_details d where (d.user_id,d.kind) = (fixture.owner,'lookup')) = 1,
    'the notice retry never opens a duplicate approval');
end
$$;
rollback to savepoint lookup_notice_retry;
set local role service_role;
select pg_temp.lookup_begin('sample-shop')#>>'{details,requestId}' as delivered_lookup_request \gset
select life_test.ok(public.life_lookup_notice_delivered(owner,:'delivered_lookup_request') @> '{"recorded":true}',
  'a successful notification is recorded for its pending lookup') from lookup_test;
reset role;
update lemma_life.mcp_access_details set lookup_notice_attempted_at = clock_timestamp()-interval '21 seconds'
  where request_id = :'delivered_lookup_request';
set local role service_role;
select life_test.ok(pg_temp.lookup_begin('sample-shop') = jsonb_build_object('code','waiting_for_owner','details',
  jsonb_build_object('requestId',:'delivered_lookup_request','retryAfterSec',20)),
  'a confirmed notification stays quiet even after the cooldown');
rollback to savepoint lookup_notice_retry;
release savepoint lookup_notice_retry;
set local role service_role;
update lookup_test set approval = (public.life_mcp_request_access(owner,(chat->>'oauth')::uuid,(chat->>'session')::uuid,
  extract(epoch from now()+interval '2 minutes')::bigint,gen_random_uuid(),
  '{"op":"request","kind":"lookup","sources":["sample-shop"],"minutes":15,"purpose":"Lookup test"}')#>>'{value,requestId}')::uuid;
select life_test.ok(public.life_push_request(owner,approval)->>'kind' = 'access_request','lookup requests send the approval kind')
  from lookup_test;
savepoint lookup_phone_routing;
reset role;
insert into public.app_devices(user_id,id,device_key,platform,label)
  select owner,other_phone,:'replacement_public_key','android','Second Lookup phone' from lookup_test;
set local role authenticated;
select life_test.claim('security-fixture');
select public.life_register_device_key(other_phone,'device',:'replacement_public_key') from lookup_test;
savepoint lookup_replace_revoked_phone;
select life_test.ok(not public.life_lookup_source_register(other_phone,'sample-shop','search','recipe-fixture','Sample shop',
  'https://reference.fixture.invalid'),'a second active phone cannot take the registered recipe') from lookup_test;
set local role service_role;
select life_test.ok(public.life_phone_decide_access(owner,phone,approval,true,null),
  'the original phone approves its registered recipe') from lookup_test;
update lookup_test set task = (pg_temp.lookup_begin('sample-shop')->>'taskId')::uuid;
set local role authenticated;
select life_test.claim('security-fixture');
select life_test.ok(public.life_phone_command(phone,task,1) is not null,'the original phone claims the Lookup') from lookup_test;
set local role service_role;
select life_test.ok(pg_temp.lookup_result('{"outcome":"done","summary":"Old phone result"}'),
  'the original phone stores a signed result');
set local role authenticated;
select life_test.claim('security-fixture');
select public.life_revoke_device_keys(phone) from lookup_test;
set local role service_role;
select life_test.ok(public.life_mcp_status(owner,(chat->>'oauth')::uuid,(chat->>'session')::uuid,
  extract(epoch from now()+interval '2 minutes')::bigint,gen_random_uuid())#>'{value,sources}' = '[]'::jsonb,
  'revocation removes the old recipe from discovery') from lookup_test;
set local role authenticated;
select life_test.claim('security-fixture');
select life_test.ok(public.life_lookup_source_register(other_phone,'sample-shop','search','recipe-fixture','Sample shop',
  'https://reference.fixture.invalid'),'a replacement phone can register after revocation') from lookup_test;
reset role;
select life_test.ok(exists (select 1 from lemma_life.lookup_recipes r join lemma_life.lookup_approved_recipes a
  on (a.user_id,a.source,a.action) = (r.user_id,r.source,r.action)
  where (r.user_id,r.device_id,a.device_id,a.request_id) = (f.owner,f.other_phone,f.phone,f.approval)
    and r.registration_id <> a.registration_id),'replacement rotates the recipe registration') from lookup_test f;
set local role service_role;
select life_test.ok(public.life_mcp_status(owner,(chat->>'oauth')::uuid,(chat->>'session')::uuid,
  extract(epoch from now()+interval '2 minutes')::bigint,gen_random_uuid())#>'{value,sources}' @>
    '[{"source":"sample-shop","actions":["search"]}]','discovery lists the replacement phone recipe') from lookup_test;
select life_test.ok(public.life_lookup_release(owner,(chat->>'oauth')::uuid,(chat->>'session')::uuid,
  extract(epoch from now()+interval '2 minutes')::bigint,gen_random_uuid(),task,
  '{"outcome":"done","summary":"Old phone result"}',true) = '{"code":"denied"}',
  'replacement does not release a result signed by the revoked phone') from lookup_test;
select pg_temp.lookup_begin('sample-shop') as replacement_request \gset
select life_test.ok(:'replacement_request'::jsonb->>'code' = 'waiting_for_owner'
  and (:'replacement_request'::jsonb#>>'{details,requestId}')::uuid <> approval,
  'the replacement registration requires a fresh approval') from lookup_test;
select life_test.ok(public.life_phone_decide_access(owner,other_phone,(:'replacement_request'::jsonb#>>'{details,requestId}')::uuid,true,null),
  'the replacement phone approves its fresh window') from lookup_test;
update lookup_test set task = (pg_temp.lookup_begin('sample-shop')->>'taskId')::uuid;
set local role authenticated;
select life_test.claim('security-fixture');
select life_test.ok(public.life_phone_command(other_phone,task,1)->>'device_id' = other_phone::text,
  'the fresh window queues its command on the replacement phone') from lookup_test;
rollback to savepoint lookup_replace_revoked_phone;
release savepoint lookup_replace_revoked_phone;
select life_test.ok(public.life_lookup_source_register(other_phone,'other-source','search','recipe-fixture','Other source',
  'https://reference.fixture.invalid'),'the second phone registers a distinct source') from lookup_test;
select life_test.ok(not (public.life_phone_pending_access(other_phone) @> jsonb_build_array(jsonb_build_object('id',approval)))
  and public.life_phone_pending_access(phone) @> jsonb_build_array(jsonb_build_object('id',approval)),
  'only the phone with the requested source sees its pending approval') from lookup_test;
set local role service_role;
select life_test.ok(public.life_mcp_request_access(owner,(chat->>'oauth')::uuid,(chat->>'session')::uuid,
  extract(epoch from now()+interval '2 minutes')::bigint,gen_random_uuid(),
  '{"op":"request","kind":"lookup","sources":["sample-shop","other-source"],"purpose":"Split sources"}') = '{"code":"refused"}',
  'a Lookup request split across phones returns a structured refusal') from lookup_test;
reset role;
select life_test.ok((select count(*) from public.life_access_requests r
  where r.user_id = f.owner and r.scope = 'life.lookup' and r.decision = 'pending') = 1,
  'the split request creates no extra pending approval') from lookup_test f;

set local role authenticated;
select life_test.claim('security-fixture');
select life_test.ok(public.life_lookup_source_register(phone,'second-sample','search','recipe-fixture','Second sample',
  'https://reference.fixture.invalid'),'the first phone registers a second source') from lookup_test;
set local role service_role;
select public.life_mcp_request_access(owner,(chat->>'oauth')::uuid,(chat->>'session')::uuid,
  extract(epoch from now()+interval '2 minutes')::bigint,gen_random_uuid(),
  '{"op":"request","kind":"lookup","sources":["sample-shop","second-sample"],"purpose":"Both sources"}')
    #>>'{value,requestId}' as combined_request from lookup_test \gset
select life_test.ok(public.life_push_request(owner,:'combined_request')->>'kind' = 'access_request',
  'a request for multiple sources on one phone can notify the owner') from lookup_test;
set local role authenticated;
select life_test.claim('security-fixture');
select life_test.ok(public.life_phone_pending_access(phone) @> jsonb_build_array(jsonb_build_object('id',:'combined_request',
    'sources','["sample-shop","second-sample"]'::jsonb))
  and not (public.life_phone_pending_access(other_phone) @> jsonb_build_array(jsonb_build_object('id',:'combined_request'))),
  'a phone must cover every requested source before showing an approval') from lookup_test;
set local role service_role;
select life_test.ok(not public.life_phone_decide_access(owner,other_phone,:'combined_request',true,null),
  'a phone without the requested sources cannot approve the window') from lookup_test;
select life_test.ok(public.life_phone_decide_access(owner,phone,:'combined_request',true,null),
  'the phone that covers both sources approves the window') from lookup_test;
select life_test.ok(pg_temp.lookup_begin('sample-shop') ? 'taskId' and pg_temp.lookup_begin('second-sample') ? 'taskId',
  'the approved window queues work for both sources');

set local role authenticated;
select life_test.claim('security-fixture');
select life_test.ok(public.life_lookup_source_register(phone,'routed-sample','search','recipe-fixture','Routed sample',
    'https://reference.fixture.invalid') and public.life_lookup_source_register(other_phone,'routed-sample','detail','recipe-fixture',
    'Other action','https://reference.fixture.invalid'),
  'two phones register separate actions for one alias') from lookup_test;
reset role;
insert into public.device_push_tokens(user_id,device_key,token)
  select a.user_id,a.device_key,case when a.id = f.phone then 'lookup-search-fixture-token' else 'lookup-detail-fixture-token' end
  from lookup_test f join public.app_devices a on a.user_id = f.owner and a.id in (f.phone,f.other_phone);
set local role service_role;
select pg_temp.lookup_begin('routed-sample')#>>'{details,requestId}' as routed_request \gset
select life_test.ok(public.life_push_request(owner,:'routed_request')->'tokens' @> '[{"token":"lookup-search-fixture-token"}]'
  and jsonb_array_length(public.life_push_request(owner,:'routed_request')->'tokens') = 1,
  'the automatic search wake routes only to the phone with the exact recipe') from lookup_test;
set local role authenticated;
select life_test.claim('security-fixture');
select life_test.ok(public.life_phone_pending_access(phone) @> jsonb_build_array(jsonb_build_object('id',:'routed_request'))
  and not (public.life_phone_pending_access(other_phone) @> jsonb_build_array(jsonb_build_object('id',:'routed_request'))),
  'the detail-only phone cannot present the search approval') from lookup_test;
set local role service_role;
select life_test.ok(not public.life_phone_decide_access(owner,other_phone,:'routed_request',true,null),
  'the detail-only phone cannot approve the search recipe') from lookup_test;
savepoint routed_recipe_replaced;
set local role authenticated;
select life_test.claim('security-fixture');
select life_test.ok(public.life_lookup_source_register(phone,'routed-sample','search','recipe-replaced','Routed sample',
    'https://reference.fixture.invalid'),'the phone can replace the search recipe') from lookup_test;
set local role service_role;
select life_test.ok(not public.life_phone_decide_access(owner,phone,:'routed_request',true,null)
  and public.life_push_request(owner,:'routed_request')->'tokens' = '[]'::jsonb,
  'a stale automatic request cannot approve or wake a replacement registration') from lookup_test;
rollback to savepoint routed_recipe_replaced;
release savepoint routed_recipe_replaced;
select life_test.ok(public.life_phone_decide_access(owner,phone,:'routed_request',true,null),
  'the exact recipe phone approves the automatic window') from lookup_test;
select life_test.ok(pg_temp.lookup_begin('routed-sample') ? 'taskId',
  'the approved exact registration queues the search action');

set local role authenticated;
select life_test.claim('security-fixture');
select public.life_revoke_device_keys(other_phone) from lookup_test;
set local role service_role;
select life_test.ok(public.life_mcp_request_access(owner,(chat->>'oauth')::uuid,(chat->>'session')::uuid,
  extract(epoch from now()+interval '2 minutes')::bigint,gen_random_uuid(),
  '{"op":"request","kind":"lookup","sources":["other-source"],"purpose":"Unavailable phone"}') = '{"code":"refused"}',
  'a retained recipe on a revoked phone cannot create an approval') from lookup_test;
rollback to savepoint lookup_phone_routing;
release savepoint lookup_phone_routing;
set local role authenticated;
select life_test.claim('security-fixture');
select life_test.ok(public.life_phone_pending_access(phone) @> jsonb_build_array(jsonb_build_object('id',approval,
  'kind','lookup','purpose','Lookup test','sources',jsonb_build_array('sample-shop'),'minutes',15)),
  'the phone sees the exactly requested sources and duration') from lookup_test;
select life_test.denies($sql$select public.life_phone_decide_access(owner,phone,approval,true,null)
  from lookup_test$sql$);
select life_test.claim('security-fixture',true);
select life_test.denies($sql$select public.life_phone_decide_access(owner,phone,approval,true,null)
  from lookup_test$sql$);
set local role service_role;
select life_test.ok(pg_temp.lookup_begin('sample-shop')->>'code' = 'waiting_for_owner','standing consent does not open a lookup window');
reset role;
update public.life_access_requests set created_at = now()-interval '11 minutes',deadline_at = now()-interval '1 minute'
  where id = (select approval from lookup_test);
set local role service_role;
select life_test.ok(pg_temp.lookup_begin('sample-shop')->>'code' = 'expired','an approval timeout does not queue work');
select life_test.ok(not public.life_phone_decide_access(owner,phone,approval,true,null),'the fake phone cannot approve an expired request') from lookup_test;
update lookup_test set approval = (public.life_mcp_request_access(owner,(chat->>'oauth')::uuid,(chat->>'session')::uuid,
  extract(epoch from now()+interval '2 minutes')::bigint,gen_random_uuid(),
  '{"op":"request","kind":"lookup","sources":["sample-shop"],"purpose":"Lookup test"}')#>>'{value,requestId}')::uuid;
select life_test.ok(public.life_phone_decide_access(owner,phone,approval,true,null),'the authenticated phone approves the new window') from lookup_test;
reset role;
select life_test.ok((select expires_at-issued_at from public.life_grants where request_id = approval) = interval '30 minutes',
  'the default approval opens a 30-minute Lookup window') from lookup_test;
select life_test.ok(lemma_life.scope_max('life.lookup') = interval '60 minutes' and
  lemma_life.scope_max('life.browser') = interval '15 minutes' and lemma_life.scope_max('life.watch') = interval '15 minutes',
  'Lookup has the larger bound and the supervised scopes keep their limits');

savepoint lookup_window_choices;
set local role authenticated;
select life_test.claim('security-fixture');
select life_test.ok(public.life_lookup_source_register(phone,'overlap-shop','search','recipe-fixture','Overlap shop',
  'https://reference.fixture.invalid'),'the phone registers a source separate from the default window') from lookup_test;
set local role service_role;
update lookup_test set approval = (public.life_mcp_request_access(owner,(chat->>'oauth')::uuid,(chat->>'session')::uuid,
  extract(epoch from now()+interval '2 minutes')::bigint,gen_random_uuid(),
  '{"op":"request","kind":"lookup","sources":["overlap-shop"],"minutes":60,"purpose":"Longer lookup window"}')#>>'{value,requestId}')::uuid;
select life_test.ok(public.life_phone_decide_access(owner,phone,approval,true,null),'the phone can approve an explicit 60-minute window')
  from lookup_test;
reset role;
select life_test.ok((select expires_at-issued_at from public.life_grants where request_id = approval) = interval '60 minutes',
  'the standing consent cap does not shorten a separately approved 60-minute window') from lookup_test;
set local role service_role;
select life_test.ok(pg_temp.lookup_begin('overlap-shop') ? 'taskId','the 60-minute window accepts a reservation')
  from generate_series(1,12);
select life_test.ok(pg_temp.lookup_begin('overlap-shop') = '{"code":"budget_exceeded","details":{}}'::jsonb,
  'the 60-minute window reaches its budget while still active');

select public.life_mcp_request_access(owner,(chat->>'oauth')::uuid,(chat->>'session')::uuid,
  extract(epoch from now()+interval '2 minutes')::bigint,gen_random_uuid(),
  '{"op":"request","kind":"lookup","sources":["overlap-shop"],"minutes":15,"purpose":"Shorter lookup window"}')
    #>>'{value,requestId}' as short_request from lookup_test \gset
select life_test.ok(public.life_phone_decide_access(owner,phone,:'short_request',true,null),
  'the same phone approves an overlapping 15-minute window') from lookup_test;
update lookup_test set task = (pg_temp.lookup_begin('overlap-shop')->>'taskId')::uuid;
reset role;
select life_test.ok((select short_window.expires_at-short_window.issued_at = interval '15 minutes'
    and long_window.revoked_at is null and long_window.expires_at > short_window.expires_at
    and short_window.expires_at > clock_timestamp()
  from public.life_device_commands c
  join public.life_grants short_window on (short_window.user_id,short_window.id) = (c.user_id,c.grant_id)
  join public.life_grants long_window on (long_window.user_id,long_window.request_id) = (c.user_id,f.approval)
  where (c.user_id,c.id,c.device_id,short_window.request_id) = (f.owner,f.task,f.phone,:'short_request'::uuid)),
  'the next command uses the fresh 15-minute window while the exhausted 60-minute window is still active') from lookup_test f;
set local role service_role;
select life_test.ok(pg_temp.lookup_begin('overlap-shop') ? 'taskId','the fresh window accepts a reservation')
  from generate_series(1,11);
select life_test.ok(pg_temp.lookup_begin('overlap-shop') = '{"code":"budget_exceeded","details":{}}'::jsonb,
  'exhausting both eligible windows returns a budget error without requesting approval');
reset role;
select life_test.ok((select count(*) = 24 and count(*) filter (where g.request_id = f.approval) = 12
    and count(*) filter (where g.request_id = :'short_request'::uuid) = 12
  from lemma_life.lookup_tasks t join public.life_grants g on (g.user_id,g.id) = (t.user_id,t.grant_id)
  where (t.user_id,t.source) = (f.owner,'overlap-shop')),
  'each overlapping window retains its own 12 reservations') from lookup_test f;
rollback to savepoint lookup_window_choices;
release savepoint lookup_window_choices;

savepoint lookup_recipe_revision;
set local role authenticated;
select life_test.claim('security-fixture');
select life_test.ok(public.life_lookup_source_register(phone,'sample-shop','search','recipe-fixture-revised','Sample shop',
  'https://reference.fixture.invalid'),'the owner can replace a recipe mapping') from lookup_test;
set local role service_role;
select life_test.ok(pg_temp.lookup_begin('sample-shop')->>'code' = 'waiting_for_owner',
  'an old approved source alias does not authorize a replacement recipe');
set local role authenticated;
select life_test.claim('security-fixture');
select life_test.ok(public.life_lookup_source_register(phone,'sample-shop','read_more','recipe-added','Sample shop',
  'https://reference.fixture.invalid'),'the owner can add a source action') from lookup_test;
set local role service_role;
select life_test.ok(pg_temp.lookup_begin('sample-shop','read_more')->>'code' = 'waiting_for_owner',
  'a newly registered action also requires a fresh approval');
reset role;
select life_test.ok(not exists (select 1 from lemma_life.lookup_tasks t where t.user_id = f.owner),
  'changed recipe mappings cannot enqueue any task through the old window') from lookup_test f;
rollback to savepoint lookup_recipe_revision;
release savepoint lookup_recipe_revision;

savepoint lookup_connected_site;
set local role service_role;
update lookup_test set task = (pg_temp.lookup_begin('sample-shop')->>'taskId')::uuid;
set local role authenticated;
select life_test.claim('security-fixture');
select life_test.ok(public.life_phone_command(phone,task,1) is not null,'the connected source can be claimed') from lookup_test;
set local role service_role;
select life_test.ok(pg_temp.lookup_result('{"outcome":"done","summary":"Content before disconnection"}'),
  'the phone completes a result while the source is connected');
select task as completed_before_forget from lookup_test \gset
update lookup_test set task = (pg_temp.lookup_begin('sample-shop')->>'taskId')::uuid;
set local role authenticated;
select life_test.claim('security-fixture');
select life_test.ok(public.life_command(jsonb_build_object('operationId',gen_random_uuid(),'resource','life_sites',
  'operation','delete','id',site_id))->>'status' = 'applied','the owner forgets the exact connected SiteRecipe origin') from lookup_test;
select life_test.ok(public.life_phone_command(phone,task,1) is null,'a forgotten source cannot claim its queued task') from lookup_test;
set local role service_role;
select life_test.ok(public.life_mcp_status(owner,(chat->>'oauth')::uuid,(chat->>'session')::uuid,
  extract(epoch from now()+interval '2 minutes')::bigint,gen_random_uuid())#>'{value,sources}' = '[]'::jsonb,
  'forgetting a site removes its source from discovery') from lookup_test;
select life_test.ok(pg_temp.lookup_begin('sample-shop')#>>'{details,reason}' = 'unknown_recipe',
  'forgetting a site prevents new Lookup dispatch');
update lookup_test set task = :'completed_before_forget';
select life_test.ok(pg_temp.lookup_read()->>'code' = 'denied','forgetting a site prevents release of an already signed result');
set local role authenticated;
select life_test.claim('security-fixture');
select life_test.ok(public.life_command(jsonb_build_object('operationId',gen_random_uuid(),'resource','life_sites',
  'operation','save','patch','{"origin":"https://reference.fixture.invalid","label":"Reference again"}'::jsonb))->>'status' = 'applied',
  'the owner reconnects the same origin');
select life_test.ok(public.life_lookup_source_register(phone,'sample-shop','search','recipe-fixture','Sample shop',
  'https://reference.fixture.invalid'),'the phone registers the reconnected source') from lookup_test;
set local role service_role;
select life_test.ok(pg_temp.lookup_begin('sample-shop')->>'code' = 'waiting_for_owner',
  'reconnecting the same recipe needs a new approval for the new connection');
select life_test.ok(pg_temp.lookup_read()->>'code' = 'denied','reconnection does not release the old connection result');
rollback to savepoint lookup_connected_site;
release savepoint lookup_connected_site;

savepoint lookup_origin_edit;
set local role authenticated;
select life_test.claim('security-fixture');
select life_test.denies($sql$select public.life_command(jsonb_build_object('operationId',gen_random_uuid(),'resource','life_sites',
  'operation','save','id',site_id,'patch','{"origin":"https://changed.fixture.invalid","label":"Sample shop"}'::jsonb)) from lookup_test$sql$,'23505');
set local role service_role;
select life_test.ok(pg_temp.lookup_begin('sample-shop') ? 'taskId',
  'the owner cannot change a connection origin in place; a rejected edit preserves its registered recipe');
rollback to savepoint lookup_origin_edit;
release savepoint lookup_origin_edit;

savepoint lookup_owner_required;
set local role service_role;
update lookup_test set task = (pg_temp.lookup_begin('sample-shop')->>'taskId')::uuid;
set local role authenticated;
select life_test.claim('security-fixture');
select life_test.ok(public.life_phone_command(phone,task,1) is not null,'the phone claims the owner-required lookup') from lookup_test;
set local role service_role;
select life_test.ok(pg_temp.lookup_result('{"outcome":"refused","code":"owner_required"}'),
  'the signed fixed-contract refusal can ask for the owner');
select life_test.ok(pg_temp.lookup_read() @> '{"code":"needs_you","details":{"task":{"status":"completed"}}}'::jsonb,
  'owner_required maps to needs_you with terminal task metadata');
rollback to savepoint lookup_owner_required;
release savepoint lookup_owner_required;

savepoint lookup_session_authority;
set local role service_role;
update lookup_test set task = (pg_temp.lookup_begin('sample-shop')->>'taskId')::uuid;
update public.life_browser_sessions s set state = 'paused',pause_reason = 'owner_touch'
  from lookup_test f where (s.user_id,s.id) = (f.owner,f.task);
set local role authenticated;
select life_test.claim('security-fixture');
select life_test.ok(task is not null and public.life_phone_command(phone,task,1) is null,
  'a paused Lookup quietly refuses the claim') from lookup_test;
set local role service_role;
update public.life_browser_sessions s set state = 'active',pause_reason = null
  from lookup_test f where (s.user_id,s.id) = (f.owner,f.task);
set local role authenticated;
select life_test.ok(public.life_phone_command(phone,task,1) is not null,'the resumed Lookup can claim') from lookup_test;
set local role service_role;
update public.life_browser_sessions s set state = 'paused',pause_reason = 'owner_touch'
  from lookup_test f where (s.user_id,s.id) = (f.owner,f.task);
select life_test.ok(pg_temp.lookup_command() is null
  and not pg_temp.lookup_result('{"outcome":"done","summary":"Paused content"}'),
  'pause closes authority and upload even after the phone claimed');
update public.life_browser_sessions s set state = 'active',pause_reason = null
  from lookup_test f where (s.user_id,s.id) = (f.owner,f.task);
reset role;
select coalesce((select a.seen_at from lemma_life.mcp_phone_activity a
  where (a.user_id,a.device_key_id) = (c.user_id,c.device_key_id)),'-infinity') as activity_before
  from lookup_test f join public.life_device_commands c on (c.user_id,c.id) = (f.owner,f.task) \gset
set local role service_role;
select life_test.ok(not pg_temp.lookup_result('{"outcome":"pending","task_ref":"lookup-activity"}',key_override => repeat('f',64)),
  'a result from a different key is refused');
reset role;
select life_test.ok(coalesce((select a.seen_at from lemma_life.mcp_phone_activity a
  where (a.user_id,a.device_key_id) = (c.user_id,c.device_key_id)),'-infinity') = :'activity_before'::timestamptz,
  'the refused key does not refresh phone activity')
  from lookup_test f join public.life_device_commands c on (c.user_id,c.id) = (f.owner,f.task);
set local role service_role;
select life_test.ok(pg_temp.lookup_result('{"outcome":"pending","task_ref":"lookup-activity"}'),
  'an active signed pending update is accepted');
reset role;
select life_test.ok((select a.seen_at from lemma_life.mcp_phone_activity a
  where (a.user_id,a.device_key_id) = (c.user_id,c.device_key_id)) = greatest(c.claimed_at,:'activity_before'::timestamptz),
  'the signed pending reply records the bounded phone completion time')
  from lookup_test f join public.life_device_commands c on (c.user_id,c.id) = (f.owner,f.task);
delete from lemma_life.mcp_phone_activity a using lookup_test f,public.life_device_commands c
  where (c.user_id,c.id) = (f.owner,f.task) and (a.user_id,a.device_key_id) = (c.user_id,c.device_key_id);
set local role service_role;
select life_test.ok(pg_temp.lookup_result('{"outcome":"done","summary":"Active content"}'),
  'an active signed terminal result is stored');
reset role;
select life_test.ok(a.seen_at = r.completed_at,'the newly stored terminal result records phone activity')
  from lookup_test f join public.life_device_commands c on (c.user_id,c.id) = (f.owner,f.task)
  join public.life_device_results r on (r.user_id,r.command_id) = (c.user_id,c.id)
  left join lemma_life.mcp_phone_activity a on (a.user_id,a.device_key_id) = (c.user_id,c.device_key_id);
savepoint lookup_owner_end;
set local role service_role;
update public.life_browser_sessions s set ended_at = clock_timestamp(),end_reason = 'owner'
  from lookup_test f where (s.user_id,s.id) = (f.owner,f.task);
select life_test.ok(pg_temp.lookup_command() is null
  and not pg_temp.lookup_result('{"outcome":"done","summary":"Active content"}'),
  'an ended Lookup refuses result authority and a result retry');
select gen_random_uuid() as ended_release_key \gset
select life_test.ok(public.life_lookup_poll(owner,(chat->>'oauth')::uuid,(chat->>'session')::uuid,
  extract(epoch from now()+interval '2 minutes')::bigint,task) = '{"state":"closed"}'::jsonb
  and public.life_lookup_release(owner,(chat->>'oauth')::uuid,(chat->>'session')::uuid,
    extract(epoch from now()+interval '2 minutes')::bigint,:'ended_release_key',task,
    '{"outcome":"done","summary":"Active content"}',true) = '{"code":"denied"}'::jsonb,
  'owner end closes polling and withholds a stored signed result while the grant is live') from lookup_test;
reset role;
select life_test.ok(exists (select 1 from lemma_life.mcp_call_details d where (d.user_id,d.request_key,d.tool,d.outcome) =
  (f.owner,:'ended_release_key'::uuid,'lookup','denied')),'the ended release records a denial receipt') from lookup_test f;
rollback to savepoint lookup_owner_end;
release savepoint lookup_owner_end;
set local role service_role;
select gen_random_uuid() as active_release_key \gset
select life_test.ok(public.life_lookup_poll(owner,(chat->>'oauth')::uuid,(chat->>'session')::uuid,
  extract(epoch from now()+interval '2 minutes')::bigint,task)->>'state' = 'result'
  and public.life_lookup_release(owner,(chat->>'oauth')::uuid,(chat->>'session')::uuid,
    extract(epoch from now()+interval '2 minutes')::bigint,:'active_release_key',task,
    '{"outcome":"done","summary":"Active content"}',true)#>>'{value,wire,summary}' = 'Active content',
  'a completed Lookup still returns its signed result while the session is active') from lookup_test;
reset role;
select life_test.ok(exists (select 1 from lemma_life.mcp_call_details d where (d.user_id,d.request_key,d.tool,d.outcome) =
  (f.owner,:'active_release_key'::uuid,'lookup','complete')),'the active release records a complete receipt') from lookup_test f;
rollback to savepoint lookup_session_authority;
release savepoint lookup_session_authority;

savepoint lookup_receipt_operations;
reset role;
do $$
declare
  fixture lookup_test;
  oauth_client uuid;
  oauth_session uuid;
  oauth_expiry bigint := extract(epoch from now()+interval '2 minutes')::bigint;
  task_ref uuid;
  receipt_key uuid;
  receipt_op text;
begin
  select * into strict fixture from lookup_test;
  oauth_client := (fixture.chat->>'oauth')::uuid;
  oauth_session := (fixture.chat->>'session')::uuid;
  task_ref := (pg_temp.lookup_begin('sample-shop')->>'taskId')::uuid;
  foreach receipt_op in array array['status','task_get','task_update'] loop
    receipt_key := gen_random_uuid();
    perform life_test.ok(public.life_lookup_release(fixture.owner,oauth_client,oauth_session,oauth_expiry,
      receipt_key,task_ref,null,true,receipt_op)#>>'{value,status}' = 'pending','the original Lookup task is still pending');
    perform life_test.ok(exists (select 1 from lemma_life.mcp_call_details d
      where (d.user_id,d.request_key,d.tool,d.operation) = (fixture.owner,receipt_key,
        case when receipt_op = 'status' then 'access' else 'lookup' end,receipt_op)),
      'the status receipt identifies the actual requested operation');
  end loop;
  receipt_key := gen_random_uuid();
  perform life_test.ok(public.life_lookup_cancel(fixture.owner,oauth_client,oauth_session,oauth_expiry,
    receipt_key,task_ref,true) ? 'value','the task cancel request completes');
  perform life_test.ok(exists (select 1 from lemma_life.mcp_call_details d
    where (d.user_id,d.request_key,d.tool,d.operation) = (fixture.owner,receipt_key,'lookup','task_cancel')),
    'an explicit Tasks cancellation has its own receipt operation');
end
$$;
rollback to savepoint lookup_receipt_operations;
release savepoint lookup_receipt_operations;

set local role service_role;
update lookup_test set task = (pg_temp.lookup_begin('sample-shop')->>'taskId')::uuid;
select life_test.ok(pg_temp.lookup_read()#>>'{value,handle}' = task::text,'task handle is available while the phone works') from lookup_test;
select life_test.ok(pg_temp.lookup_command() is null,'an unclaimed command cannot upload a result');
select life_test.ok(not pg_temp.lookup_result('{"outcome":"pending","task_ref":"phone-task"}'),
  'pending updates require a claimed command');
set local role authenticated;
select life_test.claim('security-fixture');
select life_test.ok(public.life_phone_command(gen_random_uuid(),task,1) is null and public.life_phone_command(phone,task,2) is null,
  'the claim requires the original queued version and addressed device') from lookup_test;
select life_test.ok(public.life_phone_command(phone,task,1) @> jsonb_build_object(
    'kind','lookup','protocol_version',2,'device_id',phone,'session_id',task,'command_id',task,
    'args',jsonb_build_object('recipe_id','recipe-fixture','inputs','[]'::jsonb)),
  'the enrolled device claims the v2 command with its session and scalar recipe inputs') from lookup_test;
select life_test.ok(public.life_phone_command(phone,task,1) is null,'a command cannot be claimed twice') from lookup_test;
set local role service_role;
select life_test.ok(pg_temp.lookup_command() is not null,'claim opens the signed result submission');
select life_test.ok(not pg_temp.lookup_result('{"outcome":"pending","task_ref":"phone-task"}',version_delta => -1),
  'pending updates require the live claim version');
select life_test.ok(pg_temp.lookup_result('{"outcome":"pending","task_ref":"phone-task"}'),
  'the phone can acknowledge progress with a signed pending result');
select life_test.ok(pg_temp.lookup_read() @> jsonb_build_object('value',jsonb_build_object('handle',task,
    'status','pending','task',jsonb_build_object('status','working'))) and not exists (
  select 1 from public.life_device_results r where (r.user_id,r.command_id) = (owner,task)),
  'a pending update keeps the same working task and does not release a result') from lookup_test;
select life_test.ok(pg_temp.lookup_result('{"outcome":"done","summary":"Example shop content"}'),
  'the verified phone result goes through the shared device result transaction');
select life_test.ok(pg_temp.lookup_result('{"outcome":"done","summary":"Example shop content"}')
  and not pg_temp.lookup_result('{"outcome":"done","summary":"Example shop content"}',decode('3006020102020102','hex')),
  'only a retry with identical signed evidence succeeds');
select life_test.ok(not pg_temp.lookup_result('{"outcome":"pending","task_ref":"phone-task"}'),
  'a pending update cannot reopen a completed command');
select life_test.ok(pg_temp.lookup_read()#>>'{value,wire,summary}' = 'Example shop content','transaction releases the verified result');
reset role;
insert into auth.sessions(id,user_id,oauth_client_id,created_at)
  select revoked_session,owner,(chat->>'oauth')::uuid,now()-interval '3 minutes' from lookup_test;
insert into lemma_life.connection_revocations(user_id,client_id,revoked_at,reconnected_at)
  select owner,(chat->>'client')::uuid,now()-interval '2 minutes',now()-interval '1 minute' from lookup_test;
insert into lemma_life.mcp_reconnected_sessions(user_id,client_id,auth_session_id,revoked_at)
  select f.owner,v.client_id,(f.chat->>'session')::uuid,v.revoked_at from lookup_test f
  join lemma_life.connection_revocations v on v.user_id = f.owner;
set local role service_role;
select life_test.ok(public.life_lookup_poll(owner,(chat->>'oauth')::uuid,revoked_session,
  extract(epoch from now()+interval '2 minutes')::bigint,task)->>'state' = 'closed',
  'a revoked OAuth session cannot poll a result from the renewed client grant') from lookup_test;
update lookup_test set task = (pg_temp.lookup_begin('sample-shop')->>'taskId')::uuid;
set local role authenticated;
select life_test.claim('security-fixture');
select life_test.ok(public.life_phone_command(phone,task,1) is not null,'the fake phone claims a second lookup') from lookup_test;
set local role service_role;
select life_test.ok(pg_temp.lookup_result('{"outcome":"refused","code":"denied"}'),'the phone can refuse a lookup');
select life_test.ok(pg_temp.lookup_read()#>>'{details,task,status}' = 'completed','a refused Lookup retains terminal task metadata');
update lookup_test set task = (pg_temp.lookup_begin('sample-shop')->>'taskId')::uuid;
select life_test.ok(public.life_lookup_release(owner,(chat->>'oauth')::uuid,(chat->>'session')::uuid,
  extract(epoch from now()-interval '1 second')::bigint,gen_random_uuid(),task,null,true)->>'code' = 'expired',
  'an expiring caller cannot retrieve the queued lookup') from lookup_test;
select life_test.ok(pg_temp.lookup_command() is null,'authorization expiry cancels the queued lookup');
update lookup_test set task = (pg_temp.lookup_begin('sample-shop')->>'taskId')::uuid;
select life_test.ok(public.life_lookup_release(owner,(chat->>'oauth')::uuid,(chat->>'session')::uuid,
  extract(epoch from now()+interval '2 minutes')::bigint,task,task,null,true)#>>'{value,status}' = 'pending',
  'a pending release commits the audit before returning the handle') from lookup_test;
select life_test.ok(public.life_lookup_cancel(owner,(chat->>'oauth')::uuid,(chat->>'session')::uuid,
  extract(epoch from now()+interval '2 minutes')::bigint,task,task) ? 'value',
  'cleanup with the same key remains successful after a lost release response') from lookup_test;
select life_test.ok(pg_temp.lookup_command() is null,'the lost-response task is cancelled');
select life_test.ok(pg_temp.lookup_begin('sample-shop') ? 'taskId','the window accepts another reserved call') from generate_series(1,8);
select life_test.ok(pg_temp.lookup_begin('sample-shop')->>'code' = 'budget_exceeded','the window budget is enforced atomically');
reset role;
update public.life_grants g set expires_at = clock_timestamp() from lookup_test f
  where (g.user_id,g.request_id) = (f.owner,f.approval);
set local role service_role;
select pg_temp.lookup_begin('sample-shop') as renewed_request \gset
select life_test.ok(:'renewed_request'::jsonb @> '{"code":"waiting_for_owner","details":{"notify":true}}' and
  (:'renewed_request'::jsonb#>>'{details,requestId}')::uuid <> approval,
  'an expired approved window requests fresh consent and wakes the phone') from lookup_test;
reset role;
create temp table watch_fixture as select *,null::uuid as watch_request,gen_random_uuid() as browser,gen_random_uuid() as call_key from lookup_test;
grant select,update on watch_fixture to service_role,authenticated;
insert into public.life_browser_sessions(user_id,id,device_id,generation,mode,task,state,expires_at)
  select owner,browser,phone,0,'watch','Watch the sample','active',clock_timestamp()+interval '5 minutes' from watch_fixture;
with consent as (
  insert into public.life_access_requests(user_id,client_id,scope,requested_seconds,generation,created_at,deadline_at,decision,decided_at)
    select owner,(chat->>'client')::uuid,'life.watch',900,0,now(),now()+interval '10 minutes','approved',clock_timestamp() from watch_fixture
  returning user_id,id,client_id,scope
)
insert into public.life_grants(user_id,request_id,client_id,scope,generation,issued_at,expires_at)
  select user_id,id,client_id,scope,0,now(),now()+interval '15 minutes' from consent;
set local role service_role;
update watch_fixture set watch_request = (public.life_mcp_request_access(owner,(chat->>'oauth')::uuid,(chat->>'session')::uuid,
  extract(epoch from now()+interval '2 minutes')::bigint,gen_random_uuid(),
  '{"op":"request","kind":"watch","task":"Read the open page"}')#>>'{value,requestId}')::uuid;
select life_test.ok(public.life_phone_decide_access(owner,phone,watch_request,true,browser),'phone approves a Watch-only session')
  from watch_fixture;
reset role;
update public.life_grants g set expires_at = clock_timestamp()+interval '8 seconds'
  from watch_fixture f where (g.user_id,g.request_id) = (f.owner,f.watch_request);
set local role service_role;
select life_test.ok(public.life_browser_begin(owner,(chat->>'oauth')::uuid,(chat->>'session')::uuid,
  extract(epoch from now()+interval '2 minutes')::bigint,gen_random_uuid(),'browser_read','next',browser,'{}',20000)
  #>'{value,events}' @> '[{"kind":"started"}]',
  'Watch releases its chat-start event before polling the phone') from watch_fixture;
select life_test.ok(public.life_browser_begin(owner,(chat->>'oauth')::uuid,(chat->>'session')::uuid,
  extract(epoch from now()+interval '2 minutes')::bigint,call_key,'browser_read','next',browser,'{}',20000) ? 'command',
  'approved Watch authorization does not require browser Drive consent') from watch_fixture;
set local role authenticated;
select life_test.claim('security-fixture');
select life_test.ok(public.life_security_connection(owner,(chat->>'client')::uuid,'suspend'),'owner suspends the connection') from watch_fixture;
reset role;
select life_test.ok((select c.expires_at <= g.expires_at from public.life_device_commands c
  join lemma_life.browser_calls b on (b.user_id,b.command_id) = (c.user_id,c.id)
  join public.life_grants g on (g.user_id,g.id) = (b.user_id,b.grant_id)
  where (b.user_id,b.request_key,b.scope) = (f.owner,f.call_key,'life.watch')),
  'a command cannot outlive the exact session grant') from watch_fixture f;
select life_test.ok((select count(*) > 0 from lemma_life.mcp_call_details a
  where a.user_id=f.owner and a.tool='lookup' and a.outcome='expired'),
  'the expiring OAuth caller has an audit receipt') from watch_fixture f;
select life_test.ok((select c.status = 'cancelled' and c.cancelled_at is not null from public.life_device_commands c
  join lemma_life.browser_calls b on (b.user_id,b.command_id) = (c.user_id,c.id)
  where (b.user_id,b.request_key,b.scope) = (f.owner,f.call_key,'life.watch')),
  'suspension cancels pending work issued under the Watch grant') from watch_fixture f;
rollback;
\echo OS-L21 recipe list, approval timeout, durable tasks and budgets passed
