-- OS-L28 needs OS-L40's approval-key table, which installs the N103 account-deletion
-- write guard. The Life harness has no N103 schema, so load just its request table and
-- the current guard (money_57) here before applying OS-L40.
create table public.account_deletion_requests(
  user_id uuid primary key references auth.users(id) on delete cascade,
  requested_at timestamptz not null default pg_catalog.clock_timestamp(),
  cleanup_txid bigint,
  cleanup_pid integer
);
revoke all on public.account_deletion_requests from public,anon,authenticated,service_role;
create function public.lemma_block_account_deletion_writes()
returns trigger language plpgsql security definer set search_path='' as $$
declare
 caller text:=pg_catalog.current_setting('role',true);
 blocked boolean:=false;
begin
 if TG_OP='DELETE' then
  blocked:=exists(select 1 from public.account_deletion_requests d
   where d.user_id=old.user_id and not (
    (pg_catalog.pg_trigger_depth()>1 and not exists (
      select 1 from auth.users u where u.id=old.user_id)) or
    (caller='service_role' and d.cleanup_txid is not null
     and d.cleanup_pid is not null
     and d.cleanup_txid=pg_catalog.txid_current()
     and d.cleanup_pid=pg_catalog.pg_backend_pid())));
 elsif pg_catalog.pg_trigger_depth()=1 then
  blocked:=exists(select 1 from public.account_deletion_requests d
   where d.user_id=new.user_id
    or (TG_OP='UPDATE' and d.user_id=old.user_id));
 end if;
 if blocked then
  raise exception 'Account deletion is in progress' using errcode='42501';
 end if;
 if TG_OP='DELETE' then return old; end if;
 return new;
end
$$;
revoke all on function public.lemma_block_account_deletion_writes() from public,anon,authenticated,service_role;
