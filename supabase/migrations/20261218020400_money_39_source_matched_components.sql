-- Owner component observations qualify only for the engine bundle that produced them.
create function public.money_engine_source_context(p_user uuid,p_target_alpha numeric,p_source text) returns jsonb
language plpgsql stable security definer set search_path='' as $$
declare
  result jsonb;
begin
  if pg_catalog.current_setting('role',true) is distinct from 'service_role' then
    raise exception 'Money service authorization required' using errcode='42501';
  end if;
  if p_source is null or p_source !~ '^[a-f0-9]{64}$' or p_target_alpha not in (.10,.05,.01) or p_target_alpha is null then
    raise exception 'Invalid Money forecast calibration source' using errcode='22023';
  end if;
  select pg_catalog.jsonb_build_object('alpha',coalesce((array_agg(o.next_alpha order by o.closed_at desc,o.id))[1],p_target_alpha),
    'periods',count(*),'breaches',count(*) filter(where o.missed)) into result
  from public.money_engine_origins o join public.money_forecast_runs f on f.user_id=o.user_id and f.id=o.candidate_id
  where o.user_id=p_user and o.target_alpha=p_target_alpha and o.closed_at is not null
    and o.horizon_on>=lemma_money.owner_day(p_user)-220 and f.policy_version='money-prob-1'
    and f.calibration->>'sourceSha256'=p_source;
  return result;
end;
$$;
revoke all on function public.money_engine_source_context(uuid,numeric,text) from public, anon, authenticated, service_role;
grant execute on function public.money_engine_source_context(uuid,numeric,text) to service_role;

create or replace function lemma_money.engine_live_gate(p_owner uuid,p_source text,p_alpha numeric) returns jsonb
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
      and m.params->>'sourceFingerprint'=p_source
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

create or replace function lemma_money.exact_match_is_qualified(p_owner uuid,p_source_sha text) returns boolean
language sql stable set search_path='' as $$
  with current_harness as (
    select distinct on (h.stage) h.stage,h.metrics from lemma_money.engine_harness_attestations h
    where h.policy_version='money-prob-1' and h.source_sha256=p_source_sha
      and h.target_alpha=1-(lemma_money.settings(p_owner)->>'certainty')::numeric/100
    order by h.stage,h.created_at desc,h.artifact_sha256 desc
  )
  select p_source_sha ~ '^[a-f0-9]{64}$'
    and (select count(*)=2 and bool_and(
      (metrics->>'matchingPrecision')::numeric between .998 and 1
      and (metrics->>'matchingRecall')::numeric between .99 and 1
      and (metrics->>'duplicateRate')::numeric between 0 and .005) from current_harness)
    and exists(select 1 from public.money_model_state s
      where s.user_id=p_owner and s.model='forecast-live-components' and s.key='owner'
        and s.model_version='money-prob-1' and s.params->>'sourceFingerprint'=p_source_sha and (s.params->>'observedThrough')::date>=lemma_money.owner_day(p_owner)-21
        and (s.params->>'autoLinks')::integer>=200 and
        ((s.params->>'reversedLinks')::numeric+
          (select count(*) from public.money_action_history a where a.user_id=p_owner and a.resource='money_links'
            and a.operation='unmatch' and a.created_at>=s.updated_at)) <= (s.params->>'autoLinks')::numeric*.005);
$$;
