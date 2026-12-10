-- Among successful holding refreshes, the latest admitted claim wins. The broker
-- supplies no intraday holdings observation timestamp. Preserve trade evidence independently.
create sequence lemma_money.kite_claim_revision;
create table public.money_kite_holding_heads (
  user_id uuid not null,
  account_id uuid not null,
  revision bigint not null,
  claimed_at timestamptz not null,
  job_id uuid not null,
  primary key (user_id,account_id),
  foreign key (user_id,account_id) references public.money_accounts(user_id,id) on delete cascade
);
alter table public.money_kite_holding_heads enable row level security;
revoke insert, update, delete, truncate, select, references, trigger on public.money_kite_holding_heads from public, anon, authenticated, service_role;

create function lemma_money.number_kite_claim() returns trigger
language plpgsql security definer set search_path='' as $$
begin
  new.payload := new.payload || jsonb_build_object('holdingRevision',nextval('lemma_money.kite_claim_revision'));
  return new;
end;
$$;
revoke all on function lemma_money.number_kite_claim() from public, anon, authenticated, service_role;
create trigger money_kite_number_claim before update on public.money_jobs for each row
  when (new.kind='kite_sync' and old.status='queued' and new.status='running')
  execute function lemma_money.number_kite_claim();

-- Kite supplies a market civil date. Preserve it independently of the owner's display zone.
alter table public.invest_holdings add column kite_value_on date;

-- A verified broker civil date applies only while its valuation is still active.
-- Other writers retain their established owner-calendar interpretation.
create function lemma_money.holding_value_day(p_owner uuid,p_holding public.invest_holdings) returns date
language sql stable set search_path='' as $$
  select case when (p_holding).kite_value_on is not null
    and (p_holding).as_of=((p_holding).kite_value_on::timestamp at time zone 'Asia/Kolkata')
    then (p_holding).kite_value_on
    else ((p_holding).as_of at time zone (lemma_money.settings(p_owner)->>'timeZone'))::date end;
$$;
revoke all on function lemma_money.holding_value_day(uuid,public.invest_holdings) from public, anon, authenticated, service_role;

-- A legacy quote date is recoverable only from the completed snapshot that
-- actually wrote this holding. Individual observations may be deduplicated or
-- have the same value as an unrelated multi-folio aggregate.
create function lemma_money.kite_legacy_value_on(p_holding public.invest_holdings) returns date
language sql stable set search_path='' as $$
  select max(snapshot.value_on)
  from public.money_jobs j
  cross join lateral (
    select max(x."valueOn") value_on,sum(x.units) units,sum(x."amountMinor") value_minor
    from pg_catalog.jsonb_to_recordset(case when pg_catalog.jsonb_typeof(j.cursor->'rows')='array'
      then j.cursor->'rows' else '[]'::jsonb end) as x(
      kind text,reference text,"instrumentKind" text,"valueOn" date,
      units numeric,"amountMinor" bigint,"priceMinor" bigint)
    where x.kind='api_holding'
      and (p_holding).provider_key='kite:'||x."instrumentKind"||':'||x.reference
      and x.units>0 and x."amountMinor">0 and x."priceMinor">0
      and abs(lemma_money.round_even(x.units*x."priceMinor")-x."amountMinor")<=100
  ) snapshot
  where j.user_id=(p_holding).user_id and j.kind='kite_sync' and j.status='done'
    and j.payload->>'accountId'=(p_holding).account_id::text
    and j.updated_at=(p_holding).updated_at
    and snapshot.units=(p_holding).units and snapshot.value_minor=(p_holding).value_minor
    and snapshot.value_on between ((p_holding).as_of at time zone 'Etc/GMT+12')::date
                              and ((p_holding).as_of at time zone 'Pacific/Kiritimati')::date;
$$;
revoke all on function lemma_money.kite_legacy_value_on(public.invest_holdings) from public, anon, authenticated, service_role;

create or replace function lemma_money.materialize_kite_holdings() returns trigger
language plpgsql security definer set search_path = '' as $$
declare
  account uuid:=(new.payload->>'accountId')::uuid;
  h public.invest_holdings%rowtype;
  i public.invest_instruments%rowtype;
  row record;
  observation_time timestamptz;
  file_key text;
  reported_kind text;
  provider_key_value text;
  matched_lot_units numeric;
  prior_market_day date;
begin
  if account is null or pg_catalog.jsonb_typeof(new.cursor->'rows') is distinct from 'array' then return new; end if;
  perform pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtextextended('lemma-money:'||new.user_id,0));
  if not exists(select 1 from public.money_accounts a where a.user_id=new.user_id and a.id=account
    and a.status='active' and a.kind in ('demat','mf_folio')) then return new; end if;
  -- Jobs already in flight at migration time have no revision. Compare their
  -- actual claim timestamps and let subsequently claimed jobs take precedence.

  insert into public.money_kite_holding_heads as head(user_id,account_id,revision,claimed_at,job_id)
    select new.user_id,account,coalesce((old.payload->>'holdingRevision')::bigint,0),old.updated_at,new.id
    -- Completed legacy jobs lost their claim timestamps. If a legacy success
    -- overlaps this claim, its order cannot be recovered safely: retain the
    -- accepted position until a newly numbered refresh supplies fresh evidence.
    -- Once a head exists, it has already resolved prior overlap uncertainty;
    -- compare known claim order directly for subsequent legacy completions.
    where old.payload ? 'holdingRevision' or exists (
      select from public.money_kite_holding_heads accepted
      where accepted.user_id=new.user_id and accepted.account_id=account
    ) or not exists (
      select from public.money_jobs completed
      where completed.user_id=new.user_id and completed.kind='kite_sync' and completed.status='done'
        and completed.id<>new.id and completed.payload->>'accountId'=new.payload->>'accountId'
        and not (completed.payload ? 'holdingRevision') and completed.updated_at>=old.updated_at
    )
    on conflict(user_id,account_id) do update set
      revision=excluded.revision,claimed_at=excluded.claimed_at,job_id=excluded.job_id
    where (excluded.revision,excluded.claimed_at,excluded.job_id) > (head.revision,head.claimed_at,head.job_id);
  if not found then
    -- The original cursor and immutable observations are still available to the fill trigger.
    perform lemma_money.enqueue_insights(new.user_id);
    perform lemma_money.enqueue_forecast(new.user_id);
    return new;
  end if;

  for row in
    select x.reference, x."instrumentKind",min(x.label) label,max(x."valueOn") value_on,
      sum(x.units) units,sum(x."amountMinor") value_minor,
      case when sum(x.units)>0 then round(sum(x."amountMinor")::numeric/sum(x.units)/100,10) end price
    from pg_catalog.jsonb_to_recordset(new.cursor->'rows') as x(
      kind text,reference text,"instrumentKind" text,label text,"valueOn" date,units numeric,"amountMinor" bigint,"priceMinor" bigint
    )
    where x.kind='api_holding' and x."instrumentKind" in ('equity','fund') and x.reference ~ '^[A-Z0-9_.&-]{1,35}$'
      and x.units>0 and x."amountMinor">0 and x."priceMinor">0 and x."valueOn"<=(pg_catalog.now() at time zone 'Asia/Kolkata')::date
      and abs(lemma_money.round_even(x.units*x."priceMinor")-x."amountMinor")<=100
    group by x.reference,x."instrumentKind"
  loop
    file_key:=case when row.reference ~ '^[A-Z]{2}[A-Z0-9]{9}[0-9]$' then row.reference end;
    provider_key_value:='kite:'||row."instrumentKind"||':'||row.reference;
    reported_kind:=case row."instrumentKind" when 'fund' then 'mutual_fund' else 'stock' end;
    select * into i from public.invest_instruments where isin=file_key;
    observation_time:=row.value_on::timestamp at time zone 'Asia/Kolkata';
    select * into h from public.invest_holdings where user_id=new.user_id and account_id=account and (
      provider_key=provider_key_value or file_key is not null and isin=file_key)
      order by (provider_key=provider_key_value) desc nulls last,id limit 1 for update;
    if h.id is null then
      insert into public.invest_holdings(user_id,account_id,instrument_id,label,kind,asset_class,units,price,
        value_minor,as_of,kite_value_on,isin,provider_key,cost_known,grade)
      values(new.user_id,account,coalesce(i.id,pg_catalog.gen_random_uuid()),row.label,
        case when i.kind='etf' then 'etf' else reported_kind end,
        coalesce(i.asset_class,case reported_kind when 'stock' then 'equity' else 'cash' end),
        row.units,row.price,row.value_minor,observation_time,row.value_on,file_key,provider_key_value,false,'confirmed');
    else
      prior_market_day:=lemma_money.holding_value_day(new.user_id,h);
      if h.kite_value_on is null and h.provider_key=provider_key_value and h.grade in ('confirmed','missing') then
        -- The released materializer stored the market date at owner midnight.
        -- Recover its exact completed aggregate, or retain a conservative date
        -- bound when the old source cannot be proved.
        prior_market_day:=coalesce(lemma_money.kite_legacy_value_on(h),
          (h.as_of at time zone 'Pacific/Kiritimati')::date);
      end if;
      if row.value_on < prior_market_day then continue; end if;
      select sum(l.quantity_open) into matched_lot_units from public.invest_lots l
        where l.user_id=new.user_id and l.holding_id=h.id;
      if matched_lot_units is not null and abs(matched_lot_units-row.units)>0.001 then
        insert into public.money_review_items(user_id,kind,ref_id,label,detail,priority,origin_key)
        values(new.user_id,'reconcile_difference',h.id,'Check broker holding units',
          'The broker and recorded open lots differ. Review the imported units and settlement history.',25,
          'kite:units:'||h.id||':'||trim_scale(matched_lot_units)||':'||trim_scale(row.units))
        on conflict(user_id,origin_key) do nothing;
      else
        update public.invest_holdings set units=case when matched_lot_units is null then row.units else units end,
          price=row.price,value_minor=case when matched_lot_units is null then row.value_minor
            else lemma_money.round_even(units*row.price*100) end,
          as_of=observation_time,kite_value_on=row.value_on,grade='confirmed',provider_key=provider_key_value,
          cost_known=case when units=row.units then cost_known else false end,version=version+1,updated_at=pg_catalog.now()
        where user_id=new.user_id and id=h.id;
        update public.money_review_items set status='done',version=version+1,updated_at=now()
        where user_id=new.user_id and ref_id=h.id and origin_key='kite:missing:'||h.id
          and status in ('open','snoozed');
      end if;
    end if;
  end loop;

  -- Absence alone cannot establish a sale. Retain quantities, cost and lots.
  with missing as (
    update public.invest_holdings as holding set grade='missing',
      kite_value_on=coalesce(holding.kite_value_on,lemma_money.kite_legacy_value_on(holding)),
      -- Activating a verified legacy civil date also normalizes its valuation
      -- instant, so later consumers recognize it as the same broker evidence.
      as_of=coalesce((case when holding.kite_value_on is null then
        lemma_money.kite_legacy_value_on(holding) end)::timestamp at time zone 'Asia/Kolkata',holding.as_of),
      version=holding.version+1,updated_at=now()
    where holding.user_id=new.user_id and holding.account_id=account and holding.provider_key like 'kite:%'
      and holding.grade in ('confirmed','derived') and holding.units>0
      and not exists (
        select from jsonb_array_elements(new.cursor->'rows') as item(r)
        where r->>'kind'='api_holding' and holding.provider_key='kite:'||(r->>'instrumentKind')||':'||(r->>'reference')
      )
    returning holding.id
  )
  insert into public.money_review_items(user_id,kind,ref_id,origin_key,label,detail,priority)
    select new.user_id,'reconcile_difference',m.id,'kite:missing:'||m.id,'Check missing broker holding',
      'The latest broker snapshot contains no holding for this instrument. Check the last known units and recorded lots.',25
    from missing m
  on conflict(user_id,origin_key) do update set status='open',due_on=null,
    version=money_review_items.version+1,updated_at=now();

  perform lemma_money.enqueue_insights(new.user_id);
  perform lemma_money.enqueue_forecast(new.user_id);
  return new;
end;
$$;
