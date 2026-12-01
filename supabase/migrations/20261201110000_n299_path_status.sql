-- N299 (Owner: archiving a path failed with "new row violates row-level security policy visible_project").
-- projects.visible_project hides archived rows from authenticated SELECT. A browser UPDATE that reads the row (its
-- WHERE and RETURNING) must see the new row too, so archiving was refused, and an archived path could neither be
-- listed nor restored. These owner-checked functions change a path's status and list the owner's archived paths;
-- the policy and every other read stay as they are. Changes are journalled by log_change, so undo still applies.

create function public.lemma_set_project_status(p_project uuid, p_status text)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
 uid uuid := auth.uid();
 changed public.projects;
begin
 if uid is null then
  raise exception 'Sign in to change a path' using errcode = '42501';
 end if;
 if p_status is null or p_status not in ('planning','active','paused','done','archived') then
  raise exception 'Path status must be planning, active, paused, done or archived' using errcode = '22023';
 end if;
 -- Browser callers cannot choose the journal's provenance (bug #1051).
 if pg_catalog.current_setting('role', true) is distinct from 'service_role' then
  perform pg_catalog.set_config('lemma.source', 'app', true);
  perform pg_catalog.set_config('lemma.tool', 'set_project_status', true);
  perform pg_catalog.set_config('lemma.summary',
   case p_status when 'archived' then 'Archive path' when 'active' then 'Restore or resume path'
    else 'Set path status to ' || p_status end, true);
 end if;
 update public.projects p set status = p_status
  where p.id = p_project and p.user_id = uid and not p.system
  returning p.* into changed;
 if not found then
  raise exception 'Path not found' using errcode = 'P0002';
 end if;
 return pg_catalog.to_jsonb(changed);
end
$$;

revoke all on function public.lemma_set_project_status(uuid, text) from public, anon;
grant execute on function public.lemma_set_project_status(uuid, text) to authenticated, service_role;

-- The Paths library's Archived filter: the caller's own archived paths, in project_summaries' shape. Archived paths
-- show no current step, schedule or due work; their checkpoint counts stay so the card reads as before.
create function public.lemma_archived_project_summaries()
returns setof jsonb
language sql
stable
security definer
set search_path = ''
as $$
 select pg_catalog.jsonb_build_object(
  'id', p.id,
  'slug', p.slug,
  'title', p.title,
  'subject', pg_catalog.jsonb_build_object(
   'id', coalesce(s.id::text, 'unassigned'),
   'name', coalesce(s.name, 'Unassigned'),
   'glyph', coalesce(s.glyph, '∫'),
   'hue', coalesce(s.hue, 'slate'),
   'position', coalesce(s.position, 9999)),
  'status', p.status,
  'pinned', p.pinned,
  'system', p.system,
  'targetDate', p.target_date,
  'targetLabel', p.target_label,
  'done', cp.done_count,
  'total', cp.total_count,
  'current', null,
  'lastActivityAt', p.last_activity_at,
  'cardsCount', 0,
  'sessionsCount', 0,
  'sourcesCount', 0,
  'sourceTitles', '[]'::jsonb,
  'stageProgress', '[]'::jsonb,
  'scheduleHeadline', null)
 from public.projects p
 left join public.subjects s on s.id = p.subject_id and s.user_id = p.user_id
 cross join lateral (
  select count(*)::integer as total_count,
         count(*) filter (where c.status = 'demonstrated')::integer as done_count
  from public.checkpoints c
  where c.project_id = p.id and c.user_id = p.user_id
 ) cp
 where p.user_id = auth.uid() and p.status = 'archived' and not p.system
 order by p.last_activity_at desc nulls last, p.title
$$;

revoke all on function public.lemma_archived_project_summaries() from public, anon;
grant execute on function public.lemma_archived_project_summaries() to authenticated, service_role;
