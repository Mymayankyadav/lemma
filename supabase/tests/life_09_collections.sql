begin;
create temp table collection_case(proposal_id uuid default gen_random_uuid(), invalid_id uuid default gen_random_uuid(),
  search_grant jsonb, category_id uuid, hidden_id uuid);
grant all on collection_case to authenticated,service_role;
insert into collection_case(search_grant) values (life_test.search_grant(life_test.id('owner')));
insert into public.life_proposals(user_id,id,kind,title,payload)
  select life_test.id('owner'),proposal_id,'collection','Links',
    '{"rows":[{"title":"Limits","url":"https://example.test/limits","note":"Review"},{"title":"Proofs","note":"Next"}]}'
  from collection_case;
insert into public.life_proposals(user_id,id,kind,title,payload)
  select life_test.id('owner'),invalid_id,'collection','Invalid collection','{"rows":[{"title":"Bad","url":"javascript:alert(1)"}]}'
  from collection_case;
set local role authenticated;
select life_test.claim('other');
select life_test.denies('select public.life_save_collection(proposal_id) from collection_case','22023');
select life_test.claim('owner');
select life_test.ok(exists (select 1 from public.inbox_items_v where domain = 'life' and kind = 'collection' and status = 'pending'),
  'collection proposal is visible in the Inbox');
select life_test.ok(public.life_save_collection(proposal_id) is not null,'owner saves a collection') from collection_case;
select life_test.ok(public.life_save_collection(proposal_id) = (select id from public.life_collections),
  'saving the same proposal returns its collection') from collection_case;
select life_test.ok((select string_agg(title,',' order by position) from public.life_collection_rows) = 'Limits,Proofs'
  and (select status from public.inbox_items_v i join collection_case t on t.proposal_id = i.id) = 'approved',
  'ordered rows and proposal decision commit together');
select life_test.ok((select columns from public.life_collections) = '[{"name":"Title","key":"title","type":"text"},
  {"name":"URL","key":"url","type":"url"},{"name":"Note","key":"note","type":"text"}]'
  and (select data from public.life_collection_rows where position = 1) =
    '{"title":"Limits","url":"https://example.test/limits","note":"Review"}',
  'legacy proposals retain their Title, URL and Note column data');
select life_test.denies('select public.life_save_collection(invalid_id) from collection_case','23514');
select life_test.ok((select count(*) from public.life_collections) = 1 and
  (select status from public.inbox_items_v i join collection_case t on t.invalid_id = i.id) = 'pending',
  'invalid collection rolls back');

savepoint typed_collections;
reset role;
create temp table typed_collection_case(proposal_id uuid default gen_random_uuid(), payload jsonb not null);
create temp table invalid_typed_collection_case(proposal_id uuid default gen_random_uuid(), payload jsonb not null, sqlstate text not null);
grant select on typed_collection_case,invalid_typed_collection_case to authenticated;
insert into typed_collection_case(payload) values ('{
  "columns":[{"name":"Width (cm)","key":"width_cm","type":"number"},
    {"name":"author","type":"string"},{"name":"Available","key":"available","type":"boolean"},
    {"name":"Source","key":"source","type":"url"}, {"name":"reference","type":"number"}],
  "rows":[{"title":"Desk","width_cm":12.5,"author":"Proof notes","available":false,
      "source":"https://example.test/desk","reference":9007199254740993},
    {"width_cm":-2,"author":null,"available":true}]
}');
insert into public.life_proposals(user_id,id,kind,title,payload)
  select life_test.id('owner'),proposal_id,'collection','Dimensions',payload from typed_collection_case;
insert into invalid_typed_collection_case(payload,sqlstate) values
  ('{"columns":[{"name":"width_cm","type":"number"}],"rows":[{"width_cm":"12.5"}]}','22023'),
  ('{"columns":[{"name":"Author","key":"author","type":"text"},{"name":"author","type":"text"}],"rows":[{"author":"Notes"}]}','22023'),
  ('{"columns":[{"name":"link","type":"url"}],"rows":[{"link":"javascript:alert(1)"}]}','22023'),
  ('{"columns":[{"name":"width_cm","type":"number"}],"rows":[{"width_cm":1e5000}]}','23514'),
  (jsonb_build_object('columns','[{"name":"description","type":"text"}]'::jsonb,
    'rows',jsonb_build_array(jsonb_build_object('description',repeat('x',4096)))),'23514');
insert into public.life_proposals(user_id,id,kind,title,payload)
  select life_test.id('owner'),proposal_id,'collection','Invalid typed collection',payload from invalid_typed_collection_case;
set local role authenticated;
select life_test.claim('owner');
select life_test.ok(public.life_save_collection(proposal_id) is not null,'owner saves a typed collection') from typed_collection_case;
select life_test.ok(exists (
  select 1 from public.life_collections c join typed_collection_case t on c.proposal_id = t.proposal_id
  where c.columns = t.payload->'columns'
    and exists (select 1 from public.life_collection_rows r where r.collection_id = c.id and r.position = 1 and r.title = 'Desk'
      and r.data = '{"width_cm":12.5,"author":"Proof notes","available":false,"source":"https://example.test/desk","reference":9007199254740993}'
      and r.number_text = '{"width_cm":"12.5","reference":"9007199254740993"}')
    and exists (select 1 from public.life_collection_rows r where r.collection_id = c.id and r.position = 2
      and r.title is null and r.data = '{"width_cm":-2,"author":null,"available":true}' and r.number_text = '{"width_cm":"-2"}')
), 'approval preserves declared column order, numbers, text, booleans and nulls');
select life_test.ok(public.life_save_collection(t.proposal_id) = c.id
  and (select count(*) from public.life_collection_rows where collection_id = c.id) = 2,
  'typed collection approval is idempotent')
  from public.life_collections c join typed_collection_case t on c.proposal_id = t.proposal_id;
select life_test.denies(format('select public.life_save_collection(%L)',proposal_id),sqlstate)
  from invalid_typed_collection_case;
select life_test.ok(not exists(select 1 from public.life_collections c
    join invalid_typed_collection_case t on t.proposal_id = c.proposal_id)
  and (select count(*) from public.life_proposals p
    join invalid_typed_collection_case t on t.proposal_id = p.id where p.status = 'pending' and p.decided_at is null) = 5,
  'bad cell types, duplicate keys, unsafe URLs, and oversized row data leave proposals pending');
rollback to savepoint typed_collections;
release savepoint typed_collections;

savepoint collection_row_limit;
reset role;
create temp table collection_row_limits(proposal_id uuid default gen_random_uuid(), row_count integer);
grant select on collection_row_limits to authenticated;
insert into collection_row_limits(row_count) values (500),(501);
insert into public.life_proposals(user_id,id,kind,title,payload)
  select life_test.id('owner'),proposal_id,'collection','Collected readings',jsonb_build_object(
    'columns','[{"name":"Page","key":"page","type":"number"}]'::jsonb,
    'rows',(select jsonb_agg(jsonb_build_object('page',page) order by page)
      from generate_series(1,row_count) as page))
  from collection_row_limits;
set local role authenticated;
select life_test.claim('owner');
select life_test.ok(public.life_save_collection(proposal_id) is not null,'owner saves a 500-row draft')
  from collection_row_limits where row_count = 500;
select life_test.ok((select count(*) = 500 and max(r.position) = 500
    and bool_and(r.data = jsonb_build_object('page',r.position))
  from public.life_collection_rows r join public.life_collections c on c.id = r.collection_id
  join collection_row_limits l on l.proposal_id = c.proposal_id where l.row_count = 500),
  'approval preserves all 500 typed rows in order');
select life_test.denies(format('select public.life_save_collection(%L)',proposal_id),'22023')
  from collection_row_limits where row_count = 501;
rollback to savepoint collection_row_limit;
release savepoint collection_row_limit;

update collection_case set category_id = public.life_create_memory_category('Study'),
  hidden_id = public.life_create_memory_category('Personal');
select public.life_save_memory('Limits','A memory about a limit',category_id) from collection_case;
select public.life_save_memory('Private Limits','A hidden memory',hidden_id) from collection_case;

set local role service_role;
select life_test.ok(jsonb_array_length(public.life_search(life_test.id('owner'),(search_grant->>'client')::uuid,
  (search_grant->>'grant')::uuid,(search_grant->>'oauth')::uuid,(search_grant->>'session')::uuid,
  gen_random_uuid(),'limits',category_id)->'matches') = 0,'new categories start private') from collection_case;
set local role authenticated;
select life_test.claim('owner');
select life_test.ok(public.life_set_category_chat_access(category_id,true),'owner enables chat access') from collection_case;
select life_test.denies('select public.life_search(null,null,null,null,null,null,''limits'')');
set local role service_role;
select life_test.ok(jsonb_array_length(public.life_search(life_test.id('owner'),(search_grant->>'client')::uuid,
  (search_grant->>'grant')::uuid,(search_grant->>'oauth')::uuid,(search_grant->>'session')::uuid,
  gen_random_uuid(),'limits',null)->'matches') = 1,'search returns only the shared category') from collection_case;
select life_test.ok(jsonb_array_length(public.life_search(life_test.id('owner'),(search_grant->>'client')::uuid,
  (search_grant->>'grant')::uuid,(search_grant->>'oauth')::uuid,(search_grant->>'session')::uuid,
  gen_random_uuid(),'limits',hidden_id)->'matches') = 0,'category filter cannot expose a private category') from collection_case;
select life_test.ok(public.life_search(life_test.id('owner'),(search_grant->>'client')::uuid,(search_grant->>'grant')::uuid,
  gen_random_uuid(),(search_grant->>'session')::uuid,gen_random_uuid(),'limits',category_id) is null,
  'search refuses a mismatched OAuth client') from collection_case;
set local role authenticated;
select life_test.claim('owner');
select life_test.ok(public.life_set_category_chat_access(category_id,false),'owner turns chat access off') from collection_case;
select life_test.ok((select count(*) from public.memories) = 2,'chat access toggle preserves owner visibility');
set local role service_role;
select life_test.ok(jsonb_array_length(public.life_search(life_test.id('owner'),(search_grant->>'client')::uuid,
  (search_grant->>'grant')::uuid,(search_grant->>'oauth')::uuid,(search_grant->>'session')::uuid,
  gen_random_uuid(),'limits',category_id)->'matches') = 0,'category filter respects access turned off') from collection_case;
select life_test.ok((select count(*) from public.life_grant_uses where decision = 'served') = 4
  and (select count(*) from public.life_grant_uses where decision = 'denied') = 1,'search decisions are audited');
set local role authenticated;
select life_test.claim('other');
select life_test.ok((select count(*) from public.life_collections) = 0 and (select count(*) from public.life_collection_rows) = 0
  and (select count(*) from public.memory_categories) = 0,'other owner cannot see collections and categories');
select life_test.ok(not public.life_set_category_chat_access(category_id,true),'other owner cannot change chat access') from collection_case;
rollback;
\echo OS-L20 collection approval, RLS, category search filter and audit passed
