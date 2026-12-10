begin;
-- More than one page at exactly the same time exercises the ID tie-breaker.
create temporary table audit_paging_receipts as
  select f.owner,(f.chat->>'client')::uuid as client,gen_random_uuid() as id
  from life_test.security_chat f cross join generate_series(1,101);
insert into public.life_grant_uses(user_id,request_key,client_id,scope,decision,created_at)
  select owner,id,client,'life.items.read','denied','2000-01-02T12:00:00Z' from audit_paging_receipts;
insert into lemma_life.mcp_call_details(user_id,request_key,tool,outcome)
  select owner,id,'life_get','denied' from audit_paging_receipts;
create temporary table audit_paging_pages(first_page jsonb,second_page jsonb);
insert into audit_paging_pages values (null,null);
grant select on audit_paging_receipts to authenticated;
grant select,update on audit_paging_pages to authenticated;

create temporary table audit_filter_receipts as
  select f.owner,(f.chat->>'client')::uuid as client,gen_random_uuid() as id,r.*
  from life_test.security_chat f cross join (values
    ('2000-01-01T18:29:59.999999Z'::timestamptz,'life.context.read',null),
    ('2000-01-01T18:30:00Z','life.context.read',null),
    ('2000-01-02T18:29:59.999999Z','life.context.read','life_context'),
    ('2000-01-02T18:30:00Z','life.context.read','life_context'),
    ('2000-01-03T12:00:00Z','life.items.read',null),
    ('2000-01-03T12:01:00Z','life.items.read','life_search'),
    ('2000-01-03T12:02:00Z','life.items.read','life_get'),
    ('2000-01-03T12:03:00Z','life.browser',null),
    ('2000-01-03T12:04:00Z','life.watch',null),
    ('2000-01-03T12:05:00Z','life.browser','browser_read'),
    ('2000-01-03T12:06:00Z','life.browser','browser_act'),
    ('2000-01-03T12:07:00Z','life.browser','access'),
    ('2000-01-03T12:08:00Z','life.propose',null),
    ('2000-01-03T12:09:00Z','life.propose','propose'),
    ('2000-01-03T12:10:00Z','life.lookup',null),
    ('2000-01-03T12:11:00Z','life.lookup','lookup'),
    ('2020-11-01T04:00:00Z','life.context.read','life_context'),
    ('2020-11-01T05:00:00Z','life.context.read','life_context')
  ) r(at,scope,tool);
insert into public.life_grant_uses(user_id,request_key,client_id,scope,decision,created_at)
  select owner,id,client,scope,'denied',at from audit_filter_receipts;
insert into lemma_life.mcp_call_details(user_id,request_key,tool,outcome)
  select owner,id,tool,'denied' from audit_filter_receipts where tool is not null;

set local role authenticated;
set local time zone 'Pacific/Auckland';
select life_test.claim('security-fixture');
update audit_paging_pages set first_page = public.life_security_audit(
  life_test.id('security-fixture'),'2000-01-02',(select client from audit_paging_receipts limit 1),'life_get');
update audit_paging_pages set second_page = public.life_security_audit(
  life_test.id('security-fixture'),'2000-01-02',(select client from audit_paging_receipts limit 1),'life_get',
  (first_page->99->>'at')::timestamptz,(first_page->99->>'id')::uuid);
select life_test.ok(jsonb_array_length(first_page) = 100 and jsonb_array_length(second_page) = 1,
  'What it saw offers the 101st receipt through a stable cursor') from audit_paging_pages;
select life_test.ok((select count(distinct row->>'id') from jsonb_array_elements(first_page || second_page) row) = 101,
  'same-time audit pages have no repeated or missing receipt') from audit_paging_pages;
select life_test.ok(public.life_security_audit(life_test.id('security-fixture'),'2000-01-02',
  (select client from audit_paging_receipts limit 1),'life_get',
  (second_page->0->>'at')::timestamptz,(second_page->0->>'id')::uuid) = '[]'::jsonb,
  'the final audit cursor terminates') from audit_paging_pages;
select life_test.ok(public.life_security_audit(life_test.id('security-fixture'),'2000-01-02',
  (select client from audit_paging_receipts limit 1),'lookup') = '[]'::jsonb,
  'audit pagination preserves the call-kind filter');
select life_test.denies($sql$select public.life_security_audit(
  life_test.id('security-fixture'),null,null,null,'2000-01-02',null)$sql$,'22023');

with local_day as (
  select public.life_security_audit(life_test.id('security-fixture'),'2000-01-02',null,'life_context',
    p_time_zone => 'Asia/Kolkata') as receipts
)
select life_test.ok(jsonb_array_length(receipts) = 2
  and (receipts->0->>'at')::timestamptz = timestamptz '2000-01-02T18:29:59.999999Z'
  and receipts->0->>'tool' = 'life_context'
  and (receipts->1->>'at')::timestamptz = timestamptz '2000-01-01T18:30:00Z'
  and receipts->1->>'tool' = 'life.context.read',
  'local day includes midnight and both context receipt formats, excluding the adjacent days') from local_day;

with repeated_midnight as (
  select public.life_security_audit(life_test.id('security-fixture'),'2020-11-01',null,'life_context',
    p_time_zone => 'America/Havana') as receipts
)
select life_test.ok(jsonb_array_length(receipts) = 2
  and (receipts->0->>'at')::timestamptz = timestamptz '2020-11-01T05:00:00Z'
  and (receipts->1->>'at')::timestamptz = timestamptz '2020-11-01T04:00:00Z',
  'a clock change that repeats midnight keeps both receipts on the local day') from repeated_midnight;

with kinds(kind,tools) as (values
  ('life_items',array['life_get','life_search','life.items.read']),
  ('life_search',array['life_search']),
  ('life_get',array['life_get']),
  ('browser',array['browser_act','browser_read','life.watch','life.browser']),
  ('browser_read',array['browser_read']),
  ('browser_act',array['browser_act']),
  ('propose',array['propose','life.propose']),
  ('lookup',array['lookup','life.lookup'])
)
select life_test.ok(array(
  select receipt->>'tool' from jsonb_array_elements(
    public.life_security_audit(life_test.id('security-fixture'),'2000-01-03',null,kind)
  ) with ordinality as activity(receipt,position) order by position
) = tools,format('the %s filter returns the matching tool and scope history',kind)) from kinds;

select life_test.denies($sql$select public.life_security_audit(
  life_test.id('security-fixture'),'2000-01-02',null,null,p_time_zone => 'Not/A_Time_Zone')$sql$,'22023');
select life_test.claim('security-fixture',true);
select life_test.denies($sql$select public.life_security_audit(
  life_test.id('security-fixture'),'2000-01-02',null,null,p_time_zone => 'Asia/Kolkata')$sql$);
rollback;
\echo OS-L14 audit pagination and local day and kind filters passed

begin;
create temporary table overview_work(owner uuid,client uuid,oauth_id uuid,oauth_session uuid,oauth_expiry bigint,
  independent uuid,completed_job uuid,cancelled_job uuid,working_job uuid,attached uuid);
grant select on overview_work to authenticated,service_role;
do $$
declare
  fixture life_test.security_chat;
  phone constant uuid := '99000000-0000-4000-8000-000000000001';
  independent constant uuid := '99000000-0000-4000-8000-000000000002';
  oauth_id uuid;
  oauth_session uuid;
  oauth_expiry bigint := extract(epoch from now()+interval '2 minutes')::bigint;
  app_session uuid;
  device_key text;
  lookup_request uuid;
  drive_request uuid;
  completed_job uuid;
  cancelled_job uuid;
  working_job uuid;
  attached uuid;
  result jsonb := '{"outcome":"done","summary":"Overview fixture result"}';
begin
  select * into strict fixture from life_test.security_chat;
  oauth_id := (fixture.chat->>'oauth')::uuid;
  oauth_session := (fixture.chat->>'session')::uuid;
  perform life_test.claim('security-fixture');
  select session_id into strict app_session from life_test.owners where id = fixture.owner;
  select key_id into strict device_key from public.life_device_keys
    where (user_id,app_device_id,purpose) = (fixture.owner,phone,'device') and revoked_at is null;
  with approved as (
    insert into public.life_access_requests(user_id,client_id,scope,requested_seconds,generation,created_at,deadline_at,decision,decided_at)
      select fixture.owner,(fixture.chat->>'client')::uuid,scope,900,0,now(),now()+interval '10 minutes','approved',clock_timestamp()
      from unnest(array['life.lookup','life.browser']) s(scope)
    returning user_id,id,client_id,scope
  )
  insert into public.life_grants(user_id,request_id,client_id,scope,generation,issued_at,expires_at)
    select user_id,id,client_id,scope,0,now(),now()+interval '15 minutes' from approved;
  insert into public.life_sites(user_id,origin,label) values (fixture.owner,'https://overview.invalid','Overview fixture');
  perform life_test.ok(public.life_lookup_source_register(phone,'overview-shop','search','overview-fixture',
    'Overview fixture','https://overview.invalid'),'the fake phone registers a connected Lookup source');
  lookup_request := (public.life_mcp_request_access(fixture.owner,oauth_id,oauth_session,oauth_expiry,gen_random_uuid(),
    '{"op":"request","kind":"lookup","sources":["overview-shop"],"minutes":15,"purpose":"Overview fixture"}')#>>'{value,requestId}')::uuid;
  perform life_test.ok(public.life_phone_decide_access(fixture.owner,phone,lookup_request,true,null),'the phone approves Lookup');
  completed_job := (public.life_lookup_begin(fixture.owner,oauth_id,oauth_session,oauth_expiry,gen_random_uuid(),
    'overview-shop','search','[]')->>'taskId')::uuid;
  cancelled_job := (public.life_lookup_begin(fixture.owner,oauth_id,oauth_session,oauth_expiry,gen_random_uuid(),
    'overview-shop','search','[]')->>'taskId')::uuid;
  working_job := (public.life_lookup_begin(fixture.owner,oauth_id,oauth_session,oauth_expiry,gen_random_uuid(),
    'overview-shop','search','[]')->>'taskId')::uuid;
  perform life_test.ok(public.life_phone_command(phone,completed_job,1) is not null,'the enrolled phone claims the Lookup');
  perform life_test.ok(public.life_record_phone_result(fixture.owner,app_session,completed_job,device_key,
    date_trunc('second',clock_timestamp()),'done',result,2,sha256(convert_to(result::text,'UTF8')),decode('3006020101020102','hex')),
    'a verified phone result completes the Lookup');
  perform life_test.ok(public.life_lookup_cancel(fixture.owner,oauth_id,oauth_session,oauth_expiry,gen_random_uuid(),cancelled_job,true)
    = '{"value":{}}','the chat cancels a different Lookup');
  perform life_test.ok((select count(*) = 2 from public.life_browser_sessions s
    where s.user_id = fixture.owner and s.id in (completed_job,cancelled_job) and s.ended_at is null
      and s.expires_at > clock_timestamp()),'terminal Lookup sessions are still within their polling lifetime');

  drive_request := (public.life_mcp_request_access(fixture.owner,oauth_id,oauth_session,oauth_expiry,gen_random_uuid(),
    '{"op":"request","kind":"drive","task":"Overview Drive fixture"}')#>>'{value,requestId}')::uuid;
  insert into public.life_browser_sessions(user_id,device_id,generation,mode,task,expires_at)
    values (fixture.owner,phone,0,'drive','Overview Drive fixture',clock_timestamp()+interval '5 minutes') returning id into attached;
  perform life_test.ok(public.life_phone_decide_access(fixture.owner,phone,drive_request,true,attached),'the phone approves the chat attachment');
  insert into overview_work values (fixture.owner,(fixture.chat->>'client')::uuid,oauth_id,oauth_session,oauth_expiry,
    independent,completed_job,cancelled_job,working_job,attached);
end
$$;

set local role authenticated;
select life_test.claim('security-fixture');
select life_test.ok(live @> jsonb_build_array(jsonb_build_object('id',independent),jsonb_build_object('id',attached),
  jsonb_build_object('id',working_job)) and not (live @> jsonb_build_array(jsonb_build_object('id',completed_job)))
  and not (live @> jsonb_build_array(jsonb_build_object('id',cancelled_job))),
  'the owner sees independent, attached and working sessions while terminal Lookup work is absent')
  from overview_work cross join lateral (select public.life_security_overview(owner)->'sessions' as live) s;
set local role service_role;
select life_test.ok(public.life_lookup_release(owner,oauth_id,oauth_session,oauth_expiry,gen_random_uuid(),completed_job,
  public.life_lookup_poll(owner,oauth_id,oauth_session,oauth_expiry,completed_job)->'result',true,'task_get')
  #>>'{value,wire,summary}' = 'Overview fixture result','the authorized client can still poll its completed result') from overview_work;
set local role authenticated;
select life_test.claim('security-fixture');
savepoint reviewed_revoke;
-- Build the visible review from the same public interfaces used by Settings.
create temporary table reviewed_connection as
  select w.owner,w.client,jsonb_build_array(w.client,c->'state',c->'scopes',p.generation,
    (select encode(sha256(convert_to(string_agg(concat_ws(' ',g.id,g.scope,
       to_char(g.expires_at at time zone 'UTC','YYYY-MM-DD"T"HH24:MI:SS.US"Z"')),E'\n' order by g.id),'UTF8')),'hex')
     from public.life_grants g
     where (g.user_id,g.client_id,g.generation) = (w.owner,w.client,p.generation) and g.revoked_at is null
       and g.issued_at <= statement_timestamp() and g.expires_at > statement_timestamp())) as review
  from overview_work w join public.life_policy p on p.user_id = w.owner
    cross join lateral jsonb_array_elements(public.life_security_overview(w.owner)->'connections') c
  where c->>'id' = w.client::text;
select life_test.ok(length(review->>4) = 64 and not public.life_security_revoke_reviewed(owner,client,
  jsonb_set(review,'{4}',to_jsonb(repeat('0',64)))), 'a changed grant drops the reviewed revoke') from reviewed_connection;
select life_test.ok(public.life_security_revoke_reviewed(owner,client,review),
  'the current first-party owner can revoke the exact reviewed grants') from reviewed_connection;
rollback to savepoint reviewed_revoke;
select life_test.ok(public.life_security_connection(owner,client,'revoke'),'the owner revokes the attached connection') from overview_work;
select life_test.ok(exists (select 1 from public.life_browser_sessions s where (s.user_id,s.id) = (f.owner,f.attached)
  and s.ended_at is null and s.expires_at > clock_timestamp()),'the revoked attachment has not reached natural expiry') from overview_work f;
select life_test.ok(live @> jsonb_build_array(jsonb_build_object('id',independent))
  and not (live @> jsonb_build_array(jsonb_build_object('id',attached)))
  and not (live @> jsonb_build_array(jsonb_build_object('id',working_job))),
  'revocation hides attached work while leaving an independent browser session visible')
  from overview_work cross join lateral (select public.life_security_overview(owner)->'sessions' as live) s;
rollback;
\echo OS-L14 live overview filters terminal work and revoked attachments
