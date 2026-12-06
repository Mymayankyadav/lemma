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

set local role authenticated;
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
rollback;
\echo OS-L14 complete audit pagination passed
