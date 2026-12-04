create function lemma_money.owner() returns uuid
language plpgsql stable security invoker set search_path = '' as $$
declare
  owner_id uuid := auth.uid();
begin
  if owner_id is null or public.money_has_oauth_client() then
    raise exception 'Money requires an app session' using errcode = '42501';
  end if;
  return owner_id;
end;
$$;
revoke all on function lemma_money.owner() from public, anon, authenticated, service_role;

create function lemma_money.today() returns date
language sql stable security invoker set search_path = '' as $$
  select (pg_catalog.now() at time zone 'Asia/Kolkata')::date;
$$;
revoke all on function lemma_money.today() from public, anon, authenticated, service_role;

create function lemma_money.assert_entry(p_owner uuid, p_entry uuid) returns void
language plpgsql security invoker set search_path = '' as $$
declare
  entry public.money_entries%rowtype;
  original public.money_entries%rowtype;
  facts numeric;
  split_total numeric;
  posting_count bigint;
begin
  select * into entry from public.money_entries e
    where e.user_id = p_owner and e.id = p_entry;
  if not found then return; end if;

  select count(*), coalesce(sum(p.amount_base_minor),0)
  into posting_count,facts from public.money_postings p where p.user_id=p_owner and p.entry_id=p_entry;

  if exists (
    select 1 from public.money_classifications c
    cross join lateral pg_catalog.jsonb_array_elements(c.splits) s(value)
    where c.user_id = p_owner and c.entry_id = p_entry
      and (pg_catalog.jsonb_typeof(s.value) is distinct from 'object'
        or pg_catalog.jsonb_typeof(s.value -> 'amountBaseMinor') is distinct from 'number'
        or (s.value ->> 'amountBaseMinor') !~ '^-?(0|[1-9][0-9]{0,15})$'
        or not exists (select 1 from public.money_categories k where k.user_id=p_owner
          and k.id::text=s.value ->> 'categoryId'))
  ) then raise exception 'Invalid money classification split' using errcode='23514'; end if;

  select coalesce(sum((s.value ->> 'amountBaseMinor')::numeric),0) into split_total
  from public.money_classifications c
  cross join lateral pg_catalog.jsonb_array_elements(c.splits) s(value)
  where c.user_id=p_owner and c.entry_id=p_entry;

  if facts+split_total<>0 or (entry.posted_at is not null and posting_count=0) then
    raise exception 'Money entry is unbalanced' using errcode='23514';
  end if;
  if entry.kind='transfer' and (posting_count<>2 or exists (
    select 1 from public.money_classifications c where c.user_id=p_owner and c.entry_id=p_entry
  )) then raise exception 'Transfer requires two postings and no classification' using errcode='23514'; end if;

  if exists (
    select 1 from public.money_postings p
    join public.money_ledger_accounts a on a.user_id=p.user_id and a.id=p.ledger_account_id
    where p.user_id=p_owner and p.entry_id=p_entry
      and (p.account_id is null) <> (a.type='equity')
  ) then raise exception 'Money postings require a valid real account' using errcode='23514'; end if;

  if entry.status='reversed' and entry.posted_at is not null and not exists (
    select 1 from public.money_entries r where r.user_id=p_owner and r.reverses_entry_id=p_entry
  ) then raise exception 'A posted entry requires a compensating reversal' using errcode='23514'; end if;
  if entry.kind <> 'reversal' then return; end if;
  select * into original from public.money_entries e where e.user_id=p_owner and e.id=entry.reverses_entry_id;
  if original.status is distinct from 'reversed' or original.posted_at is null
      or entry.posted_at is null or entry.value_on < original.value_on then
    raise exception 'A reversal must refer to an earlier posted entry' using errcode='23514';
  end if;
  if exists (
    (select ledger_account_id,account_id,currency,amount_minor,instrument_id,quantity,lot_id
      from public.money_postings where user_id=p_owner and entry_id=p_entry
     except all
     select ledger_account_id,account_id,currency,-amount_minor,instrument_id,-quantity,lot_id
      from public.money_postings where user_id=p_owner and entry_id=original.id)
    union all
    (select ledger_account_id,account_id,currency,-amount_minor,instrument_id,-quantity,lot_id
      from public.money_postings where user_id=p_owner and entry_id=original.id
     except all
     select ledger_account_id,account_id,currency,amount_minor,instrument_id,quantity,lot_id
      from public.money_postings where user_id=p_owner and entry_id=p_entry)
  ) then raise exception 'Reversal postings must mirror the original' using errcode='23514'; end if;

  if exists (
    with amounts as (
      select s.value ->> 'categoryId' as category, sum(case when c.entry_id=p_entry then 1 else -1 end) as delta_count,
        sum((s.value ->> 'amountBaseMinor')::numeric) as delta
      from public.money_classifications c
      cross join lateral pg_catalog.jsonb_array_elements(c.splits) s(value)
      where c.user_id=p_owner and c.entry_id in (p_entry,original.id) group by s.value ->> 'categoryId'
    )
    select 1 from amounts where delta <> 0 or delta_count <> 0
  ) then raise exception 'Reversal classifications must mirror the original' using errcode='23514'; end if;
end;
$$;
revoke all on function lemma_money.assert_entry(uuid,uuid) from public, anon, authenticated, service_role;

create function lemma_money.verify_entry_after_change() returns trigger
language plpgsql security definer set search_path = '' as $$
declare
  row_owner uuid;
  row_entry uuid;
  reversal_id uuid;
begin
  if tg_table_name = 'money_entries' then
    row_owner := case when tg_op='DELETE' then old.user_id else new.user_id end;
    row_entry := case when tg_op='DELETE' then old.id else new.id end;
  else
    row_owner := case when tg_op='DELETE' then old.user_id else new.user_id end;
    row_entry := case when tg_op='DELETE' then old.entry_id else new.entry_id end;
    if tg_op='UPDATE' and (old.user_id,old.entry_id) is distinct from (new.user_id,new.entry_id) then
      perform lemma_money.assert_entry(old.user_id,old.entry_id);
    end if;
  end if;
  perform lemma_money.assert_entry(row_owner,row_entry);
  select id into reversal_id from public.money_entries where user_id=row_owner and reverses_entry_id=row_entry;
  if found then perform lemma_money.assert_entry(row_owner,reversal_id); end if;
  return null;
end;
$$;
revoke all on function lemma_money.verify_entry_after_change() from public, anon, authenticated, service_role;

create constraint trigger money_entries_balance
  after insert or update or delete on public.money_entries deferrable initially deferred
  for each row execute function lemma_money.verify_entry_after_change();
create constraint trigger money_postings_balance
  after insert or update or delete on public.money_postings deferrable initially deferred
  for each row execute function lemma_money.verify_entry_after_change();
create constraint trigger money_classifications_balance
  after insert or update or delete on public.money_classifications deferrable initially deferred
  for each row execute function lemma_money.verify_entry_after_change();

create function lemma_money.guard_posting() returns trigger
language plpgsql security definer set search_path = '' as $$
declare
  parent_posted_at timestamptz;
  parent_status text;
begin
  if tg_op in ('UPDATE','DELETE') then
    -- Account deletion is the sole exception. Its auth.users row has already
    -- been removed when the foreign-key cascade reaches Money.
    if tg_op='DELETE' and not exists(select 1 from auth.users where id=old.user_id) then return old; end if;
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
revoke all on function lemma_money.guard_posting() from public, anon, authenticated, service_role;
create trigger money_postings_immutable before insert or update or delete on public.money_postings
  for each row execute function lemma_money.guard_posting();

create function lemma_money.guard_entry() returns trigger
language plpgsql security definer set search_path = '' as $$
begin
  if tg_op='DELETE' then
    if not exists(select 1 from auth.users where id=old.user_id) then return old; end if;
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
revoke all on function lemma_money.guard_entry() from public, anon, authenticated, service_role;
create trigger money_entries_immutable before insert or update or delete on public.money_entries
  for each row execute function lemma_money.guard_entry();

create function lemma_money.reject_fact_change() returns trigger
language plpgsql security definer set search_path = '' as $$
begin
  if tg_op='DELETE' and not exists(select 1 from auth.users where id=old.user_id) then return old; end if;
  raise exception 'Money observations are immutable' using errcode='23514';
end;
$$;
revoke all on function lemma_money.reject_fact_change() from public, anon, authenticated, service_role;
create trigger money_balance_observations_immutable before update or delete on public.money_balance_observations
  for each row execute function lemma_money.reject_fact_change();

create function lemma_money.ledger_balance(p_owner uuid,p_account uuid,p_date date) returns numeric
language sql stable security invoker set search_path = '' as $$
  -- Reversed posted entries remain in the historical ledger. Their new,
  -- compensating entries take effect on the date each reversal was posted.
  select coalesce(sum(p.amount_minor),0)
  from public.money_postings p
  join public.money_entries e on e.user_id=p.user_id and e.id=p.entry_id
  where p.user_id=p_owner and p.account_id=p_account and e.value_on<=p_date
    and e.posted_at is not null;
$$;
revoke all on function lemma_money.ledger_balance(uuid,uuid,date) from public, anon, authenticated, service_role;

create function public.money_balance_at(p_account uuid,p_date date) returns numeric
language plpgsql stable security definer set search_path = '' as $$
declare owner_id uuid := lemma_money.owner();
begin
  if p_date is null or not exists(select 1 from public.money_accounts where user_id=owner_id and id=p_account) then
    return null;
  end if;
  return lemma_money.ledger_balance(owner_id,p_account,p_date);
end;
$$;
revoke all on function public.money_balance_at(uuid,date) from public, anon, authenticated, service_role;
grant execute on function public.money_balance_at(uuid,date) to authenticated;
