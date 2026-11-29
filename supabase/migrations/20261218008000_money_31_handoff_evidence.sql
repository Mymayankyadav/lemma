alter table public.money_executions add column last_checked_at timestamptz;

create table public.money_broker_fills (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users(id) on delete cascade,
  observation_id uuid not null,
  provider_key text not null check (char_length(provider_key) between 1 and 100),
  symbol text not null check (symbol ~ '^[A-Z0-9&.-]{1,30}$'),
  exchange text not null check (exchange in ('NSE','BSE')),
  side text not null check (side in ('BUY','SELL')),
  units numeric(28,10) not null check (units>0),
  price_minor bigint not null check (price_minor between 1 and 9007199254740991),
  currency char(3) not null default 'INR' references public.money_currencies(code),
  occurred_at timestamptz not null,
  created_at timestamptz not null default now(),
  unique(user_id,id),
  unique(user_id,provider_key),
  foreign key(user_id,observation_id) references public.money_observations(user_id,id) deferrable
);
create index money_broker_fills_match on public.money_broker_fills(user_id,symbol,exchange,side,occurred_at);
alter table public.money_broker_fills enable row level security;
revoke insert, update, delete, truncate on public.money_broker_fills from anon, authenticated;
grant select on public.money_broker_fills to authenticated;
create policy money_owner_select on public.money_broker_fills for select to authenticated using
  (user_id=(select auth.uid()) and not (select public.money_has_oauth_client()));
create trigger money_broker_fills_immutable before update or delete on public.money_broker_fills
  for each row execute function lemma_money.reject_fact_change();

create table public.money_execution_matches (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users(id) on delete cascade,
  execution_id uuid not null,
  evidence_kind text not null check (evidence_kind in ('bank_observation','broker_fill')),
  observation_id uuid,
  broker_fill_id uuid,
  created_at timestamptz not null default now(),
  foreign key(user_id,execution_id) references public.money_executions(user_id,id) deferrable,
  foreign key(user_id,observation_id) references public.money_observations(user_id,id) deferrable,
  foreign key(user_id,broker_fill_id) references public.money_broker_fills(user_id,id) deferrable,
  unique(user_id,observation_id),
  unique(user_id,broker_fill_id),
  check ((evidence_kind='bank_observation') = (observation_id is not null)),
  check ((evidence_kind='broker_fill') = (broker_fill_id is not null))
);
alter table public.money_execution_matches enable row level security;
revoke insert, update, delete, truncate on public.money_execution_matches from anon, authenticated;
grant select on public.money_execution_matches to authenticated;
create policy money_owner_select on public.money_execution_matches for select to authenticated using
  (user_id=(select auth.uid()) and not (select public.money_has_oauth_client()));

create function lemma_money.store_kite_fills() returns trigger
language plpgsql security definer set search_path='' as $$
begin
  if pg_catalog.jsonb_typeof(new.cursor->'rows') is distinct from 'array' then return new; end if;
  insert into public.money_broker_fills(user_id,observation_id,provider_key,symbol,exchange,side,units,price_minor,occurred_at)
  select new.user_id,o.id,r.exchange||':'||r.reference,r.label,r.exchange,r.side,r.units,r."priceMinor",r."occurredAt"
    from pg_catalog.jsonb_to_recordset(new.cursor->'rows') r(kind text,reference text,label text,exchange text,
      side text,units numeric,"priceMinor" bigint,"occurredAt" timestamptz,"rowHash" text)
    join public.money_observations o on o.user_id=new.user_id and o.kind='trade' and o.grade='confirmed'
      and o.raw_hash=lemma_money.digest((new.payload->>'accountId')||':'||r."rowHash")
    where r.kind='trade' and r."occurredAt" is not null and r.exchange in ('NSE','BSE') and r.side in ('BUY','SELL')
      and r.label ~ '^[A-Z0-9&.-]{1,30}$' and r.units>0 and r."priceMinor">0
  on conflict(user_id,provider_key) do nothing;
  return new;
end;
$$;
revoke all on function lemma_money.store_kite_fills() from public, anon, authenticated, service_role;
create trigger money_kite_completed_fills after update on public.money_jobs
  for each row when (new.kind='kite_sync' and old.status='running' and new.status='done')
  execute function lemma_money.store_kite_fills();

create function public.money_execution_history(p_limit integer default 20) returns jsonb
language plpgsql stable security definer set search_path='' as $$
declare owner_id uuid:=lemma_money.owner();
begin
  if p_limit is null or p_limit not between 1 and 50 then raise exception 'Choose 1 to 50 handoffs' using errcode='22023'; end if;
  return coalesce((select pg_catalog.jsonb_agg(pg_catalog.jsonb_build_object(
    'id',x.id,'version',x.version,'decisionId',m.decision_id,'channel',x.channel,'status',x.status,
    'reference',x.reference,'asOf',x.updated_at,'expiresAt',m.valid_until,'handedOffAt',x.handed_off_at,
    'observedAt',x.observed_at,'reconciledAt',x.reconciled_at,'mismatch',x.mismatch)
    order by x.created_at desc,x.id desc)
    from (select * from public.money_executions where user_id=owner_id order by created_at desc,id desc limit p_limit) x
    join public.money_mandates m on m.user_id=x.user_id and m.id=x.mandate_id),'[]');
end;
$$;
revoke all on function public.money_execution_history(integer) from public, anon, authenticated, service_role;
grant execute on function public.money_execution_history(integer) to authenticated;
