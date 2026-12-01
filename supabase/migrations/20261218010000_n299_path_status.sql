-- N299 (Owner: archiving a path failed with "new row violates row-level security policy visible_project"; "figure out a
-- way to delete a path which will delete all the session, concepts, cards and everything related to it").
-- projects.visible_project hides archived rows from authenticated SELECT. A browser UPDATE that reads the row (its
-- WHERE and RETURNING) must see the new row too, so archiving was refused, and an archived path could neither be
-- listed nor restored. These owner-checked functions change a path's status and list the owner's archived paths;
-- the policy and every other read stay as they are. Changes are journalled by log_change, so undo still applies.
--
-- Deleting a path (Owner's choices: a 7-day Deleted list; the path's concepts go too, with their links in other
-- paths; logged time, tasks, calendar blocks and deadlines go too): lemma_trash_project hides the path (archived)
-- and records it here; lemma_restore_deleted_project brings it back; lemma_purge_project (Delete now) and
-- lemma_purge_expired_projects (after 7 days, when the owner next opens Paths) erase it and every row about it,
-- including its journal entries. The app then removes its files with the Storage API.

create table public.project_deletions (
 user_id uuid not null,
 project_id uuid not null,
 title text not null,
 previous_status text not null check (previous_status in ('planning','active','paused','done','archived')),
 requested_at timestamptz not null default pg_catalog.now(),
 purge_after timestamptz not null,
 -- Set only inside lemma_purge_project_rows: the transaction-bound marker that lets the purge delete concepts
 -- that keep learning evidence (as account deletion's marker does).
 cleanup_txid bigint,
 cleanup_pid integer,
 primary key (user_id, project_id),
 foreign key (user_id, project_id) references public.projects(user_id, id) on delete cascade
);
alter table public.project_deletions enable row level security;
create policy own_project_deletions on public.project_deletions for select to authenticated using (user_id = auth.uid());
revoke insert, update, delete, truncate on public.project_deletions from anon, authenticated;
grant select on public.project_deletions to authenticated;
grant select, insert, update, delete on public.project_deletions to service_role;
create trigger lemma_account_delete_write_guard before insert or update or delete on public.project_deletions
 for each row execute function public.lemma_block_account_deletion_writes();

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
 if exists(select 1 from public.project_deletions d where d.user_id = uid and d.project_id = p_project) then
  raise exception 'This path is in Deleted; restore it from there' using errcode = '55000';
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

-- The Paths library's Archived and Deleted filters: the caller's own archived paths, in project_summaries' shape, with
-- `deletion` set for a path in Deleted. They show no current step, schedule or due work; checkpoint counts stay.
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
  'scheduleHeadline', null,
  'deletion', case when d.project_id is null then null else pg_catalog.jsonb_build_object(
   'requestedAt', d.requested_at, 'purgeAfter', d.purge_after) end)
 from public.projects p
 left join public.subjects s on s.id = p.subject_id and s.user_id = p.user_id
 left join public.project_deletions d on d.user_id = p.user_id and d.project_id = p.id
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

-- ---------------------------------------------------------------------------------------------------------------
-- Deleting a path.

-- The Atlas concepts a path touches: linked to its checkpoints, practised or evidenced in it, or named by its notes,
-- misconceptions, attempt tags and practice topics. Internal: called by the preview and the purge.
create function public.lemma_project_concepts(p_owner uuid, p_project uuid)
returns uuid[]
language sql
stable
security definer
set search_path = ''
as $$
 select coalesce(pg_catalog.array_agg(distinct c.id), '{}'::uuid[])
 from (
  select cc.concept_id as id from public.checkpoint_concepts cc
   join public.checkpoints k on k.user_id = cc.user_id and k.id = cc.checkpoint_id
   where k.user_id = p_owner and k.project_id = p_project
  union all select e.concept_id from public.evidence e where e.user_id = p_owner and e.project_id = p_project
  union all select b.concept_id from public.atlas_practice_bank b where b.user_id = p_owner and b.project_id = p_project
  union all select n.concept_id from public.notes n where n.user_id = p_owner and n.project_id = p_project
  union all select m.concept_id from public.misconceptions m where m.user_id = p_owner and m.project_id = p_project
  union all select t.concept_id from public.attempt_tags t
   join public.attempts a on a.user_id = t.user_id and a.id = t.attempt_id
   where a.user_id = p_owner and a.project_id = p_project
  union all select pt.concept_id from public.practice_topics pt
   join public.checkpoints k on k.user_id = pt.user_id and k.id = pt.checkpoint_id
   where k.user_id = p_owner and k.project_id = p_project
 ) c
 join public.concepts x on x.user_id = p_owner and x.id = c.id
$$;
revoke all on function public.lemma_project_concepts(uuid, uuid) from public, anon, authenticated;

-- True only inside lemma_purge_project_rows, in its own backend and transaction.
create function public.lemma_project_purge_active(p_owner uuid)
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
 select exists(select 1 from public.project_deletions d where d.user_id = p_owner
  and d.cleanup_txid = pg_catalog.txid_current() and d.cleanup_pid = pg_catalog.pg_backend_pid())
$$;
revoke all on function public.lemma_project_purge_active(uuid) from public, anon, authenticated;

-- Replaces lemma_guard_concept_evidence_delete (20261218002300_n226_atlas_safe_graph_edits.sql) with one added branch:
-- a path purge's own transaction-bound marker passes, as account cleanup's does. Ordinary merges and deletes still
-- meet every check below.
create or replace function public.lemma_guard_concept_evidence_delete()
returns trigger language plpgsql security definer set search_path='' as $guard$
begin
 -- Auth account deletion cascades from the already-deleted auth.users row. A
 -- normal Atlas merge/delete has an extant owner and must pass this guard.
 -- Explicit owner-account purges run with a transaction-bound marker that
 -- only the service-role cleanup function can set. Do not block that cleanup
 -- while its auth.users row is still present (N191); ordinary merges have no marker.
 if pg_catalog.current_setting('role',true)='service_role' and exists(
    select 1 from public.account_deletion_requests d
    where d.user_id=old.user_id
      and d.cleanup_txid=pg_catalog.txid_current()
      and d.cleanup_pid=pg_catalog.pg_backend_pid()) then
   return old;
 end if;
 -- N299: deleting a path deletes its concepts with their links; only lemma_purge_project_rows sets this marker.
 if public.lemma_project_purge_active(old.user_id) then
   return old;
 end if;
 if pg_catalog.pg_trigger_depth()>1 and
    not exists(select 1 from auth.users where id=old.user_id) then
   return old;
 end if;
 if exists(select 1 from public.attempts a where a.user_id=old.user_id and old.id=any(a.cued))
 or exists(select 1 from public.items i where i.user_id=old.user_id and old.id=any(i.cued))
 or exists(select 1 from public.attempt_tags where user_id=old.user_id and concept_id=old.id)
 or exists(select 1 from public.instruction_events where user_id=old.user_id and concept_id=old.id)
 or exists(select 1 from public.assumptions where user_id=old.user_id and concept_id=old.id)
 or exists(select 1 from public.recheck_decisions where user_id=old.user_id and concept_id=old.id)
 or exists(select 1 from public.evidence where user_id=old.user_id and concept_id=old.id)
 or exists(select 1 from public.atlas_links where user_id=old.user_id and (from_id=old.id or to_id=old.id))
 or exists(select 1 from public.concept_aliases where user_id=old.user_id and (concept_a=old.id or concept_b=old.id))
 or exists(select 1 from public.atlas_practice_bank where user_id=old.user_id and concept_id=old.id)
 or exists(select 1 from public.rechecks where user_id=old.user_id and class_id=old.id)
 or exists(select 1 from public.concepts where user_id=old.user_id and family_id=old.id and id<>old.id)
 or exists(select 1 from public.items where user_id=old.user_id and concept_tags::text like '%'||old.id::text||'%')
 then
   raise exception 'Atlas concept has learning evidence or semantic links; preserve the source and create an alias instead of merging';
 end if;
 return old;
end;
$guard$;

-- Replaces atlas_freeze_evidence (20261218004600_n246_exam_evidence.sql) with one added branch: a path purge's own
-- transaction-bound marker may delete the evidence it erases. Every other write still meets the freeze.
create or replace function public.atlas_freeze_evidence() returns trigger
language plpgsql security invoker set search_path='' as $freeze$
declare undoing boolean:=pg_catalog.current_setting('lemma.tool',true)='undo'
 and current_user not in ('anon','authenticated','service_role');
begin
 if pg_catalog.pg_trigger_depth()>1 then
  if TG_OP='DELETE' then return old; end if;
  return new;
 end if;
 if TG_OP='DELETE' and pg_catalog.current_setting('role',true)='service_role' then
  if public.lemma_evidence_purge_active(old.user_id) then return old; end if;
 end if;
 -- N299: only lemma_purge_project_rows sets this marker, in its own backend and transaction.
 if TG_OP='DELETE' and public.lemma_project_purge_active(old.user_id) then return old; end if;
 if exists(select 1 from public.settings where user_id=coalesce(new.user_id,old.user_id) and atlas_migrated_at is not null) then
  if TG_OP='DELETE' and undoing and old.ctx->>'mode'='exam' then return old; end if;
  if TG_OP='INSERT' and (pg_catalog.current_setting('role',true)='service_role' or undoing) and new.ctx->>'mode'='exam'
    and new.origin='tutor' and exists(select 1 from public.session_events e join public.sessions s on s.id=e.session_id
       where e.id=new.session_event_id and e.user_id=new.user_id and s.user_id=new.user_id
         and s.project_id=new.project_id and e.session_id=new.session_id)
    and (undoing or public.lemma_exam_event_context(new.user_id,new.project_id,jsonb_strip_nulls(jsonb_build_object(
      'sitting',new.ctx->>'sittingId','row',new.ctx->>'rowKey','delivery_ref',new.ctx->>'deliveryRef')))=
      (select jsonb_object_agg(key,value) from jsonb_each(new.ctx) where key in ('mode','sittingId','rowKey','deliveryRef'))) then
   return new;
  end if;
  raise exception 'Evidence is frozen after Atlas cutover';
 end if;
 if TG_OP='DELETE' then return old; end if;
 return new;
end
$freeze$;

-- What deleting a path removes, for the confirmation sheet.
create function public.lemma_project_delete_preview(p_project uuid)
returns jsonb
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
 uid uuid := auth.uid();
 path public.projects;
 concept_ids uuid[];
 shared uuid[];
begin
 if uid is null then
  raise exception 'Sign in to delete a path' using errcode = '42501';
 end if;
 select * into path from public.projects p where p.id = p_project and p.user_id = uid and not p.system;
 if not found then
  raise exception 'Path not found' using errcode = 'P0002';
 end if;
 concept_ids := public.lemma_project_concepts(uid, p_project);
 -- Concepts this path shares with another path: deleting them removes their links and evidence there too.
 with other as (
  select cc.concept_id as id, k.project_id from public.checkpoint_concepts cc
   join public.checkpoints k on k.user_id = cc.user_id and k.id = cc.checkpoint_id
   where cc.user_id = uid and cc.concept_id = any(concept_ids)
  union all select e.concept_id, e.project_id from public.evidence e where e.user_id = uid and e.concept_id = any(concept_ids)
  union all select n.concept_id, n.project_id from public.notes n where n.user_id = uid and n.concept_id = any(concept_ids)
  union all select b.concept_id, b.project_id from public.atlas_practice_bank b where b.user_id = uid and b.concept_id = any(concept_ids)
 )
 select coalesce(pg_catalog.array_agg(distinct o.id), '{}'::uuid[]) into shared
 from other o join public.projects q on q.user_id = uid and q.id = o.project_id
 where o.project_id <> p_project and not q.system;
 return pg_catalog.jsonb_build_object(
  'title', path.title,
  'checkpoints', (select count(*) from public.checkpoints c where c.user_id = uid and c.project_id = p_project),
  'sessions', (select count(*) from public.sessions s where s.user_id = uid and s.project_id = p_project),
  'cards', (select count(*) from public.cards c join public.notes n on n.user_id = c.user_id and n.id = c.note_id
   where n.user_id = uid and n.project_id = p_project),
  'sources', (select count(*) from public.sources s where s.user_id = uid and s.project_id = p_project),
  'timeEntries', (select count(*) from public.study_entries e where e.user_id = uid and e.project_id = p_project),
  'tasks', (select count(*) from public.tasks t where t.user_id = uid and t.project_id = p_project),
  'calendarBlocks', (select count(*) from public.calendar_blocks b where b.user_id = uid and b.project_id = p_project),
  'concepts', pg_catalog.cardinality(concept_ids),
  'sharedConcepts', pg_catalog.cardinality(shared),
  'sharedPaths', (select coalesce(pg_catalog.jsonb_agg(distinct q.title), '[]'::jsonb)
   from public.projects q where q.user_id = uid and q.id <> p_project and not q.system and (
    exists(select 1 from public.checkpoint_concepts cc join public.checkpoints k on k.user_id = cc.user_id and k.id = cc.checkpoint_id
     where k.user_id = uid and k.project_id = q.id and cc.concept_id = any(shared))
    or exists(select 1 from public.evidence e where e.user_id = uid and e.project_id = q.id and e.concept_id = any(shared))
    or exists(select 1 from public.notes n where n.user_id = uid and n.project_id = q.id and n.concept_id = any(shared))
    or exists(select 1 from public.atlas_practice_bank b where b.user_id = uid and b.project_id = q.id and b.concept_id = any(shared)))));
end
$$;
revoke all on function public.lemma_project_delete_preview(uuid) from public, anon;
grant execute on function public.lemma_project_delete_preview(uuid) to authenticated, service_role;

-- Move a path to Deleted: hidden at once (archived), purged after 7 days. The caller types the path's name.
create function public.lemma_trash_project(p_project uuid, p_confirm text)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
 uid uuid := auth.uid();
 path public.projects;
 marker public.project_deletions;
begin
 if uid is null then
  raise exception 'Sign in to delete a path' using errcode = '42501';
 end if;
 select * into path from public.projects p where p.id = p_project and p.user_id = uid and not p.system for update;
 if not found then
  raise exception 'Path not found' using errcode = 'P0002';
 end if;
 if exists(select 1 from public.project_deletions d where d.user_id = uid and d.project_id = p_project) then
  raise exception 'This path is already in Deleted' using errcode = '55000';
 end if;
 if p_confirm is distinct from path.title then
  raise exception 'Type the path''s name exactly to delete it' using errcode = '22023';
 end if;
 if pg_catalog.current_setting('role', true) is distinct from 'service_role' then
  perform pg_catalog.set_config('lemma.source', 'app', true);
  perform pg_catalog.set_config('lemma.tool', 'delete_path', true);
  perform pg_catalog.set_config('lemma.summary', 'Move path to Deleted', true);
 end if;
 insert into public.project_deletions(user_id, project_id, title, previous_status, purge_after)
  values(uid, p_project, path.title, path.status, pg_catalog.now() + interval '7 days')
  returning * into marker;
 update public.projects p set status = 'archived' where p.id = p_project and p.user_id = uid and p.status <> 'archived';
 return pg_catalog.jsonb_build_object('projectId', p_project, 'requestedAt', marker.requested_at, 'purgeAfter', marker.purge_after);
end
$$;
revoke all on function public.lemma_trash_project(uuid, text) from public, anon;
grant execute on function public.lemma_trash_project(uuid, text) to authenticated, service_role;

-- Bring a path back from Deleted, with the status it had.
create function public.lemma_restore_deleted_project(p_project uuid)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
 uid uuid := auth.uid();
 marker public.project_deletions;
 restored public.projects;
begin
 if uid is null then
  raise exception 'Sign in to restore a path' using errcode = '42501';
 end if;
 select * into marker from public.project_deletions d where d.user_id = uid and d.project_id = p_project for update;
 if not found then
  raise exception 'Path not found in Deleted' using errcode = 'P0002';
 end if;
 if pg_catalog.current_setting('role', true) is distinct from 'service_role' then
  perform pg_catalog.set_config('lemma.source', 'app', true);
  perform pg_catalog.set_config('lemma.tool', 'restore_deleted_path', true);
  perform pg_catalog.set_config('lemma.summary', 'Restore deleted path', true);
 end if;
 delete from public.project_deletions d where d.user_id = uid and d.project_id = p_project;
 update public.projects p set status = marker.previous_status where p.id = p_project and p.user_id = uid
  returning p.* into restored;
 return pg_catalog.to_jsonb(restored);
end
$$;
revoke all on function public.lemma_restore_deleted_project(uuid) from public, anon;
grant execute on function public.lemma_restore_deleted_project(uuid) to authenticated, service_role;

-- Erase one path in Deleted and everything about it. Internal: the owner reaches it through lemma_purge_project or
-- lemma_purge_expired_projects. Returns the Storage keys the app removes afterwards (PDFs, tutor drawings and photos).
create function public.lemma_purge_project_rows(p_owner uuid, p_project uuid)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
 checkpoint_ids uuid[]; session_ids uuid[]; note_ids uuid[]; card_ids uuid[]; source_ids uuid[]; item_ids uuid[];
 task_ids uuid[]; series_ids uuid[]; deadline_ids uuid[]; block_ids uuid[]; occurrence_ids uuid[];
 preset_ids uuid[]; entry_ids uuid[]; concept_ids uuid[];
 source_keys jsonb; ink_keys jsonb;
 purge_action bigint; touched bigint[];
begin
 perform 1 from public.project_deletions d where d.user_id = p_owner and d.project_id = p_project for update;
 if not found then
  raise exception 'Path is not in Deleted' using errcode = 'P0002';
 end if;
 update public.project_deletions d set cleanup_txid = pg_catalog.txid_current(), cleanup_pid = pg_catalog.pg_backend_pid()
  where d.user_id = p_owner and d.project_id = p_project;
 perform pg_catalog.set_config('lemma.source', 'app', true);
 perform pg_catalog.set_config('lemma.tool', 'purge_path', true);
 perform pg_catalog.set_config('lemma.summary', 'Delete path permanently', true);

 -- Everything that belongs to the path, collected before any row goes.
 select coalesce(pg_catalog.array_agg(id), '{}') into checkpoint_ids from public.checkpoints where user_id = p_owner and project_id = p_project;
 select coalesce(pg_catalog.array_agg(id), '{}') into session_ids from public.sessions where user_id = p_owner and project_id = p_project;
 select coalesce(pg_catalog.array_agg(id), '{}') into note_ids from public.notes where user_id = p_owner and project_id = p_project;
 select coalesce(pg_catalog.array_agg(id), '{}') into card_ids from public.cards where user_id = p_owner and note_id = any(note_ids);
 select coalesce(pg_catalog.array_agg(id), '{}') into source_ids from public.sources where user_id = p_owner and project_id = p_project;
 select coalesce(pg_catalog.array_agg(id), '{}') into item_ids from public.items
  where user_id = p_owner and (checkpoint_id = any(checkpoint_ids) or source_id = any(source_ids));
 select coalesce(pg_catalog.array_agg(id), '{}') into series_ids from public.task_series
  where user_id = p_owner and (project_id = p_project or checkpoint_id = any(checkpoint_ids));
 select coalesce(pg_catalog.array_agg(id), '{}') into task_ids from public.tasks
  where user_id = p_owner and (project_id = p_project or checkpoint_id = any(checkpoint_ids) or series_id = any(series_ids));
 select coalesce(pg_catalog.array_agg(id), '{}') into deadline_ids from public.deadlines
  where user_id = p_owner and (project_id = p_project or checkpoint_id = any(checkpoint_ids));
 select coalesce(pg_catalog.array_agg(id), '{}') into block_ids from public.calendar_blocks
  where user_id = p_owner and (project_id = p_project or checkpoint_id = any(checkpoint_ids) or session_id = any(session_ids)
   or task_id = any(task_ids) or deadline_id = any(deadline_ids));
 select coalesce(pg_catalog.array_agg(id), '{}') into occurrence_ids from public.calendar_occurrence_changes
  where user_id = p_owner and series_id = any(block_ids);
 select coalesce(pg_catalog.array_agg(id), '{}') into preset_ids from public.presets
  where user_id = p_owner and (project_id = p_project or checkpoint_id = any(checkpoint_ids));
 select coalesce(pg_catalog.array_agg(id), '{}') into entry_ids from public.study_entries
  where user_id = p_owner and (project_id = p_project or checkpoint_id = any(checkpoint_ids) or session_id = any(session_ids)
   or preset_id = any(preset_ids));
 concept_ids := public.lemma_project_concepts(p_owner, p_project);
 select coalesce(pg_catalog.jsonb_agg(distinct s.storage_path), '[]') into source_keys from public.sources s
  where s.user_id = p_owner and s.project_id = p_project and s.storage_path is not null;
 select coalesce(pg_catalog.jsonb_agg(distinct k.key), '[]') into ink_keys from (
  select p_owner::text || '/' || a.id::text as key from public.tutor_turn_attachments a
   join public.tutor_turns t on t.user_id = a.user_id and t.id = a.turn_id
   join public.tutor_threads h on h.user_id = t.user_id and h.id = t.thread_id
   where h.user_id = p_owner and h.project_id = p_project
  union all
  select p_owner::text || '/' || (x.value->>'id')
   from public.exam_tutor_turns t
   join public.exam_tutor_threads h on h.user_id = t.user_id and h.id = t.thread_id
   cross join lateral pg_catalog.jsonb_array_elements(case when pg_catalog.jsonb_typeof(t.attachments) = 'array' then t.attachments else '[]' end) x
   where h.user_id = p_owner and h.project_id = p_project and x.value->>'id' ~ '^[0-9a-f-]{36}$'
 ) k;

 -- Evidence is append-only (evidence_append_only), so no foreign-key action may null its links: the path's own
 -- evidence, and other paths' evidence about the deleted concepts or practice items, goes first.
 delete from public.evidence where user_id = p_owner and (project_id = p_project or concept_id = any(concept_ids)
  or item_id = any(item_ids) or checkpoint_id = any(checkpoint_ids) or session_id = any(session_ids));

 -- Rows that point at the path without cascading, children first.
 delete from public.study_events where user_id = p_owner and entry_id = any(entry_ids);
 delete from public.day_plan_items where user_id = p_owner and (calendar_block_id = any(block_ids) or task_id = any(task_ids));
 update public.day_plans set tomorrow_first_task_id = null where user_id = p_owner and tomorrow_first_task_id = any(task_ids);
 delete from public.parked_thoughts where user_id = p_owner and destination_id = any(task_ids);
 delete from public.review_run_items where user_id = p_owner and card_id = any(card_ids);
 delete from public.calendar_blocks where user_id = p_owner and id = any(block_ids);
 delete from public.study_entries where user_id = p_owner and id = any(entry_ids);
 delete from public.tasks where user_id = p_owner and id = any(task_ids);
 delete from public.task_series where user_id = p_owner and id = any(series_ids);
 delete from public.deadlines where user_id = p_owner and id = any(deadline_ids);
 delete from public.presets where user_id = p_owner and id = any(preset_ids);
 delete from public.study_goals where user_id = p_owner and project_id = p_project;
 delete from public.notifications where user_id = p_owner and project_id = p_project;
 delete from public.scheduler_runs where user_id = p_owner and project_id = p_project;
 -- Attempts go before the path so their evidence history closes under it (the cascade then removes that history).
 delete from public.attempts where user_id = p_owner and project_id = p_project;
 delete from public.items where user_id = p_owner and id = any(item_ids);

 -- The path's concepts, shared ones included (the Owner's choice): their links, tags, aliases, practice and evidence
 -- (above) go with them; other paths keep their cards, unlinked from the deleted concepts. Other paths' attempts are
 -- append-only (atlas_attempt_append_only) and keep the ids they cued, as history.
 if pg_catalog.cardinality(concept_ids) > 0 then
  update public.items i set cued = array(select x from pg_catalog.unnest(i.cued) x where x <> all(concept_ids))
   where i.user_id = p_owner and i.cued && concept_ids;
  update public.items i set concept_tags = (select coalesce(pg_catalog.jsonb_agg(t.value), '[]'::jsonb)
    from pg_catalog.jsonb_array_elements(i.concept_tags) t
    where not exists(select 1 from pg_catalog.unnest(concept_ids) c where t.value::text like '%' || c::text || '%'))
   where i.user_id = p_owner and exists(select 1 from pg_catalog.unnest(concept_ids) c where i.concept_tags::text like '%' || c::text || '%');
  delete from public.rechecks where user_id = p_owner and class_id = any(concept_ids);
  delete from public.concepts where user_id = p_owner and id = any(concept_ids);
 end if;

 -- The path: sessions, checkpoints, notes, cards, reviews, sources, evidence, tutor and exam threads cascade.
 delete from public.projects where user_id = p_owner and id = p_project;
 delete from public.calendar_input_history where user_id = p_owner
  and source in ('calendar_blocks', 'calendar_occurrence_changes') and source_key = any(block_ids || occurrence_ids);

 -- The journal forgets the deleted rows: their earlier changes, then this purge's own record.
 select a.no into purge_action from public.actions a where a.txid = pg_catalog.txid_current() and a.user_id = p_owner;
 if purge_action is not null then
  select coalesce(pg_catalog.array_agg(distinct h.action_no), '{}') into touched
   from public.action_changes h
   join public.actions a on a.no = h.action_no
   join public.action_changes pc on pc.action_no = purge_action and pc.op = 'delete'
    and pc.table_name = h.table_name and pc.row_pk = h.row_pk
   where a.user_id = p_owner and h.action_no <> purge_action;
  delete from public.action_changes h
   using public.action_changes pc
   where h.action_no = any(touched) and pc.action_no = purge_action and pc.op = 'delete'
    and pc.table_name = h.table_name and pc.row_pk = h.row_pk;
  -- Actions left with no changes go too; undo links to them are cleared first. Actions that still hold other
  -- changes keep their undo state.
  select coalesce(pg_catalog.array_agg(a.no), '{}') into touched from public.actions a
   where a.no = any(touched) and a.user_id = p_owner
    and not exists(select 1 from public.action_changes c where c.action_no = a.no);
  update public.actions a set undoes = null where a.user_id = p_owner and a.undoes = any(touched);
  update public.actions a set undone_by = null where a.user_id = p_owner and a.undone_by = any(touched);
  delete from public.actions a where a.no = any(touched) and a.user_id = p_owner;
  delete from public.action_changes where action_no = purge_action;
  delete from public.actions where no = purge_action;
 end if;
 delete from public.project_deletions where user_id = p_owner and project_id = p_project;
 return pg_catalog.jsonb_build_object('projectId', p_project,
  'storage', pg_catalog.jsonb_build_object('sources', source_keys, 'tutorInk', ink_keys));
end
$$;
revoke all on function public.lemma_purge_project_rows(uuid, uuid) from public, anon, authenticated;

-- Delete now: the caller's own path, already in Deleted.
create function public.lemma_purge_project(p_project uuid)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare uid uuid := auth.uid();
begin
 if uid is null then
  raise exception 'Sign in to delete a path' using errcode = '42501';
 end if;
 return public.lemma_purge_project_rows(uid, p_project);
end
$$;
revoke all on function public.lemma_purge_project(uuid) from public, anon;
grant execute on function public.lemma_purge_project(uuid) to authenticated, service_role;

-- The caller's paths whose 7 days in Deleted are over (the app calls this when Paths opens).
create function public.lemma_purge_expired_projects()
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
 uid uuid := auth.uid();
 due record;
 result jsonb;
 purged integer := 0;
 sources jsonb := '[]';
 ink jsonb := '[]';
begin
 if uid is null then
  raise exception 'Sign in to delete paths' using errcode = '42501';
 end if;
 for due in select d.project_id from public.project_deletions d where d.user_id = uid and d.purge_after <= pg_catalog.now()
  order by d.purge_after limit 5 loop
  result := public.lemma_purge_project_rows(uid, due.project_id);
  purged := purged + 1;
  sources := sources || (result->'storage'->'sources');
  ink := ink || (result->'storage'->'tutorInk');
 end loop;
 return pg_catalog.jsonb_build_object('purged', purged, 'storage', pg_catalog.jsonb_build_object('sources', sources, 'tutorInk', ink));
end
$$;
revoke all on function public.lemma_purge_expired_projects() from public, anon;
grant execute on function public.lemma_purge_expired_projects() to authenticated, service_role;
