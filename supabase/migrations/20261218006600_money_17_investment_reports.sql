create table public.invest_exposures (
  id uuid primary key default gen_random_uuid(),
  instrument_id uuid not null references public.invest_instruments(id),
  disclosed_on date not null,
  dimension text not null check (dimension in ('security','sector','country','style','currency')),
  key text not null check (char_length(btrim(key)) between 1 and 100),
  weight numeric(12,10) not null check (weight between 0 and 1),
  source text not null check (source in ('amc','exchange','index')),
  created_at timestamptz not null default now(),
  unique(instrument_id,disclosed_on,dimension,key,source)
);
alter table public.invest_exposures enable row level security;
revoke insert, update, delete, truncate on public.invest_exposures from anon, authenticated;

create function public.money_invest_analytics(p_holding uuid default null,p_from date default null,p_to date default null)
returns jsonb language plpgsql stable security definer set search_path = '' as $$
declare
  owner_id uuid:=lemma_money.owner();
  owner_day date:=lemma_money.owner_day(owner_id);
  date_to date:=coalesce(p_to,owner_day);
  date_from date:=coalesce(p_from,date_to-365);
  output jsonb;
begin
  if date_from>date_to or date_to>owner_day or date_to-date_from>1830 then
    raise exception 'Choose a completed investment date range up to five years' using errcode='22023';
  end if;
  if p_holding is not null and not exists(select 1 from public.invest_holdings where user_id=owner_id and id=p_holding) then
    raise exception 'Holding not found' using errcode='P0002';
  end if;
  with owned as materialized (
    select h.*,coalesce(i.id,h.instrument_id) pricing_id,lemma_money.holding_priced(owner_id,h) valuation
    from public.invest_holdings h left join public.invest_instruments i on i.isin=h.isin
    where h.user_id=owner_id and (p_holding is null or h.id=p_holding)
  ), holdings_slice as (
    select * from owned order by value_minor desc,id limit 50
  ), trades_slice as materialized (
    select t.* from public.invest_trades t join owned h on h.id=t.holding_id and h.user_id=t.user_id
      where t.trade_on between date_from and date_to order by t.trade_on,t.created_at,t.id limit 500
  ), lots_slice as (
    select l.* from public.invest_lots l join owned h on h.id=l.holding_id and h.user_id=l.user_id
      where l.acquired_on<=date_to and l.quantity_open>0 order by l.holding_id,l.acquired_on,l.fifo_seq limit 500
  ), disposals_slice as (
    select d.*,t.trade_on,t.holding_id,l.acquired_on,h.kind from public.invest_disposals d
      join trades_slice t on t.user_id=d.user_id and t.id=d.trade_id
      join public.invest_lots l on l.user_id=d.user_id and l.id=d.lot_id
      join owned h on h.user_id=t.user_id and h.id=t.holding_id
      order by t.trade_on,d.id limit 500
  ), instruments as (
    select distinct pricing_id from owned
  ), prices_slice as (
    select p.* from public.invest_prices p join instruments i on i.pricing_id=p.instrument_id
    where p.price_on between date_from and date_to
    order by p.price_on desc,p.instrument_id,p.source limit 1000
  ), exposure_versions as (
    select distinct on (d.instrument_id,d.dimension) d.instrument_id,d.dimension,d.disclosed_on
      from public.invest_exposures d join instruments i on i.pricing_id=d.instrument_id
      where d.disclosed_on<=date_to order by d.instrument_id,d.dimension,d.disclosed_on desc
  ), exposure_slice as (
    select d.* from public.invest_exposures d join exposure_versions v
      on v.instrument_id=d.instrument_id and v.dimension=d.dimension and v.disclosed_on=d.disclosed_on
      order by d.instrument_id,d.dimension,d.weight desc,d.key limit 1000
  )
  select pg_catalog.jsonb_build_object(
    'asOf',pg_catalog.now(),'fromOn',date_from,'toOn',date_to,'currency','INR',
    'holdings',coalesce((select pg_catalog.jsonb_agg(pg_catalog.jsonb_build_object(
      'id',h.id,'version',h.version,'accountId',h.account_id,'instrumentId',h.instrument_id,'pricingId',h.pricing_id,
      'label',h.label,'kind',h.kind,'assetClass',h.asset_class,'units',h.valuation->'units','price',h.valuation->'price',
      'costMinor',h.cost_minor,'valueMinor',h.valuation->'value_minor','grade',h.valuation->'grade',
      'asOf',h.valuation->'as_of','lockedUntil',h.locked_until,'isin',h.isin) order by h.value_minor desc,h.id)
      from holdings_slice h),'[]'),
    'trades',coalesce((select pg_catalog.jsonb_agg(pg_catalog.jsonb_build_object(
      'id',t.id,'holdingId',t.holding_id,'entryId',t.entry_id,'on',t.trade_on,'side',t.side,
      'units',t.units::text,'price',t.price::text,'feeMinor',t.fee_minor,'grossMinor',t.gross_minor,
      'netMinor',case t.side when 'buy' then -(t.gross_minor+t.fee_minor) else t.gross_minor-t.fee_minor end)
      order by t.trade_on,t.created_at,t.id) from trades_slice t),'[]'),
    'lots',coalesce((select pg_catalog.jsonb_agg(pg_catalog.jsonb_build_object(
      'id',l.id,'holdingId',l.holding_id,'tradeId',l.trade_id,'acquiredOn',l.acquired_on,
      'unitsRemaining',l.quantity_open::text,'costMinor',l.cost_minor,
      'originalCostMinor',l.original_cost_minor) order by l.holding_id,l.acquired_on,l.fifo_seq)
      from lots_slice l),'[]'),
    'disposals',coalesce((select pg_catalog.jsonb_agg(pg_catalog.jsonb_build_object(
      'id',d.id,'holdingId',d.holding_id,'tradeId',d.trade_id,'lotId',d.lot_id,
      'kind',d.kind,'on',d.trade_on,'acquiredOn',d.acquired_on,'units',d.units::text,
      'costMinor',d.cost_minor,'proceedsMinor',d.proceeds_minor,'gainMinor',d.proceeds_minor-d.cost_minor)
      order by d.trade_on,d.id) from disposals_slice d),'[]'),
    'prices',coalesce((select pg_catalog.jsonb_agg(pg_catalog.jsonb_build_object(
      'instrumentId',p.instrument_id,'on',p.price_on,'price',p.price::text,'source',p.source)
      order by p.price_on,p.instrument_id,p.source) from prices_slice p),'[]'),
    'exposures',coalesce((select pg_catalog.jsonb_agg(pg_catalog.jsonb_build_object(
      'instrumentId',d.instrument_id,'on',d.disclosed_on,'dimension',d.dimension,
      'key',d.key,'weight',d.weight,'source',d.source)
      order by d.instrument_id,d.dimension,d.weight desc,d.key) from exposure_slice d),'[]'),
    'coverage',pg_catalog.jsonb_build_object(
      'holdingCount',(select count(*) from owned),'tradeCount',(select count(*) from public.invest_trades t
        join owned h on h.id=t.holding_id and h.user_id=t.user_id where t.trade_on between date_from and date_to),
      'hasPriorActivity',exists(select 1 from public.invest_trades t join owned h on h.id=t.holding_id and h.user_id=t.user_id
        where t.trade_on<date_from),
      'lotsComplete',not exists(select 1 from owned h where h.units is distinct from
        (select coalesce(sum(l.quantity_open),0) from public.invest_lots l where l.user_id=h.user_id and l.holding_id=h.id)),
      'pricesTruncated',(select count(*) from prices_slice)=1000,
      'exposuresTruncated',(select count(*) from exposure_slice)=1000,
      'disposalsTruncated',(select count(*) from disposals_slice)=500,'holdingsAsOfCurrent',true))
  into output;
  return output;
end;
$$;
revoke all on function public.money_invest_analytics(uuid,date,date) from public, anon, authenticated, service_role;
grant execute on function public.money_invest_analytics(uuid,date,date) to authenticated;
