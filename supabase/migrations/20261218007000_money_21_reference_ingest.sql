alter table public.invest_instruments add column reference_key text;
create unique index invest_instruments_reference_key on public.invest_instruments(reference_key);

create table public.invest_market_history (
  id uuid primary key default gen_random_uuid(),
  history_on date not null,
  provider text not null check (provider in ('nse','bse','amc','rbi','mospi','nifty_indices')),
  asset_classes text[] not null check (asset_classes=array['equity','debt','gold','cash']),
  real_returns numeric[] not null check (cardinality(real_returns)=4),
  cpi numeric(14,6) not null check (cpi>0),
  source_url text not null,
  created_at timestamptz not null default now(),
  unique(provider,history_on)
);
alter table public.invest_market_history enable row level security;
revoke all on public.invest_market_history from public, anon, authenticated;

create table public.invest_reference_ingests (
  id uuid primary key default gen_random_uuid(),
  packet_hash text not null unique check (packet_hash ~ '^[a-f0-9]{64}$'),
  provider text not null check (provider in ('amfi','nse','bse','amc','rbi','mospi','nifty_indices')),
  source_url text not null,
  stats jsonb not null,
  created_at timestamptz not null default now()
);
alter table public.invest_reference_ingests enable row level security;
revoke all on public.invest_reference_ingests from public, anon, authenticated;

create function public.money_reference_ingest(p jsonb) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare
  provider_name text:=p->>'provider';
  source_url text:=p->>'sourceUrl';
  host text;
  source_hash text;
  quote_rows jsonb:=coalesce(p->'quotes','[]');
  exposure_rows jsonb:=coalesce(p->'exposures','[]');
  corporate_rows jsonb:=coalesce(p->'corporateActions','[]');
  history_payload jsonb:=p->'history';
  history_rows jsonb:=coalesce(p#>'{history,rows}','[]');
  row jsonb;
  instrument_id uuid;
  date_value date;
  instrument_kind text;
  family text;
  price_value numeric;
  weight_value numeric;
  instrument_isin text;
  instrument_code text;
  ref_key text;
  origin text;
  cpi_value numeric;
  returns_value numeric[];
  quote_count integer:=0;
  exposure_count integer:=0;
  history_count integer:=0;
  corporate_count integer:=0;
  output jsonb;
begin
  if pg_catalog.current_setting('role',true) is distinct from 'service_role' then
    raise exception 'Money service authorization required' using errcode='42501';
  end if;
  perform lemma_money.only_keys(p,array['provider','sourceUrl','quotes','exposures','history','corporateActions'],'reference evidence');
  if pg_catalog.octet_length(p::text)>2500000 or source_url is null or
    source_url !~ '^https://[a-zA-Z0-9.-]+/[A-Za-z0-9._%/-]*$' or char_length(source_url)>500 then
    raise exception 'Use a bounded reference packet with its HTTPS publisher page' using errcode='22023';
  end if;
  host:=lower(split_part(source_url,'/',3));
  if not coalesce(case provider_name
    when 'amfi' then host='amfiindia.com' or host like '%.amfiindia.com'
    when 'nse' then host='nseindia.com' or host like '%.nseindia.com'
    when 'bse' then host='bseindia.com' or host like '%.bseindia.com'
    when 'rbi' then host='rbi.org.in' or host like '%.rbi.org.in'
    when 'mospi' then host='mospi.gov.in' or host like '%.mospi.gov.in'
    when 'nifty_indices' then host='niftyindices.com' or host like '%.niftyindices.com'
    when 'amc' then true
  end,false) then raise exception 'Publisher does not match its source address' using errcode='22023'; end if;
  if pg_catalog.jsonb_typeof(quote_rows) is distinct from 'array' or pg_catalog.jsonb_array_length(quote_rows)>4000
    or pg_catalog.jsonb_typeof(exposure_rows) is distinct from 'array' or pg_catalog.jsonb_array_length(exposure_rows)>4000
    or pg_catalog.jsonb_typeof(corporate_rows) is distinct from 'array' or pg_catalog.jsonb_array_length(corporate_rows)>500
    or pg_catalog.jsonb_typeof(history_rows) is distinct from 'array' or pg_catalog.jsonb_array_length(history_rows)>1000 then
    raise exception 'Reference rows exceed the bounded import size' using errcode='22023';
  end if;
  if history_payload is not null then
    perform lemma_money.only_keys(history_payload,array['assetClasses','rows'],'market history');
    if history_payload->'assetClasses' is distinct from '["equity","debt","gold","cash"]'::jsonb then
      raise exception 'Align market history to equity, debt, gold, and cash' using errcode='22023';
    end if;
  end if;
  if pg_catalog.jsonb_array_length(quote_rows)+pg_catalog.jsonb_array_length(exposure_rows)+
    pg_catalog.jsonb_array_length(history_rows)+pg_catalog.jsonb_array_length(corporate_rows)=0 then raise exception 'Reference packet has no records' using errcode='22023'; end if;
  source_hash:=lemma_money.digest(p::text);
  perform pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtextextended('lemma-money-reference:'||source_hash,0));
  select stats into output from public.invest_reference_ingests where packet_hash=source_hash;
  if found then return output||'{"replayed":true}'::jsonb; end if;

  for row in select value from pg_catalog.jsonb_array_elements(quote_rows) loop
    perform lemma_money.only_keys(row,array['isin','code','label','kind','assetClass','on','price','source'],'reference quote');
    origin:=row->>'source';
    instrument_isin:=row->>'isin';
    instrument_code:=row->>'code';
    instrument_kind:=row->>'kind';
    family:=row->>'assetClass';
    date_value:=lemma_money.civil_date(row,'on');
    price_value:=lemma_money.decimal(row,'price');
    if date_value is null or date_value>lemma_money.today() or price_value<=0
      or not coalesce(case origin
        when 'amfi' then provider_name='amfi' and instrument_kind='mutual_fund'
        when 'exchange' then provider_name in ('nse','bse') and instrument_kind in ('stock','etf','bond')
        when 'index' then provider_name in ('nse','bse','nifty_indices','rbi') and instrument_kind='other' end,false)
      or family is null or family not in ('equity','debt','gold','cash')
      or (instrument_isin is not null and instrument_isin !~ '^[A-Z]{2}[A-Z0-9]{9}[0-9]$')
      or (instrument_isin is null and (origin<>'index' or instrument_code is null or instrument_code !~ '^[A-Z0-9_.-]{2,80}$')) then
      raise exception 'Invalid official reference quote' using errcode='22023';
    end if;
    if instrument_isin is not null then
      ref_key:=case when origin='exchange' and instrument_code ~ '^[A-Z0-9&.-]{1,30}$' then provider_name||':'||instrument_code end;
      insert into public.invest_instruments(isin,kind,label,asset_class,reference_key)
      values(instrument_isin,instrument_kind,lemma_money.text_value(row,'label',160,true),family,ref_key) on conflict(isin) do nothing;
      select i.id into instrument_id from public.invest_instruments i where i.isin=instrument_isin and i.kind=instrument_kind;
      if ref_key is not null then
        update public.invest_instruments set reference_key=ref_key where id=instrument_id and reference_key is null;
      end if;
    else
      ref_key:=provider_name||':'||instrument_code;
      insert into public.invest_instruments(kind,label,asset_class,reference_key)
      values(instrument_kind,lemma_money.text_value(row,'label',160,true),family,ref_key) on conflict(reference_key) do nothing;
      select i.id into instrument_id from public.invest_instruments i where i.reference_key=ref_key;
    end if;
    if instrument_id is null then raise exception 'Instrument kind changed. Review the source.' using errcode='22023'; end if;
    insert into public.invest_prices(instrument_id,price_on,price,source) values(instrument_id,date_value,price_value,origin)
      on conflict on constraint invest_prices_instrument_id_price_on_source_key do nothing;
    if found then quote_count:=quote_count+1; end if;
  end loop;

  for row in select value from pg_catalog.jsonb_array_elements(exposure_rows) loop
    perform lemma_money.only_keys(row,array['isin','on','dimension','key','weight'],'exposure');
    if provider_name not in ('amc','nse','bse','nifty_indices') then
      raise exception 'Use an investment disclosure publisher' using errcode='22023';
    end if;
    select i.id into instrument_id from public.invest_instruments i where i.isin=row->>'isin' and i.kind in ('mutual_fund','etf');
    date_value:=lemma_money.civil_date(row,'on');
    weight_value:=lemma_money.decimal(row,'weight');
    if instrument_id is null or date_value is null or date_value>lemma_money.today() or weight_value>1 then
      raise exception 'Unknown fund or invalid exposure date or weight' using errcode='22023';
    end if;
    insert into public.invest_exposures(instrument_id,disclosed_on,dimension,key,weight,source)
    values(instrument_id,date_value,row->>'dimension',lemma_money.text_value(row,'key',100,true),weight_value,
      case provider_name when 'amc' then 'amc' when 'nifty_indices' then 'index' else 'exchange' end)
    on conflict on constraint invest_exposures_source_fact do nothing;
    if found then exposure_count:=exposure_count+1; end if;
  end loop;

  if exposure_count>0 and exists(
    select 1 from public.invest_exposures e where (e.instrument_id,e.disclosed_on,e.dimension,e.source) in (
      select i.id,(x.value->>'on')::date,x.value->>'dimension',
        case provider_name when 'amc' then 'amc' when 'nifty_indices' then 'index' else 'exchange' end
      from pg_catalog.jsonb_array_elements(exposure_rows) x(value)
      join public.invest_instruments i on i.isin=x.value->>'isin'
    ) group by e.instrument_id,e.disclosed_on,e.dimension,e.source having sum(e.weight)>1.01
  ) then raise exception 'Disclosure weights exceed the portfolio total' using errcode='22023'; end if;

  for row in select value from pg_catalog.jsonb_array_elements(history_rows) loop
    perform lemma_money.only_keys(row,array['on','returns','cpi'],'market history observation');
    date_value:=lemma_money.civil_date(row,'on');
    cpi_value:=lemma_money.decimal(row,'cpi');
    if provider_name not in ('nse','bse','rbi','mospi','nifty_indices') or date_value is null
      or date_value>lemma_money.today() or cpi_value<=0
      or pg_catalog.jsonb_typeof(row->'returns') is distinct from 'array' or pg_catalog.jsonb_array_length(row->'returns')<>4
      or exists(select 1 from pg_catalog.jsonb_array_elements(row->'returns') r(value) where
        pg_catalog.jsonb_typeof(r.value)<>'number' or r.value::numeric<=-1 or r.value::numeric>5) then
      raise exception 'Store aligned historical data with four finite returns and a CPI level' using errcode='22023';
    end if;
    select array_agg(v.value::numeric order by v.n) into returns_value
      from pg_catalog.jsonb_array_elements(row->'returns') with ordinality v(value,n);
    insert into public.invest_market_history(history_on,provider,asset_classes,real_returns,cpi,source_url)
    values(date_value,provider_name,array['equity','debt','gold','cash'],returns_value,cpi_value,source_url)
      on conflict(provider,history_on) do nothing;
    if found then history_count:=history_count+1; end if;
  end loop;
  for row in select value from pg_catalog.jsonb_array_elements(corporate_rows) loop
    if lemma_money.store_corporate_action(provider_name,source_url,row) then corporate_count:=corporate_count+1; end if;
  end loop;
  output:=pg_catalog.jsonb_build_object('quotes',quote_count,'exposures',exposure_count,'history',history_count,
    'corporateActions',corporate_count,
    'provider',provider_name,'replayed',false);
  insert into public.invest_reference_ingests(packet_hash,provider,source_url,stats) values(source_hash,provider_name,source_url,output);
  return output;
end;
$$;
revoke all on function public.money_reference_ingest(jsonb) from public, anon, authenticated, service_role;
grant execute on function public.money_reference_ingest(jsonb) to service_role;
