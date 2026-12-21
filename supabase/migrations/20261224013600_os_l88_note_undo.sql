-- OS-L88: the create receipt can only undo this owner's unchanged, still-open note.
-- A waiting DELETE rechecks these predicates on the row committed by the other writer.
create function public.quick_capture_undo_create(p_id uuid, p_expected_version integer, p_created_at timestamptz)
returns jsonb language plpgsql security definer set search_path='' as $undo$
declare
 owner_id uuid := auth.uid();
 paths jsonb;
begin
 if pg_catalog.current_setting('role',true) is distinct from 'authenticated' or owner_id is null then
  raise exception 'Authenticated owner required' using errcode='42501';
 end if;
 delete from public.quick_captures q
  where q.id=p_id and q.user_id=owner_id and q.created_at=p_created_at
    and q.status='open' and q.version=1 and p_expected_version=q.version;
 if not found then
  return pg_catalog.jsonb_build_object('removed',false,'files','[]'::jsonb);
 end if;

 -- Retain the existing private-bucket lifecycle. Only keys of the deleted note
 -- become removable, and a lost response can still use quick_capture_pending_files.
 with released as (
  update public.quick_capture_files f
     set capture_id=null,state='removing',changed_at=pg_catalog.now()
   where f.user_id=owner_id and f.capture_id=p_id and f.state='active'
  returning f.file_id
 )
 select coalesce(pg_catalog.jsonb_agg(owner_id::text||'/'||file_id::text order by file_id),'[]'::jsonb)
 into paths from released;
 return pg_catalog.jsonb_build_object('removed',true,'files',paths);
end
$undo$;
revoke all on function public.quick_capture_undo_create(uuid,integer,timestamptz) from public,anon,service_role;
grant execute on function public.quick_capture_undo_create(uuid,integer,timestamptz) to authenticated;
