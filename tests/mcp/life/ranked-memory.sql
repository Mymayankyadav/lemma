-- Replay the MCP transaction against the real OS-L23 pgvector ranker.
begin;
create temp table ranked_memory_fixture as
  select life_test.id('owner') as owner,life_test.search_grant(life_test.id('owner')) as chat,
    gen_random_uuid() as category,gen_random_uuid() as item,gen_random_uuid() as receipt,
    array[1::real] || array_fill(0::real,array[383]) as embedding;
grant select on ranked_memory_fixture to service_role;
insert into public.memory_categories(user_id,id,label,chat_readable)
  select owner,category,'Shared ranking',true from ranked_memory_fixture;
insert into public.memories(user_id,id,title,body,category_id,embedding)
  select owner,item,'Instrument notes','A tuning arrangement',category,embedding::extensions.vector(384)
    from ranked_memory_fixture;

set local role service_role;
select life_test.ok((public.life_mcp_call(owner,(chat->>'oauth')::uuid,(chat->>'session')::uuid,
  extract(epoch from now()+interval '2 minutes')::bigint,gen_random_uuid(),'life_search',
  '{"query":"chromatic phase","kinds":["memory"],"category":"Shared ranking"}')#>'{value,items}') = '[]'::jsonb,
  'text fallback omits an unrelated memory') from ranked_memory_fixture;
select life_test.ok(public.life_mcp_call(owner,(chat->>'oauth')::uuid,(chat->>'session')::uuid,
  extract(epoch from now()+interval '2 minutes')::bigint,receipt,'life_search',
  '{"query":"chromatic phase","kinds":["memory"],"category":"Shared ranking"}',embedding)
  #>>'{value,items,0,handle}' = 'memory:' || item,
  'a vector-only match is released through the scoped MCP profile') from ranked_memory_fixture;
select life_test.ok((select count(*) from public.life_grant_uses g
  where (g.user_id,g.request_key,g.decision) = (f.owner,f.receipt,'served')) = 1,
  'the ranked result has one committed-path grant receipt') from ranked_memory_fixture f;

create function pg_temp.ranked_page(p_cursor text,p_vector boolean)
returns jsonb language sql as $$
  select public.life_mcp_call(owner,(chat->>'oauth')::uuid,(chat->>'session')::uuid,
    extract(epoch from now()+interval '2 minutes')::bigint,gen_random_uuid(),'life_search',
    jsonb_strip_nulls(jsonb_build_object('query','chromatic phase','kinds',jsonb_build_array('memory'),
      'category','Shared ranking','limit',1,'cursor',p_cursor)),case when p_vector then embedding end)
  from ranked_memory_fixture
$$;
reset role;
insert into public.memories(user_id,title,body,category_id,embedding)
  select owner,'Workshop notes','Another tuning arrangement',category,embedding::extensions.vector(384)
    from ranked_memory_fixture;
set local role service_role;
select pg_temp.ranked_page(null,true)#>>'{value,nextCursor}' as vector_cursor \gset
select life_test.ok(split_part(:'vector_cursor','|',3) = 'vector'
  and pg_temp.ranked_page(:'vector_cursor',false) @> '{"code":"refused","details":{"reason":"memory_rank_unavailable"}}'
  and jsonb_array_length(pg_temp.ranked_page(:'vector_cursor',true)#>'{value,items}') = 1,
  'an unavailable vector page requests a retry and the original cursor still resumes');

reset role;
insert into public.memories(user_id,title,body,category_id)
  select owner,'First text match','Chromatic phase',category from ranked_memory_fixture union all
  select owner,'Second text match','Chromatic phase',category from ranked_memory_fixture;
set local role service_role;
select pg_temp.ranked_page(null,false)#>>'{value,nextCursor}' as text_cursor \gset
select life_test.ok(split_part(:'text_cursor','|',3) = 'text'
  and result#>>'{value,items,0,title}' in ('First text match','Second text match') and not (result->'value') ? 'nextCursor',
  'a text cursor keeps its ranking when inference returns') from (select pg_temp.ranked_page(:'text_cursor',true) result) next_page;
rollback;
\echo OS-L16 Life MCP blended memory ranking and audit passed
