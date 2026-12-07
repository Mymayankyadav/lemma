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
  title text not null, starts_at timestamptz not null, ends_at timestamptz not null, status text not null, time_zone text not null
);
create table if not exists public.settings (user_id uuid primary key,time_zone text not null default 'UTC');
create temp table mcp_profile_fixture as
  select life_test.id('owner') as owner, life_test.search_grant(life_test.id('owner')) as chat,
    gen_random_uuid() as receipt, gen_random_uuid() as memory, gen_random_uuid() as hidden,
    gen_random_uuid() as phone, gen_random_uuid() as other_phone;
grant select on mcp_profile_fixture to authenticated,service_role;

create temp table invalid_date_calls as
  select gen_random_uuid() as id,c.* from (values
    ('life_context','{"date":"0000-01-01"}'::jsonb),
    ('life_context','{"date":"5000000-01-01","sections":["calendar"]}'),
    ('life_search','{"query":"ledger","since":"2026-12-06T17:00:00+16:00"}'),
    ('life_search','{"query":"ledger","until":"2026-12-06T17:00:00-16:00"}'),
    ('life_search','{"query":"ledger","since":"2026-12-06T17:00:00.1234567Z"}')
  ) c(tool,args);
grant select on invalid_date_calls to service_role;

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
with source as (
  insert into public.life_sources(user_id,kind,label,enabled)
    select owner,'github','Harbour feed',true from mcp_profile_fixture returning user_id,id
)
insert into public.life_activity_items(user_id,source_id,dedupe_key,kind,title,summary,expires_at)
  select user_id,id,'harbour-bulletin','note','Harbour bulletin',repeat('Updates. ',26) || 'meridian and thermos',
    now()+interval '1 day' from source;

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
select life_test.ok(pg_temp.mcp('life_search','{"query":"meridian thermos","kinds":["memory"],
    "since":"2026-01-17T15:59:00+15:59","until":"2026-01-16T08:01:00.000000000-15:59"}')
  #>>'{value,items,0,title}' = 'Field notes'
  and pg_temp.mcp('life_search','{"query":"meridian thermos","kinds":["memory"],
    "since":"2026-01-17T15:59:00.000001+15:59"}')#>'{value,items}' = '[]'::jsonb,
  'search accepts the largest offset and retains the microsecond threshold');
with reads as materialized (
  select pg_temp.mcp('life_search',args)->'value'->'items' as items from (values
    ('{"query":"meridian and thermos"}'::jsonb),
    ('{"query":"meridian and thermos","kinds":["activity","memory"]}')
  ) q(args)
)
select life_test.ok(jsonb_array_length(items) = 2
  and items @> '[{"title":"Handbook","source":"memory"},{"title":"Harbour bulletin","source":"github"}]'
  and not exists (select 1 from jsonb_array_elements(items) i where char_length(i->>'snippet') <> 200
    or i ? 'search_text' or i->>'snippet' like '%meridian%'),
  'mixed search matches full owner text, returns bounded previews and identifies source provenance') from reads;
select life_test.ok((pg_temp.mcp('life_context','{"date":"2000-02-29","sections":["calendar"]}')
  #>'{value,sections}') ? 'calendar','context accepts a valid leap date');
select life_test.ok(pg_temp.mcp(tool,args,id)->>'code' = 'refused',format('%s refuses %s',tool,args))
  from invalid_date_calls;
reset role;
select life_test.ok((select count(*) from public.life_grant_uses g join lemma_life.mcp_call_details d using (user_id,request_key)
  where (g.user_id,g.request_key,d.tool,d.outcome) = (f.owner,c.id,c.tool,'refused')) = 1,
  'invalid date at the database boundary has exactly one refused call receipt')
  from mcp_profile_fixture f cross join invalid_date_calls c;
set local role service_role;
select life_test.ok(pg_temp.mcp('life_get','{"handle":"activity:missing"}')->>'code' = 'refused',
  'get fails closed on a bad handle');
select life_test.ok(pg_temp.mcp('life_get',jsonb_build_object('handle',
  pg_temp.mcp('life_search','{"query":"ledger","kinds":["activity"]}')#>>'{value,items,0,handle}'))
  #>>'{value,item,title}' = 'Ledger item','get retrieves the scoped item by its search handle');
select life_test.ok(result#>'{value,sections}' ? 'calendar' and result#>'{value,phone}' = '{"reachable":false}'::jsonb,
  'context includes the requested sections and the phone reachability field')
  from (select pg_temp.mcp('life_context','{"sections":["activity","calendar"]}') as result) context;
select life_test.ok(pg_temp.mcp('access','{"op":"status"}')#>>'{value,state}' = 'active',
  'client can see its own access status');
reset role;

create temp table mcp_proposal_call as
  select gen_random_uuid() as request_key, '{
    "kind":"collection", "category":"Review", "reason":"Compare samples", "evidence":[{"handle":"activity:fixture"}],
    "payload":{
      "title":"Draft collection", "lifeProposal":{"tag":"retain","reason":"Payload rationale"},
      "mcp_context":{"category":"Payload category"},
      "columns":[{"name":"Label","key":"label","type":"text"}], "rows":[{"label":"Sample"}]
    }
  }'::jsonb as args,null::jsonb as result;
grant select on mcp_proposal_call to authenticated,service_role;
grant update (result) on mcp_proposal_call to service_role;
set local role service_role;
update mcp_proposal_call set result = pg_temp.mcp('propose',args,request_key);
select life_test.ok(result#>>'{value,status}' = 'pending', 'proposals are pending') from mcp_proposal_call;
reset role;
select life_test.ok((select count(*) from public.life_grant_uses r
  join lemma_life.mcp_call_details d using(user_id,request_key)
  where (r.user_id,r.request_key,r.scope,r.decision,d.tool,d.outcome) =
    (life_test.id('owner'),c.request_key,'life.propose','served','propose','served')) = 1,
  'the pending proposal has exactly one served call receipt') from mcp_proposal_call c;

create temp table mcp_privacy_mail as
  select * from (values
    ('privacy-code','Privacy fixture sign-in 123456','Your verification code is 123456',true),
    ('privacy-mfa','Privacy fixture account notice','Use the following code to complete two-factor authentication: 123456.',true),
    ('privacy-authenticate','Privacy fixture message A','Use this code to authenticate: 123456.',true),
    ('privacy-enter','Privacy fixture message B','To verify your sign-in, enter 123456.',true),
    ('privacy-subject','Use 123456 to sign in','Your message is ready.',true),
    ('privacy-reverse','Privacy fixture message C','Enter 123456 to verify your sign-in.',true),
    ('privacy-access','Account access','Use 123456 to access your account.',true),
    ('privacy-hyphen','Your one‑time code is 123456','This code expires in 10 minutes.',true),
    ('privacy-label','Privacy fixture message D','Code: 123‑456.',true),
    ('privacy-compact','Privacy fixture message E','OTP123456',true),
    ('privacy-single-use','Account access','Your single-use code to access your account: 524913.',true),
    ('privacy-code-purpose','Privacy fixture message F','Code to resume setup: 524913.',true),
    ('privacy-provider','Privacy fixture provider notice','524913 is your ExampleApp code.',true),
    ('privacy-provider-dash','Privacy fixture provider reminder','524913 — ExampleApp code.',true),
    ('privacy-link','Privacy fixture access notice','https://accounts.example.invalid/sign-in?token=fixture-one-time-token',true),
    ('privacy-parcel','Privacy fixture parcel',
      'Dispatch is on schedule. Tracking now supports two-factor authentication. Tracking ID 789012.',false)
  ) m(key,subject,snippet,withheld);
grant select on mcp_privacy_mail to authenticated;

create temp table mcp_privacy_memory as
  select gen_random_uuid() as id,m.* from (values
    ('memory body','Privacy fixture memory',repeat('General notes. ',30) || 'Password: synthetic-memory-secret',true),
    ('uri memory body','Catalogue account link','https://reader:synthetic-secret@catalogue.invalid/',true),
    ('encoded uri memory body','Catalogue encoded link',
      'https://read%65r:synthetic%3Asecret%40catalogue@catalogue.invalid/',true),
    ('unicode uri memory body','Catalogue Unicode link','https://讀者:密語🔑@catalogue.invalid/',true),
    ('public memory body','Catalogue public link','https://catalogue.invalid/search?q=geometry&cursor=page-2',false)
  ) m(name,title,body,withheld);
grant select on mcp_privacy_memory to authenticated;

set local role authenticated;
select life_test.claim('owner',true);
select life_test.ok(not exists (select 1 from public.life_proposals p where p.id = (c.result#>>'{value,proposalId}')::uuid)
  and not exists (select 1 from public.inbox_items_v i where i.domain = 'life' and i.id = (c.result#>>'{value,proposalId}')::uuid),
  'OAuth cannot read the stored proposal or its Inbox item') from mcp_proposal_call c;
select life_test.denies($call$select public.life_proposal_context((select (result#>>'{value,proposalId}')::uuid
  from mcp_proposal_call))$call$);
select life_test.claim('other');
select life_test.ok(public.life_proposal_context((result#>>'{value,proposalId}')::uuid) is null,
  'another owner cannot retrieve the proposal context') from mcp_proposal_call;
select life_test.claim('owner');
select life_test.ok((select p.payload from public.life_proposals p where p.id = (c.result#>>'{value,proposalId}')::uuid)
  = c.args->'payload', 'the stored proposal preserves every caller payload key and value') from mcp_proposal_call c;
select life_test.ok((select i.item->'payload' = c.args->'payload'
  from public.inbox_items_v i where i.domain = 'life' and i.id = (c.result#>>'{value,proposalId}')::uuid),
  'the owner Inbox shows the complete original payload') from mcp_proposal_call c;
select life_test.ok(public.life_proposal_context((result#>>'{value,proposalId}')::uuid) = args - 'payload',
  'the owner context RPC returns the exact call context separately') from mcp_proposal_call;
select life_test.denies($call$select context from lemma_life.mcp_proposal_context$call$);

select life_test.ok(public.life_command(jsonb_build_object('operationId',gen_random_uuid(),
  'resource','life_mail_messages','operation','save','patch',jsonb_build_object(
    'message_key',m.key,'dedupe_key',m.key,'subject',m.subject,'snippet',m.snippet,'received_at',now())))->>'status' = 'applied',
  'owner mail writer retains the indexed message')
from mcp_privacy_mail m;
select life_test.ok(exists (select 1 from public.life_mail_messages m join public.life_activity_items a using(user_id,dedupe_key)
  where (m.user_id,m.message_key,m.subject,m.snippet,a.title) = (f.owner,p.key,p.subject,p.snippet,p.subject)),
  'the owner retains the original mail and linked Activity for ' || p.key)
  from mcp_profile_fixture f cross join mcp_privacy_mail p;
select life_test.ok(public.life_command(jsonb_build_object('operationId',gen_random_uuid(),
  'resource','life_activity_items','operation','save','patch',jsonb_build_object(
    'dedupe_key','privacy-labeled-link','kind','note','title','Privacy fixture access reminder',
    'summary','One-time sign-in link: https://example.invalid/r/synthetic-access-link','occurred_at',now())))->>'status' = 'applied',
  'the owner can store an Activity observation with a one-time sign-in link');
select life_test.ok(public.life_save_memory(m.title,m.body,f.memory,m.id) = m.id, 'the owner saves ' || m.name)
  from mcp_profile_fixture f cross join mcp_privacy_memory m;
select life_test.ok(exists (select 1 from public.memories saved
  where (saved.user_id,saved.id,saved.title,saved.body,saved.category_id) = (f.owner,m.id,m.title,m.body,f.memory)),
  'the owner retains the original text for ' || m.name) from mcp_profile_fixture f cross join mcp_privacy_memory m;
reset role;

insert into public.calendar_blocks(user_id,kind,title,starts_at,ends_at,status,time_zone)
  select owner,'busy',title,(date_trunc('day',now() at time zone 'UTC') + interval '10 hours') at time zone 'UTC',
    (date_trunc('day',now() at time zone 'UTC') + interval '11 hours') at time zone 'UTC','planned','UTC'
  from mcp_profile_fixture cross join (values ('Privacy fixture calendar'),('Privacy fixture meeting PIN: 2846')) c(title);
with proposal as (
  insert into public.life_proposals(user_id,kind,title,payload)
    select owner,'collection','Privacy fixture collection','{}'::jsonb from mcp_profile_fixture returning user_id,id,title
), collection as (
  insert into public.life_collections(user_id,proposal_id,title,columns)
    select user_id,id,title,'[{"name":"Product","key":"value","type":"text"}]'::jsonb from proposal returning user_id,id
)
insert into public.life_collection_rows(user_id,collection_id,position,title,data)
  select user_id,id,position,title,data from collection cross join (values
    (1,'Regular row','{"value":"Catalogue sample"}'::jsonb),
    (2,'Private row','{"value":"CVV: 735"}'::jsonb),
    (3,'Number row','{"value":"4111 1111 1111 1111"}'::jsonb),
    (4,'Spaced number row','{"value":"4111 1111 1111 1111"}'::jsonb)) r(position,title,data);

create temp table mcp_privacy_releases (
  name text primary key, tool text not null, args jsonb not null,
  request_key uuid not null default gen_random_uuid(), result jsonb
);
insert into mcp_privacy_releases(name,tool,args) values
  ('mail search','life_search','{"query":"Privacy fixture","kinds":["mail"]}'),
  ('activity search','life_search','{"query":"Privacy fixture","kinds":["activity"]}'),
  ('secret search','life_search','{"query":"123456","kinds":["activity","mail"]}'),
  ('single-use search','life_search','{"query":"524913","kinds":["activity","mail"]}'),
  ('account search','life_search','{"query":"Account access","kinds":["activity","mail"]}'),
  ('sign-in link search','life_search','{"query":"fixture-one-time-token","kinds":["activity","mail"]}'),
  ('memory link search','life_search','{"query":"Catalogue","kinds":["memory"]}'),
  ('context','life_context',jsonb_build_object('date',(now() at time zone 'UTC')::date,
    'sections','["mail","activity","calendar","memory"]'::jsonb));
insert into mcp_privacy_releases(name,tool,args)
  select m.message_key,'life_get',jsonb_build_object('handle','mail:' || m.id,'part','summary')
  from public.life_mail_messages m join mcp_profile_fixture f on f.owner = m.user_id
  join mcp_privacy_mail p on m.message_key = p.key
  union all select 'mail body','life_get',jsonb_build_object('handle','mail:' || m.id,'part','body')
  from public.life_mail_messages m join mcp_profile_fixture f on f.owner = m.user_id where m.message_key = 'privacy-parcel'
  union all select a.dedupe_key || ' activity','life_get',jsonb_build_object('handle','activity:' || a.id,'part','summary')
  from public.life_activity_items a join mcp_profile_fixture f on f.owner = a.user_id
  join mcp_privacy_mail p on a.dedupe_key = p.key where p.withheld
  union all select 'labeled sign-in link','life_get',jsonb_build_object('handle','activity:' || a.id,'part','summary')
  from public.life_activity_items a join mcp_profile_fixture f on f.owner = a.user_id where a.dedupe_key = 'privacy-labeled-link'
  union all select m.name,'life_get',jsonb_build_object('handle','memory:' || m.id,'part','body')
  from mcp_privacy_memory m
  union all select 'collection body','life_get',jsonb_build_object('handle','collection:' || c.id,'part','body')
  from public.life_collections c join mcp_profile_fixture f on f.owner = c.user_id where c.title = 'Privacy fixture collection';
grant select,update on mcp_privacy_releases to service_role;
set local role service_role;
update mcp_privacy_releases set result = pg_temp.mcp(tool,args,request_key);
reset role;
select life_test.ok(jsonb_array_length(result#>'{value,items}') = 1
  and result#>'{value,items,0}' @> jsonb_build_object('title',p.subject,'snippet',p.snippet),
  'mail search retains ordinary mail and omits credential-bearing messages')
  from mcp_privacy_releases cross join mcp_privacy_mail p where name = 'mail search' and p.key = 'privacy-parcel';
select life_test.ok(jsonb_array_length(result#>'{value,items}') = 1
  and result#>>'{value,items,0,title}' = 'Privacy fixture parcel',
  'Activity search omits mail copies even when their subjects have no credential cue')
  from mcp_privacy_releases where name = 'activity search';
select life_test.ok(result#>'{value,items}' = '[]'::jsonb,
  'search omits credentials and their linked Activity items for ' || name)
  from mcp_privacy_releases where name in ('secret search','single-use search','account search','sign-in link search');
select life_test.ok(jsonb_array_length(result#>'{value,items}') = 1
  and result#>'{value,items,0}' @> jsonb_build_object('title',m.title,'snippet',m.body),
  'memory search returns the public link and withholds URI credentials')
  from mcp_privacy_releases r cross join mcp_privacy_memory m where r.name = 'memory link search' and not m.withheld;
select life_test.ok(result#>'{value,sections,mail}' @> '[{"title":"Privacy fixture parcel"}]'
  and result#>'{value,sections,activity}' @> '[{"title":"Privacy fixture parcel"}]'
  and result#>'{value,sections,calendar}' @> '[{"title":"Privacy fixture calendar"}]'
  and result#>'{value,sections,memory}' @> jsonb_build_array(jsonb_build_object('title',m.title,'snippet',m.body))
  and result::text !~ 'Privacy fixture meeting PIN'
  and result::text !~ 'Privacy fixture access reminder|fixture-one-time-token|synthetic-access-link'
  and not exists (select 1 from mcp_privacy_memory p where p.withheld
    and result#>'{value,sections,memory}' @> jsonb_build_array(jsonb_build_object('title',p.title)))
  and not exists (select 1 from jsonb_array_elements(
    (result#>'{value,sections,mail}') || (result#>'{value,sections,activity}')) i(item)
    where concat_ws(' ',i.item->>'title',i.item->>'snippet') ~ '\m(?:123456|123‑456|524913)\M'
      or exists (select 1 from mcp_privacy_mail p where p.withheld and i.item->>'title' = p.subject)),
  'context keeps ordinary items and withholds mail, Activity, calendar and memory credentials')
  from mcp_privacy_releases r cross join mcp_privacy_memory m where r.name = 'context' and not m.withheld;
select life_test.ok(result#>'{value,item}' @> jsonb_build_object('title',p.subject,'snippet',p.snippet),
  'mail summary keeps normal text and its tracking ID')
  from mcp_privacy_releases cross join mcp_privacy_mail p where name = 'privacy-parcel' and p.key = 'privacy-parcel';
select life_test.ok(result->>'code' = 'needs_phone', 'full mail stays on the phone')
  from mcp_privacy_releases where name = 'mail body';
select life_test.ok(result#>'{value,item}' @> jsonb_build_object('title',m.title,'body',m.body),
  'memory get returns the public link body') from mcp_privacy_releases join mcp_privacy_memory m using(name)
  where not m.withheld;
select life_test.ok(result->>'code' = 'refused', 'a known handle cannot release ' || name)
  from mcp_privacy_releases r
  where name = 'labeled sign-in link' or exists (select 1 from mcp_privacy_memory m where m.name = r.name and m.withheld)
    or exists (select 1 from mcp_privacy_mail p where p.withheld and r.name in (p.key,p.key || ' activity'));
select life_test.ok(jsonb_array_length(result#>'{value,item,rows}') = 1
  and result#>'{value,item,rows,0}' @> '{"title":"Regular row","data":{"value":"Catalogue sample"}}',
  'collection body keeps ordinary rows and omits sensitive cells') from mcp_privacy_releases where name = 'collection body';
select life_test.ok((select count(*) from mcp_privacy_releases) = 47 and not exists (
  select 1 from mcp_privacy_releases p where (
    select count(*) from public.life_grant_uses r join lemma_life.mcp_call_details d using(user_id,request_key)
    where (r.user_id,r.request_key,d.tool,d.outcome) = (f.owner,p.request_key,p.tool,coalesce(p.result->>'code','served'))
  ) <> 1),'each protected or ordinary release has one transaction receipt') from mcp_profile_fixture f;

savepoint mcp_mail_lifetime;
create temp table mcp_mail_lifetime_reads (like mcp_privacy_releases including defaults);
grant select,update on mcp_mail_lifetime_reads to service_role;
set local role authenticated;
select life_test.claim('owner');
select life_test.denies($call$select user_id from lemma_life.mcp_mail_redactions$call$);
select life_test.ok(public.life_command(jsonb_build_object('operationId',gen_random_uuid(),
  'resource','life_mail_messages','operation','save','patch',jsonb_build_object(
    'message_key','privacy-mail-lifetime','dedupe_key','privacy-mail-lifetime',
    'subject','524913','snippet','Your verification code is 524913.','received_at',now())))->>'status' = 'applied',
  'the owner saves mail with the code cue in the snippet');
select m.id as lifetime_mail_id,a.id as lifetime_activity_id
  from public.life_mail_messages m join public.life_activity_items a using(user_id,dedupe_key)
  where m.message_key = 'privacy-mail-lifetime' and (m.subject,m.snippet,a.kind,a.title,a.summary) =
    ('524913','Your verification code is 524913.','mail','524913','') \gset
reset role;

insert into mcp_mail_lifetime_reads(name,tool,args)
  select p.stage || ' ' || c.name,c.tool,c.args
  from (values ('indexed'),('updated'),('deleted')) p(stage)
  cross join (values
    ('search','life_search','{"query":"524913","kinds":["activity","mail"]}'::jsonb),
    ('context','life_context',jsonb_build_object('date',(now() at time zone 'UTC')::date,
      'sections','["mail","activity"]'::jsonb)),
    ('mail','life_get',jsonb_build_object('handle','mail:' || :'lifetime_mail_id','part','summary')),
    ('activity','life_get',jsonb_build_object('handle','activity:' || :'lifetime_activity_id','part','summary'))
  ) c(name,tool,args);
set local role service_role;
select life_test.denies($call$select user_id from lemma_life.mcp_mail_redactions$call$);
update mcp_mail_lifetime_reads set result = pg_temp.mcp(tool,args,request_key) where name like 'indexed %';

set local role authenticated;
select life_test.ok(public.life_command(jsonb_build_object('operationId',gen_random_uuid(),
  'resource','life_mail_messages','operation','save','patch',jsonb_build_object(
    'message_key','privacy-mail-lifetime','dedupe_key','privacy-mail-lifetime',
    'subject','524913','snippet','Status refreshed.','received_at',now())))->>'id' = :'lifetime_mail_id',
  'updating the mail snippet keeps the same mail row');
select life_test.ok(exists (select 1 from public.life_mail_messages m join public.life_activity_items a using(user_id,dedupe_key)
  where (m.id,m.subject,m.snippet,a.id,a.title,a.summary) =
    (:'lifetime_mail_id'::uuid,'524913','Status refreshed.',:'lifetime_activity_id'::uuid,'524913','')),
  'the owner sees the updated snippet and the original Activity title');
set local role service_role;
update mcp_mail_lifetime_reads set result = pg_temp.mcp(tool,args,request_key) where name like 'updated %';

set local role authenticated;
select life_test.ok(public.life_command(jsonb_build_object('operationId',gen_random_uuid(),
  'resource','life_mail_messages','operation','delete','id',:'lifetime_mail_id'))->>'status' = 'applied',
  'the owner deletes only the indexed mail');
select life_test.ok(not exists (select 1 from public.life_mail_messages where id = :'lifetime_mail_id'::uuid)
  and exists (select 1 from public.life_activity_items where id = :'lifetime_activity_id'::uuid
    and kind = 'mail' and title = '524913' and summary = ''),
  'the original Activity remains visible to the owner after mail deletion');
set local role service_role;
update mcp_mail_lifetime_reads set result = pg_temp.mcp(tool,args,request_key) where name like 'deleted %';
reset role;

-- Age the ordinary mail index while its Activity copy is still current.
update public.life_mail_messages set received_at = now() - interval '1 day',expires_at = now() - interval '1 minute'
  where user_id = life_test.id('owner') and message_key = 'privacy-parcel';
insert into mcp_mail_lifetime_reads(name,tool,args)
  select 'expired activity','life_get',jsonb_build_object('handle','activity:' || id,'part','summary')
  from public.life_activity_items where user_id = life_test.id('owner') and dedupe_key = 'privacy-parcel'
    and expires_at > clock_timestamp();
insert into mcp_mail_lifetime_reads(name,tool,args)
  values ('ordinary note','life_search','{"query":"ledger","kinds":["activity"]}');
set local role service_role;
update mcp_mail_lifetime_reads set result = pg_temp.mcp(tool,args,request_key) where result is null;
reset role;
select life_test.ok(result#>'{value,items}' = '[]'::jsonb, 'search withholds the mail code for ' || name)
  from mcp_mail_lifetime_reads where tool = 'life_search' and name <> 'ordinary note';
select life_test.ok(result#>'{value,sections,mail}' @> '[{"title":"Privacy fixture parcel"}]'
  and result#>'{value,sections,activity}' @> '[{"title":"Privacy fixture parcel"}]'
  and not (result#>'{value,sections,mail}' @> '[{"title":"524913"}]')
  and not (result#>'{value,sections,activity}' @> '[{"title":"524913"}]'),
  'context keeps active ordinary mail and withholds the code for ' || name)
  from mcp_mail_lifetime_reads where tool = 'life_context';
select life_test.ok(result->>'code' = 'refused', 'a known handle is refused for ' || name)
  from mcp_mail_lifetime_reads where tool = 'life_get';
select life_test.ok(result#>'{value,items}' @> '[{"title":"Ledger item"}]', 'ordinary non-mail Activity remains readable')
  from mcp_mail_lifetime_reads where name = 'ordinary note';
select life_test.ok((select count(*) from mcp_mail_lifetime_reads) = 14 and not exists (
  select 1 from mcp_mail_lifetime_reads p where (
    select count(*) from public.life_grant_uses r join lemma_life.mcp_call_details d using(user_id,request_key)
    where (r.user_id,r.request_key,d.tool,d.outcome) = (f.owner,p.request_key,p.tool,coalesce(p.result->>'code','served'))
  ) <> 1),'each mail lifecycle read has one transaction receipt') from mcp_profile_fixture f;

insert into auth.users(id) values (gen_random_uuid()) returning id as mail_cascade_owner \gset
insert into public.life_mail_messages(user_id,message_key,dedupe_key,subject,snippet,expires_at)
  select :'mail_cascade_owner'::uuid,mail_key,mail_key,'524913','Your verification code is 524913.',now()+interval '1 day'
  from (values ('cascade-marked'),('cascade-live')) m(mail_key);
update public.life_mail_messages set snippet = 'Status refreshed.'
  where user_id = :'mail_cascade_owner'::uuid and message_key = 'cascade-marked';
select life_test.ok((select count(*) from lemma_life.mcp_mail_redactions where user_id = :'mail_cascade_owner'::uuid) = 1,
  'the erased snippet leaves a private redaction marker');
delete from auth.users where id = :'mail_cascade_owner'::uuid;
select life_test.ok(not exists (select 1 from lemma_life.mcp_mail_redactions where user_id = :'mail_cascade_owner'::uuid)
  and not exists (select 1 from public.life_mail_messages where user_id = :'mail_cascade_owner'::uuid),
  'account deletion removes mail and existing markers without recreating them');
rollback to savepoint mcp_mail_lifetime;
release savepoint mcp_mail_lifetime;

savepoint mcp_capture_reads;
create temp table mcp_capture_cases as
  select gen_random_uuid() as id,c.* from (values
    ('text','owner','text',repeat('Capture notes. ',20) || 'capturetail saved text',null::text),
    ('url','owner','url','https://catalogue.invalid/' || repeat('a',220) || '/capturetail',null),
    ('passwordless','owner','url','https://auth.example.invalid/auth/v1/verify?token_hash=synthetic-capturetail&' || 'type=magiclink',null),
    ('private','owner','text',repeat('Capture notes. ',20) || 'capturetail Password: synthetic-capture-secret',null),
    ('rejected','owner','text',repeat('Capture notes. ',20) || 'capturetail rejected capture',null),
    ('other','other','text',repeat('Capture notes. ',20) || 'capturetail belongs to the other owner',null),
    ('file','owner','file','Y2FwdHVyZXRhaWw=','attachment.txt')
  ) c(name,account,kind,content,filename);
create temp table mcp_capture_credentials(account text primary key,digest text not null);
grant insert on mcp_capture_credentials to authenticated;
grant select on mcp_capture_credentials,mcp_capture_cases to service_role;
set local role authenticated;
select life_test.claim('owner');
insert into mcp_capture_credentials values ('owner',encode(sha256(convert_to(
  public.life_create_capture_token('MCP capture fixture')->>'token','UTF8')),'hex'));
select life_test.claim('other');
insert into mcp_capture_credentials values ('other',encode(sha256(convert_to(
  public.life_create_capture_token('MCP capture fixture')->>'token','UTF8')),'hex'));
set local role service_role;
select life_test.ok(public.life_submit_capture(t.digest,c.id,c.kind,c.content,c.filename)->>'id' = c.id::text,
  'owner capture token submits ' || c.name) from mcp_capture_cases c join mcp_capture_credentials t using(account);
reset role;
update public.life_proposals set status = 'rejected',decided_at = clock_timestamp()
  where user_id = life_test.id('owner') and id = (select id from mcp_capture_cases where name = 'rejected');

create temp table mcp_capture_calls (like mcp_privacy_releases including defaults);
insert into mcp_capture_calls(name,tool,args)
  values ('search','life_search','{"query":"capturetail","kinds":["capture"]}');
insert into mcp_capture_calls(name,tool,args)
  select c.name,'life_get',jsonb_build_object('handle','capture:' || c.id,'part','body') from mcp_capture_cases c
  union all select 'summary','life_get',jsonb_build_object('handle','capture:' || c.id,'part','summary')
  from mcp_capture_cases c where c.name = 'text';
grant select,update on mcp_capture_calls to service_role;
set local role service_role;
update mcp_capture_calls set result = pg_temp.mcp(tool,args,request_key);
reset role;
select life_test.ok(jsonb_array_length(result#>'{value,items}') = 2 and not exists (
  select 1 from mcp_capture_cases c where c.name in ('text','url') and not (result#>'{value,items}' @>
    jsonb_build_array(jsonb_build_object('handle','capture:' || c.id,'snippet',left(c.content,200))))),
  'search finds only the two owner captures with matches beyond both the title and snippet')
  from mcp_capture_calls where name = 'search';
select life_test.ok(result#>>'{value,item,body}' = c.content and result#>>'{value,untrusted}' = 'true',
  'capture get returns the complete typed ' || c.kind || ' as untrusted content')
  from mcp_capture_calls r join mcp_capture_cases c using(name) where c.name in ('text','url');
select life_test.ok(result#>'{value,item}' ? 'handle' and not (result#>'{value,item}' ?| array['body','payload']),
  'capture ' || name || ' returns a preview without attachment bytes or opaque payload fields')
  from mcp_capture_calls where name in ('file','summary');
select life_test.ok(result->>'code' = 'refused', 'capture get refuses ' || name)
  from mcp_capture_calls where name in ('private','passwordless','rejected','other');

update public.life_grants g set revoked_at = clock_timestamp() from mcp_profile_fixture f
  where (g.user_id,g.id) = (f.owner,(f.chat->>'grant')::uuid);
insert into mcp_capture_calls(name,tool,args)
  select 'no scope ' || name,tool,args from mcp_capture_calls where name in ('search','text');
set local role service_role;
update mcp_capture_calls set result = pg_temp.mcp(tool,args,request_key) where result is null;
reset role;
select life_test.ok(result->>'code' = 'denied', 'capture read requires its own grant for ' || name)
  from mcp_capture_calls where name like 'no scope %';
select life_test.ok((select count(*) from mcp_capture_calls) = 11 and not exists (
  select 1 from mcp_capture_calls r where (
    select count(*) from public.life_grant_uses g join lemma_life.mcp_call_details d using(user_id,request_key)
    where (g.user_id,g.request_key,d.tool,d.outcome) = (f.owner,r.request_key,r.tool,coalesce(r.result->>'code','served'))
  ) <> 1),'each capture read has one transaction receipt') from mcp_profile_fixture f;
rollback to savepoint mcp_capture_reads;
release savepoint mcp_capture_reads;

savepoint mcp_text_body;
create temp table mcp_text_body_cases as
  select gen_random_uuid() as id,c.* from (values
    ('activity','note','Field observation',repeat('Field notes. ',36) || 'Activity tail',true),
    ('page','web','Imported catalogue',repeat('Catalogue notes. ',25) || 'Page tail',true),
    ('memory',null,'Long reference memory',repeat('m',7988) || ' Memory tail',true),
    ('page','web','Private catalogue',repeat('Catalogue notes. ',16) || 'Password: synthetic-page-tail',false),
    ('memory',null,'Private long memory',repeat('m',6200) || ' Password: synthetic-memory-tail',false)
  ) c(kind,activity_kind,title,body,visible);
grant select,update on mcp_text_body_cases to authenticated;
set local role authenticated;
select life_test.claim('owner');
update mcp_text_body_cases set id = (public.life_command(jsonb_build_object('operationId',gen_random_uuid(),
  'resource','life_activity_items','operation','save','patch',jsonb_build_object('dedupe_key',id::text,
    'kind',activity_kind,'title',title,'summary',body)))->>'id')::uuid where activity_kind is not null;
select life_test.ok(id is not null,'the owner stores ' || title) from mcp_text_body_cases where activity_kind is not null;
select life_test.ok(public.life_save_memory(c.title,c.body,f.memory,c.id) = c.id,'the owner stores ' || c.title)
  from mcp_text_body_cases c cross join mcp_profile_fixture f where c.kind = 'memory';
reset role;

create temp table mcp_text_body_reads as
  select c.title,c.body,c.visible,p.part,gen_random_uuid() as request_key,null::jsonb as result,
    jsonb_build_object('handle',c.kind || ':' || c.id,'part',p.part) as args
  from mcp_text_body_cases c cross join (values ('summary'),('body')) p(part) where c.visible or p.part = 'body';
grant select,update on mcp_text_body_reads to service_role;
set local role service_role;
update mcp_text_body_reads set result = pg_temp.mcp('life_get',args,request_key);
reset role;
select life_test.ok(result#>>'{value,item,snippet}' = left(body,200) and result#>>'{value,untrusted}' = 'true'
  and not (result#>'{value,item}' ? 'search_text') and case when part = 'body' then result#>>'{value,item,body}' = body
    else not (result#>'{value,item}' ? 'body') end,
  title || ' returns the bounded preview and the requested body projection') from mcp_text_body_reads where visible;
select life_test.ok(result = '{"code":"refused"}'::jsonb,'body lookup withholds credentials beyond the preview for ' || title)
  from mcp_text_body_reads where not visible;
select life_test.ok((select count(*) from public.life_grant_uses g join lemma_life.mcp_call_details d using (user_id,request_key)
  where (g.user_id,g.request_key,g.scope,g.grant_id,d.tool,d.outcome) = (f.owner,r.request_key,'life.items.read',
    (f.chat->>'grant')::uuid,'life_get',case when r.visible then 'served' else 'refused' end)) = 1,
  'exactly one grant receipt for ' || r.title || ' ' || r.part) from mcp_text_body_reads r cross join mcp_profile_fixture f;
rollback to savepoint mcp_text_body;
release savepoint mcp_text_body;

savepoint mcp_collection_precision;
create temp table mcp_precision_fixture as
  select owner,gen_random_uuid() as proposal,gen_random_uuid() as read_receipt from mcp_profile_fixture;
grant select on mcp_precision_fixture to authenticated,service_role;
insert into public.life_proposals(user_id,id,kind,title,payload)
  select owner,proposal,'collection','Measurement samples',
    '{"columns":[{"name":"Amount","key":"amount","type":"number"},{"name":"Label","key":"label","type":"text"},
      {"name":"Available","key":"available","type":"boolean"},{"name":"Optional","key":"optional","type":"text"}],
      "rows":[{"amount":12345678901.12345678901,"label":"Sample","available":false,"optional":null}]}'::jsonb
  from mcp_precision_fixture;
set local role authenticated;
select life_test.claim('owner');
select public.life_save_collection(proposal) as precision_collection from mcp_precision_fixture \gset
select life_test.ok((select c.columns @> '[{"name":"Amount","key":"amount","type":"number"}]'
  and r.data = '{"amount":12345678901.12345678901,"label":"Sample","available":false,"optional":null}'::jsonb
  and r.number_text = '{"amount":"12345678901.12345678901"}'::jsonb
  from public.life_collections c join public.life_collection_rows r on (r.user_id,r.collection_id) = (c.user_id,c.id)
  where c.id = :'precision_collection'::uuid and r.position = 1),
  'owner approval stores the exact typed number and its decimal text');
set local role service_role;
select pg_temp.mcp('life_get',jsonb_build_object('handle','collection:' || :'precision_collection','part','body'),read_receipt)
  as precision_reply from mcp_precision_fixture \gset
select life_test.ok(:'precision_reply'::jsonb#>'{value,item,rows,0,data}' =
  '{"amount":12345678901.12345678901,"label":"Sample","available":false,"optional":null}'::jsonb
  and :'precision_reply'::jsonb#>'{value,item,rows,0,number_text}' = '{"amount":"12345678901.12345678901"}'::jsonb,
  'the audited collection RPC supplies exact decimal text alongside the PostgreSQL number');
reset role;
select life_test.ok((select count(*) from public.life_grant_uses g join lemma_life.mcp_call_details d using(user_id,request_key)
  where (g.user_id,g.request_key,d.tool,d.outcome) = (f.owner,f.read_receipt,'life_get','served')) = 1,
  'the collection read records a single receipt') from mcp_precision_fixture f;
rollback to savepoint mcp_collection_precision;
release savepoint mcp_collection_precision;

savepoint mcp_admission;
create temp table mcp_admission_actors as
  select 'primary' as name,owner,chat from mcp_profile_fixture
  union all select 'second',owner,life_test.search_grant(owner) from mcp_profile_fixture;
grant select on mcp_admission_actors to service_role;
create function pg_temp.admit_call(connection text,call_id uuid,tool text,valid boolean,stop boolean)
returns jsonb language sql as $$
  select public.life_mcp_admit(owner,(chat->>'oauth')::uuid,(chat->>'session')::uuid,
    extract(epoch from now()+interval '1 minute')::bigint,call_id,tool,valid,stop,case when stop then 'stop' end)
  from mcp_admission_actors where name = connection
$$;
create temp table mcp_admission_calls as
  select gen_random_uuid() as request_key,c.*,null::jsonb as result from (values
    ('at limit','primary','life_search',true,false,'allowed'),
    ('over limit','primary','browser_act',true,false,'rate_limited'),
    ('independent client','second','life_search',true,false,'allowed'),
    ('invalid proposal','second','propose',false,false,'invalid_arguments'),
    ('stop','primary','access',true,true,'allowed'),
    ('next minute','primary','life_search',true,false,'allowed')
  ) c(name,connection,tool,valid,stop,expected);
grant select,update on mcp_admission_calls to service_role;
insert into lemma_life.mcp_rate_windows(user_id,client_id,window_start,calls)
  select owner,(chat->>'client')::uuid,date_trunc('minute',clock_timestamp(),'UTC') + interval '1 minute',119
  from mcp_admission_actors where name = 'primary';
select count(*) as proposals_before_admission from public.life_proposals \gset

set local role authenticated;
select life_test.denies($call$select public.life_mcp_admit(null,null,null,null,null,'life_get',true,false)$call$);
set local role service_role;
select life_test.denies($call$select calls from lemma_life.mcp_rate_windows$call$);
update mcp_admission_calls set result = pg_temp.admit_call(connection,request_key,tool,valid,stop) where name = 'at limit';
update mcp_admission_calls set result = pg_temp.admit_call(connection,request_key,tool,valid,stop) where name <> 'at limit'
  and name <> 'next minute';
reset role;
select life_test.ok(w.calls = case when a.name = 'primary' then 120 else 2 end,
  'capacity, invalid input and Stop are metered correctly for ' || a.name)
  from mcp_admission_actors a left join lemma_life.mcp_rate_windows w
    on (w.user_id,w.client_id) = (a.owner,(a.chat->>'client')::uuid);
update lemma_life.mcp_rate_windows w set window_start = date_trunc('minute',clock_timestamp(),'UTC') - interval '1 minute'
  from mcp_admission_actors a where a.name = 'primary' and (w.user_id,w.client_id) = (a.owner,(a.chat->>'client')::uuid);
set local role service_role;
update mcp_admission_calls set result = pg_temp.admit_call(connection,request_key,tool,valid,stop) where name = 'next minute';
select life_test.ok(result->>'outcome' = 'allowed'
  and pg_temp.mcp('access','{"op":"stop"}',request_key)#>>'{value,stopped}' = 'true',
  'Stop admitted at capacity reaches the serving transaction') from mcp_admission_calls where name = 'stop';
reset role;
select life_test.ok(result->>'outcome' = expected, 'the gateway admission outcome is correct for ' || name)
  from mcp_admission_calls;
select life_test.ok(w.calls = 1
  and (select count(*) from lemma_life.mcp_rate_windows where user_id = a.owner) = 2,
  'the next minute reuses the client row and starts a fresh allowance')
  from mcp_admission_actors a join lemma_life.mcp_rate_windows w
    on (w.user_id,w.client_id) = (a.owner,(a.chat->>'client')::uuid) where a.name = 'primary';
select life_test.ok((select count(*) from public.life_proposals) = :'proposals_before_admission'::bigint,
  'admission refuses the invalid proposal without creating an Inbox item');
select life_test.ok((select count(*) from public.life_grant_uses g join lemma_life.mcp_call_details d using(user_id,request_key)
  where (g.user_id,g.request_key,d.tool,d.outcome) = (f.owner,c.request_key,c.tool,
    case when c.name = 'stop' then 'served' else c.expected end)) =
    case when c.expected <> 'allowed' or c.name = 'stop' then 1 else 0 end,
  'admission and serving record exactly one receipt for ' || c.name)
  from mcp_admission_calls c cross join mcp_profile_fixture f;
rollback to savepoint mcp_admission;
release savepoint mcp_admission;

savepoint mcp_suspended_admission;
create temp table mcp_suspended_calls as
  select f.owner,f.chat,v.*,gen_random_uuid() as request_key
  from mcp_profile_fixture f cross join (values ('watch','life.watch',false),('stop','life.browser',false),
    ('status','life.lookup',true)) v(operation,scope,lookup_status);
grant select on mcp_suspended_calls to service_role;
set local role authenticated;
select life_test.claim('owner');
select life_test.ok(public.life_security_connection(owner,(chat->>'client')::uuid,'suspend'),'the owner suspends the connection')
  from mcp_profile_fixture;
select life_test.denies($call$select public.life_mcp_registered(null,null)$call$);
set local role service_role;
select life_test.ok(public.life_mcp_registered(owner,(chat->>'oauth')::uuid) = '{"registered":true}'::jsonb
  and public.life_mcp_registered(life_test.id('other'),(chat->>'oauth')::uuid) = '{"registered":false}'::jsonb,
  'registration remains owner-scoped while suspended') from mcp_profile_fixture;
select life_test.ok(public.life_mcp_admit(owner,(chat->>'oauth')::uuid,(chat->>'session')::uuid,
  extract(epoch from clock_timestamp()+interval '1 minute')::bigint,request_key,'access',true,operation = 'stop',operation,lookup_status)
  = '{"outcome":"denied"}'::jsonb,'suspended admission refuses ' || operation) from mcp_suspended_calls;
select life_test.ok(public.life_mcp_record_denial(owner,(chat->>'oauth')::uuid,request_key,'access',operation,lookup_status,'denied')
  = '{"recorded":true}'::jsonb,'terminal audit finds the existing receipt for ' || operation) from mcp_suspended_calls;
reset role;
select life_test.ok((select count(*) from public.life_grant_uses g join lemma_life.mcp_call_details d using (user_id,request_key)
  where (g.user_id,g.request_key,g.scope,g.decision,d.tool,d.operation,d.outcome)
    = (c.owner,c.request_key,c.scope,'denied','access',c.operation,'denied') and g.grant_id is null) = 1,
  'the suspended ' || operation || ' has exactly one receipt with the original operation and scope') from mcp_suspended_calls c;
rollback to savepoint mcp_suspended_admission;
release savepoint mcp_suspended_admission;

savepoint mcp_terminal_denial;
create temp table mcp_terminal_calls as
  select f.owner,f.chat,v.*,gen_random_uuid() as request_key
  from mcp_profile_fixture f cross join (values
    ('token expiry','life_search',null,'life.items.read',false,'denied'),
    ('session removal','life_search',null,'life.items.read',false,'denied'),
    ('served read','life_search',null,'life.items.read',false,'served'),
    ('admission expiry','access','status','life.lookup',true,'denied'),
    ('task session removal','lookup','task_get','life.lookup',false,'expired')
  ) v(scenario,tool,operation,scope,lookup_status,outcome);
grant select on mcp_terminal_calls to service_role;
set local role authenticated;
select life_test.denies($call$select public.life_mcp_record_denial(null,null,null,'life_search',null,false,'denied')$call$);
set local role service_role;
select life_test.denies($call$select public.life_mcp_record_denial(owner,(chat->>'oauth')::uuid,receipt,
  'life_search','task_get',false,'denied') from mcp_profile_fixture$call$,'22023');
select life_test.ok(public.life_mcp_admit(owner,(chat->>'oauth')::uuid,(chat->>'session')::uuid,
  extract(epoch from clock_timestamp()+interval '1 minute')::bigint,request_key,'life_search',true,false)->>'outcome' = 'allowed',
  'admission succeeds before ' || scenario) from mcp_terminal_calls where tool = 'life_search';
select life_test.ok(public.life_mcp_admit(owner,(chat->>'oauth')::uuid,(chat->>'session')::uuid,
  extract(epoch from clock_timestamp()-interval '1 minute')::bigint,request_key,tool,true,false,operation,lookup_status)->>'outcome' = 'denied',
  'admission refuses credentials that expired after Edge verification') from mcp_terminal_calls where scenario = 'admission expiry';
select life_test.ok(pg_temp.mcp('life_search','{"query":"ledger"}',request_key) ? 'value',
  'an admitted read returns its data under the active session') from mcp_terminal_calls where scenario = 'served read';
select life_test.ok(public.life_mcp_call(owner,(chat->>'oauth')::uuid,(chat->>'session')::uuid,
  extract(epoch from clock_timestamp()-interval '1 minute')::bigint,request_key,'life_search','{"query":"ledger"}')
  = '{"code":"denied"}'::jsonb,'JWT expiry after admission prevents data release')
  from mcp_terminal_calls where scenario = 'token expiry';
reset role;
delete from auth.sessions s using mcp_profile_fixture f where (s.user_id,s.id) = (f.owner,(f.chat->>'session')::uuid);
set local role service_role;
select life_test.ok(pg_temp.mcp('life_search','{"query":"ledger"}',request_key) = '{"code":"denied"}'::jsonb,
  'removal of the admitted Auth session prevents data release') from mcp_terminal_calls where scenario = 'session removal';
select life_test.ok(public.life_lookup_release(owner,(chat->>'oauth')::uuid,(chat->>'session')::uuid,
  extract(epoch from clock_timestamp()+interval '1 minute')::bigint,request_key,gen_random_uuid(),null,true,operation)
  = '{"code":"expired"}'::jsonb,'a task without a releasable result after session removal fails closed')
  from mcp_terminal_calls where scenario = 'task session removal';
select life_test.ok((select count(*) from public.life_grant_uses g join mcp_terminal_calls c using (request_key)) = 1,
  'the serving read has a receipt and the lost identities still need terminal receipts');
select life_test.ok(public.life_mcp_record_denial(owner,(chat->>'oauth')::uuid,request_key,tool,operation,lookup_status,
  case when outcome = 'served' then 'denied' else outcome end)->>'recorded' = 'true',
  'terminal receipt committed for ' || scenario) from mcp_terminal_calls;
select life_test.ok(public.life_mcp_record_denial(owner,(chat->>'oauth')::uuid,request_key,tool,operation,lookup_status,'denied')->>'recorded' = 'true',
  'a repeated receipt write preserves the first outcome for ' || scenario) from mcp_terminal_calls;
reset role;
select life_test.ok((select count(*) from public.life_grant_uses g join lemma_life.mcp_call_details d using (user_id,request_key)
  where (g.user_id,g.request_key,g.client_id,g.scope,d.tool,d.outcome) = (c.owner,c.request_key,(c.chat->>'client')::uuid,c.scope,c.tool,c.outcome)
    and d.operation is not distinct from c.operation
    and case when c.scenario = 'served read' then g.decision = 'served' and g.grant_id = (c.chat->>'grant')::uuid
      else g.decision = 'denied' and g.grant_id is null end) = 1,
  'exactly one scoped receipt with the original decision for ' || c.scenario) from mcp_terminal_calls c;
rollback to savepoint mcp_terminal_denial;
release savepoint mcp_terminal_denial;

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
select life_test.ok(not exists (select 1 from lemma_life.mcp_proposal_context where context->>'reason' = 'Test'),
  'audit failure also rolls back the proposal context');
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
reset role;

savepoint mcp_local_context;
create temp table mcp_local_context_cases as
  select f.owner,f.phone,f.chat,'watch' as mode,'paused' as state,'life.watch' as browser_scope,
    gen_random_uuid() as browser,gen_random_uuid() as request_key,(now() at time zone 'Pacific/Kiritimati')::date as local_day
  from mcp_profile_fixture f
  union all select f.owner,f.phone,life_test.search_grant(f.owner),'drive','active','life.browser',
    gen_random_uuid(),gen_random_uuid(),(now() at time zone 'Pacific/Kiritimati')::date from mcp_profile_fixture f;
grant select on mcp_local_context_cases to service_role;
insert into public.settings(user_id,time_zone) select owner,'Pacific/Kiritimati' from mcp_profile_fixture
  on conflict (user_id) do update set time_zone = excluded.time_zone;
with approved as (
  insert into public.life_access_requests(user_id,client_id,scope,requested_seconds,generation,created_at,deadline_at,decision,decided_at)
    select f.owner,(f.chat->>'client')::uuid,s.scope,600,0,now(),now()+interval '1 hour','approved',clock_timestamp()
    from mcp_local_context_cases f cross join lateral (select f.browser_scope as scope
      union all select 'life.context.read' where f.mode = 'drive') s
  returning id,user_id,client_id,scope
)
insert into public.life_grants(user_id,request_id,client_id,scope,generation,issued_at,expires_at)
  select user_id,id,client_id,scope,0,now(),now()+interval '10 minutes' from approved;
insert into public.life_browser_sessions(user_id,id,device_id,generation,mode,client_id,task,state,started_at,expires_at)
  select owner,browser,phone,0,mode,(chat->>'client')::uuid,'Context fixture',state,
    now() - case when mode = 'watch' then interval '2 minutes' else interval '1 minute' end,now()+interval '10 minutes'
  from mcp_local_context_cases;
insert into lemma_life.browser_attachment_versions(user_id,session_id,version)
  select owner,browser,1 from mcp_local_context_cases;
insert into lemma_life.browser_bindings(user_id,session_id,client_id,scope,grant_id,attachment_version)
  select f.owner,f.browser,g.client_id,g.scope,g.id,1 from mcp_local_context_cases f join public.life_grants g
    on (g.user_id,g.client_id,g.scope) = (f.owner,(f.chat->>'client')::uuid,f.browser_scope);
insert into public.life_activity_items(user_id,dedupe_key,kind,title,occurred_at,expires_at)
  select owner,v.key,'note',v.title,(local_day::timestamp at time zone 'Pacific/Kiritimati')+v.offset_at,now()+interval '2 days'
  from mcp_local_context_cases cross join (values ('local-day','After local midnight',interval '15 minutes'),
    ('previous-day','Before local midnight',interval '-15 minutes')) v(key,title,offset_at) where mode = 'watch';
insert into public.calendar_blocks(user_id,kind,title,starts_at,ends_at,status,time_zone)
  select owner,'busy',title,occurred_at,occurred_at+interval '5 minutes','planned','Pacific/Kiritimati'
  from mcp_local_context_cases f join public.life_activity_items a on a.user_id = f.owner
  where f.mode = 'watch' and a.dedupe_key in ('local-day','previous-day');

select life_test.ok(result#>'{value,sections,activity}' @> '[{"title":"After local midnight"}]'
  and not (result#>'{value,sections,activity}' @> '[{"title":"Before local midnight"}]'),
  'default context date resolves to the owner day across midnight away from UTC')
  from mcp_local_context_cases f join public.life_clients c on (c.user_id,c.id) = (f.owner,(f.chat->>'client')::uuid)
  cross join lateral (select lemma_life.mcp_life_context_value(c,(f.chat->>'session')::uuid,'{"sections":["activity"]}',
    (f.local_day::timestamp at time zone 'Pacific/Kiritimati')+interval '30 minutes') as result) x where f.mode = 'watch';
set local role service_role;
select life_test.ok(result#>>'{value,timeZone}' = 'Pacific/Kiritimati'
  and result#>'{value,browser}' = jsonb_build_object('session',f.browser,'kind',f.mode,'state',f.state)
  and result#>'{value,sections,calendar}' @> '[{"title":"After local midnight"}]'
  and not (result#>'{value,sections,calendar}' @> '[{"title":"Before local midnight"}]'),
  'context uses its local calendar day and the ' || f.mode || ' bound to that OAuth caller')
  from mcp_local_context_cases f cross join lateral (select public.life_mcp_call(f.owner,(f.chat->>'oauth')::uuid,
    (f.chat->>'session')::uuid,extract(epoch from clock_timestamp()+interval '1 minute')::bigint,f.request_key,'life_context',
    jsonb_build_object('date',f.local_day,'sections',jsonb_build_array('calendar'))) as result) x;
reset role;
select life_test.ok((select count(*) from public.life_grant_uses g join lemma_life.mcp_call_details d using (user_id,request_key)
  where (g.user_id,g.request_key,g.scope,d.tool,d.outcome) = (f.owner,f.request_key,'life.context.read','life_context','served')) = 1,
  'local context has one scoped receipt') from mcp_local_context_cases f;
update lemma_life.browser_attachment_versions v set version = 2 from mcp_local_context_cases f
  where f.mode = 'watch' and (v.user_id,v.session_id) = (f.owner,f.browser);
set local role service_role;
select life_test.ok(not (pg_temp.mcp('life_context','{}')->'value' ? 'browser'),
  'a stale attachment and another client’s live browser cannot appear in context');
reset role;
rollback to savepoint mcp_local_context;
release savepoint mcp_local_context;

savepoint mcp_midnight_fold;
insert into life_test.owners(name) values ('midnight-fold');
insert into auth.users select id from life_test.owners where name = 'midnight-fold';
insert into auth.sessions(id,user_id) select session_id,id from life_test.owners where name = 'midnight-fold';
create temp table mcp_fold_fixture as
  select owner,life_test.search_grant(owner) as chat,date '2020-11-01' as day
  from (select life_test.id('midnight-fold') as owner) f;
grant select on mcp_fold_fixture to authenticated,service_role;
insert into public.settings(user_id,time_zone) select owner,'America/Havana' from mcp_fold_fixture
  on conflict (user_id) do update set time_zone = excluded.time_zone;
with approved as (
  insert into public.life_access_requests(user_id,client_id,scope,requested_seconds,generation,created_at,deadline_at,decision,decided_at)
    select owner,(chat->>'client')::uuid,'life.context.read',600,0,now(),now()+interval '1 hour','approved',clock_timestamp()
    from mcp_fold_fixture returning id,user_id,client_id,scope
)
insert into public.life_grants(user_id,request_id,client_id,scope,generation,issued_at,expires_at)
  select user_id,id,client_id,scope,0,now(),now()+interval '10 minutes' from approved;

create temp table mcp_fold_points as
  select owner,v.name,v.local_day,(day::timestamp at time zone 'UTC') + v.utc_offset as at
  from mcp_fold_fixture cross join (values ('before',-1,interval '3 hours 30 minutes'),('first fold',0,interval '4 hours 30 minutes'),
    ('second fold',0,interval '5 hours 30 minutes'),('after',1,interval '29 hours 30 minutes')) v(name,local_day,utc_offset);
grant select on mcp_fold_points to authenticated;
select life_test.ok((p.at at time zone 'America/Havana') = f.day::timestamp + interval '30 minutes',
  'fixture represents midnight thirty in Havana in the ' || p.name)
  from mcp_fold_points p cross join mcp_fold_fixture f where p.local_day = 0;
insert into public.life_activity_items(user_id,dedupe_key,kind,title,occurred_at,expires_at)
  select owner,'fold-point-' || name,'note','Activity ' || name,at,at+interval '90 days' from mcp_fold_points;
set local role authenticated;
select life_test.claim('midnight-fold');
select life_test.ok(public.life_command(jsonb_build_object('operationId',gen_random_uuid(),
  'resource','life_mail_messages','operation','save','patch',jsonb_build_object('message_key','fold-mail-' || name,
    'dedupe_key','fold-mail-' || name,'subject','Mail ' || name,'snippet','Ordinary notice',
    'received_at',statement_timestamp(),'expires_at',statement_timestamp()+interval '1 day')))->>'status' = 'applied',
  'mail writer stores ' || name) from mcp_fold_points;
reset role;
-- Validate the live writer first, then age its fixtures to the observed fold.
update public.life_mail_messages m set received_at = p.at, expires_at = p.at+interval '90 days'
  from mcp_fold_points p where (m.user_id,m.dedupe_key) = (p.owner,'fold-mail-' || p.name);
update public.life_activity_items a set occurred_at = p.at, details_observed_at = p.at, expires_at = p.at+interval '90 days'
  from mcp_fold_points p where (a.user_id,a.dedupe_key) = (p.owner,'fold-mail-' || p.name);
create temp table mcp_fold_calendar as
  select f.owner,v.*,f.day::timestamp at time zone 'UTC' as utc_midnight
  from mcp_fold_fixture f cross join (values
    ('Ends at first midnight',interval '3 hours 30 minutes',interval '4 hours',array[-1]),
    ('Crosses first midnight',interval '3 hours 45 minutes',interval '4 hours 15 minutes',array[-1,0]),
    ('First fold calendar',interval '4 hours 15 minutes',interval '4 hours 45 minutes',array[0]),
    ('Ends at second midnight',interval '4 hours 45 minutes',interval '5 hours',array[0]),
    ('Second fold calendar',interval '5 hours 15 minutes',interval '5 hours 45 minutes',array[0]),
    ('Ends at next day',interval '28 hours 30 minutes',interval '29 hours',array[0]),
    ('Following day calendar',interval '29 hours',interval '29 hours 30 minutes',array[1])
  ) v(title,from_utc,until_utc,days);
insert into public.calendar_blocks(user_id,kind,title,starts_at,ends_at,status,time_zone)
  select owner,'busy',title,utc_midnight+from_utc,utc_midnight+until_utc,'planned','America/Havana' from mcp_fold_calendar;

create temp table mcp_fold_reads as
  select f.*,v.local_day,gen_random_uuid() as request_key,null::jsonb as result
  from mcp_fold_fixture f cross join (values (-1),(0),(1)) v(local_day);
grant select,update on mcp_fold_reads to service_role;
-- Read at the historical reference time while exercising the real serving
-- transaction, including its current OAuth checks and receipt write.
alter function lemma_life.mcp_life_context_value(public.life_clients,uuid,jsonb,timestamptz)
  rename to test_mcp_life_context_value;
create function lemma_life.mcp_life_context_value(p_actor public.life_clients,p_auth_session uuid,p_args jsonb,p_at timestamptz)
returns jsonb language sql set search_path = '' as $$
  select lemma_life.test_mcp_life_context_value(p_actor,p_auth_session,p_args,timestamptz '2020-11-03 00:00:00+00')
$$;
set local role service_role;
update mcp_fold_reads set result = public.life_mcp_call(owner,(chat->>'oauth')::uuid,(chat->>'session')::uuid,
  extract(epoch from clock_timestamp()+interval '1 minute')::bigint,request_key,'life_context',
  jsonb_build_object('date',day+local_day,'sections','["activity","mail","calendar"]'::jsonb));
reset role;
select life_test.ok(r.result#>>'{value,timeZone}' = 'America/Havana' and not exists (
  select 1 from mcp_fold_points p where
    (r.result#>'{value,sections,activity}' @> jsonb_build_array(jsonb_build_object('title','Activity ' || p.name)))
      is distinct from (r.local_day = p.local_day)
    or (r.result#>'{value,sections,mail}' @> jsonb_build_array(jsonb_build_object('title','Mail ' || p.name)))
      is distinct from (r.local_day = p.local_day)
  ) and not exists (select 1 from mcp_fold_calendar c where
    (r.result#>'{value,sections,calendar}' @> jsonb_build_array(jsonb_build_object('title',c.title)))
      is distinct from (r.local_day = any(c.days))),
  'Havana context keeps both midnight folds and the exclusive calendar end for local day ' || (r.day+r.local_day))
  from mcp_fold_reads r;
select life_test.ok((select count(*) from public.life_grant_uses g join lemma_life.mcp_call_details d using (user_id,request_key)
  where (g.user_id,g.request_key,g.scope,g.decision,d.tool,d.outcome)
    = (r.owner,r.request_key,'life.context.read','served','life_context','served')) = 1,
  'each Havana context read has exactly one serving receipt') from mcp_fold_reads r;
rollback to savepoint mcp_midnight_fold;
release savepoint mcp_midnight_fold;

savepoint mcp_phone_activity;
select lemma_life.record_mcp_phone_activity(k.user_id,k.id,clock_timestamp() - interval '2 minutes')
  from public.life_device_keys k join mcp_profile_fixture f on (k.user_id,k.app_device_id) = (f.owner,f.phone) where k.purpose = 'device';
select lemma_life.record_mcp_phone_activity(k.user_id,k.id,clock_timestamp())
  from public.life_device_keys k join mcp_profile_fixture f on (k.user_id,k.app_device_id) = (life_test.id('other'),f.other_phone)
  where k.purpose = 'device';
set local role service_role;
select life_test.denies($call$select lemma_life.record_mcp_phone_activity(null,null,now())$call$);
select life_test.ok(pg_temp.mcp('life_context','{}')#>>'{value,phone,reachable}' = 'false',
  'stale native activity and another owner’s active key cannot make the phone reachable');
reset role;
select lemma_life.record_mcp_phone_activity(k.user_id,k.id,clock_timestamp())
  from public.life_device_keys k join mcp_profile_fixture f on (k.user_id,k.app_device_id) = (f.owner,f.phone) where k.purpose = 'device';
select lemma_life.record_mcp_phone_activity(k.user_id,k.id,clock_timestamp() - interval '2 minutes')
  from public.life_device_keys k join mcp_profile_fixture f on (k.user_id,k.app_device_id) = (f.owner,f.phone) where k.purpose = 'device';
set local role service_role;
select life_test.ok(pg_temp.mcp('life_context','{}')#>>'{value,phone,reachable}' = 'true'
  and pg_temp.mcp('access','{"op":"status"}')#>>'{value,phone,reachable}' = 'true',
  'current native activity makes a stale-heartbeat phone reachable and an older result cannot overwrite it');
reset role;
update public.life_device_keys k set revoked_at = clock_timestamp() from mcp_profile_fixture f
  where (k.user_id,k.app_device_id) = (f.owner,f.phone);
set local role service_role;
select life_test.ok(pg_temp.mcp('life_context','{}')#>>'{value,phone,reachable}' = 'false',
  'recent native activity on a revoked key never establishes reachability');
reset role;
rollback to savepoint mcp_phone_activity;
release savepoint mcp_phone_activity;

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
