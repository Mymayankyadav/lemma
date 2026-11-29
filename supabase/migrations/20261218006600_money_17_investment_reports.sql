create table public.invest_exposures (
  id uuid primary key default gen_random_uuid(),
  instrument_id uuid not null references public.invest_instruments(id),
  disclosed_on date not null,
  dimension text not null check (dimension in ('security','sector','country','style','currency')),
  key text not null check (char_length(btrim(key)) between 1 and 100),
  weight numeric(12,10) not null check (weight between 0 and 1),
  source text not null check (source in ('amc','exchange','index')),
  created_at timestamptz not null default now(),
  constraint invest_exposures_source_fact unique(instrument_id,disclosed_on,dimension,key,source)
);
alter table public.invest_exposures enable row level security;
revoke insert, update, delete, truncate on public.invest_exposures from anon, authenticated;

create function public.money_invest_analytics(p_holding uuid default null,p_from date default null,p_to date default null)
returns jsonb language plpgsql stable security definer set search_path = '' as $$
declare
  owner_id uuid:=lemma_money.owner();
  owner_day date:=lemma_money.owner_day(owner_id);
  date_to date:=coalesce(p_to,owner_day);
  date_from date:=coalesce(p_from,date_to-1830);
  output jsonb;
  factors jsonb;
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
      where t.trade_on between date_from and date_to order by t.trade_on,t.trade_no limit 500
  ), lots_slice as (
    select l.* from public.invest_lots l join owned h on h.id=l.holding_id and h.user_id=l.user_id
      where l.acquired_on<=date_to and l.quantity_open>0 order by l.holding_id,l.acquired_on,l.fifo_seq limit 500
  ), disposals_slice as (
    select d.*,t.trade_on,t.holding_id,l.acquired_on,h.kind,h.tax_class from public.invest_disposals d
      join trades_slice t on t.user_id=d.user_id and t.id=d.trade_id
      join public.invest_lots l on l.user_id=d.user_id and l.id=d.lot_id
      join owned h on h.user_id=t.user_id and h.id=t.holding_id
      order by t.trade_on,d.id limit 500
  ), complete_trades as materialized (
    select t.id,t.holding_id,t.entry_id,t.trade_on as day,t.side,t.units,t.price,t.gross_minor,t.fee_minor,
      case t.side when 'buy' then t.gross_minor+t.fee_minor else t.gross_minor-t.fee_minor end as net_minor,
      'ledger'::text as history_source,t.trade_no as event_order
    from trades_slice t
    union all
    select c.id,c.holding_id,null,c.observed_on,case when c.kind in ('buy','switch_in') then 'buy' else 'sell' end,
      abs(c.units),c.nav_minor/100,
      case when c.kind in ('buy','switch_in') then abs(c.amount_minor)-c.fee_minor else abs(c.amount_minor)+c.fee_minor end,
      c.fee_minor,abs(c.amount_minor),'reported_cas',c.event_no
    from public.invest_external_cashflows c join owned h on h.user_id=c.user_id and h.id=c.holding_id
    where c.observed_on between date_from and date_to and c.kind in ('buy','sell','switch_in','switch_out')
      and not exists(select 1 from public.invest_trades t where t.user_id=c.user_id and t.holding_id=c.holding_id)
  ), complete_trade_slice as (
    select * from complete_trades order by day,history_source,event_order limit 500
  ), reported_flow_pairs as materialized (
    select c.*,
      case when c.kind in ('switch_in','switch_out') then (
        select count(*) filter(where x.kind='switch_in')=1 and count(*) filter(where x.kind='switch_out')=1
        from public.invest_external_cashflows x where x.user_id=c.user_id and x.batch_id=c.batch_id
          and x.observed_on=c.observed_on and abs(x.amount_minor)=abs(c.amount_minor)
          and x.kind in ('switch_in','switch_out')) else false end as paired_switch,
      case when c.kind in ('dividend','reinvest') then (
        select count(*) filter(where x.kind='dividend')=1 and count(*) filter(where x.kind='reinvest')=1
        from public.invest_external_cashflows x where x.user_id=c.user_id and x.batch_id=c.batch_id
          and x.holding_id=c.holding_id and x.observed_on=c.observed_on and abs(x.amount_minor)=abs(c.amount_minor)
          and x.kind in ('dividend','reinvest')) else false end as paired_reinvest
    from public.invest_external_cashflows c join owned h on h.user_id=c.user_id and h.id=c.holding_id
    where c.observed_on between date_from and date_to
      and not exists(select 1 from public.invest_trades t where t.user_id=c.user_id and t.holding_id=c.holding_id)
  ), report_cashflows as materialized (
    select t.id,t.holding_id,t.trade_on as day,t.side as kind,
      case t.side when 'buy' then t.units else -t.units end units_delta,
      case t.side when 'buy' then t.gross_minor+t.fee_minor else -(t.gross_minor-t.fee_minor) end holding_flow_minor,
      case t.side when 'buy' then t.gross_minor+t.fee_minor else -(t.gross_minor-t.fee_minor) end portfolio_flow_minor,
      'ledger'::text as provenance,t.trade_no event_order
    from trades_slice t
    union all
    select c.id,c.holding_id,c.observed_on,c.kind,c.units,
      case c.kind when 'buy' then abs(c.amount_minor) when 'sell' then -abs(c.amount_minor)
        when 'switch_in' then abs(c.amount_minor) when 'switch_out' then -abs(c.amount_minor)
        when 'dividend' then case when c.paired_reinvest then 0 else -abs(c.amount_minor) end
        when 'reinvest' then 0 else null end,
      case c.kind when 'buy' then abs(c.amount_minor) when 'sell' then -abs(c.amount_minor)
        when 'switch_in' then case when c.paired_switch then 0 end
        when 'switch_out' then case when c.paired_switch then 0 end
        when 'dividend' then case when c.paired_reinvest then 0 else -abs(c.amount_minor) end
        when 'reinvest' then 0 else null end,
      'reported_cas',c.event_no
    from reported_flow_pairs c
  ), cashflow_slice as (
    select * from report_cashflows order by day,provenance,event_order limit 500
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
  ), benchmark_prices as (
    select p.instrument_id,p.price_on,p.price,i.label from public.invest_prices p
      join public.invest_instruments i on i.id=p.instrument_id
      where p.source='index' and p.price_on between date_from and date_to
      order by p.price_on desc,p.instrument_id limit 1000
  ), exposure_slice as (
    select d.* from public.invest_exposures d join exposure_versions v
      on v.instrument_id=d.instrument_id and v.dimension=d.dimension and v.disclosed_on=d.disclosed_on
      order by d.instrument_id,d.dimension,d.weight desc,d.key limit 1000
  ), possible_history as (
    select coalesce(bool_and(h.units is not distinct from
      (select coalesce(sum(t.units_delta),0) from report_cashflows t where t.holding_id=h.id)),false)
      and date_to=owner_day
      and not exists(select 1 from public.invest_trades t join owned h on h.id=t.holding_id and h.user_id=t.user_id
        where t.trade_on<date_from)
      and not exists(select 1 from public.invest_external_cashflows c join owned h on h.id=c.holding_id and h.user_id=c.user_id
        where c.observed_on<date_from or (c.kind in ('dividend','reinvest','other','switch_in','switch_out')
          and exists(select 1 from public.invest_trades t where t.user_id=c.user_id and t.holding_id=c.holding_id)))
      and not exists(select 1 from report_cashflows where holding_flow_minor is null) as sufficient
    from owned h
  )
  select pg_catalog.jsonb_build_object(
    'asOf',pg_catalog.now(),'fromOn',p_from,'toOn',date_to,'currency','INR',
    'complete',(select sufficient from possible_history) and (select count(*) from report_cashflows)<500,
    'holdings',coalesce((select pg_catalog.jsonb_agg(pg_catalog.jsonb_build_object(
      'id',h.id,'version',h.version,'accountId',h.account_id,'instrumentId',h.instrument_id,'pricingId',h.pricing_id,
      'label',h.label,'kind',h.kind,'assetClass',h.asset_class,'units',h.valuation->'units','price',h.valuation->'price',
      'costMinor',h.cost_minor,'costKnown',h.cost_known,'valueMinor',h.valuation->'value_minor','grade',h.valuation->'grade',
      'asOf',h.valuation->'as_of','lockedUntil',h.locked_until,'isin',h.isin) order by h.value_minor desc,h.id)
      from holdings_slice h),'[]'),
    'instruments',coalesce((select pg_catalog.jsonb_agg(pg_catalog.jsonb_build_object(
      'holdingId',h.id,'instrumentId',h.instrument_id,'symbol',split_part(i.reference_key,':',2),
      'exchange',upper(split_part(i.reference_key,':',1)),'taxClass',h.tax_class,
      'verifiedAt',q.price_on,'grade',case when q.price_on is not null then 'confirmed' else 'missing' end)
      order by h.id) from holdings_slice h join public.invest_instruments i on i.id=h.pricing_id
      left join lateral(select max(p.price_on) price_on from public.invest_prices p
        where p.instrument_id=i.id and p.source='exchange' and p.price_on<=date_to) q on true
      where i.reference_key ~ '^(nse|bse):[A-Z0-9&.-]{1,30}$'),'[]'),
    'trades',coalesce((select pg_catalog.jsonb_agg(pg_catalog.jsonb_build_object(
      'id',t.id,'holdingId',t.holding_id,'entryId',t.entry_id,'on',t.day,'side',t.side,
      'units',t.units::text,'price',t.price::text,'feeMinor',t.fee_minor,'grossMinor',t.gross_minor,
      'netMinor',t.net_minor,'source',t.history_source)
      order by t.day,t.history_source,t.event_order) from complete_trade_slice t),'[]'),
    'cashFlows',coalesce((select pg_catalog.jsonb_agg(pg_catalog.jsonb_build_object(
      'id',f.id,'holdingId',f.holding_id,'on',f.day,'kind',f.kind,'unitsDelta',f.units_delta::text,
      'holdingFlowMinor',f.holding_flow_minor,'portfolioFlowMinor',f.portfolio_flow_minor,'source',f.provenance)
      order by f.day,f.provenance,f.event_order) from cashflow_slice f),'[]'),
    'lots',coalesce((select pg_catalog.jsonb_agg(pg_catalog.jsonb_build_object(
      'id',l.id,'holdingId',l.holding_id,'tradeId',l.trade_id,'acquiredOn',l.acquired_on,
      'unitsRemaining',l.quantity_open::text,'costMinor',l.cost_minor,
      'originalCostMinor',l.original_cost_minor) order by l.holding_id,l.acquired_on,l.fifo_seq)
      from lots_slice l),'[]'),
    'disposals',coalesce((select pg_catalog.jsonb_agg(pg_catalog.jsonb_build_object(
      'id',d.id,'holdingId',d.holding_id,'tradeId',d.trade_id,'lotId',d.lot_id,
      'kind',d.kind,'taxClass',d.tax_class,'on',d.trade_on,'acquiredOn',d.acquired_on,'units',d.units::text,
      'costMinor',d.cost_minor,'proceedsMinor',d.proceeds_minor,'gainMinor',d.proceeds_minor-d.cost_minor)
      order by d.trade_on,d.id) from disposals_slice d),'[]'),
    'prices',coalesce((select pg_catalog.jsonb_agg(pg_catalog.jsonb_build_object(
      'instrumentId',p.holding_instrument_id,'on',p.price_on,'price',p.price::text,'source',p.source)
      order by p.price_on,p.holding_instrument_id,p.source)
      from (select distinct h.instrument_id as holding_instrument_id,q.price_on,q.price,q.source
        from prices_slice q join owned h on h.pricing_id=q.instrument_id) p),'[]'),
    'benchmarks',coalesce((select pg_catalog.jsonb_agg(pg_catalog.jsonb_build_object(
      'instrumentId',b.instrument_id,'label',b.label,'points',b.points) order by b.label)
      from (select p.instrument_id,p.label,pg_catalog.jsonb_agg(pg_catalog.jsonb_build_object('on',p.price_on,'level',p.price)
        order by p.price_on) points from benchmark_prices p group by p.instrument_id,p.label) b),'[]'),
    'exposures',coalesce((select pg_catalog.jsonb_agg(pg_catalog.jsonb_build_object(
      'instrumentId',x.instrument_id,'on',x.disclosed_on,'stocks',x.stocks) order by x.instrument_id,x.disclosed_on)
      from (select h.instrument_id,d.disclosed_on,pg_catalog.jsonb_agg(pg_catalog.jsonb_build_object(
        'stockId',d.key,'weight',d.weight) order by d.weight desc,d.key) stocks
        from exposure_slice d join lateral (select distinct instrument_id from owned where pricing_id=d.instrument_id) h on true
        where d.dimension='security' group by h.instrument_id,d.disclosed_on) x),'[]'),
    'history',(select pg_catalog.jsonb_build_object('assetClasses',array['equity','debt','gold','cash'],
      'rows',pg_catalog.jsonb_agg(pg_catalog.jsonb_build_object('on',v.history_on,'returns',v.real_returns,'cpi',v.cpi)
        order by v.history_on),'provider',v.provider)
      from (select chosen.* from public.invest_market_history chosen
        where chosen.history_on between date_from and date_to and chosen.provider=(
          select x.provider from public.invest_market_history x where x.history_on between date_from and date_to
          group by x.provider order by count(*) desc,x.provider limit 1)
        order by chosen.history_on desc limit 1000) v group by v.provider),
    'coverage',pg_catalog.jsonb_build_object(
      'holdingCount',(select count(*) from owned),'includedHoldings',(select coalesce(pg_catalog.jsonb_agg(id order by id),'[]') from holdings_slice),
      'tradesComplete',(select sufficient from possible_history) and (select count(*) from report_cashflows)<500,
      'portfolioCashflowsComplete',(select sufficient from possible_history)
        and not exists(select 1 from report_cashflows where portfolio_flow_minor is null)
        and (select count(*) from report_cashflows)<500,
      'truncated',(select count(*) from report_cashflows)>=500 or (select count(*) from owned)>50
        or (select count(*) from prices_slice)>=1000 or (select count(*) from disposals_slice)>=500,
      'disclosureMonth',(select pg_catalog.to_char(max(disclosed_on),'YYYY-MM') from exposure_slice),
      'tradeCount',(select count(*) from public.invest_trades t
        join owned h on h.id=t.holding_id and h.user_id=t.user_id where t.trade_on between date_from and date_to),
      'hasPriorActivity',exists(select 1 from public.invest_trades t join owned h on h.id=t.holding_id and h.user_id=t.user_id
        where t.trade_on<date_from),
      'lotsComplete',not exists(select 1 from owned h where h.units is distinct from
        (select coalesce(sum(l.quantity_open),0) from public.invest_lots l where l.user_id=h.user_id and l.holding_id=h.id)),
      'pricesTruncated',(select count(*) from prices_slice)=1000,
      'exposuresTruncated',(select count(*) from exposure_slice)=1000,
      'disposalsTruncated',(select count(*) from disposals_slice)=500,'holdingsAsOfCurrent',true))
  into output;
  if pg_catalog.to_regprocedure('lemma_money.factor_report(date,date)') is not null then
    execute 'select lemma_money.factor_report($1,$2)' into factors using date_from,date_to;
    if factors is not null then
      factors:=factors||pg_catalog.jsonb_build_object('totalReturnInstrumentIds',coalesce((
        select pg_catalog.jsonb_agg(distinct h.instrument_id) from public.invest_holdings h
        join public.invest_instruments i on (i.id=h.instrument_id or h.isin is not null and i.isin=h.isin)
        where h.user_id=owner_id and (p_holding is null or h.id=p_holding)
          and to_jsonb(i)->'amfi_accumulating'='true'::jsonb
          and (to_jsonb(i)->>'amfi_option_on')::date<=date_to),'[]'));
    end if;
  end if;
  return output||pg_catalog.jsonb_build_object('factors',factors);
end;
$$;
revoke all on function public.money_invest_analytics(uuid,date,date) from public, anon, authenticated, service_role;
grant execute on function public.money_invest_analytics(uuid,date,date) to authenticated;
