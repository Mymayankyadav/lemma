alter table public.invest_holdings add column provider_key text;
create unique index invest_holdings_provider_record on public.invest_holdings(user_id,account_id,provider_key)
  where provider_key is not null;

create function lemma_money.materialize_kite_holdings() returns trigger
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
begin
  if account is null or pg_catalog.jsonb_typeof(new.cursor->'rows') is distinct from 'array' then return new; end if;
  perform pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtextextended('lemma-money:'||new.user_id,0));
  if not exists(select 1 from public.money_accounts a where a.user_id=new.user_id and a.id=account
    and a.status='active' and a.kind in ('demat','mf_folio')) then return new; end if;
  for row in
    select x.reference, x."instrumentKind",min(x.label) label,max(x."valueOn") value_on,
      sum(x.units) units,sum(x."amountMinor") value_minor,
      case when sum(x.units)>0 then round(sum(x."amountMinor")::numeric/sum(x.units)/100,10) end price
    from pg_catalog.jsonb_to_recordset(new.cursor->'rows') as x(
      kind text,reference text,"instrumentKind" text,label text,"valueOn" date,units numeric,"amountMinor" bigint,"priceMinor" bigint
    )
    where x.kind='api_holding' and x."instrumentKind" in ('equity','fund') and x.reference ~ '^[A-Z0-9_.&-]{1,35}$'
      and x.units>0 and x."amountMinor">0 and x."priceMinor">0 and x."valueOn"<=lemma_money.owner_day(new.user_id)
      and abs(lemma_money.round_even(x.units*x."priceMinor")-x."amountMinor")<=100
    group by x.reference,x."instrumentKind"
  loop
    file_key:=case when row.reference ~ '^[A-Z]{2}[A-Z0-9]{9}[0-9]$' then row.reference end;
    provider_key_value:='kite:'||row."instrumentKind"||':'||row.reference;
    reported_kind:=case row."instrumentKind" when 'fund' then 'mutual_fund' else 'stock' end;
    select * into i from public.invest_instruments where isin=file_key;
    observation_time:=row.value_on::timestamp at time zone (lemma_money.settings(new.user_id)->>'timeZone');
    select * into h from public.invest_holdings where user_id=new.user_id and account_id=account and (
      provider_key=provider_key_value or file_key is not null and isin=file_key)
      order by (provider_key=provider_key_value) desc nulls last,id limit 1 for update;
    if h.id is null then
      insert into public.invest_holdings(user_id,account_id,instrument_id,label,kind,asset_class,units,price,
        value_minor,as_of,isin,provider_key,cost_known,grade)
      values(new.user_id,account,coalesce(i.id,pg_catalog.gen_random_uuid()),row.label,
        case when i.kind='etf' then 'etf' else reported_kind end,
        coalesce(i.asset_class,case reported_kind when 'stock' then 'equity' else 'cash' end),
        row.units,row.price,row.value_minor,observation_time,file_key,provider_key_value,false,'confirmed');
    else
      select sum(l.quantity_open) into matched_lot_units from public.invest_lots l
        where l.user_id=new.user_id and l.holding_id=h.id;
      if matched_lot_units is not null and abs(matched_lot_units-row.units)>0.001 then
        insert into public.money_review_items(user_id,kind,ref_id,label,detail,priority)
        values(new.user_id,'reconcile_difference',h.id,'Check broker holding units',
          'The broker and recorded open lots differ. Review the imported units and settlement history.',25);
      elsif row.value_on>=(h.as_of at time zone (lemma_money.settings(new.user_id)->>'timeZone'))::date then
        update public.invest_holdings set units=case when matched_lot_units is null then row.units else units end,
          price=row.price,value_minor=case when matched_lot_units is null then row.value_minor
            else lemma_money.round_even(units*row.price*100) end,
          as_of=observation_time,grade='confirmed',provider_key=provider_key_value,
          cost_known=case when units=row.units then cost_known else false end,version=version+1,updated_at=pg_catalog.now()
        where user_id=new.user_id and id=h.id;
      end if;
    end if;
  end loop;
  perform lemma_money.enqueue_insights(new.user_id);
  perform lemma_money.enqueue_forecast(new.user_id);
  return new;
end;
$$;
revoke all on function lemma_money.materialize_kite_holdings() from public, anon, authenticated, service_role;
create trigger money_kite_completed_holdings after update on public.money_jobs
  for each row when (new.kind='kite_sync' and old.status='running' and new.status='done')
  execute function lemma_money.materialize_kite_holdings();

create function public.money_kite_sync_status(p_id uuid) returns jsonb
language plpgsql stable security definer set search_path = '' as $$
declare owner_id uuid:=lemma_money.owner();
begin
  return (select pg_catalog.jsonb_strip_nulls(pg_catalog.jsonb_build_object('status',case
    when j.status='queued' and j.created_at+interval '10 minutes'<=pg_catalog.now() then 'expired'
    when j.status='running' and j.lease_until<=pg_catalog.now() then 'expired' else j.status end,
    'startedAt',case when j.status='running' then j.updated_at end,
    'endedAt',case when j.status in ('done','failed') then j.updated_at end))
    from public.money_jobs j where j.user_id=owner_id and j.id=p_id and j.kind='kite_sync');
end;
$$;
revoke all on function public.money_kite_sync_status(uuid) from public, anon, authenticated, service_role;
grant execute on function public.money_kite_sync_status(uuid) to authenticated;
