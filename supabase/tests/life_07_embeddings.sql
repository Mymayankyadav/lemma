begin;
-- Capture the real trigger's HTTP call using a local pg_net-shaped sink.
create schema net;
create schema vault;
create table vault.decrypted_secrets(name text, decrypted_secret text);
create temp table sent_webhooks(url text,body jsonb,headers jsonb);
create function net.http_post(url text, body jsonb default '{}'::jsonb, params jsonb default '{}'::jsonb,
  headers jsonb default '{}'::jsonb, timeout_milliseconds int default 2000)
returns bigint language sql as $$
  insert into pg_temp.sent_webhooks values (url,body,headers);
  select 1::bigint;
$$;

create temp table memory_vectors(owner_id uuid, id uuid default gen_random_uuid(), tag text, revision text, model_vector real[]);
grant all on memory_vectors to authenticated,service_role;
insert into public.memory_categories(user_id,label,chat_readable) values
  (life_test.id('owner'),'Maths',true),(life_test.id('owner'),'Hidden',false),(life_test.id('other'),'Maths',true);
create temp table vector_grant(data jsonb);
grant select on vector_grant to service_role;
insert into vector_grant values (life_test.search_grant(life_test.id('owner')));

insert into memory_vectors(owner_id,tag,model_vector) values
  (life_test.id('owner'),'both',array[1,0]::real[] || array_fill(0::real,array[382])),
  (life_test.id('owner'),'text',array[0,1]::real[] || array_fill(0::real,array[382])),
  (life_test.id('owner'),'semantic',array[0.8,0.6]::real[] || array_fill(0::real,array[382])),
  (life_test.id('owner'),'hidden',array[1,0]::real[] || array_fill(0::real,array[382])),
  (life_test.id('other'),'other',array[1,0]::real[] || array_fill(0::real,array[382]));
insert into public.memories(user_id,id,category_id,title,body)
  select v.owner_id,v.id,c.id,
    case v.tag when 'both' then 'Limit definition' when 'text' then 'Limit'
      when 'semantic' then 'Epsilon argument' else 'Limit private' end,
    'A learning note'
  from memory_vectors v join public.memory_categories c on c.user_id = v.owner_id
    and c.label = case when v.tag = 'hidden' then 'Hidden' else 'Maths' end;
update memory_vectors v set revision = q.revision
  from lemma_life.memory_embedding_queue q where (v.owner_id,v.id) = (q.user_id,q.memory_id);
select life_test.ok((select count(*) from sent_webhooks) = 0
  and (select count(*) from lemma_life.memory_embedding_queue) = 5,'missing secret leaves durable tasks');
insert into vault.decrypted_secrets values ('life_embed_webhook_secret',repeat('s',40));
select lemma_life.send_embedding_webhooks(25);
select life_test.ok((select count(*) from sent_webhooks) = 5 and
  not exists (select 1 from sent_webhooks where url not like '%/functions/v1/embed'
    or body->>'table' <> 'memories' or body->>'schema' <> 'public'
    or (body->'record') - array['id','user_id','revision'] <> '{}'::jsonb
    or headers->>'X-Lemma-Embed-Secret' <> repeat('s',40)),
  'webhook only carries the owner, memory reference and content revision');
select lemma_life.send_embedding_webhooks(25);
select life_test.ok((select count(*) from sent_webhooks) = 5,'worker retries wait for the next attempt');
set local role authenticated;
select life_test.claim('owner');
select life_test.denies('select embedding from public.memories');
select life_test.denies('select public.life_embedding_source(owner_id,id,revision) from memory_vectors');

set local role service_role;
select life_test.ok(public.life_embedding_source(owner_id,id,revision) like 'Limit definition%',
  'service loads the queued revision') from memory_vectors where tag = 'both';
select life_test.ok(public.life_embedding_source(life_test.id('other'),id,revision) is null,
  'service lookup requires the exact owner and memory pair') from memory_vectors where tag = 'both';
select life_test.ok(public.life_store_embedding(owner_id,id,revision,model_vector),'store the current vector')
  from memory_vectors;
select life_test.ok(not public.life_store_embedding(owner_id,id,revision,model_vector),'already processed revision is skipped')
  from memory_vectors;
select life_test.ok((
  select array_agg(r.value->>'title' order by r.position)
  from vector_grant g, jsonb_array_elements(public.life_search(life_test.id('owner'),(g.data->>'client')::uuid,
    (g.data->>'grant')::uuid,(g.data->>'oauth')::uuid,(g.data->>'session')::uuid,gen_random_uuid(),
    'limit',null,20,array[1,0]::real[] || array_fill(0::real,array[382]),array['memory'])->'matches')
      with ordinality r(value,position)
  ) = array['Limit definition','Limit','Epsilon argument'],
  'joint lexical and semantic match ranks first, private and foreign matches are filtered');
select life_test.ok((
  select array_agg(r.value->>'title' order by r.position)
  from vector_grant g, jsonb_array_elements(public.life_search(life_test.id('owner'),(g.data->>'client')::uuid,
    (g.data->>'grant')::uuid,(g.data->>'oauth')::uuid,(g.data->>'session')::uuid,gen_random_uuid(),
    'limit')->'matches') with ordinality r(value,position)
  ) @> array['Limit definition','Limit'] and not (
    select exists (select 1 from jsonb_array_elements(public.life_search(life_test.id('owner'),(g.data->>'client')::uuid,
      (g.data->>'grant')::uuid,(g.data->>'oauth')::uuid,(g.data->>'session')::uuid,gen_random_uuid(),'limit')->'matches')
      x where x->>'title' = 'Epsilon argument') from vector_grant g),
  'search without a query vector is lexical');

reset role;
update public.memories m set body = 'A new revision' from memory_vectors v
  where v.tag = 'both' and (m.user_id,m.id) = (v.owner_id,v.id);
select life_test.ok((select embedding is null from public.memories m join memory_vectors v
  on (m.user_id,m.id) = (v.owner_id,v.id) where v.tag = 'both'),'an edit clears the old embedding');
select life_test.ok((select count(*) from sent_webhooks) = 6,'a content edit queues a fresh reference');
set local role service_role;
select life_test.ok(not public.life_store_embedding(owner_id,id,revision,model_vector),'stale worker cannot overwrite changed content')
  from memory_vectors where tag = 'both';
reset role;
select life_test.ok(exists(select 1 from pg_indexes where schemaname = 'public' and indexname = 'memories_vector_search'
  and indexdef like '%USING hnsw%'),'cosine index is installed');
rollback;

-- A repeat that starts before the first save commits must leave that vector intact.
create extension if not exists dblink;
insert into public.memories(user_id,title,body)
  values (life_test.id('owner'),'Concurrent delivery','One queued revision');
create temp table replay_target as
  select m.user_id,m.id,q.revision from public.memories m
    join lemma_life.memory_embedding_queue q on (q.user_id,q.memory_id) = (m.user_id,m.id)
  where m.title = 'Concurrent delivery';
select dblink_connect('embedding_replay','dbname=' || current_database() || ' application_name=lemma_embedding_replay');
select dblink_exec('embedding_replay','set role service_role');
begin;
select life_test.ok(public.life_store_embedding(user_id,id,revision,array[1,0]::real[] || array_fill(0::real,array[382])),
  'first delivery stores a vector') from replay_target;
select life_test.ok(dblink_send_query('embedding_replay',format(
  'select public.life_store_embedding(%L,%L,%L,array[0,1]::real[] || array_fill(0::real,array[382]))',
  user_id,id,revision)) = 1,'repeat delivery starts before the first commit') from replay_target;
do $$
begin
  for attempt in 1..100 loop
    perform pg_stat_clear_snapshot();
    if exists (select 1 from pg_stat_activity where application_name = 'lemma_embedding_replay' and wait_event_type = 'Lock') then
      return;
    end if;
    perform pg_sleep(0.02);
  end loop;
  raise exception 'repeat delivery did not wait on the memory row lock';
end
$$;
commit;
select life_test.ok(not stored,'overlapping repeat delivery is skipped')
  from dblink_get_result('embedding_replay') as replay(stored boolean);
select dblink_disconnect('embedding_replay');
select life_test.ok((select m.embedding::real[] from public.memories m join replay_target r using (user_id,id))
  = array[1,0]::real[] || array_fill(0::real,array[382]),'first vector survives overlapping delivery');
\echo OS-L23 embedding webhook, versioning, vector ranking and privacy passed
