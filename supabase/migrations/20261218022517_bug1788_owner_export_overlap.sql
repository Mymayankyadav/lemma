-- Bug #1788: keep each in-progress backup readable through its own snapshot ID.
create or replace function public.begin_owner_export() returns uuid
language plpgsql security definer set search_path = '' as $begin$
declare
  owner_id uuid := auth.uid();
  cutoff timestamptz := pg_catalog.now() - interval '15 minutes';
  result uuid;
begin
  if pg_catalog.current_setting('role', true) is distinct from 'authenticated' or owner_id is null then
    raise exception 'Authenticated owner required';
  end if;

  perform pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtextextended(owner_id::text || ':export', 0));
  -- Exports always have a settings array, even when empty. Atlas conversion
  -- also uses this table for checksums, which do not take a backup slot.
  if (select count(*) from public.owner_export_snapshots as snapshot
      where snapshot.user_id = owner_id and snapshot.created_at > cutoff
        and pg_catalog.jsonb_typeof(snapshot.data -> 'settings') = 'array') >= 2 then
    raise exception 'Two backups are already in progress. Wait for one to finish or expire.';
  end if;

  delete from public.owner_export_snapshots where user_id = owner_id and created_at <= cutoff;
  insert into public.owner_export_snapshots(user_id, data)
    values (owner_id, lemma_export_private.snapshot_data(owner_id)) returning id into result;
  return result;
end
$begin$;
