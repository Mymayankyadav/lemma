-- Immutable Money facts participate in the existing owner-scoped account purge.
create function lemma_money.account_fact_deletion_allowed(p_owner uuid) returns boolean
language sql stable set search_path='' as $$
  select not exists(select 1 from auth.users u where u.id=p_owner)
    or (pg_catalog.current_setting('role',true)='service_role'
      and exists(select 1 from public.account_deletion_requests d where d.user_id=p_owner
        and d.cleanup_txid=pg_catalog.txid_current() and d.cleanup_pid=pg_catalog.pg_backend_pid()));
$$;
revoke all on function lemma_money.account_fact_deletion_allowed(uuid) from public, anon, authenticated, service_role;

create or replace function lemma_money.guard_posting() returns trigger
language plpgsql security definer set search_path = '' as $$
declare
  parent_posted_at timestamptz;
  parent_status text;
begin
  if tg_op in ('UPDATE','DELETE') then
    if tg_op='DELETE' and lemma_money.account_fact_deletion_allowed(old.user_id) then return old; end if;
    select posted_at,status into parent_posted_at,parent_status from public.money_entries
      where user_id=old.user_id and id=old.entry_id for update;
    if not found or parent_posted_at is not null or parent_status <> 'pending' then
      raise exception 'Posted money facts are immutable' using errcode='23514';
    end if;
    if tg_op='DELETE' then return old; end if;
    if (old.user_id,old.entry_id,old.id) is distinct from (new.user_id,new.entry_id,new.id) then
      raise exception 'A posting cannot change its entry' using errcode='23514';
    end if;
  else
    select posted_at,status into parent_posted_at,parent_status from public.money_entries
      where user_id=new.user_id and id=new.entry_id for update;
    if not found or parent_posted_at is not null or parent_status <> 'pending' then
      raise exception 'Postings require an open pending entry' using errcode='23514';
    end if;
  end if;
  return new;
end;
$$;

create or replace function lemma_money.guard_entry() returns trigger
language plpgsql security definer set search_path = '' as $$
begin
  if tg_op='DELETE' then
    if lemma_money.account_fact_deletion_allowed(old.user_id) then return old; end if;
    raise exception 'Money entries must be reversed' using errcode='23514';
  end if;
  if tg_op='INSERT' then
    if new.status <> 'pending' then raise exception 'A money entry must start pending' using errcode='23514'; end if;
    return new;
  end if;
  if new.user_id<>old.user_id or new.id<>old.id or new.created_at<>old.created_at
    or (old.status='reversed' and new.status<>old.status)
    or (old.status='posted' and new.status='pending')
    or (old.posted_at is not null and (
      new.posted_at is distinct from old.posted_at or new.value_on<>old.value_on
      or new.occurred_at is distinct from old.occurred_at or new.reverses_entry_id is distinct from old.reverses_entry_id
      or new.created_by_client is distinct from old.created_by_client or new.created_via<>old.created_via
      or new.ref_text is distinct from old.ref_text or new.method is distinct from old.method
      or new.counterparty_id is distinct from old.counterparty_id or new.merchant_text is distinct from old.merchant_text
      or new.description_text is distinct from old.description_text
      or new.reversal_reason_text is distinct from old.reversal_reason_text
      or (new.kind<>old.kind and not (old.kind='income' and new.kind='refund' and new.refund_of_entry_id is not null))
      or (old.refund_of_entry_id is not null and new.refund_of_entry_id is distinct from old.refund_of_entry_id)
    )) then
    raise exception 'Posted money facts are immutable' using errcode='23514';
  end if;
  return new;
end;
$$;

create or replace function lemma_money.reject_fact_change() returns trigger
language plpgsql security definer set search_path = '' as $$
begin
  if tg_op='DELETE' and lemma_money.account_fact_deletion_allowed(old.user_id) then return old; end if;
  raise exception 'Money observations are immutable' using errcode='23514';
end;
$$;

-- Money triggers can create facts and queue work. Check the deletion marker
-- for those writes at every depth while retaining N103's study audit behavior.
create or replace function public.lemma_block_account_deletion_writes()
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
 elsif pg_catalog.pg_trigger_depth()=1
   or (TG_TABLE_SCHEMA='public' and TG_TABLE_NAME ~ '^(money|invest|supply)_') then
  blocked:=exists(select 1 from public.account_deletion_requests d
   where d.user_id=new.user_id
    or (TG_OP='UPDATE' and d.user_id=old.user_id));
 end if;
 if blocked then
  raise exception 'Account deletion is in progress' using errcode='42501';
 end if;
 if TG_OP='DELETE' then return old; end if;
 return new;
end;
$$;

-- Keep N103's existing trigger name and avoid duplicates if it already guarded a table.
do $money_owner_write_guards$
declare table_info record;
begin
  for table_info in
    select c.relname
    from pg_catalog.pg_class c
    join pg_catalog.pg_namespace n on n.oid=c.relnamespace
    join pg_catalog.pg_attribute a on a.attrelid=c.oid
    where n.nspname='public' and c.relkind='r' and c.relname ~ '^(money|invest|supply)_'
      and a.attname='user_id' and a.attnum>0 and not a.attisdropped
      and not exists(select 1 from pg_catalog.pg_trigger t
        where t.tgrelid=c.oid and t.tgname='lemma_account_delete_write_guard' and not t.tgisinternal)
    order by c.relname
  loop
    execute pg_catalog.format(
      'create trigger lemma_account_delete_write_guard before insert or update or delete on public.%I for each row execute function public.lemma_block_account_deletion_writes()',
      table_info.relname);
  end loop;
end;
$money_owner_write_guards$;
