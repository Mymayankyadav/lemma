-- Forecasts are prelogged once per owner week before the target is known.
create table public.money_engine_origins (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users(id) on delete cascade,
  candidate_id uuid not null,
  baseline_id uuid not null,
  origin_on date not null,
  week_on date not null,
  horizon_on date not null check(horizon_on>=origin_on and horizon_on-origin_on<=62),
  captured_at timestamptz not null,
  target_alpha numeric(8,7) not null check(target_alpha in (.10,.05,.01)),
  applied_alpha numeric(8,7) not null check(applied_alpha between 0 and 1),
  opening_minor bigint not null check(opening_minor between -9007199254740991 and 9007199254740991),
  predicted_min_minor bigint not null check(predicted_min_minor between -9007199254740991 and 9007199254740991),
  reserve_minor bigint not null check(reserve_minor between 0 and 9007199254740991),
  account_ids uuid[] not null check(cardinality(account_ids) between 1 and 50),
  input_fingerprint text not null check(input_fingerprint ~ '^[a-f0-9]{64}$'),
  eligible_source boolean not null default false,
  actual_min_minor bigint,
  missed boolean,
  next_alpha numeric(8,7) check(next_alpha between 0 and 1),
  coverage_observations integer,
  coverage_hits integer,
  forecast_score numeric,
  baseline_score numeric,
  outcome_fingerprint text check(outcome_fingerprint ~ '^[a-f0-9]{64}$'),
  closed_at timestamptz,
  created_at timestamptz not null default now(),
  unique(user_id,week_on,target_alpha),
  foreign key(user_id,candidate_id) references public.money_forecast_runs(user_id,id) on delete cascade,
  foreign key(user_id,baseline_id) references public.money_forecast_runs(user_id,id) on delete cascade
);
create index money_engine_origins_close on public.money_engine_origins(horizon_on,user_id) where eligible_source and closed_at is null;
alter table public.money_engine_origins enable row level security;
revoke insert,update,delete,truncate on public.money_engine_origins from anon,authenticated;
grant select on public.money_engine_origins to authenticated;
create policy money_owner_select on public.money_engine_origins for select to authenticated
  using(user_id=(select auth.uid()) and not (select public.money_has_oauth_client()));

create table lemma_money.engine_harness_attestations (
  artifact_sha256 text primary key check(artifact_sha256 ~ '^[a-f0-9]{64}$'),
  source_sha256 text not null check(source_sha256 ~ '^[a-f0-9]{64}$'),
  policy_version text not null,
  stage text not null check(stage in ('validation','release')),
  target_alpha numeric(8,7) not null check(target_alpha in (.10,.05,.01)),
  metrics jsonb not null check(jsonb_typeof(metrics)='object'),
  passed boolean not null,
  created_at timestamptz not null default now()
);
create index money_engine_harness_latest on lemma_money.engine_harness_attestations(policy_version,target_alpha,created_at desc);

create function lemma_money.engine_harness_passed(p jsonb,p_alpha numeric) returns boolean
language sql immutable set search_path = '' as $$
  select coalesce((p->>'matchingPrecision')::numeric between .998 and 1
   and (p->>'matchingRecall')::numeric between .99 and 1
   and (p->>'duplicateRate')::numeric between 0 and .005
   and (p->>'seriesPrecision')::numeric between .90 and 1
   and (p->>'nextDateCoverage')::numeric between .75 and .85
   and (p->>'forecastSkillShare')::numeric between .60 and 1
   and (p->>'forecastCoverage')::numeric between .87 and .93
   and (p->>'reserveBreachRate')::numeric between 0 and p_alpha+.01
   and p->'timingRobust'='true'::jsonb
   and (p->>'supplyCoverage')::numeric between .72 and .88
   and (p->>'transportReliabilitySlope')::numeric between .8 and 1.2
   and (p->>'latencyP95Ms')::numeric>=0 and (p->>'latencyP95Ms')::numeric<300
   and (p->>'hardViolations')::integer=0,false);
$$;
revoke all on function lemma_money.engine_harness_passed(jsonb,numeric) from public,anon,authenticated,service_role;

create function public.money_engine_attest_harness(p jsonb) returns boolean
language plpgsql security definer set search_path = '' as $$
declare
  stage_name text := p->>'stage';
  source_hash text := p->>'sourceSha256';
  artifact_hash text := p->>'artifactSha256';
  policy text := p->>'policyVersion';
  risk numeric := (p->>'targetAlpha')::numeric;
  metrics jsonb := p->'metrics';
  passed boolean;
begin
  if pg_catalog.current_setting('role',true)<>'service_role' then raise exception 'Money service required' using errcode='42501'; end if;
  if policy is distinct from 'money-prob-1' or source_hash is null or source_hash !~ '^[a-f0-9]{64}$'
    or artifact_hash is null or artifact_hash !~ '^[a-f0-9]{64}$' or pg_catalog.jsonb_typeof(metrics) is distinct from 'object'
    or risk is null or risk not in (.10,.05,.01)
    or (stage_name='validation' and p->'seeds' is distinct from '[2000,2001,2002,2003,2004,2005,2006,2007,2008,2009,2010,2011]'::jsonb)
    or (stage_name='release' and p->'seeds' is distinct from '[3000,3001,3002,3003,3004,3005,3006,3007,3008,3009]'::jsonb)
    or stage_name is null or stage_name not in ('validation','release') then
    raise exception 'Invalid Money harness attestation' using errcode='22023';
  end if;
  passed:=lemma_money.engine_harness_passed(metrics,risk);
  insert into lemma_money.engine_harness_attestations(artifact_sha256,source_sha256,policy_version,stage,target_alpha,metrics,passed)
  values(artifact_hash,source_hash,policy,stage_name,risk,metrics,passed) on conflict(artifact_sha256) do nothing;
  return passed;
end;
$$;
revoke all on function public.money_engine_attest_harness(jsonb) from public,anon,authenticated,service_role;
grant execute on function public.money_engine_attest_harness(jsonb) to service_role;

-- Component rollups can only come from the owner-scoped engine service.
-- The forecast and reserve gates below always use actual closed ledger origins.
create function public.money_engine_attest_components(p_user uuid,p jsonb) returns boolean
language plpgsql security definer set search_path = '' as $$
begin
  if pg_catalog.current_setting('role',true)<>'service_role' then raise exception 'Money service required' using errcode='42501'; end if;
  if pg_catalog.jsonb_typeof(p) is distinct from 'object' or pg_catalog.pg_column_size(p)>4000
    or p->>'sourceFingerprint' is null or p->>'sourceFingerprint' !~ '^[a-f0-9]{64}$'
    or p->>'policyVersion' is distinct from 'money-prob-1'
    or (p->>'observedThrough')::date is null or (p->>'observedThrough')::date>lemma_money.owner_day(p_user)
    or coalesce((p->>'autoLinks')::integer,-1)<0 or coalesce((p->>'reversedLinks')::integer,-1)<0
    or coalesce((p->>'seriesSuggested')::integer,-1)<0 or coalesce((p->>'seriesConfirmed')::integer,-1)<0
    or coalesce((p->>'transportTrips')::integer,-1)<0 or not coalesce((p->>'transportReliabilitySlope')::numeric between 0 and 10,false)
    or coalesce((p->>'latencySamples')::integer,-1)<0 or not coalesce((p->>'latencyP95Ms')::numeric between 0 and 100000,false)
    or (p->>'reversedLinks')::integer>(p->>'autoLinks')::integer or (p->>'seriesConfirmed')::integer>(p->>'seriesSuggested')::integer then
    raise exception 'Invalid Money owner component receipts' using errcode='22023';
  end if;
  insert into public.money_model_state(user_id,model,key,model_version,updated_from,params)
  values(p_user,'forecast-live-components','owner','money-prob-1',p->>'sourceFingerprint',p)
  on conflict(user_id,model,key) do update set model_version=excluded.model_version,updated_from=excluded.updated_from,
    params=excluded.params,updated_at=pg_catalog.now()
  where (public.money_model_state.params->>'observedThrough')::date <= (excluded.params->>'observedThrough')::date;
  return found;
end;
$$;
revoke all on function public.money_engine_attest_components(uuid,jsonb) from public,anon,authenticated,service_role;
grant execute on function public.money_engine_attest_components(uuid,jsonb) to service_role;

create function lemma_money.prelog_forecast_origin() returns trigger
language plpgsql security definer set search_path = '' as $$
declare
  origin jsonb := new.calibration->'prelog';
  base uuid;
  accounts uuid[];
  captured timestamptz;
  start_day date;
  alpha numeric;
  attested boolean;
begin
  if new.engine<>'advanced' or new.policy_version<>'money-prob-1' or origin is null then return new; end if;
  select id into base from public.money_forecast_runs where user_id=new.user_id and watermark=new.watermark
    and engine='simple' and policy_version='money-native-1';
  if base is null then return new; end if;
  captured:=(origin->>'capturedAt')::timestamptz;
  start_day:=(origin->>'startOn')::date;
  alpha:=(origin->>'targetAlpha')::numeric;
  if captured is null or captured>pg_catalog.now() or start_day is null or new.horizon_on<start_day
    or new.horizon_on-start_day>62 or alpha is null or alpha not in (.10,.05,.01)
    or (origin->>'openingMinor') is null or (origin->>'reserveMinor') is null
    or (origin->>'appliedAlpha') is null or (origin->>'predictedMinimum') is null then return new;
  end if;
  select coalesce(pg_catalog.array_agg(a.id order by a.id),'{}'::uuid[]) into accounts
  from public.money_accounts a where a.user_id=new.user_id and a.status='active'
    and (a.liquidity='liquid' or a.kind in ('credit_card','bnpl'));
  if cardinality(accounts) not between 1 and 50 then return new; end if;
  attested:=coalesce(origin->>'startingGrade' in ('confirmed','derived'),false);
  -- A positive card balance or unresolved pending debit cannot be replayed as an ordinary liability movement.
  if attested and exists(
    select from public.money_accounts a
    where a.user_id=new.user_id and a.id=any(accounts) and (
      (a.kind in ('credit_card','bnpl') and coalesce((lemma_money.account_balance(new.user_id,a,start_day)->>'availableMinor')::numeric,1)>0)
      or exists(select from public.money_postings p join public.money_entries e on e.user_id=p.user_id and e.id=p.entry_id
        where p.user_id=new.user_id and p.account_id=a.id and e.status='pending')
    )
  ) then attested:=false; end if;
  insert into public.money_engine_origins(user_id,candidate_id,baseline_id,origin_on,week_on,horizon_on,captured_at,target_alpha,
    applied_alpha,opening_minor,predicted_min_minor,reserve_minor,account_ids,input_fingerprint,eligible_source)
  values(new.user_id,new.id,base,start_day,pg_catalog.date_trunc('week',start_day::timestamp)::date,new.horizon_on,captured,alpha,
    (origin->>'appliedAlpha')::numeric,(origin->>'openingMinor')::bigint,(origin->>'predictedMinimum')::bigint,
    (origin->>'reserveMinor')::bigint,accounts,
    pg_catalog.encode(pg_catalog.sha256(pg_catalog.convert_to(new.watermark||':'||new.policy_version||':'||origin::text,'UTF8')),'hex'),attested)
  on conflict(user_id,week_on,target_alpha) do update set candidate_id=excluded.candidate_id,baseline_id=excluded.baseline_id,
    origin_on=excluded.origin_on,horizon_on=excluded.horizon_on,captured_at=excluded.captured_at,applied_alpha=excluded.applied_alpha,
    opening_minor=excluded.opening_minor,predicted_min_minor=excluded.predicted_min_minor,reserve_minor=excluded.reserve_minor,
    account_ids=excluded.account_ids,input_fingerprint=excluded.input_fingerprint,eligible_source=excluded.eligible_source
  where not public.money_engine_origins.eligible_source and excluded.eligible_source and public.money_engine_origins.closed_at is null;
  return new;
end;
$$;
revoke all on function lemma_money.prelog_forecast_origin() from public,anon,authenticated,service_role;
create trigger money_prelog_forecast_origin after insert on public.money_forecast_runs
  for each row execute function lemma_money.prelog_forecast_origin();

create function lemma_money.sample_crps(p_samples jsonb,p_actual numeric) returns numeric
language sql immutable set search_path = '' as $$
  with ranked as (
    select x,p_actual,
      pg_catalog.row_number() over(order by x) as i,count(*) over() as n
    from (select value::numeric x from pg_catalog.jsonb_array_elements_text(p_samples)) amounts
  )
  select greatest(0,avg(abs(x-p_actual))-sum((2*i+1-n)*x)/power(max(n)::numeric,2)) from ranked;
$$;
revoke all on function lemma_money.sample_crps(jsonb,numeric) from public,anon,authenticated,service_role;

create function public.money_engine_close_origins(p_limit integer default 20) returns integer
language plpgsql security definer set search_path = '' as $$
declare
  closed_origin public.money_engine_origins%rowtype;
  closed integer:=0;
  covered integer;
  daily_count integer;
  predicted_score numeric;
  simple_score numeric;
  actual_min numeric;
  outcome_hash text;
  next_risk numeric;
begin
  if pg_catalog.current_setting('role',true)<>'service_role' then raise exception 'Money service required' using errcode='42501'; end if;
  if p_limit is null or p_limit not between 1 and 50 then raise exception 'Invalid close limit' using errcode='22023'; end if;
  for closed_origin in
    select o.* from public.money_engine_origins o where o.closed_at is null and o.eligible_source
      and o.horizon_on<current_date and o.horizon_on>=current_date-220
      and not exists (
        select from pg_catalog.unnest(o.account_ids) ids(id)
        cross join pg_catalog.generate_series(0,o.horizon_on-o.origin_on) d(i)
        where not exists (select from public.money_reconciliations r join public.money_import_batches b
          on b.user_id=r.user_id and b.id=r.batch_id and b.grade='confirmed' and b.status='committed'
          where r.user_id=o.user_id and r.account_id=ids.id and r.status='balanced'
            and r.period_from<=o.origin_on+d.i and r.period_to>=o.origin_on+d.i)
      )
      and not exists(select from public.money_action_history h where h.user_id=o.user_id
        and h.resource in ('money_reservations','money_accounts') and h.created_at>o.captured_at
        and h.created_at < (o.horizon_on+1)::timestamp at time zone (lemma_money.settings(o.user_id)->>'timeZone'))
      and not exists (
        select from public.money_entries e
        join public.money_postings p on p.user_id=e.user_id and p.entry_id=e.id and p.account_id=any(o.account_ids)
        left join public.money_classifications c on c.user_id=e.user_id and c.entry_id=e.id
        where e.user_id=o.user_id and e.value_on between o.origin_on and o.horizon_on and e.posted_at is not null
          and (e.grade not in ('confirmed','derived') or (e.kind in ('purchase','fee','refund') and c.id is null)
            or (e.value_on=o.origin_on and e.occurred_at is null and e.posted_at>o.captured_at)
            or (e.status='reversed' or e.reverses_entry_id is not null))
      )
    order by o.horizon_on,o.id limit p_limit for update skip locked
  loop
    with movements as (
      select e.id,e.value_on,e.kind,sum(p.amount_minor)::numeric as delta
      from public.money_entries e join public.money_postings p on p.user_id=e.user_id and p.entry_id=e.id
      where e.user_id=closed_origin.user_id and p.account_id=any(closed_origin.account_ids) and e.posted_at is not null
        and e.value_on between closed_origin.origin_on and closed_origin.horizon_on
        and (e.value_on>closed_origin.origin_on or e.occurred_at>closed_origin.captured_at)
      group by e.id,e.value_on,e.kind
    ), classified as (
      select e.id,e.value_on,e.delta,coalesce(sum((r.value->>'amountBaseMinor')::numeric)
        filter(where k.id is not null),0) as add_back
      from movements e
      left join public.money_classifications c on c.user_id=closed_origin.user_id and c.entry_id=e.id and e.kind in ('purchase','fee','refund')
      left join lateral pg_catalog.jsonb_array_elements(c.splits) r(value) on true
      left join public.money_categories k on k.user_id=closed_origin.user_id and k.id::text=r.value->>'categoryId'
        and k.kind='expense' and k.need in ('flexible','discretionary')
      group by e.id,e.value_on,e.delta,e.kind
    ), dates as (
      select (closed_origin.origin_on+d.i) as day,
        coalesce((select sum(c.delta+c.add_back) from classified c where c.value_on<=closed_origin.origin_on+d.i),0)+closed_origin.opening_minor as actual
      from pg_catalog.generate_series(0,closed_origin.horizon_on-closed_origin.origin_on) d(i)
    ), view_rows as (
      select point.value item
      from public.money_forecast_runs f cross join lateral pg_catalog.jsonb_array_elements(f.points) point(value)
      where f.user_id=closed_origin.user_id and f.id=closed_origin.candidate_id
    ), simple_rows as (
      select point.value item
      from public.money_forecast_runs f cross join lateral pg_catalog.jsonb_array_elements(f.points) point(value)
      where f.user_id=closed_origin.user_id and f.id=closed_origin.baseline_id
    )
    select least(min(dates.actual),closed_origin.opening_minor),
      count(*) filter(where s.item? 'sample' and b.item? 'p50'),
      count(*) filter(where s.item? 'sample' and b.item? 'p50' and dates.actual between (s.item->>'p05')::numeric and (s.item->>'p95')::numeric),
      sum(lemma_money.sample_crps(s.item->'sample',dates.actual)) filter(where s.item? 'sample' and b.item? 'p50'),
      sum(abs((b.item->>'p50')::numeric-dates.actual)) filter(where s.item? 'sample' and b.item? 'p50'),
      pg_catalog.encode(pg_catalog.sha256(pg_catalog.convert_to(closed_origin.input_fingerprint||':'||
        pg_catalog.string_agg(dates.day::text||'='||dates.actual::text,',' order by dates.day),'UTF8')),'hex')
    into actual_min,daily_count,covered,predicted_score,simple_score,outcome_hash
    from dates left join view_rows s on (s.item->>'date')::date=dates.day
    left join simple_rows b on (b.item->>'date')::date=dates.day;
    if actual_min is null or abs(actual_min)>9007199254740991 or daily_count<1
      or predicted_score is null or simple_score is null then continue; end if;
    if not pg_catalog.pg_try_advisory_xact_lock(pg_catalog.hashtextextended(
      closed_origin.user_id::text||':'||closed_origin.target_alpha::text,913)) then continue; end if;
    select o.next_alpha into next_risk from public.money_engine_origins o where o.user_id=closed_origin.user_id
      and o.target_alpha=closed_origin.target_alpha and o.closed_at is not null order by o.closed_at desc,o.id desc limit 1;
    next_risk:= greatest(0,least(1,coalesce(next_risk,closed_origin.applied_alpha) + .005 *
      (closed_origin.target_alpha-case when actual_min<closed_origin.predicted_min_minor then 1 else 0 end)));
    update public.money_engine_origins set actual_min_minor=actual_min::bigint,missed=actual_min<closed_origin.predicted_min_minor,
      next_alpha=next_risk,coverage_observations=daily_count,coverage_hits=covered,forecast_score=predicted_score,
      baseline_score=simple_score,outcome_fingerprint=outcome_hash,closed_at=pg_catalog.clock_timestamp()
    where id=closed_origin.id;
    insert into public.money_calibration(user_id,kind,origin,target,predicted_q,covered,score,alpha_t)
    values(closed_origin.user_id,'min_cash',closed_origin.origin_on,actual_min,closed_origin.predicted_min_minor,actual_min>=closed_origin.predicted_min_minor,
      (closed_origin.applied_alpha-case when actual_min<closed_origin.predicted_min_minor then 1 else 0 end)*(actual_min-closed_origin.predicted_min_minor),next_risk)
    on conflict(user_id,kind,origin,alpha_t) do nothing;
    closed:=closed+1;
  end loop;
  return closed;
end;
$$;
revoke all on function public.money_engine_close_origins(integer) from public,anon,authenticated,service_role;
grant execute on function public.money_engine_close_origins(integer) to service_role;

create function public.money_engine_live_context(p_user uuid,p_target_alpha numeric) returns jsonb
language plpgsql stable security definer set search_path = '' as $$
declare
  result jsonb;
begin
  if pg_catalog.current_setting('role',true)<>'service_role' then raise exception 'Money service required' using errcode='42501'; end if;
  select pg_catalog.jsonb_build_object('alpha',coalesce((array_agg(o.next_alpha order by o.closed_at desc,o.id))[1],p_target_alpha),
    'periods',count(*),'breaches',count(*) filter(where o.missed))
  into result from public.money_engine_origins o
  where o.user_id=p_user and o.target_alpha=p_target_alpha and o.closed_at is not null and o.horizon_on>=current_date-220;
  return result;
end;
$$;
revoke all on function public.money_engine_live_context(uuid,numeric) from public,anon,authenticated,service_role;
grant execute on function public.money_engine_live_context(uuid,numeric) to service_role;

create function lemma_money.engine_live_gate(p_owner uuid,p_source text,p_alpha numeric) returns jsonb
language plpgsql stable set search_path = '' as $$
declare
  why text[] := '{}';
  release_passed boolean;
  validation_passed boolean;
  components jsonb;
  sample_periods integer;
  misses integer;
  recent_forecasts integer;
  wins integer;
  daily_observations integer;
  day_hits integer;
  worst_eight integer;
  shadow_weeks integer;
  hard_violations integer;
  market_today date:=lemma_money.owner_day(p_owner);
begin
  select h.passed into release_passed from lemma_money.engine_harness_attestations h
    where h.policy_version='money-prob-1' and h.stage='release' and h.source_sha256=p_source and h.target_alpha=p_alpha
    order by h.created_at desc,h.artifact_sha256 desc limit 1;
  select h.passed into validation_passed from lemma_money.engine_harness_attestations h
    where h.policy_version='money-prob-1' and h.stage='validation' and h.source_sha256=p_source and h.target_alpha=p_alpha
    order by h.created_at desc,h.artifact_sha256 desc limit 1;
  if not coalesce(release_passed,false) or not coalesce(validation_passed,false) then
    why:=array_append(why,'Validation and held-out release receipts are required.');
  end if;
  select m.params into components from public.money_model_state m
    where m.user_id=p_owner and m.model='forecast-live-components' and m.key='owner' and m.model_version='money-prob-1'
      and (m.params->>'observedThrough')::date>=market_today-21;
  if not coalesce((components->>'autoLinks')::integer>=200 and
    (components->>'reversedLinks')::numeric<=.005*(components->>'autoLinks')::numeric,false) then
    why:=array_append(why,'Matching needs owner confirmation history.');
  end if;
  if not coalesce((components->>'seriesSuggested')::integer>0 and
    (components->>'seriesConfirmed')::numeric>=.85*(components->>'seriesSuggested')::numeric,false) then
    why:=array_append(why,'Recurring series need more owner confirmations.');
  end if;
  if not coalesce((components->>'transportTrips')::integer>=10 and (components->>'transportReliabilitySlope')::numeric between .8 and 1.2,false) then
    why:=array_append(why,'At least ten closed trips with reliable arrival probabilities are required.');
  end if;
  with latest as (
    select o.*, pg_catalog.row_number() over(order by o.week_on desc) as rank
    from public.money_engine_origins o join public.money_forecast_runs f on f.user_id=o.user_id and f.id=o.candidate_id
    where o.user_id=p_owner and o.target_alpha=p_alpha and o.closed_at is not null and o.horizon_on>=market_today-220
      and f.policy_version='money-prob-1' and f.calibration->>'sourceSha256'=p_source
    order by o.week_on desc limit 26
  ), counts as (
    select sum(case when l2.missed then 1 else 0 end) as n
    from latest l1 join latest l2 on l2.rank between l1.rank and l1.rank+7
    where l1.rank<=19 group by l1.rank
  )
  select count(*),count(*) filter(where missed),count(*) filter(where rank<=12 and baseline_score is not null),
    count(*) filter(where rank<=12 and forecast_score<baseline_score),
    coalesce(sum(coverage_observations) filter(where rank<=12),0),
    coalesce(sum(coverage_hits) filter(where rank<=12),0),coalesce((select max(n) from counts),0)
  into sample_periods,misses,recent_forecasts,wins,daily_observations,day_hits,worst_eight from latest;
  if recent_forecasts<12 or wins<.6*recent_forecasts or daily_observations<1 or
    not (day_hits::numeric between .87*daily_observations and .93*daily_observations) then
    why:=array_append(why,'Forecasting needs twelve closed weeks with sufficient skill and coverage.');
  end if;
  if sample_periods<26 or (misses::numeric not between greatest(0,p_alpha-.02)*sample_periods and (p_alpha+.02)*sample_periods)
    or worst_eight>ceil(8*(p_alpha+.05)) then
    why:=array_append(why,'Reserve calibration needs twenty-six closed weeks within the miss budget.');
  end if;
  select count(distinct pg_catalog.date_trunc('week',l.created_at at time zone 'UTC')) filter(where l.verified),
    coalesce(sum(l.hard_violations),0)
  into shadow_weeks,hard_violations
  from public.money_shadow_log l where l.user_id=p_owner and l.model_version='money-prob-1:'||p_source
    and l.created_at>=pg_catalog.now()-interval '12 weeks';
  if shadow_weeks<8 or hard_violations<>0 or not coalesce((components->>'latencySamples')::integer>=20
    and (components->>'latencyP95Ms')::numeric between 0 and 299.999,false) then
    why:=array_append(why,'Eight clean shadow weeks within the runtime budget are required.');
  end if;
  return pg_catalog.jsonb_build_object('open',cardinality(why)=0,'reasons',why,'periods',sample_periods,
    'breaches',misses,'forecastWeeks',recent_forecasts,'shadowWeeks',shadow_weeks,'sourceFingerprint',p_source);
end;
$$;
revoke all on function lemma_money.engine_live_gate(uuid,text,numeric) from public,anon,authenticated,service_role;

-- Record separately from the prediction row so runtime comparisons stay replayable.
create function lemma_money.log_forecast_shadow() returns trigger
language plpgsql security definer set search_path = '' as $$
declare
  base public.money_forecast_runs%rowtype;
  source_hash text:=new.calibration->>'sourceSha256';
  valid boolean;
  served_engine text:='simple';
  gate jsonb;
begin
  if new.engine<>'advanced' or new.policy_version<>'money-prob-1' or
    source_hash is null or source_hash !~ '^[a-f0-9]{64}$' then return new; end if;
  select * into base from public.money_forecast_runs where user_id=new.user_id and watermark=new.watermark
    and engine='simple' and policy_version='money-native-1';
  valid:=base.id is not null and new.grade='estimated'
    and (select count(*)=3
      from pg_catalog.jsonb_array_elements(new.safe_to_spend) a(value)
      join pg_catalog.jsonb_array_elements(base.safe_to_spend) b(value) on a.value->>'certainty'=b.value->>'certainty'
      where (a.value->>'amountMinor')::numeric between 0 and 9007199254740991
        and (b.value->>'amountMinor')::numeric between 0 and 9007199254740991);
  if valid and (lemma_money.settings(new.user_id)->>'engine')='advanced' then
    gate:=lemma_money.engine_live_gate(new.user_id,source_hash,(new.calibration #>> '{prelog,targetAlpha}')::numeric);
    if gate->'open'='true'::jsonb then served_engine:='advanced'; end if;
  end if;
  insert into public.money_shadow_log(user_id,watermark,model_version,served,verified,hard_violations,elapsed_ms)
  values(new.user_id,new.watermark,new.policy_version||':'||source_hash,served_engine,valid,case when valid then 0 else 1 end,
    greatest(0,least(100000,coalesce((new.calibration->>'lastSliceElapsedMs')::integer,100000))));
  return new;
end;
$$;
revoke all on function lemma_money.log_forecast_shadow() from public,anon,authenticated,service_role;
create trigger money_log_forecast_shadow after insert on public.money_forecast_runs
  for each row execute function lemma_money.log_forecast_shadow();

create or replace function lemma_money.forecast(p_owner uuid) returns jsonb
language plpgsql stable set search_path = '' as $$
declare
  mark text:=lemma_money.watermark(p_owner);
  settings jsonb:=lemma_money.settings(p_owner);
  alpha numeric:=1-(settings->>'certainty')::numeric/100;
  base public.money_forecast_runs%rowtype;
  candidate public.money_forecast_runs%rowtype;
  result public.money_forecast_runs%rowtype;
  gate jsonb;
  thresholds jsonb;
  explained jsonb;
  clean_points jsonb;
begin
  select * into base from public.money_forecast_runs f where f.user_id=p_owner and f.status='ok' and f.engine='simple'
    order by (f.watermark=mark) desc,f.as_of desc,f.id desc limit 1;
  if base.id is null then return null; end if;
  select * into candidate from public.money_forecast_runs f where f.user_id=p_owner and f.status='ok'
    and f.engine='advanced' and f.watermark=mark and f.policy_version='money-prob-1'
    order by f.as_of desc,f.id desc limit 1;
  result:=base;
  thresholds:=base.safe_to_spend;
  if candidate.id is not null then
    gate:=lemma_money.engine_live_gate(p_owner,candidate.calibration->>'sourceSha256',alpha);
    if settings->>'engine'='advanced' and gate->'open'='true'::jsonb and base.watermark=mark then
      -- Independent conservative baseline remains an upper bound even after promotion.
      select pg_catalog.jsonb_agg(pg_catalog.jsonb_build_object('certainty',(a.value->>'certainty')::integer,
        'amountMinor',least((a.value->>'amountMinor')::bigint,(b.value->>'amountMinor')::bigint))
        order by (a.value->>'certainty')::integer) into thresholds
      from pg_catalog.jsonb_array_elements(candidate.safe_to_spend) a(value)
      join pg_catalog.jsonb_array_elements(base.safe_to_spend) b(value) on a.value->>'certainty'=b.value->>'certainty';
      if pg_catalog.jsonb_array_length(thresholds)=3 then result:=candidate;
      else thresholds:=base.safe_to_spend; end if;
    end if;
  end if;
  select coalesce(pg_catalog.jsonb_agg(p.value-'sample' order by p.n),'[]'::jsonb) into clean_points
    from pg_catalog.jsonb_array_elements(result.points) with ordinality p(value,n);
  explained:=(result.calibration-'prelog'-'sourceSha256'-'lastSliceElapsedMs') || pg_catalog.jsonb_build_object(
    'periods',coalesce(gate->'periods','0'::jsonb),'breaches',coalesce(gate->'breaches','0'::jsonb),
    'status',case when result.engine='advanced' then 'calibrated' when coalesce((gate->>'periods')::integer,0)>=26 then 'degraded' else 'learning' end,
    'note',case when result.engine='advanced' then 'Live reserve calibration applies. The Simple reserve ceiling still holds.'
      else coalesce(gate #>> '{reasons,0}','Live calibration needs closed weekly origins.') end);
  return pg_catalog.jsonb_build_object('asOf',result.as_of,'watermark',result.watermark,'engine',result.engine,
    'seed',result.seed,'horizonOn',result.horizon_on,'points',clean_points,'safeToSpend',thresholds,
    'calibration',explained,'assumptions',result.assumptions,
    'grade',case when result.watermark=mark then result.grade else 'stale' end);
end;
$$;
