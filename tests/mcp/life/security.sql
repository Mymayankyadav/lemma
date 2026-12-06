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
