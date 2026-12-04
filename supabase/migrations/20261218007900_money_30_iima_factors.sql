-- The factors are publisher reference data with immutable versioned rows.
create table public.invest_iima_factors (
  release_on date not null check(extract(day from release_on)=1),
  month_on date not null check(extract(day from month_on)=1 and month_on<=release_on),
  source_url text not null,
  risk_free numeric(16,12) not null check(risk_free between -.2 and .2),
  market numeric(16,12) not null check(market between -2 and 2),
  size numeric(16,12) not null check(size between -2 and 2),
  value numeric(16,12) not null check(value between -2 and 2),
  momentum numeric(16,12) not null check(momentum between -2 and 2),
  created_at timestamptz not null default now(),
  primary key(release_on,month_on)
);
alter table public.invest_iima_factors enable row level security;
revoke all on public.invest_iima_factors from public,anon,authenticated;

create function public.money_iima_factor_ingest(p_source_url text,p_release text,p_rows jsonb) returns integer
language plpgsql security definer set search_path='' as $$
declare release_day date; written integer;
begin
  if pg_catalog.current_setting('role',true) is distinct from 'service_role' then
    raise exception 'Money service required' using errcode='42501';
  end if;
  if p_release is null or p_release !~ '^[0-9]{4}-(0[1-9]|1[0-2])$' or p_source_url is distinct from
    'https://faculty.iima.ac.in/iffm/Indian-Fama-French-Momentum/DATA/'||p_release||'_FourFactors_and_Market_Returns_Monthly_SurvivorshipBiasAdjusted.csv'
    or pg_catalog.jsonb_typeof(p_rows) is distinct from 'array' or pg_catalog.jsonb_array_length(p_rows) not between 36 and 600
    or pg_catalog.octet_length(p_rows::text)>256000 then
    raise exception 'Provide a bounded IIM Ahmedabad monthly data release' using errcode='22023';
  end if;
  release_day:=(p_release||'-01')::date;
  if release_day>lemma_money.today() or exists (
    select from pg_catalog.jsonb_to_recordset(p_rows) r("on" date,"riskFree" numeric,market numeric,size numeric,value numeric,momentum numeric)
    where r."on" is null or extract(day from r."on")<>1 or r."on">release_day
      or r."riskFree" is null or r."riskFree" not between -.2 and .2 or pg_catalog.scale(r."riskFree")>12
      or r.market is null or r.market not between -2 and 2 or pg_catalog.scale(r.market)>12
      or r.size is null or r.size not between -2 and 2 or pg_catalog.scale(r.size)>12
      or r.value is null or r.value not between -2 and 2 or pg_catalog.scale(r.value)>12
      or r.momentum is null or r.momentum not between -2 and 2 or pg_catalog.scale(r.momentum)>12
  ) or exists (
    select from pg_catalog.jsonb_to_recordset(p_rows) r("on" date) group by r."on" having count(*)>1
  ) or (select count(*) from pg_catalog.jsonb_to_recordset(p_rows) r("on" date)
    where r."on">=(release_day-interval '35 months')::date)<>36
  then raise exception 'Factor observations need distinct dated monthly decimal returns' using errcode='22023'; end if;
  perform pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtextextended('lemma-money-iima:'||p_release,0));
  if exists (
    select from public.invest_iima_factors f
    join pg_catalog.jsonb_to_recordset(p_rows) r("on" date,"riskFree" numeric,market numeric,size numeric,value numeric,momentum numeric)
      on f.release_on=release_day and f.month_on=r."on"
    where (f.risk_free,f.market,f.size,f.value,f.momentum) is distinct from (r."riskFree",r.market,r.size,r.value,r.momentum)
  ) then raise exception 'A stored IIM Ahmedabad release has conflicting observations' using errcode='22023'; end if;
  insert into public.invest_iima_factors(release_on,month_on,source_url,risk_free,market,size,value,momentum)
  select release_day,r."on",p_source_url,r."riskFree",r.market,r.size,r.value,r.momentum
  from pg_catalog.jsonb_to_recordset(p_rows) r("on" date,"riskFree" numeric,market numeric,size numeric,value numeric,momentum numeric)
  on conflict(release_on,month_on) do nothing;
  get diagnostics written=row_count;
  return written;
end;
$$;
revoke all on function public.money_iima_factor_ingest(text,text,jsonb) from public,anon,authenticated,service_role;
grant execute on function public.money_iima_factor_ingest(text,text,jsonb) to service_role;

create function lemma_money.factor_report(p_from date,p_to date) returns jsonb
language sql stable set search_path='' as $$
  with candidates as (
    select f.* from public.invest_iima_factors f
    where month_on<=p_to and (p_from is null or month_on>=pg_catalog.date_trunc('month',p_from::timestamp)::date)
      and f.release_on=(select max(x.release_on) from public.invest_iima_factors x)
    order by month_on desc limit 120
  )
  select case when count(*)>0 then pg_catalog.jsonb_build_object('label','IIM Ahmedabad factor library',
    'source',max(source_url),'release',pg_catalog.to_char(max(release_on),'YYYY-MM'),
    'rows',pg_catalog.jsonb_agg(pg_catalog.jsonb_build_object('on',month_on,'riskFree',risk_free,
      'market',market,'size',size,'value',value,'momentum',momentum) order by month_on)) end
  from candidates;
$$;
revoke all on function lemma_money.factor_report(date,date) from public,anon,authenticated,service_role;
