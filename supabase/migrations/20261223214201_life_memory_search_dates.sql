-- BUG2142 / A-054: restrict candidates to the owner's readable category and
-- requested inclusive updated_at interval before either ranking limit.
-- Keep the new helper's CREATE visible to the additive migration guard.
create function lemma_life.mcp_dated_memory_ranks(
  p_owner uuid,p_query text,p_category uuid,p_limit integer,p_embedding real[],p_since timestamptz,p_until timestamptz)
returns jsonb language sql stable set search_path = '' as $lexical$
  with terms as (select pg_catalog.websearch_to_tsquery('simple',p_query) query),
  matches as (
    select m.id,pg_catalog.ts_rank_cd(lemma_life.memory_document(m.title,m.body),terms.query) score
    from public.memories m join public.memory_categories c on (m.user_id,m.category_id) = (c.user_id,c.id)
    cross join terms
    where m.user_id = p_owner and c.chat_readable and (p_category is null or c.id = p_category)
      and (p_since is null or m.updated_at >= p_since) and (p_until is null or m.updated_at <= p_until)
      and lemma_life.memory_document(m.title,m.body) @@ terms.query
    order by score desc,m.id limit p_limit
  )
  select coalesce(jsonb_agg(jsonb_build_object('id',id) order by score desc,id),'[]'::jsonb) from matches
$lexical$;

do $install$
begin
  if pg_catalog.to_regtype('extensions.vector') is not null then
    create or replace function lemma_life.mcp_dated_memory_ranks(
      p_owner uuid,p_query text,p_category uuid,p_limit integer,p_embedding real[],p_since timestamptz,p_until timestamptz)
    returns jsonb language sql stable set search_path = '' as $blended$
      with terms as (
        select pg_catalog.websearch_to_tsquery('simple',p_query) query,
          case when cardinality(p_embedding) = 384 then p_embedding::extensions.vector(384) end query_vector
      ), text_matches as (
        select m.id,pg_catalog.ts_rank_cd(lemma_life.memory_document(m.title,m.body),terms.query) score
        from public.memories m join public.memory_categories c on (m.user_id,m.category_id) = (c.user_id,c.id)
        cross join terms
        where m.user_id = p_owner and c.chat_readable and (p_category is null or c.id = p_category)
          and (p_since is null or m.updated_at >= p_since) and (p_until is null or m.updated_at <= p_until)
          and lemma_life.memory_document(m.title,m.body) @@ terms.query
        order by score desc,m.id limit 60
      ), dated_vectors as materialized (
        -- An approximate index over the whole table can exhaust its scan on
        -- out-of-range memories. Rank the eligible vectors exactly for dated reads.
        select m.id,m.embedding operator(extensions.<=>) terms.query_vector distance
        from public.memories m join public.memory_categories c on (m.user_id,m.category_id) = (c.user_id,c.id)
        cross join terms
        where m.user_id = p_owner and c.chat_readable and (p_category is null or c.id = p_category)
          and (p_since is null or m.updated_at >= p_since) and (p_until is null or m.updated_at <= p_until)
          and m.embedding is not null and terms.query_vector is not null and extensions.vector_norm(terms.query_vector) > 0
      ), nearest as (
        select id,distance from dated_vectors order by distance,id limit 60
      ), scores as (
        select id,1.05 / (40 + row_number() over (order by score desc,id)) score from text_matches
        union all
        select id,1.0 / (40 + row_number() over (order by distance,id)) from nearest where distance <= 0.65
      ), ranked as (
        select id,sum(score) score from scores group by id order by score desc,id limit p_limit
      )
      select coalesce(jsonb_agg(jsonb_build_object('id',id) order by score desc,id),'[]'::jsonb) from ranked
    $blended$;
  end if;
end;
$install$;
revoke all on function lemma_life.mcp_dated_memory_ranks(uuid,text,uuid,integer,real[],timestamptz,timestamptz)
  from public, anon, authenticated, service_role;

create or replace function lemma_life.mcp_search(p_owner uuid,p_args jsonb,p_at timestamptz,p_embedding real[])
returns jsonb language plpgsql stable set search_path = '' as $$
declare
  cursor_time timestamptz;
  cursor_handle text;
  cursor_mode text;
  ranking_mode text;
  search_from timestamptz;
  search_until timestamptz;
  since_text text := p_args->>'since';
  until_text text := p_args->>'until';
  finer_than_microsecond constant text := '[.][0-9]{6}[0-9]*[1-9]';
  row_limit integer := coalesce((p_args->>'limit')::integer,20);
  query_text text := pg_catalog.lower(pg_catalog.btrim(p_args->>'query'));
  memory_only boolean := coalesce(p_args->'kinds' = '["memory"]'::jsonb,false);
  vector_available boolean := p_embedding is not null and pg_catalog.to_regtype('extensions.vector') is not null;
  candidate_limit constant integer := 120;
  result jsonb;
begin
  if (p_args ? 'since' and (pg_catalog.jsonb_typeof(p_args->'since') is distinct from 'string'
      or not pg_catalog.pg_input_is_valid(since_text,'timestamp with time zone') or since_text ~ finer_than_microsecond))
    or (p_args ? 'until' and (pg_catalog.jsonb_typeof(p_args->'until') is distinct from 'string'
      or not pg_catalog.pg_input_is_valid(until_text,'timestamp with time zone') or until_text ~ finer_than_microsecond)) then
    return '{"code":"refused"}'::jsonb;
  end if;
  search_from := since_text::timestamptz;
  search_until := until_text::timestamptz;
  if p_args ? 'cursor' then
    cursor_handle := pg_catalog.split_part(p_args->>'cursor','|',2);
    cursor_mode := nullif(pg_catalog.split_part(p_args->>'cursor','|',3),'');
    if cursor_handle !~ '^[a-z]+:[a-f0-9-]{36}$'
      or pg_catalog.regexp_count(p_args->>'cursor','[|]') not between 1 and 2
      or (cursor_mode is not null and (not memory_only or cursor_mode not in ('text','vector')))
      or not pg_catalog.pg_input_is_valid(pg_catalog.split_part(p_args->>'cursor','|',1),'timestamp with time zone')
      then return '{"code":"refused"}'::jsonb; end if;
    cursor_time := pg_catalog.split_part(p_args->>'cursor','|',1)::timestamptz;
  end if;
  if query_text = '' or row_limit not between 1 and 20 then return '{"code":"refused"}'::jsonb; end if;
  if cursor_mode = 'vector' and not vector_available then
    return '{"code":"refused","details":{"reason":"memory_rank_unavailable"}}'::jsonb;
  end if;
  if memory_only then
    ranking_mode := coalesce(cursor_mode,case when vector_available then 'vector' else 'text' end);
  end if;
  -- L23 returns up to sixty candidates from each index. Keep their blended
  -- ordering, then include the literal matches the general search already returns.
  with categories as (
    select c.id from public.memory_categories c where memory_only and p_args ? 'category'
      and c.user_id = p_owner and c.chat_readable and lower(c.label) = lower(p_args->>'category')
    union all select null::uuid where memory_only and not p_args ? 'category'
  ), memory_ranks as materialized (
    select (m.value->>'id')::uuid as id,m.position
    from categories c cross join lateral jsonb_array_elements(
      case when search_from is null and search_until is null then
        lemma_life.rank_memories(p_owner,p_args->>'query',c.id,candidate_limit,case when ranking_mode = 'vector' then p_embedding end)
      else
        lemma_life.mcp_dated_memory_ranks(p_owner,p_args->>'query',c.id,candidate_limit,
          case when ranking_mode = 'vector' then p_embedding end,search_from,search_until)
      end
    ) with ordinality as m(value,position)
  ), cursor_rank as (
    select coalesce((select r.position from memory_ranks r where 'memory:' || r.id = cursor_handle),candidate_limit+1) as position
  ), items as (
    select i.kind,i.title,i.snippet,i.at,i.category,i.sensitivity,i.source,
      i.kind || ':' || i.id as handle,coalesce(r.position,candidate_limit+1) as memory_rank
    from lemma_life.mcp_items(p_owner,p_at) i left join memory_ranks r on i.kind = 'memory' and i.id = r.id
    where (not p_args ? 'kinds' or (p_args->'kinds') ? i.kind)
      and (not p_args ? 'category' or lower(i.category) = lower(p_args->>'category'))
      and (search_from is null or i.at >= search_from) and (search_until is null or i.at <= search_until)
      and (r.id is not null or strpos(lower(i.title),query_text) > 0 or strpos(lower(i.search_text),query_text) > 0)
  ), page as (
    select i.* from items i cross join cursor_rank r
    where cursor_time is null or i.memory_rank > r.position or (i.memory_rank = r.position
      and (i.at < cursor_time or (i.at = cursor_time and i.handle collate "C" > cursor_handle collate "C")))
    order by i.memory_rank,i.at desc,i.handle collate "C" limit row_limit + 1
  ), numbered as (
    select p.*,row_number() over (order by p.memory_rank,p.at desc,p.handle collate "C") as pos from page p
  )
  select pg_catalog.jsonb_strip_nulls(pg_catalog.jsonb_build_object('items',coalesce(
    jsonb_agg(to_jsonb(n) - 'pos' - 'memory_rank' order by n.pos) filter (where n.pos <= row_limit),'[]'::jsonb),
    'untrusted',true,'nextCursor',case when count(*) > row_limit then
      max(to_char(n.at at time zone 'UTC','YYYY-MM-DD"T"HH24:MI:SS.US"Z"') || '|' || n.handle || coalesce('|' || ranking_mode,''))
        filter (where n.pos = row_limit) end))
    into result from numbered n;
  return pg_catalog.jsonb_build_object('value',result);
end
$$;
