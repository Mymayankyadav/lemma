-- Keep statement precedence and portfolio prices on the active evidence's civil date.
-- Signatures and existing privileges remain unchanged.
create or replace function lemma_money.external_holding(p_owner uuid,b public.invest_import_batches,
  p_isin text,p_label text,p_kind text,p_units numeric,p_price numeric,p_value bigint)
returns uuid language plpgsql set search_path = '' as $$
declare
  prior public.invest_holdings%rowtype;
  i public.invest_instruments%rowtype;
  holding_id uuid;
  day_zone text:=lemma_money.settings(p_owner)->>'timeZone';
  asset_family text;
begin
  select * into prior from public.invest_holdings where user_id=p_owner and account_id=b.account_id
    and (p_isin is not null and isin=p_isin or p_isin is null and kind=p_kind)
    order by id limit 1 for update;
  select * into i from public.invest_instruments where isin=p_isin;
  asset_family:=coalesce(i.asset_class,case p_kind when 'epf' then 'debt' else 'cash' end);
  if p_units is null or p_price is null or p_value is null or p_units<0 or p_price<0 or p_value<0 then
    raise exception 'Invalid investment evidence balance' using errcode='22023';
  end if;
  if prior.id is null then
    insert into public.invest_holdings(user_id,account_id,instrument_id,label,kind,asset_class,units,price,
      value_minor,as_of,isin,cost_known)
    values(p_owner,b.account_id,coalesce(i.id,pg_catalog.gen_random_uuid()),p_label,p_kind,asset_family,p_units,p_price,
      p_value,b.as_of_on::timestamp at time zone day_zone,p_isin,p_units=0) returning id into holding_id;
  else
    holding_id:=prior.id;
    if p_units<>prior.units and exists(select 1 from public.invest_trades t where t.user_id=p_owner and t.holding_id=prior.id) then
      insert into public.money_review_items(user_id,kind,ref_id,label,detail,priority)
      values(p_owner,'reconcile_difference',b.id,'Check investment units',
        'The document units differ from the recorded portfolio. Review matched trades before changing the holding.',20);
    elsif b.as_of_on>=lemma_money.holding_value_day(p_owner,prior) and
      (prior.grade not in ('confirmed','derived') or b.as_of_on>lemma_money.holding_value_day(p_owner,prior)) then
      update public.invest_holdings set units=p_units,price=p_price,value_minor=p_value,grade='reported',
        as_of=b.as_of_on::timestamp at time zone day_zone,kite_value_on=null,version=version+1,updated_at=pg_catalog.now()
      where user_id=p_owner and id=prior.id;
    end if;
  end if;
  return holding_id;
end;
$$;

create or replace function lemma_money.holding_priced(p_owner uuid,h public.invest_holdings) returns jsonb
language plpgsql stable set search_path = '' as $$
declare
  quote public.invest_prices%rowtype;
  owner_day date:=lemma_money.owner_day(p_owner);
  zone text:=lemma_money.settings(p_owner)->>'timeZone';
  balance_date date:=lemma_money.holding_value_day(p_owner,h);
  valued_on date:=balance_date;
  mark numeric:=h.price;
  valued_at timestamptz:=h.as_of;
  value_minor numeric:=h.value_minor;
  grade text:=h.grade;
  provider_source text;
begin
  if h.kind in ('mutual_fund','stock','etf') then
    select p.* into quote from public.invest_prices p
    join public.invest_instruments i on i.id=p.instrument_id
    where (i.id=h.instrument_id or h.isin is not null and i.isin=h.isin)
      and p.price_on between balance_date and owner_day
      and p.source in ('amfi','exchange','broker','statement')
    order by p.price_on desc,case p.source when 'amfi' then 0 when 'exchange' then 1 when 'broker' then 2 else 3 end,p.id
    limit 1;
    if quote.id is not null then
      mark:=quote.price;
      provider_source:=quote.source;
      value_minor:=case when h.units*quote.price*100 <= 9007199254740991 then lemma_money.round_even(h.units*quote.price*100) end;
      valued_at:=quote.price_on::timestamp at time zone zone;
      valued_on:=quote.price_on;
      if h.grade='confirmed' then grade:='derived'; end if;
    end if;
  end if;
  if value_minor is null then grade:='missing';
  elsif grade in ('confirmed','derived') and owner_day-valued_on>
      (case when h.kind in ('epf','ppf') then 400 when h.kind='fd' then 35 else 7 end) then grade:='stale';
  end if;
  return (pg_catalog.to_jsonb(h)-'user_id') || pg_catalog.jsonb_build_object('units',h.units::text,'price',mark::text,
    'grade',grade,'value_minor',value_minor,'as_of',valued_at,'priceSource',provider_source);
end;
$$;
