-- Public product economics only. An owner's local notes, account description,
-- supporting passage, balances and estimates are never part of this RPC.
create table public.money_terms_versions (
  user_id uuid not null references auth.users(id) on delete cascade,
  account_id uuid not null,
  id uuid not null,
  revision integer not null check (revision > 0),
  approved_at timestamptz not null default now(),
  rule jsonb not null check (jsonb_typeof(rule) = 'object' and pg_column_size(rule) <= 12288),
  primary key (user_id, account_id, revision),
  unique (user_id, id),
  foreign key (user_id, account_id) references public.money_accounts(user_id,id) on delete cascade
);
alter table public.money_terms_versions enable row level security;
revoke insert, update, delete, truncate on public.money_terms_versions from anon, authenticated;
grant select on public.money_terms_versions to authenticated;
create trigger lemma_account_delete_write_guard before insert or update or delete on public.money_terms_versions
  for each row execute function public.lemma_block_account_deletion_writes();

create function public.money_terms_session_valid() returns boolean
language sql stable security invoker set search_path = '' as $$
  select auth.uid() is not null and not public.money_has_oauth_client()
    and coalesce((nullif(current_setting('request.jwt.claims',true),'')::jsonb ->> 'exp')::numeric >
                  extract(epoch from now()), true);
$$;
revoke all on function public.money_terms_session_valid() from public, anon, authenticated, service_role;
grant execute on function public.money_terms_session_valid() to authenticated;
create policy money_terms_owner on public.money_terms_versions for select to authenticated
  using (user_id=(select auth.uid()) and (select public.money_terms_session_valid()));

create function public.money_terms_export(p_account uuid default null) returns jsonb
language plpgsql stable security definer set search_path = '' as $$
declare
  owner_id uuid := lemma_money.owner();
begin
  if not public.money_terms_session_valid() then
    raise exception 'App session required' using errcode='42501';
  end if;
  return (select coalesce(jsonb_agg(jsonb_build_object(
    'id',id,'accountId',account_id,'revision',revision,'approvedAt',approved_at,'rule',rule)
    order by account_id,revision),'[]'::jsonb)
    from public.money_terms_versions
    where user_id=owner_id and (p_account is null or account_id=p_account));
end;
$$;
revoke all on function public.money_terms_export(uuid) from public, anon, authenticated, service_role;
grant execute on function public.money_terms_export(uuid) to authenticated;

create function public.money_terms_approve(p_account uuid, p_id uuid, p_previous integer, p_rule jsonb)
returns integer language plpgsql security definer set search_path = '' as $$
declare
  owner_id uuid := lemma_money.owner();
  saved public.money_terms_versions%rowtype;
  current_version integer;
  slab jsonb;
  threshold bigint := -1;
  fields constant text[] := array['issuer','product','page','documentOn','retrievedOn','from','until',
    'validThrough','eligibility','method','cadence','dayCount','rounding','slabs','replaces'];
begin
  if not public.money_terms_session_valid() then
    raise exception 'App session required' using errcode='42501';
  end if;
  perform 1 from public.money_accounts where user_id=owner_id and id=p_account
    and status='active' and kind in ('savings','current','fd','rd') for update;
  if not found then raise exception 'Account unavailable' using errcode='42501'; end if;
  select * into saved from public.money_terms_versions where user_id=owner_id and id=p_id;
  if found then
    if saved.account_id=p_account and saved.rule=p_rule then return saved.revision; end if;
    raise exception 'Approval ID reused';
  end if;
  select coalesce(max(revision),0) into current_version from public.money_terms_versions
    where user_id=owner_id and account_id=p_account;
  if current_version is distinct from p_previous then raise exception 'Review newer terms'; end if;
  if p_rule is null or jsonb_typeof(p_rule)<>'object' or p_rule - fields <> '{}'::jsonb or
      not (p_rule ?& fields) or
      not (coalesce(p_rule->>'issuer','') ~ '^[[:alpha:]][[:alnum:] .&()-]{0,79}$') or
      not (coalesce(p_rule->>'product','') ~ '^[[:alpha:]][[:alnum:] .&()-]{0,79}$') or
      (p_rule->>'issuer') ~ '[0-9]{5}' or (p_rule->>'product') ~ '[0-9]{5}' or
      not (coalesce(p_rule->>'page','') ~ '^[1-9][0-9]{0,3}$') or
      coalesce(p_rule->>'method','') not in ('whole','marginal') or
      coalesce(p_rule->>'cadence','') not in ('monthly','quarterly','yearly','maturity') or
      coalesce(p_rule->>'dayCount','') not in ('actual/365','actual/366','actual/actual') or
      coalesce(p_rule->>'rounding','') not in ('daily','period') or
      coalesce(p_rule->>'eligibility','') not in ('closing','principal') or
      jsonb_typeof(p_rule->'slabs') <> 'array' or jsonb_array_length(p_rule->'slabs') not between 1 and 20 or
      jsonb_typeof(p_rule->'replaces') <> 'array' or jsonb_array_length(p_rule->'replaces')>150 or
      (p_rule->>'from')::date is null or (p_rule->>'documentOn')::date is null or
      (p_rule->>'retrievedOn')::date is null or (p_rule->>'documentOn')::date > (p_rule->>'retrievedOn')::date or
      (p_rule->>'until')::date < (p_rule->>'from')::date or (p_rule->>'validThrough')::date < (p_rule->>'retrievedOn')::date then
    raise exception 'Incomplete product terms';
  end if;
  for slab in select value from jsonb_array_elements(p_rule->'slabs') loop
    if jsonb_typeof(slab)<>'object' or slab-array['lowerMinor','ratePpm'] <> '{}'::jsonb or
       jsonb_typeof(slab->'lowerMinor') is distinct from 'number' or
       jsonb_typeof(slab->'ratePpm') is distinct from 'number' or
       (slab->>'lowerMinor') !~ '^[0-9]+$' or (slab->>'ratePpm') !~ '^[0-9]+$' or
       (slab->>'lowerMinor')::bigint not between 0 and 9007199254740991 or
       (slab->>'ratePpm')::bigint not between 0 and 1000000 or
       (threshold=-1 and (slab->>'lowerMinor')::bigint<>0) or (slab->>'lowerMinor')::bigint<=threshold then
      raise exception 'Invalid rate slab';
    end if;
    threshold := (slab->>'lowerMinor')::bigint;
  end loop;
  if exists (select 1 from jsonb_array_elements_text(p_rule->'replaces') prior
    where not exists (select 1 from public.money_terms_versions
      where user_id=owner_id and account_id=p_account and id=prior.value::uuid)) then
    raise exception 'Unknown previous version';
  end if;
  insert into public.money_terms_versions(user_id,account_id,id,revision,rule)
    values(owner_id,p_account,p_id,current_version+1,p_rule);
  return current_version+1;
end;
$$;
revoke all on function public.money_terms_approve(uuid,uuid,integer,jsonb) from public, anon, authenticated, service_role;
grant execute on function public.money_terms_approve(uuid,uuid,integer,jsonb) to authenticated;
