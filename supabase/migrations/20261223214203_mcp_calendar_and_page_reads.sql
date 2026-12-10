-- Project only occurrences that can overlap this read, using the canonical
-- resolver for civil-time ambiguity, cancellations and latest move revisions.
create function public.mcp_recurring_overlap_blocks(p_user uuid, p_start timestamptz, p_end timestamptz)
returns table(id uuid, title text, kind text, status text, starts_at timestamptz, ends_at timestamptz, version integer)
language plpgsql stable security definer set search_path='' as $$
declare
  series public.calendar_blocks%rowtype;
  rule jsonb; zone_name text; first_day date; last_day date;
  from_date date; through_date date; original_day date;
  changes jsonb; date_changes jsonb; latest jsonb; changed jsonb;
  wall_start timestamp; wall_end timestamp;
  possible_start timestamptz; possible_end timestamptz;
  window_start timestamptz; window_end timestamptz;
  projected jsonb; occurrences jsonb; occurrence jsonb;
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
    rule := series.weekly_rule; zone_name := series.time_zone;
    first_day := (rule->>'firstDate')::date; last_day := (rule->>'lastDate')::date;
    select coalesce(jsonb_agg(public.lemma_calendar_projection('calendar_occurrence_changes', to_jsonb(c))), '[]')
    into changes from public.calendar_occurrence_changes c
    where c.user_id = p_user and c.series_id = series.id;

    -- The occurrence resolver accepts 365 days and the overlap read accepts 366.
    window_start := p_start;
    while window_start < p_end loop
      window_end := least(window_start + interval '365 days', p_end);
      from_date := greatest(first_day, timezone(zone_name, window_start)::date - 2);
      through_date := least(last_day, timezone(zone_name, window_end)::date + 2);
      for original_day in
        select day from (
          select from_date + n as day from generate_series(0, through_date - from_date) n
          where rule->'weekdays' @> jsonb_build_array(extract(dow from from_date + n)::int)
          union
          select (entry->>'original_date')::date from jsonb_array_elements(changes) entry
          where entry->>'original_zone' = zone_name and entry->>'kind' = 'move'
            and (entry->>'starts_local')::timestamp < timezone(zone_name, window_end) + interval '2 days'
            and (entry->>'ends_local')::timestamp > timezone(zone_name, window_start) - interval '2 days'
        ) dates order by day
      loop
        select coalesce(jsonb_agg(entry), '[]') into date_changes
        from jsonb_array_elements(changes) entry
        where entry->>'original_zone' = zone_name and (entry->>'original_date')::date = original_day;
        select jsonb_agg(distinct entry) into latest from jsonb_array_elements(date_changes) entry
        where (entry->>'revision')::int =
          (select max((candidate->>'revision')::int) from jsonb_array_elements(date_changes) candidate);
        if jsonb_array_length(latest) > 1 then
          raise exception 'Unresolvable recurring calendar block %', series.id;
        end if;
        changed := latest->0;
        if changed->>'kind' = 'cancel' then continue; end if;
        if changed is null then
          wall_start := original_day + (rule#>>'{start,time}')::time;
          wall_end := original_day + (rule#>>'{end,time}')::time +
            case when (rule#>>'{end,time}')::time < (rule#>>'{start,time}')::time
              then interval '1 day' else interval '0' end;
        else
          wall_start := (changed->>'starts_local')::timestamp;
          wall_end := (changed->>'ends_local')::timestamp;
        end if;

        -- Bound both possible fold instants before asking the canonical resolver
        -- to resolve this date. For a gap, retain all nearby offset interpretations:
        -- an in-range ambiguity still refuses, but an unrelated date cannot
        -- suppress ordinary overlaps elsewhere in the requested range.
        with walls(part, wall) as (values ('start', wall_start), ('end', wall_end)),
        probes as (
          select part, wall, timezone('UTC', wall) + n * interval '6 hours' as probe
          from walls cross join generate_series(-8, 8) n
        ), offsets as (
          select distinct part, wall, timezone(zone_name, probe) - timezone('UTC', probe) as off from probes
        ), candidates as (
          select part, wall, timezone('UTC', wall - off) as at from offsets
        ), bounds as (
          select part,
            coalesce(min(at) filter (where timezone(zone_name, at) = wall), min(at)) as earliest,
            coalesce(max(at) filter (where timezone(zone_name, at) = wall), max(at)) as latest_at
          from candidates group by part
        )
        select min(earliest) filter (where part = 'start'), max(latest_at) filter (where part = 'end')
        into possible_start, possible_end from bounds;
        if possible_end <= window_start or possible_start >= window_end then continue; end if;
        if original_day not between first_day and last_day or
            not (rule->'weekdays' @> jsonb_build_array(extract(dow from original_day)::int)) then
          raise exception 'Unresolvable recurring calendar block %', series.id;
        end if;
        projected := jsonb_set(to_jsonb(series), '{weekly_rule}',
          rule || jsonb_build_object('firstDate', original_day::text, 'lastDate', original_day::text));
        occurrences := public.lemma_calendar_occurrences(series.id::text, projected, date_changes, window_start, window_end);
        if occurrences is null then
          raise exception 'Unresolvable recurring calendar block %', series.id;
        end if;
        for occurrence in select value from jsonb_array_elements(occurrences) loop
          starts_at := (occurrence->>'startsAt')::timestamptz;
          ends_at := (occurrence->>'endsAt')::timestamptz;
          -- Exclude buffer-only overlaps and duplicate cross-window spans.
          if starts_at < window_end and ends_at > window_start and
              (window_start = p_start or starts_at >= window_start) then
            id := series.id; title := series.title; kind := series.kind;
            status := series.status; version := series.version;
            return next;
            emitted := emitted + 1;
            if emitted >= 301 then return; end if;
          end if;
        end loop;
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
  ), fragments as materialized (
    select m.*, ts_headline('english', m.body, m.query,
      'StartSel=, StopSel=, MaxWords=24, MinWords=8, MaxFragments=1') as plain
    from matches m
  ), marked as materialized (
    select m.source_id, m.page, m.label, markers.opening, markers.closing,
      ts_headline('english', m.body, m.query,
        'StartSel=' || markers.opening || ', StopSel=' || markers.closing ||
        ', MaxWords=24, MinWords=8, MaxFragments=1') as headline
    from fragments m cross join lateral (
      -- Choose delimiters absent from both the document and its rendered
      -- fragment: stripped source markup cannot impersonate a hit marker.
      -- LIMIT makes the usual first choice constant work.
      select '[[mcp_hit_' || n || ']]' as opening, '[[/mcp_hit_' || n || ']]' as closing
      from generate_series(0, char_length(m.body)) n
      where strpos(m.body, '[[mcp_hit_' || n || ']]') = 0
        and strpos(m.body, '[[/mcp_hit_' || n || ']]') = 0
        and strpos(m.plain, '[[mcp_hit_' || n || ']]') = 0
        and strpos(m.plain, '[[/mcp_hit_' || n || ']]') = 0
      limit 1
    ) markers
  ), excerpts as (
    select source_id, page, label, strpos(headline, opening) as hit,
      replace(replace(headline, opening, ''), closing, '') as plain
    from marked
  )
  -- The headline word budget can still exceed the displayed character budget.
  -- Center the character window on its first matched lexeme before stripping
  -- presentation markers, retaining up to sixty characters of leading context.
  select e.source_id, e.page, e.label, substring(e.plain from greatest(1, e.hit - 60) for 210)
  from excerpts e order by e.source_id, e.page;
$$;
revoke all on function public.mcp_search_source_pages(uuid,uuid[],text,integer) from public,anon,authenticated;
grant execute on function public.mcp_search_source_pages(uuid,uuid[],text,integer) to service_role;
