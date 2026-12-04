-- Preserve tutoring during ordinary plan edits while allowing the established
-- account purge and an explicitly confirmed N299 path purge.
create function public.lemma_guard_checkpoint_tutor_delete()
returns trigger language plpgsql security definer set search_path='' as $guard$
begin
 if pg_catalog.current_setting('role',true)='service_role' and exists(
   select 1 from public.account_deletion_requests d where d.user_id=old.user_id
    and d.cleanup_txid=pg_catalog.txid_current() and d.cleanup_pid=pg_catalog.pg_backend_pid()) then
  return old;
 end if;
 if pg_catalog.pg_trigger_depth()>1 and (
   not exists(select 1 from auth.users where id=old.user_id) or exists(
    select 1 from public.project_deletions d
    where d.user_id=old.user_id and d.project_id=old.project_id
      and d.cleanup_txid=pg_catalog.txid_current() and d.cleanup_pid=pg_catalog.pg_backend_pid())) then
  return old;
 end if;
 -- Public tutor writes hold the checkpoint FOR SHARE. Also lock an existing
 -- empty thread so a privileged first-turn insertion cannot race its cascade.
 perform 1 from public.tutor_threads h where h.user_id=old.user_id and h.checkpoint_id=old.id for update;
 if exists(select 1 from public.tutor_threads h where h.user_id=old.user_id and h.checkpoint_id=old.id
   and (h.last_sequence>0 or exists(select 1 from public.tutor_turns t where t.user_id=h.user_id and t.thread_id=h.id))) then
  raise exception 'Checkpoint has a saved tutor conversation; preserve or archive it instead of removing it';
 end if;
 return old;
end $guard$;
revoke all on function public.lemma_guard_checkpoint_tutor_delete() from public,anon;
create trigger zz_checkpoint_preserve_tutor before delete on public.checkpoints
 for each row execute function public.lemma_guard_checkpoint_tutor_delete();
