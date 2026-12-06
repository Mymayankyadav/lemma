-- Preserve PostgreSQL's exact decimal spelling for browser exports, where a
-- JSON number is otherwise decoded as a JavaScript double.
create function lemma_life.collection_number_text(p_data jsonb)
returns jsonb language sql immutable strict set search_path = '' as $$
  select coalesce(pg_catalog.jsonb_object_agg(cell.key, cell.value::text), '{}'::jsonb)
  from pg_catalog.jsonb_each(p_data) as cell(key,value)
  where pg_catalog.jsonb_typeof(cell.value) = 'number';
$$;
revoke all on function lemma_life.collection_number_text(jsonb) from public, anon, authenticated, service_role;

create table public.life_collections (
  user_id uuid not null references auth.users(id) on delete cascade,
  id uuid not null default gen_random_uuid(),
  proposal_id uuid not null,
  title text not null check (char_length(btrim(title)) between 1 and 240),
  columns jsonb not null check (jsonb_typeof(columns) = 'array'),
  created_at timestamptz not null default statement_timestamp(),
  primary key (user_id,id),
  unique (user_id,proposal_id),
  foreign key (user_id,proposal_id) references public.life_proposals(user_id,id) on delete cascade
);

create table public.life_collection_rows (
  user_id uuid not null references auth.users(id) on delete cascade,
  collection_id uuid not null,
  position integer not null check (position between 1 and 500),
  title text check (char_length(btrim(title)) between 1 and 240),
  url text check (url is null or (char_length(url) <= 2048
    and url ~ '^https?://[^/?#@[:space:]]+([/?#][^[:space:]]*)?$')),
  note text not null default '' check (char_length(note) <= 1000),
  data jsonb not null check (jsonb_typeof(data) = 'object' and pg_column_size(data) <= 4096
    and octet_length(data::text) <= 4096),
  number_text jsonb generated always as (lemma_life.collection_number_text(data)) stored not null,
  primary key (user_id,collection_id,position),
  foreign key (user_id,collection_id) references public.life_collections(user_id,id) on delete cascade
);

create table public.memory_categories (
  user_id uuid not null references auth.users(id) on delete cascade,
  id uuid not null default gen_random_uuid(),
  label text not null check (char_length(btrim(label)) between 1 and 100),
  chat_readable boolean not null default false,
  created_at timestamptz not null default statement_timestamp(),
  primary key (user_id,id)
);
create unique index memory_categories_owner_label on public.memory_categories(user_id, lower(label));
alter table public.memories add column category_id uuid;
alter table public.memories add constraint memories_category_owner foreign key (user_id,category_id)
  references public.memory_categories(user_id,id) on delete set null (category_id);
create index memories_owner_category on public.memories(user_id,category_id);
grant select (category_id) on public.memories to authenticated;

alter table public.life_collections enable row level security;
alter table public.life_collection_rows enable row level security;
alter table public.memory_categories enable row level security;
revoke all on table public.life_collections, public.life_collection_rows, public.memory_categories
  from public, anon, authenticated, service_role;
grant select on table public.life_collections, public.life_collection_rows, public.memory_categories to authenticated;
create policy life_collections_owner_read on public.life_collections for select to authenticated
  using (user_id = (select lemma_life.first_party_owner()));
create policy life_collection_rows_owner_read on public.life_collection_rows for select to authenticated
  using (user_id = (select lemma_life.first_party_owner()));
create policy memory_categories_owner_read on public.memory_categories for select to authenticated
  using (user_id = (select lemma_life.first_party_owner()));

create function lemma_life.save_collection(p_proposal uuid)
returns uuid language plpgsql security definer set search_path = '' as $$
declare
  owner_id uuid := lemma_life.first_party_owner();
  proposal public.life_proposals;
  collection_id uuid;
  rows jsonb;
  columns jsonb;
  column_types jsonb;
  legacy_columns boolean;
  url_pattern constant text := '^https?://[^/?#@[:space:]]+([/?#][^[:space:]]*)?$';
begin
  if owner_id is null then raise exception 'First-party Life owner required' using errcode = '42501'; end if;
  select * into proposal from public.life_proposals
    where (user_id,id,kind) = (owner_id,p_proposal,'collection') for update;
  if not found then raise exception 'Collection proposal not found' using errcode = '22023'; end if;
  if proposal.status = 'approved' then
    return (select id from public.life_collections where (user_id,proposal_id) = (owner_id,p_proposal));
  end if;
  rows := proposal.payload->'rows';
  if proposal.status <> 'pending' or pg_catalog.jsonb_typeof(rows) is distinct from 'array' then
    raise exception 'Invalid collection proposal' using errcode = '22023';
  end if;
  if pg_catalog.jsonb_array_length(rows) not between 1 and 500 or exists (
    select 1 from pg_catalog.jsonb_array_elements(rows) as r(value)
    where pg_catalog.jsonb_typeof(r.value) is distinct from 'object'
  ) then
    raise exception 'Invalid collection rows' using errcode = '22023';
  end if;

  columns := proposal.payload->'columns';
  legacy_columns := columns is null;
  if legacy_columns then
    columns := '[{"name":"Title","key":"title","type":"text"},
      {"name":"URL","key":"url","type":"url"},{"name":"Note","key":"note","type":"text"}]';
    if exists (
      select 1 from pg_catalog.jsonb_array_elements(rows) as r(value)
      where pg_catalog.jsonb_typeof(r.value->'title') is distinct from 'string'
        or (r.value ? 'url' and pg_catalog.jsonb_typeof(r.value->'url') not in ('null','string'))
        or (r.value ? 'note' and pg_catalog.jsonb_typeof(r.value->'note') <> 'string')
    ) then
      raise exception 'Invalid collection rows' using errcode = '22023';
    end if;
  end if;
  if pg_catalog.jsonb_typeof(columns) is distinct from 'array' then
    raise exception 'Invalid collection columns' using errcode = '22023';
  end if;
  if pg_catalog.jsonb_array_length(columns) = 0 or exists (
    select 1 from pg_catalog.jsonb_array_elements(columns) as c(value)
    where pg_catalog.jsonb_typeof(c.value) is distinct from 'object'
      or pg_catalog.jsonb_typeof(c.value->'name') is distinct from 'string'
      or pg_catalog.btrim(c.value->>'name') = ''
      or (c.value ? 'key' and (pg_catalog.jsonb_typeof(c.value->'key') is distinct from 'string'
        or pg_catalog.btrim(c.value->>'key') = ''))
      or pg_catalog.jsonb_typeof(c.value->'type') is distinct from 'string'
      or c.value->>'type' not in ('text','string','number','boolean','url')
  ) then
    raise exception 'Invalid collection columns' using errcode = '22023';
  end if;
  select pg_catalog.jsonb_object_agg(coalesce(c.value->>'key', c.value->>'name'), c.value->>'type')
    into column_types from pg_catalog.jsonb_array_elements(columns) as c(value);
  if (select count(*) from pg_catalog.jsonb_object_keys(column_types)) <> pg_catalog.jsonb_array_length(columns) then
    raise exception 'Duplicate collection column key' using errcode = '22023';
  end if;

  if not legacy_columns and exists (
    select 1 from pg_catalog.jsonb_array_elements(rows) as r(value)
    cross join lateral pg_catalog.jsonb_each(r.value) as cell(key,value)
    where case
      when not (column_types ? cell.key) then cell.key not in ('title','url','note','position')
      when cell.value = 'null'::jsonb then false
      when column_types->>cell.key = 'url' then pg_catalog.jsonb_typeof(cell.value) <> 'string'
        or pg_catalog.char_length(r.value->>cell.key) > 2048 or r.value->>cell.key !~ url_pattern
      when column_types->>cell.key in ('text','string') then pg_catalog.jsonb_typeof(cell.value) <> 'string'
      else pg_catalog.jsonb_typeof(cell.value) <> column_types->>cell.key
    end
  ) then
    raise exception 'Invalid collection cell' using errcode = '22023';
  end if;

  insert into public.life_collections(user_id,proposal_id,title,columns)
    values (owner_id,p_proposal,proposal.title,columns) returning id into collection_id;
  -- Keep the legacy preview fields and store declared cells without text conversion.
  insert into public.life_collection_rows(user_id,collection_id,position,title,url,note,data)
    select owner_id,collection_id,r.position,
      case when legacy_columns or (pg_catalog.jsonb_typeof(r.value->'title') = 'string'
        and pg_catalog.char_length(pg_catalog.btrim(r.value->>'title')) between 1 and 240) then r.value->>'title' end,
      case when legacy_columns or (pg_catalog.jsonb_typeof(r.value->'url') = 'string'
        and pg_catalog.char_length(r.value->>'url') <= 2048 and r.value->>'url' ~ url_pattern) then r.value->>'url' end,
      case when legacy_columns or (pg_catalog.jsonb_typeof(r.value->'note') = 'string'
        and pg_catalog.char_length(r.value->>'note') <= 1000) then coalesce(r.value->>'note','') else '' end,
      cells.data
    from pg_catalog.jsonb_array_elements(rows) with ordinality r(value,position)
    cross join lateral (
      select coalesce(pg_catalog.jsonb_object_agg(cell.key, cell.value),'{}'::jsonb) as data
      from pg_catalog.jsonb_each(r.value) as cell(key,value) where column_types ? cell.key
    ) as cells;
  update public.life_proposals set status = 'approved', decided_at = pg_catalog.statement_timestamp()
    where (user_id,id) = (owner_id,p_proposal);
  return collection_id;
end
$$;
revoke all on function lemma_life.save_collection(uuid) from public, anon, authenticated, service_role;
grant execute on function lemma_life.save_collection(uuid) to authenticated;
create function public.life_save_collection(p_proposal uuid)
returns uuid language sql set search_path = '' as $$
  select lemma_life.save_collection(p_proposal)
$$;
revoke all on function public.life_save_collection(uuid) from public, anon, authenticated, service_role;
grant execute on function public.life_save_collection(uuid) to authenticated;

create function lemma_life.create_memory_category(p_label text)
returns uuid language plpgsql security definer set search_path = '' as $$
declare
  owner_id uuid := lemma_life.first_party_owner();
  category_id uuid;
begin
  if owner_id is null then raise exception 'First-party Life owner required' using errcode = '42501'; end if;
  insert into public.memory_categories(user_id,label) values (owner_id,pg_catalog.btrim(p_label))
    on conflict (user_id,lower(label)) do nothing returning id into category_id;
  if category_id is null then
    select id into strict category_id from public.memory_categories
      where user_id = owner_id and lower(label) = lower(pg_catalog.btrim(p_label));
  end if;
  return category_id;
end
$$;
revoke all on function lemma_life.create_memory_category(text) from public, anon, authenticated, service_role;
grant execute on function lemma_life.create_memory_category(text) to authenticated;
create function public.life_create_memory_category(p_label text)
returns uuid language sql set search_path = '' as $$
  select lemma_life.create_memory_category(p_label)
$$;
revoke all on function public.life_create_memory_category(text) from public, anon, authenticated, service_role;
grant execute on function public.life_create_memory_category(text) to authenticated;

create function lemma_life.set_category_chat_access(p_id uuid,p_enabled boolean)
returns boolean language plpgsql security definer set search_path = '' as $$
declare owner_id uuid := lemma_life.first_party_owner();
begin
  if owner_id is null then raise exception 'First-party Life owner required' using errcode = '42501'; end if;
  update public.memory_categories set chat_readable = p_enabled where (user_id,id) = (owner_id,p_id);
  return found;
end
$$;
revoke all on function lemma_life.set_category_chat_access(uuid,boolean) from public, anon, authenticated, service_role;
grant execute on function lemma_life.set_category_chat_access(uuid,boolean) to authenticated;
create function public.life_set_category_chat_access(p_id uuid,p_enabled boolean)
returns boolean language sql set search_path = '' as $$
  select lemma_life.set_category_chat_access(p_id,p_enabled)
$$;
revoke all on function public.life_set_category_chat_access(uuid,boolean) from public, anon, authenticated, service_role;
grant execute on function public.life_set_category_chat_access(uuid,boolean) to authenticated;

create function lemma_life.save_memory(p_title text,p_body text,p_category uuid,p_id uuid)
returns uuid language plpgsql security definer set search_path = '' as $$
declare
  owner_id uuid := lemma_life.first_party_owner();
  memory_id uuid;
begin
  if owner_id is null then raise exception 'First-party Life owner required' using errcode = '42501'; end if;
  insert into public.memories(user_id,id,title,body,category_id)
    values (owner_id,coalesce(p_id,gen_random_uuid()),pg_catalog.btrim(p_title),pg_catalog.btrim(p_body),p_category)
    on conflict (user_id,id) do update set title = excluded.title, body = excluded.body,
      category_id = excluded.category_id, updated_at = pg_catalog.statement_timestamp()
    returning id into memory_id;
  return memory_id;
end
$$;
revoke all on function lemma_life.save_memory(text,text,uuid,uuid) from public, anon, authenticated, service_role;
grant execute on function lemma_life.save_memory(text,text,uuid,uuid) to authenticated;
create function public.life_save_memory(p_title text,p_body text,p_category uuid default null,p_id uuid default null)
returns uuid language sql set search_path = '' as $$
  select lemma_life.save_memory(p_title,p_body,p_category,p_id)
$$;
revoke all on function public.life_save_memory(text,text,uuid,uuid) from public, anon, authenticated, service_role;
grant execute on function public.life_save_memory(text,text,uuid,uuid) to authenticated;

create function lemma_life.memory_document(p_title text,p_body text)
returns tsvector language sql immutable strict set search_path = '' as $$
  select pg_catalog.setweight(pg_catalog.to_tsvector('simple',p_title),'A')
    || pg_catalog.setweight(pg_catalog.to_tsvector('simple',p_body),'B')
$$;
revoke all on function lemma_life.memory_document(text,text) from public, anon, authenticated, service_role;
create index memories_text_search on public.memories using gin (lemma_life.memory_document(title,body));

create function lemma_life.rank_memories(p_owner uuid,p_query text,p_category uuid,p_limit integer,p_embedding real[])
returns jsonb language sql stable set search_path = '' as $$
  with q as (select pg_catalog.websearch_to_tsquery('simple',p_query) terms),
  matches as (
    select m.id,m.title,pg_catalog.left(m.body,240) snippet,m.category_id,
      pg_catalog.ts_rank_cd(lemma_life.memory_document(m.title,m.body),q.terms) score
    from public.memories m join public.memory_categories c on (m.user_id,m.category_id) = (c.user_id,c.id)
    cross join q
    where m.user_id = p_owner and c.chat_readable and (p_category is null or c.id = p_category)
      and lemma_life.memory_document(m.title,m.body) @@ q.terms
    order by score desc,m.id limit p_limit
  )
  select coalesce(pg_catalog.jsonb_agg(pg_catalog.jsonb_build_object(
    'id',m.id,'kind','memory','title',m.title,'snippet',m.snippet,'category',m.category_id) order by m.score desc,m.id),'[]'::jsonb)
  from matches m
$$;
revoke all on function lemma_life.rank_memories(uuid,text,uuid,integer,real[]) from public, anon, authenticated, service_role;

-- The gateway supplies verified OAuth claims. Keep the OS-L6 policy lock and
-- write the decision receipt in the same transaction that projects memories.
create function lemma_life.search(p_owner uuid,p_client uuid,p_grant uuid,p_oauth_client uuid,p_session uuid,
  p_request uuid,p_query text,p_category uuid,p_limit integer,p_embedding real[],p_kinds text[])
returns jsonb language plpgsql security definer set search_path = '' as $$
declare
  allowed boolean;
  matches jsonb;
begin
  if p_request is null or p_query is null or pg_catalog.char_length(pg_catalog.btrim(p_query)) not between 1 and 160
     or p_limit is null or p_limit not between 1 and 20 or p_kinds is distinct from array['memory']::text[] then
    raise exception 'Invalid Life memory search' using errcode = '22023';
  end if;
  if not exists (select 1 from public.life_clients where (user_id,id) = (p_owner,p_client)) then return null; end if;
  allowed := lemma_life.grant_allows(p_owner,p_client,p_grant,'life.items.read',p_oauth_client,p_session);
  insert into public.life_grant_uses(user_id,request_key,client_id,grant_id,scope,decision)
    values (p_owner,p_request,p_client,case when allowed then p_grant end,'life.items.read',
      case when allowed then 'served' else 'denied' end)
    on conflict (user_id,request_key) do nothing;
  if not found or not allowed then return null; end if;

  matches := lemma_life.rank_memories(p_owner,p_query,p_category,p_limit,p_embedding);
  return pg_catalog.jsonb_build_object('matches',matches);
end
$$;
revoke all on function lemma_life.search(uuid,uuid,uuid,uuid,uuid,uuid,text,uuid,integer,real[],text[])
  from public, anon, authenticated, service_role;
grant execute on function lemma_life.search(uuid,uuid,uuid,uuid,uuid,uuid,text,uuid,integer,real[],text[]) to service_role;
create function public.life_search(p_owner uuid,p_client uuid,p_grant uuid,p_oauth_client uuid,p_session uuid,
  p_request uuid,p_query text,p_category uuid default null,p_limit integer default 20,
  p_embedding real[] default null,p_kinds text[] default array['memory']::text[])
returns jsonb language sql set search_path = '' as $$
  select lemma_life.search(p_owner,p_client,p_grant,p_oauth_client,p_session,p_request,p_query,p_category,
    p_limit,p_embedding,p_kinds)
$$;
revoke all on function public.life_search(uuid,uuid,uuid,uuid,uuid,uuid,text,uuid,integer,real[],text[])
  from public, anon, authenticated, service_role;
grant execute on function public.life_search(uuid,uuid,uuid,uuid,uuid,uuid,text,uuid,integer,real[],text[]) to service_role;
