-- Project weekly blocks with the same civil-time rules and revision handling
-- as calendar planning. Only the connector may select an owner's series.
create function public.mcp_recurring_overlap_blocks(p_user uuid, p_start timestamptz, p_end timestamptz)
returns table(id uuid, title text, kind text, status text, starts_at timestamptz, ends_at timestamptz, version integer)
language plpgsql stable security definer set search_path='' as $$
declare
  series public.calendar_blocks%rowtype;
  changes jsonb;
  window_start timestamptz;
  window_end timestamptz;
  occurrences jsonb;
  occurrence jsonb;
  emitted integer := 0;
begin
  if p_user is null or p_start is null or p_end is null or p_end <= p_start
      or p_end - p_start > interval '366 days' then
    raise exception 'Invalid overlap range';
  end if;
  for series in
    select b.* from public.calendar_blocks b
    where b.user_id = p_user and b.status <> 'cancelled' and b.weekly_rule is not null
    order by b.id
  loop
    select coalesce(jsonb_agg(public.lemma_calendar_projection('calendar_occurrence_changes', to_jsonb(c))), '[]')
    into changes from public.calendar_occurrence_changes c
    where c.user_id = p_user and c.series_id = series.id;

    -- The occurrence resolver accepts 365 days and the overlap read accepts 366.
    window_start := p_start;
    while window_start < p_end loop
      window_end := least(window_start + interval '365 days', p_end);
      occurrences := public.lemma_calendar_occurrences(series.id::text, to_jsonb(series), changes, window_start, window_end);
      if occurrences is null then
        raise exception 'Unresolvable recurring calendar block %', series.id;
      end if;
      for occurrence in select value from jsonb_array_elements(occurrences) loop
        starts_at := (occurrence->>'startsAt')::timestamptz;
        ends_at := (occurrence->>'endsAt')::timestamptz;
        -- Exclude buffer-only overlaps. A span crossing the boundary belongs to its first window.
        if starts_at < window_end and ends_at > window_start and (window_start = p_start or starts_at >= window_start) then
          id := series.id;
          title := series.title;
          kind := series.kind;
          status := series.status;
          version := series.version;
          return next;
          emitted := emitted + 1;
          if emitted >= 301 then return; end if;
        end if;
      end loop;
      window_start := window_end;
    end loop;
  end loop;
end
$$;
revoke all on function public.mcp_recurring_overlap_blocks(uuid,timestamptz,timestamptz) from public,anon,authenticated;
grant execute on function public.mcp_recurring_overlap_blocks(uuid,timestamptz,timestamptz) to service_role;

-- Page selection and the excerpt use exactly the same English web-search query.
create function public.mcp_search_source_pages(p_owner uuid, p_sources uuid[], p_query text, p_limit integer)
returns table(source_id uuid, page integer, label text, snippet text)
language sql stable security invoker set search_path='' as $$
  with terms as (select websearch_to_tsquery('english', p_query) as query),
  matches as materialized (
    select p.source_id, p.page, p.label, p.body, terms.query
    from public.source_pages p cross join terms
    where p.user_id = p_owner and p.source_id = any(p_sources) and p.tsv @@ terms.query
    order by p.source_id, p.page limit greatest(1, least(p_limit, 8))
  )
  select m.source_id, m.page, m.label, ts_headline('english', m.body, m.query,
    'StartSel=, StopSel=, MaxWords=24, MinWords=8, MaxFragments=1')
  from matches m order by m.source_id, m.page;
$$;
revoke all on function public.mcp_search_source_pages(uuid,uuid[],text,integer) from public,anon,authenticated;
grant execute on function public.mcp_search_source_pages(uuid,uuid[],text,integer) to service_role;
