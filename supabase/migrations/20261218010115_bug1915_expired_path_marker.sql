-- BUG1915: selecting an expired marker does not authorize deletion after waiting for a restore/re-trash.
-- Recheck the current marker under the purge helper's project-then-marker locks. Manual Delete now keeps
-- using lemma_purge_project_rows directly, so it remains available during the seven-day grace period.
create or replace function public.lemma_purge_expired_projects()
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
 uid uuid := auth.uid();
 due record;
 path_status text;
 marker public.project_deletions;
 purged integer := 0;
begin
 if uid is null then
  raise exception 'Sign in to delete paths' using errcode = '42501';
 end if;
 for due in select d.project_id from public.project_deletions d where d.user_id = uid and d.purge_after <= pg_catalog.now()
  order by d.purge_after, d.project_id limit 5 loop
  begin
   select p.status into path_status from public.projects p where p.user_id = uid and p.id = due.project_id for update;
   -- A separate read after the project lock sees a marker replaced while this sweep was waiting.
   select d.* into marker from public.project_deletions d where d.user_id = uid and d.project_id = due.project_id for update;
   if not found or path_status is distinct from 'archived' or marker.purge_after > pg_catalog.now() then
    continue;
   end if;
   perform public.lemma_purge_project_rows(uid, due.project_id);
   purged := purged + 1;
  exception when sqlstate 'P0002' then null;
  end;
 end loop;
 return pg_catalog.jsonb_build_object('purged', purged,
  'remaining', (select count(*) from public.project_deletions d where d.user_id = uid and d.purge_after <= pg_catalog.now()),
  'pendingFiles', (select count(*) from public.storage_cleanup c where c.user_id = uid));
end
$$;
-- CREATE OR REPLACE retains the existing owner and EXECUTE grants; signature and security settings are unchanged.
