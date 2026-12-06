create schema if not exists extensions;

create table lemma_life.memory_embedding_queue (
  user_id uuid not null,
  memory_id uuid not null,
  revision text not null check (revision ~ '^[a-f0-9]{64}$'),
  attempts integer not null default 0 check (attempts >= 0),
  next_attempt_at timestamptz not null default clock_timestamp(),
  primary key (user_id,memory_id),
  foreign key (user_id,memory_id) references public.memories(user_id,id) on delete cascade
);
create index memory_embedding_queue_due on lemma_life.memory_embedding_queue(next_attempt_at);
alter table lemma_life.memory_embedding_queue enable row level security;

create function lemma_life.memory_revision(p_title text,p_body text)
returns text language sql immutable strict set search_path = '' as $$
  select pg_catalog.encode(pg_catalog.sha256(pg_catalog.convert_to(
    pg_catalog.jsonb_build_array(p_title,p_body)::text,'UTF8')),'hex')
$$;
revoke all on function lemma_life.memory_revision(text,text) from public, anon, authenticated, service_role;

create function lemma_life.send_embedding_webhooks(p_limit integer)
returns void language plpgsql set search_path = '' as $$
declare
  worker_secret text;
  job lemma_life.memory_embedding_queue;
begin
  if pg_catalog.to_regprocedure('net.http_post(text,jsonb,jsonb,jsonb,integer)') is null
     or pg_catalog.to_regclass('vault.decrypted_secrets') is null then return; end if;
  select decrypted_secret into worker_secret from vault.decrypted_secrets
    where name = 'life_embed_webhook_secret';
  if pg_catalog.char_length(coalesce(worker_secret,'')) < 32 then return; end if;

  for job in select * from lemma_life.memory_embedding_queue
    where next_attempt_at <= pg_catalog.clock_timestamp()
    order by next_attempt_at,user_id,memory_id limit p_limit for update skip locked
  loop
    -- pg_net releases the HTTP request after commit. Only a row reference and
    -- its revision travel through the webhook queue.
    perform net.http_post(
      url := 'https://yemqnhnztlbyxmjxidis.supabase.co/functions/v1/embed',
      headers := pg_catalog.jsonb_build_object('Content-Type','application/json','X-Lemma-Embed-Secret',worker_secret),
      body := pg_catalog.jsonb_build_object('table','memories','schema','public','record',
        pg_catalog.jsonb_build_object('id',job.memory_id,'user_id',job.user_id,'revision',job.revision)),
      timeout_milliseconds := 30000
    );
    update lemma_life.memory_embedding_queue
      set attempts = least(job.attempts+1,10),
          next_attempt_at = pg_catalog.clock_timestamp() + pg_catalog.make_interval(mins => least(2^job.attempts,60)::integer)
      where (user_id,memory_id) = (job.user_id,job.memory_id);
  end loop;
end
$$;
revoke all on function lemma_life.send_embedding_webhooks(integer) from public, anon, authenticated, service_role;

create function lemma_life.invalidate_memory_embedding()
returns trigger language plpgsql set search_path = '' as $$
begin
  if (old.title,old.body) is distinct from (new.title,new.body) then new.embedding := null; end if;
  return new;
end
$$;
revoke all on function lemma_life.invalidate_memory_embedding() from public, anon, authenticated, service_role;

create function lemma_life.queue_memory_embedding()
returns trigger language plpgsql set search_path = '' as $$
begin
  if tg_op = 'UPDATE' then
    if (old.title,old.body) is not distinct from (new.title,new.body) then return null; end if;
  end if;
  insert into lemma_life.memory_embedding_queue(user_id,memory_id,revision)
    values (new.user_id,new.id,lemma_life.memory_revision(new.title,new.body))
    on conflict (user_id,memory_id) do update set revision = excluded.revision,
      attempts = 0,next_attempt_at = pg_catalog.clock_timestamp();
  -- A missing secret or an unavailable HTTP queue leaves durable work for cron.
  begin
    perform lemma_life.send_embedding_webhooks(5);
  exception when others then
    raise warning 'Life embedding webhook could not be queued (SQLSTATE %)',sqlstate;
  end;
  return null;
end
$$;
revoke all on function lemma_life.queue_memory_embedding() from public, anon, authenticated, service_role;

create function lemma_life.embedding_source(p_owner uuid,p_id uuid,p_revision text)
returns text language sql stable security definer set search_path = '' as $$
  select m.title || E'\n' || m.body
  from public.memories m join lemma_life.memory_embedding_queue q on (q.user_id,q.memory_id) = (m.user_id,m.id)
  where (m.user_id,m.id,q.revision) = (p_owner,p_id,p_revision)
    and lemma_life.memory_revision(m.title,m.body) = p_revision
$$;
revoke all on function lemma_life.embedding_source(uuid,uuid,text) from public, anon, authenticated, service_role;
grant execute on function lemma_life.embedding_source(uuid,uuid,text) to service_role;
create function public.life_embedding_source(p_owner uuid,p_id uuid,p_revision text)
returns text language sql stable set search_path = '' as $$
  select lemma_life.embedding_source(p_owner,p_id,p_revision)
$$;
revoke all on function public.life_embedding_source(uuid,uuid,text) from public, anon, authenticated, service_role;
grant execute on function public.life_embedding_source(uuid,uuid,text) to service_role;

-- Supabase provides pgvector. Plain PostgreSQL and PGlite can use the lexical ranker from L9.
do $install_vectors$
begin
  if exists (select 1 from pg_catalog.pg_available_extensions where name = 'vector') then
    create extension if not exists vector with schema extensions;
    alter table public.memories add column embedding extensions.vector(384);
    create index memories_vector_search on public.memories using hnsw (embedding extensions.vector_cosine_ops);

    create trigger memories_invalidate_embedding before update of title,body on public.memories
      for each row execute function lemma_life.invalidate_memory_embedding();
    create trigger memories_embed_webhook after insert or update of title,body on public.memories
      for each row execute function lemma_life.queue_memory_embedding();

    create function lemma_life.store_embedding(p_owner uuid,p_id uuid,p_revision text,p_values real[])
    returns boolean language plpgsql security definer set search_path = '' as $$
    declare v extensions.vector(384);
    begin
      if pg_catalog.cardinality(p_values) is distinct from 384 then
        raise exception 'Invalid memory embedding' using errcode = '22023';
      end if;
      v := p_values::extensions.vector(384);
      if extensions.vector_norm(v) = 0 then
        raise exception 'Invalid memory embedding' using errcode = '22023';
      end if;
      update public.memories set embedding = v
        where (user_id,id) = (p_owner,p_id) and embedding is null
        and lemma_life.memory_revision(title,body) = p_revision
        and exists (select 1 from lemma_life.memory_embedding_queue
          where (user_id,memory_id,revision) = (p_owner,p_id,p_revision));
      if not found then return false; end if;
      delete from lemma_life.memory_embedding_queue where (user_id,memory_id,revision) = (p_owner,p_id,p_revision);
      return true;
    end
    $$;
    revoke all on function lemma_life.store_embedding(uuid,uuid,text,real[]) from public, anon, authenticated, service_role;
    grant execute on function lemma_life.store_embedding(uuid,uuid,text,real[]) to service_role;
    create function public.life_store_embedding(p_owner uuid,p_id uuid,p_revision text,p_values real[])
    returns boolean language sql set search_path = '' as $$
      select lemma_life.store_embedding(p_owner,p_id,p_revision,p_values)
    $$;
    revoke all on function public.life_store_embedding(uuid,uuid,text,real[]) from public, anon, authenticated, service_role;
    grant execute on function public.life_store_embedding(uuid,uuid,text,real[]) to service_role;

    -- Preserve the filtering and result contract and add a cosine candidate list.
    -- Reciprocal rank fusion makes lexical and semantic positions comparable.
    create or replace function lemma_life.rank_memories(p_owner uuid,p_query text,p_category uuid,p_limit integer,p_embedding real[])
    returns jsonb language sql stable set search_path = '' set hnsw.iterative_scan = 'strict_order' as $$
      with terms as (
        select pg_catalog.websearch_to_tsquery('simple',p_query) query,
          case when cardinality(p_embedding) = 384 then p_embedding::extensions.vector(384) end query_vector
      ),
      text_matches as (
        select m.id,pg_catalog.ts_rank_cd(lemma_life.memory_document(m.title,m.body),terms.query) score
        from public.memories m join public.memory_categories c on (m.user_id,m.category_id) = (c.user_id,c.id)
        cross join terms
        where m.user_id = p_owner and c.chat_readable and (p_category is null or c.id = p_category)
          and lemma_life.memory_document(m.title,m.body) @@ terms.query
        order by score desc,m.id limit 60
      ),
      nearest as (
        select m.id,m.embedding operator(extensions.<=>) terms.query_vector distance
        from public.memories m join public.memory_categories c on (m.user_id,m.category_id) = (c.user_id,c.id)
        cross join terms
        where m.user_id = p_owner and c.chat_readable and (p_category is null or c.id = p_category)
          and m.embedding is not null and terms.query_vector is not null and extensions.vector_norm(terms.query_vector) > 0
        order by m.embedding operator(extensions.<=>) terms.query_vector limit 60
      ),
      scores as (
        select id, 1.05 / (40 + row_number() over (order by score desc,id)) score from text_matches
        union all
        select id, 1.0 / (40 + row_number() over (order by distance,id)) from nearest where distance <= 0.65
      ),
      selected as (
        select id,sum(score) score from scores group by id order by score desc,id limit p_limit
      )
      select coalesce(pg_catalog.jsonb_agg(pg_catalog.jsonb_build_object(
        'id',m.id,'kind','memory','title',m.title,'snippet',pg_catalog.left(m.body,240),'category',m.category_id)
        order by selected.score desc,m.id),'[]'::jsonb)
      from selected join public.memories m on m.user_id = p_owner and m.id = selected.id
    $$;

    if exists (select 1 from pg_catalog.pg_available_extensions where name = 'pg_net') then
      create extension if not exists pg_net;
    end if;
    if exists (select 1 from pg_catalog.pg_available_extensions where name = 'pg_cron') then
      create extension if not exists pg_cron;
      perform cron.schedule('lemma-life-embedding-queue','* * * * *','select lemma_life.send_embedding_webhooks(25)');
    end if;
  end if;
end
$install_vectors$;
