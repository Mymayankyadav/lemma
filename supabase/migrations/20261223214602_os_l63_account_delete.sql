-- OS-L63: preserve the Drive graph until both private Storage roots have
-- been removed through the Storage API, then purge children before parents.
-- No existing migration or FK is changed.

-- Serialize deletion-marker creation with Drive writes for this Auth owner.
create function lemma_life.drive_delete_marker_lock() returns trigger
language plpgsql security definer set search_path='' as $$
begin
 perform 1 from auth.users where id=new.user_id for update;
 return new;
end
$$;
revoke all on function lemma_life.drive_delete_marker_lock() from public,anon,authenticated,service_role;
create trigger drive_delete_marker_lock before insert on public.account_deletion_requests
 for each row execute function lemma_life.drive_delete_marker_lock();

create function lemma_life.drive_owner_writable(p_owner uuid) returns void
language plpgsql security definer set search_path='' as $$
begin
 perform 1 from auth.users where id=p_owner for key share;
 if not found or exists(select 1 from public.account_deletion_requests where user_id=p_owner) then
  raise exception 'Account unavailable' using errcode='42501';
 end if;
end
$$;
revoke all on function lemma_life.drive_owner_writable(uuid) from public,anon,authenticated,service_role;

create function lemma_life.drive_task_owner_write_guard() returns trigger
language plpgsql security definer set search_path='' as $$
begin
 perform lemma_life.drive_owner_writable(new.user_id);
 return new;
end
$$;
revoke all on function lemma_life.drive_task_owner_write_guard() from public,anon,authenticated,service_role;
create trigger drive_task_owner_write_guard before insert or update on lemma_life.drive_tasks
 for each row execute function lemma_life.drive_task_owner_write_guard();

-- Preserve the existing task lock and its errors; prevent new offers and other
-- task actions once the account marker has committed.
create or replace function lemma_life.drive_task_lock(p_owner uuid,p_task text) returns lemma_life.drive_tasks
language plpgsql security definer set search_path='' as $$
declare t lemma_life.drive_tasks;
begin
 perform lemma_life.drive_owner_writable(p_owner);
 select * into t from lemma_life.drive_tasks where user_id=p_owner and ref=p_task for update;
 if not found or t.state='closed' or t.retention_until<=clock_timestamp() then raise exception 'Task unavailable' using errcode='42501'; end if;
 return t;
end
$$;

-- Service Storage uploads bypass authenticated RLS. Check the actual private
-- bucket path at metadata insertion/update, including a late signed PUT.
create function lemma_life.drive_storage_owner_write_guard() returns trigger
language plpgsql security definer set search_path='' as $$
declare owner_id uuid;
begin
 if new.bucket_id='drive-workspace' then
  select t.user_id into owner_id from lemma_life.drive_tasks t
   where pg_catalog.split_part(new.name,'/',1) in ('staging','admitted')
    and t.ref=pg_catalog.split_part(new.name,'/',2)
    and pg_catalog.split_part(new.name,'/',3)<>''
    and pg_catalog.split_part(new.name,'/',4)<>'';
  if not found then raise exception 'Drive Storage task unavailable' using errcode='42501'; end if;
  perform lemma_life.drive_owner_writable(owner_id);
 end if;
 return new;
end
$$;
revoke all on function lemma_life.drive_storage_owner_write_guard() from public,anon,authenticated,service_role;
do $storage_guard$
begin
 if pg_catalog.to_regclass('storage.objects') is not null then
  execute 'create trigger drive_storage_owner_write_guard before insert or update on storage.objects for each row execute function lemma_life.drive_storage_owner_write_guard()';
 end if;
end
$storage_guard$;

-- The verified account-delete edge should enumerate these exact roots in the
-- drive-workspace bucket before the row purge; never accept roots from clients.
create function public.lemma_account_drive_storage_roots(p_owner uuid) returns text[]
language plpgsql security definer set search_path='' as $$
begin
 if pg_catalog.current_setting('role',true) is distinct from 'service_role'
   or p_owner is null
   or not exists(select 1 from public.account_deletion_requests where user_id=p_owner) then
  raise exception 'Account deletion must be secured before Storage cleanup' using errcode='42501';
 end if;
 return array(select root.prefix||'/'||t.ref
  from lemma_life.drive_tasks t cross join (values ('staging'),('admitted')) as root(prefix)
  where t.user_id=p_owner order by t.ref,root.prefix);
end
$$;
revoke all on function public.lemma_account_drive_storage_roots(uuid) from public,anon,authenticated;
grant execute on function public.lemma_account_drive_storage_roots(uuid) to service_role;

create or replace function public.lemma_purge_account_rows(p_owner uuid)
returns jsonb language plpgsql security definer set search_path='' as $purge$
declare
 t record;
 removed bigint;
 changed bigint;
 remaining bigint;
 pass integer:=0;
 total_removed bigint:=0;
begin
 if pg_catalog.current_setting('role',true) is distinct from 'service_role'
   or p_owner is null then
  raise exception 'Service role required for account cleanup';
 end if;
 if not exists(select 1 from public.account_deletion_requests d
   where d.user_id=p_owner) then
  raise exception 'Account deletion must be secured before cleanup';
 end if;
 -- The marker row lock serializes concurrent purges. The backend/XID pair
 -- authorizes root DELETE only for this actual cleanup transaction, not MCP.
 update public.account_deletion_requests
  set cleanup_txid=pg_catalog.txid_current(),cleanup_pid=pg_catalog.pg_backend_pid()
  where user_id=p_owner;
 -- Lock the task roots before deleting dependent rows. A pending Storage
 -- cleanup must fail closed: retain path ownership for the next API retry.
 perform 1 from lemma_life.drive_tasks where user_id=p_owner order by id for update;
 if pg_catalog.to_regclass('storage.objects') is not null then
  if exists(select 1 from storage.objects o join lemma_life.drive_tasks d
    on d.ref=pg_catalog.split_part(o.name,'/',2)
    where o.bucket_id='drive-workspace' and d.user_id=p_owner
     and pg_catalog.split_part(o.name,'/',1) in ('staging','admitted')) then
   raise exception 'Drive workspace Storage cleanup is incomplete' using errcode='55000';
  end if;
 end if;
 -- Versions refer to files and participants; invitations and grants also
 -- reference participants. Delete the full owner-scoped graph in FK order.
 delete from lemma_life.drive_task_file_versions v using lemma_life.drive_tasks d
  where v.task_id=d.id and d.user_id=p_owner;
 get diagnostics removed=row_count; total_removed:=total_removed+removed;
 delete from lemma_life.drive_task_files f using lemma_life.drive_tasks d
  where f.task_id=d.id and d.user_id=p_owner;
 get diagnostics removed=row_count; total_removed:=total_removed+removed;
 delete from lemma_life.drive_task_grants g using lemma_life.drive_tasks d
  where g.task_id=d.id and d.user_id=p_owner;
 get diagnostics removed=row_count; total_removed:=total_removed+removed;
 delete from lemma_life.drive_task_invitations i using lemma_life.drive_tasks d
  where i.task_id=d.id and d.user_id=p_owner;
 get diagnostics removed=row_count; total_removed:=total_removed+removed;
 delete from lemma_life.drive_task_sessions s using lemma_life.drive_tasks d
  where s.task_id=d.id and d.user_id=p_owner;
 get diagnostics removed=row_count; total_removed:=total_removed+removed;
 -- Delete all members of each owned task in one statement, including workers
 -- and their Main, so the self-referential reports_to FK remains satisfied.
 delete from lemma_life.drive_task_participants m using lemma_life.drive_tasks d
  where m.task_id=d.id and d.user_id=p_owner;
 get diagnostics removed=row_count; total_removed:=total_removed+removed;
 delete from lemma_life.drive_tasks where user_id=p_owner;
 get diagnostics removed=row_count; total_removed:=total_removed+removed;
 -- Retry tables whose FK-referenced parents cannot be removed until a
 -- child has been removed. On no progress, fail rather than weaken any FK.
 loop
  pass:=pass+1;
  changed:=0;
  -- action_changes has no user_id, and its FK to actions is RESTRICT.
  -- Delete ONLY details whose action belongs to this owner before attempting
  -- the parent audit rows. Keep another owner's action details untouched.
  delete from public.action_changes c
   using public.actions a
   where c.action_no=a.no and a.user_id=p_owner;
  get diagnostics removed=row_count;
  changed:=changed+removed;
  total_removed:=total_removed+removed;
  for t in
   select pg_catalog.format('%I.%I',n.nspname,c.relname) as qualified
   from pg_catalog.pg_class c
   join pg_catalog.pg_namespace n on n.oid=c.relnamespace
   join pg_catalog.pg_attribute a on a.attrelid=c.oid
   where n.nspname='public' and c.relkind in ('r','p')
    and a.attname='user_id' and a.attnum>0 and not a.attisdropped
    and c.relname<>'account_deletion_requests'
   order by c.relname
  loop
   begin
    execute 'delete from '||t.qualified||' where user_id=$1' using p_owner;
    get diagnostics removed=row_count;
    changed:=changed+removed;
    total_removed:=total_removed+removed;
   exception when foreign_key_violation then
    -- An FK-dependent row will be retried on the next pass.
    null;
   end;
  end loop;
  remaining:=0;
  for t in
   select pg_catalog.format('%I.%I',n.nspname,c.relname) as qualified
   from pg_catalog.pg_class c
   join pg_catalog.pg_namespace n on n.oid=c.relnamespace
   join pg_catalog.pg_attribute a on a.attrelid=c.oid
   where n.nspname='public' and c.relkind in ('r','p')
    and a.attname='user_id' and a.attnum>0 and not a.attisdropped
    and c.relname<>'account_deletion_requests'
   order by c.relname
  loop
   execute 'select count(*) from '||t.qualified||' where user_id=$1'
    into removed using p_owner;
   remaining:=remaining+removed;
  end loop;
  exit when remaining=0;
  if changed=0 or pass>=100 then
   raise exception 'Account rows remain blocked by foreign-key dependencies (% rows)',remaining;
  end if;
 end loop;
 update public.account_deletion_requests
  set cleanup_txid=null,cleanup_pid=null where user_id=p_owner;
 return pg_catalog.jsonb_build_object('status','purged',
  'rowsRemoved',total_removed,'passes',pass);
end
$purge$;
