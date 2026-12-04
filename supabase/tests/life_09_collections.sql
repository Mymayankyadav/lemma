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
select life_test.denies('select public.life_save_collection(invalid_id) from collection_case','23514');
select life_test.ok((select count(*) from public.life_collections) = 1 and
  (select status from public.inbox_items_v i join collection_case t on t.invalid_id = i.id) = 'pending',
  'invalid collection rolls back');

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
