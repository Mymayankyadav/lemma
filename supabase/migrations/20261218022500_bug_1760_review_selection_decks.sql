-- Review's picker must see every eligible deck before the shared daily queue is ranked.
create function public.review_selection_decks()
returns jsonb language sql stable security invoker set search_path = '' as $$
  with prefs as (
    select s.user_id, s.reviews_per_day, s.new_per_day,
      day.local_start at time zone s.time_zone as day_start,
      (day.local_start + interval '1 day') at time zone s.time_zone as day_end
    from public.settings s
    cross join lateral (
      select date_trunc('day', now() at time zone s.time_zone - make_interval(hours => s.rollover_hour))
        + make_interval(hours => s.rollover_hour) as local_start
    ) day
    where s.user_id = (select auth.uid())
  ), available as (
    select s.user_id, s.day_end, answered.fresh < s.new_per_day as include_new
    from prefs s
    cross join lateral (
      select count(*) as total, count(*) filter (where r.state_before = 0) as fresh
      from public.reviews r
      where r.user_id = s.user_id and r.undone_at is null
        and r.reviewed_at >= s.day_start and r.reviewed_at <= now()
    ) answered
    where answered.total < s.reviews_per_day
  ), counts as (
    select n.project_id, n.checkpoint_id, count(*)::integer as due
    from available s
    join public.notes n on n.user_id = s.user_id
    where n.status = 'active' and exists (
      select 1 from public.cards c
      where c.user_id = n.user_id and c.note_id = n.id
        and ((c.state = 0 and s.include_new) or (c.state <> 0 and c.due < s.day_end))
    )
    group by n.project_id, n.checkpoint_id
  ), projects_due as (
    select project_id, sum(due)::integer as due from counts group by project_id
  )
  select coalesce(jsonb_agg(jsonb_build_object(
    'key', 'project:' || p.slug, 'label', p.title, 'glyph', coalesce(sub.glyph, '∫'),
    'level', 0, 'due', total.due, 'children', children.items
  ) order by p.last_activity_at desc nulls last, p.id), '[]'::jsonb)
  from projects_due total
  join public.projects p on p.id = total.project_id and p.user_id = (select auth.uid())
  left join public.subjects sub on sub.id = p.subject_id and sub.user_id = p.user_id
  cross join lateral (
    select coalesce(jsonb_agg(jsonb_build_object(
      'key', 'cp:' || p.slug || ':' || cp.code, 'label', cp.title, 'glyph', coalesce(sub.glyph, '∫'),
      'level', 1, 'due', cnt.due, 'children', '[]'::jsonb
    ) order by cp.position, cp.id), '[]'::jsonb) as items
    from counts cnt
    join public.checkpoints cp on cp.id = cnt.checkpoint_id and cp.project_id = p.id and cp.user_id = p.user_id
    where cnt.project_id = p.id
  ) children
  where p.status <> 'archived' and p.system = false
$$;

revoke all on function public.review_selection_decks() from public, anon;
grant execute on function public.review_selection_decks() to authenticated, service_role;
