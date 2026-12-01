create table public.money_travel_outcomes (
  decision_id uuid primary key,
  user_id uuid not null references auth.users(id) on delete cascade,
  route_id uuid,
  route_version integer check(route_version>0),
  departed_at timestamptz not null,
  arrived_at timestamptz not null,
  legs jsonb not null default '[]' check(jsonb_typeof(legs)='array' and jsonb_array_length(legs)<=12),
  arrived_late boolean,
  predicted_late numeric check(predicted_late between 0 and 1),
  grade text not null default 'reported' check(grade='reported'),
  version integer not null default 1 check(version>0),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  foreign key(user_id,decision_id) references public.money_decisions(user_id,id) on delete cascade,
  foreign key(user_id,route_id) references public.money_decision_options(user_id,id) on delete cascade,
  check((route_id is null)=(route_version is null)),
  check(arrived_at>departed_at and arrived_at-departed_at<=interval '12 hours'),
  check(predicted_late is null or arrived_late is not null)
);
create index money_travel_outcomes_samples on public.money_travel_outcomes(user_id,route_id,route_version,arrived_at desc);
alter table public.money_travel_outcomes enable row level security;
revoke insert, update, delete, truncate on public.money_travel_outcomes from anon, authenticated;
insert into public.money_command_resources(resource,operations)
  values('money_travel_outcomes',array['record','correct']);

create function lemma_money.travel_outcome_json(t public.money_travel_outcomes) returns jsonb
language sql immutable set search_path='' as $$
  select pg_catalog.jsonb_build_object('id',t.decision_id,'version',t.version,'grade',t.grade,'asOf',t.updated_at,
    'departedAt',t.departed_at,'arrivedAt',t.arrived_at,'legs',t.legs);
$$;
revoke all on function lemma_money.travel_outcome_json(public.money_travel_outcomes) from public, anon, authenticated, service_role;

create function lemma_money.travel_outcome_source(p_owner uuid,p_decision uuid) returns jsonb
language plpgsql stable set search_path='' as $$
declare
  chosen public.money_decisions%rowtype;
  option jsonb;
  preset jsonb;
  route uuid;
  revision integer;
  kinds jsonb:='[]';
  saved_zone text;
begin
  select * into chosen from public.money_decisions d where d.user_id=p_owner and d.id=p_decision
    and d.kind='transport' and d.status='chosen' and d.created_via='app';
  if chosen.id is null then return null; end if;
  select o.value into option from pg_catalog.jsonb_array_elements(chosen.proof->'options') o(value)
    where o.value->>'key'=chosen.chosen_key and o.value->'feasible'='true'::jsonb
      and pg_catalog.jsonb_typeof(o.value->'travel')='object';
  if option is null then return null; end if;
  select s.content->>'timeZone' into saved_zone from public.money_snapshots s
    where s.user_id=p_owner and s.id=chosen.snapshot_id;
  if chosen.chosen_key ~ '^saved-[0-9a-f-]{36}$' then
    route:=substring(chosen.chosen_key from 7)::uuid;
    select o.value into preset from public.money_snapshots s
      cross join lateral pg_catalog.jsonb_array_elements(s.content->'savedOptions') o(value)
      where s.user_id=p_owner and s.id=chosen.snapshot_id and o.value->>'key'=chosen.chosen_key and o.value->>'type'='route';
    if preset is null then return null; end if;
    revision:=coalesce((preset->>'presetVersion')::integer,(option#>>'{travel,presetVersion}')::integer);
    if revision is null then
      -- Old proofs can be captured only if the recorded option timestamp
      -- still identifies the exact current route definition.
      select r.version into revision from public.money_decision_options r where r.user_id=p_owner and r.id=route
        and r.kind='route' and r.updated_at=(preset->>'priceAsOf')::timestamptz;
      if revision is null then return null; end if;
    end if;
    select coalesce(pg_catalog.jsonb_agg(l.value->>'type' order by l.n),'[]') into kinds
    from pg_catalog.jsonb_array_elements(preset->'legs') with ordinality l(value,n);
  end if;
  return pg_catalog.jsonb_build_object('routeId',route,'routeVersion',revision,'legTypes',kinds,
    'travel',option->'travel','neededOn',chosen.proof->'neededOn','evaluatedAt',chosen.created_at,
    'timeZone',coalesce(saved_zone,lemma_money.settings(p_owner)->>'timeZone'),'timeZoneKnown',saved_zone is not null);
end;
$$;
revoke all on function lemma_money.travel_outcome_source(uuid,uuid) from public, anon, authenticated, service_role;

create function public.money_travel_outcome_read(p_decision uuid) returns jsonb
language plpgsql stable security definer set search_path='' as $$
declare
  owner_id uuid:=lemma_money.owner();
  original jsonb:=lemma_money.travel_outcome_source(owner_id,p_decision);
begin
  if original is null then return null; end if;
  return (original-array['travel','neededOn','evaluatedAt','timeZoneKnown'])||pg_catalog.jsonb_build_object('outcome',(
    select lemma_money.travel_outcome_json(t) from public.money_travel_outcomes t
    where t.user_id=owner_id and t.decision_id=p_decision));
end;
$$;
revoke all on function public.money_travel_outcome_read(uuid) from public, anon, authenticated, service_role;
grant execute on function public.money_travel_outcome_read(uuid) to authenticated;

create function lemma_money.command_travel_outcome(p_owner uuid,p_op text,p_id uuid,p_expected integer,p jsonb,p_source text)
returns jsonb language plpgsql set search_path='' as $$
declare
  original jsonb;
  current_outcome public.money_travel_outcomes%rowtype;
  previous jsonb;
  departed timestamptz;
  arrived timestamptz;
  civil_zone text;
  planned_day date;
  planned_departure timestamptz;
  deadline timestamptz;
  actual_late boolean;
  expected_late numeric;
  measured jsonb:=coalesce(p->'legs','[]');
  leg jsonb;
  leg_index integer;
  leg_kind text;
  leg_minutes numeric;
  delay_minutes numeric;
  leg_total numeric:=0;
  seen integer[]:='{}';
begin
  if p_source<>'app' then raise exception 'Record travel outcomes in Lemma' using errcode='42501'; end if;
  perform lemma_money.only_keys(p,array['departedAt','arrivedAt','legs'],'travel outcome');
  original:=lemma_money.travel_outcome_source(p_owner,p_id);
  if original is null then raise exception 'Choose an eligible travel decision first' using errcode='P0002'; end if;
  civil_zone:=original->>'timeZone';
  select * into current_outcome from public.money_travel_outcomes t where t.user_id=p_owner and t.decision_id=p_id for update;
  perform lemma_money.require_version(case when p_op='record' and current_outcome.decision_id is null then 0 else current_outcome.version end,p_expected);
  previous:=case when current_outcome.decision_id is not null then lemma_money.travel_outcome_json(current_outcome) end;
  departed:=lemma_money.instant(p,'departedAt');
  arrived:=lemma_money.instant(p,'arrivedAt');
  if departed is null or arrived is null or arrived<=departed or arrived-departed>interval '12 hours'
    or arrived>pg_catalog.now() or departed<(original->>'evaluatedAt')::timestamptz
    or pg_catalog.jsonb_typeof(measured) is distinct from 'array' or pg_catalog.jsonb_array_length(measured)>12 then
    raise exception 'Enter actual travel times after the decision with arrival within 12 hours of departure' using errcode='22023';
  end if;
  planned_day:=coalesce((original->>'neededOn')::date,(departed at time zone civil_zone)::date);
  if (departed at time zone civil_zone)::date<>planned_day then
    raise exception 'Record the selected trip on its travel date' using errcode='22023';
  end if;
  for leg in select value from pg_catalog.jsonb_array_elements(measured) loop
    perform lemma_money.only_keys(leg,array['index','minutes','delayed','delayMinutes'],'measured travel leg');
    if pg_catalog.jsonb_typeof(leg->'index') is distinct from 'number' or leg->>'index' !~ '^[0-9]{1,2}$'
      or pg_catalog.jsonb_typeof(leg->'minutes') is distinct from 'number' or leg->>'minutes' !~ '^[0-9]{1,3}(\.[0-9])?$'
      or (leg ? 'delayed' and pg_catalog.jsonb_typeof(leg->'delayed') is distinct from 'boolean')
      or (leg ? 'delayMinutes' and (pg_catalog.jsonb_typeof(leg->'delayMinutes') is distinct from 'number'
        or leg->>'delayMinutes' !~ '^[0-9]{1,3}(\.[0-9])?$')) then
      raise exception 'Enter only directly measured leg times' using errcode='22023';
    end if;
    leg_index:=(leg->>'index')::integer;
    leg_kind:=original->'legTypes'->>leg_index;
    leg_minutes:=(leg->>'minutes')::numeric;
    delay_minutes:=(leg->>'delayMinutes')::numeric;
    if leg_kind is null or leg_index=any(seen) or leg_minutes>720
      or (leg ?| array['delayed','delayMinutes'] and leg_kind<>'ride') or delay_minutes>leg_minutes
      or (leg->'delayed'='false'::jsonb and delay_minutes>0) or (leg->'delayed'='true'::jsonb and delay_minutes=0) then
      raise exception 'Use each route leg once and report a measured ride delay within the leg duration' using errcode='22023';
    end if;
    leg_total:=leg_total+leg_minutes;
    seen:=array_append(seen,leg_index);
  end loop;
  if leg_total>extract(epoch from arrived-departed)/60 then
    raise exception 'Measured legs cannot exceed the full travel time' using errcode='22023';
  end if;
  if original#>>'{travel,deadlineMinute}' is not null then
    deadline:=(planned_day+pg_catalog.make_interval(secs=>(original#>>'{travel,deadlineMinute}')::double precision*60)) at time zone civil_zone;
    actual_late:=arrived>deadline;
    planned_departure:=(planned_day+pg_catalog.make_interval(secs=>(original#>>'{travel,departureMinute}')::double precision*60)) at time zone civil_zone;
    -- The scheduled forecast does not score a materially different departure time.
    if original->'timeZoneKnown'='true'::jsonb and abs(extract(epoch from departed-planned_departure))<=120
      and original#>>'{travel,basis}'='modelled' then
      expected_late:=(original#>>'{travel,probabilityLate}')::numeric;
    end if;
  end if;
  if p_op='record' then
    insert into public.money_travel_outcomes(user_id,decision_id,route_id,route_version,departed_at,arrived_at,legs,arrived_late,predicted_late)
    values(p_owner,p_id,(original->>'routeId')::uuid,(original->>'routeVersion')::integer,departed,arrived,measured,actual_late,expected_late)
    returning * into current_outcome;
  else
    update public.money_travel_outcomes set departed_at=departed,arrived_at=arrived,legs=measured,
      arrived_late=actual_late,predicted_late=expected_late,version=version+1,updated_at=pg_catalog.now()
      where user_id=p_owner and decision_id=p_id returning * into current_outcome;
  end if;
  return pg_catalog.jsonb_build_object('changed',pg_catalog.jsonb_build_array(lemma_money.change('money_travel_outcomes',p_id,current_outcome.version)),
    'before',previous,'after',lemma_money.travel_outcome_json(current_outcome),'result',lemma_money.travel_outcome_json(current_outcome));
end;
$$;
revoke all on function lemma_money.command_travel_outcome(uuid,text,uuid,integer,jsonb,text) from public, anon, authenticated, service_role;

create function lemma_money.travel_route_samples(p_owner uuid,p_route uuid,p_version integer) returns jsonb
language sql stable set search_path='' as $$
  select coalesce(pg_catalog.jsonb_agg(pg_catalog.jsonb_build_object(
    'durationMinutes',extract(epoch from t.arrived_at-t.departed_at)/60,'legs',t.legs,
    'arrivedLate',t.arrived_late,'predictedLate',t.predicted_late) order by t.arrived_at,t.decision_id),'[]')
  from (select * from (
    select distinct on (departed_at,arrived_at) * from public.money_travel_outcomes
    where user_id=p_owner and route_id=p_route and route_version=p_version
      and arrived_at>=pg_catalog.now()-interval '180 days'
    order by departed_at,arrived_at,updated_at desc,decision_id desc
  ) unique_trips order by arrived_at desc,decision_id limit 40) t;
$$;
revoke all on function lemma_money.travel_route_samples(uuid,uuid,integer) from public, anon, authenticated, service_role;

create or replace function lemma_money.resolved_saved_decision_options(p_owner uuid,p_kind text,p_ids jsonb,p_departure jsonb) returns jsonb
language plpgsql stable set search_path='' as $$
declare
  saved public.money_decision_options%rowtype;
  option_id uuid;
  option jsonb;
  options jsonb:='[]';
  stock jsonb;
  today date:=lemma_money.owner_day(p_owner);
begin
  if p_kind not in ('meal','transport') or pg_catalog.jsonb_typeof(p_ids) is distinct from 'array'
    or pg_catalog.jsonb_array_length(p_ids) not between 1 and 6
    or (select count(distinct id) from pg_catalog.jsonb_array_elements_text(p_ids) e(id))
      <>pg_catalog.jsonb_array_length(p_ids) then
    raise exception 'Choose up to six distinct saved options for this decision' using errcode='22023';
  end if;
  for option_id in select e.id::uuid from pg_catalog.jsonb_array_elements_text(p_ids) e(id) loop
    select * into saved from public.money_decision_options r where r.user_id=p_owner and r.id=option_id
      and not r.archived and (r.kind='route')=(p_kind='transport');
    if saved.id is null then raise exception 'One of the saved options is no longer available' using errcode='22023'; end if;
    option:=pg_catalog.jsonb_build_object('key','saved-'||saved.id,'label',saved.label,'type',saved.kind,
      'amountMinor',saved.amount_minor,'minutes',saved.minutes,'priceAsOf',saved.updated_at);
    if saved.kind='cook' then
      if stock is null then stock:=lemma_money.supplies(p_owner); end if;
      option:=option||lemma_money.saved_recipe_cost(today,saved.details->'ingredients',stock);
    elsif saved.kind='route' then
      option:=option||saved.details||pg_catalog.jsonb_strip_nulls(pg_catalog.jsonb_build_object('departureMinute',p_departure))
        ||pg_catalog.jsonb_build_object('presetVersion',saved.version,
          'routeSamples',lemma_money.travel_route_samples(p_owner,saved.id,saved.version));
    end if;
    options:=options||pg_catalog.jsonb_build_array(option);
  end loop;
  return options;
end;
$$;

create function public.money_export() returns jsonb
language plpgsql stable security definer set search_path = '' as $$
declare
  owner_id uuid:=lemma_money.owner();
  output jsonb:='{}'::jsonb;
  item jsonb;
  t text;
begin
  foreach t in array array['money_settings','money_accounts','money_institutions','money_categories','money_category_rules','money_ledger_accounts',
    'money_counterparties','money_counterparty_aliases','money_entries','money_postings','money_classifications',
    'money_balance_observations','money_sources','money_import_batches','money_observations','money_import_rows',
    'money_links','money_reconciliations','money_receipts','money_receipt_lines','money_review_items','money_series','money_obligations','money_reservations',
    'money_envelopes','money_policies','money_wishlist_items','money_snapshots','money_decisions','money_decision_options','money_travel_outcomes','money_experiments','money_forecast_runs',
    'money_model_state','money_calibration','money_engine_origins','money_preference_examples','money_proposals','money_payees','money_mandates','money_executions','money_broker_fills','money_execution_matches',
    'supply_items','supply_observations','supply_list_items','invest_holdings','invest_trades','invest_lots','invest_disposals',
    'money_goals','money_interest_rules','invest_targets','invest_plans','invest_import_batches','invest_external_cashflows','money_action_history']
  loop
    execute pg_catalog.format('select coalesce(pg_catalog.jsonb_agg(pg_catalog.to_jsonb(t)-''user_id''),''[]''::jsonb)
      from public.%I t where user_id=$1',t) into item using owner_id;
    if t='money_payees' then
      select coalesce(pg_catalog.jsonb_agg(value-'vpa'),'[]'::jsonb) into item
        from pg_catalog.jsonb_array_elements(item);
    elsif t='money_mandates' then
      select coalesce(pg_catalog.jsonb_agg(value#-'{cart,vpa}'),'[]'::jsonb) into item
        from pg_catalog.jsonb_array_elements(item);
    elsif t='money_action_history' then
      select coalesce(pg_catalog.jsonb_agg(value#-'{before_data,vpa}'#-'{after_data,vpa}'
        #-'{before_data,vpa_text}'#-'{after_data,vpa_text}'),'[]'::jsonb) into item
        from pg_catalog.jsonb_array_elements(item);
    elsif t='money_counterparties' then
      select coalesce(pg_catalog.jsonb_agg(value-'vpa_text'),'[]'::jsonb) into item
        from pg_catalog.jsonb_array_elements(item);
    end if;
    output:=output||pg_catalog.jsonb_build_object(t,item);
  end loop;
  if pg_catalog.to_regclass('public.money_travel_calendar_links') is not null then
    execute 'select coalesce(pg_catalog.jsonb_agg(pg_catalog.to_jsonb(t)-''user_id''),''[]''::jsonb)
      from public.money_travel_calendar_links t where user_id=$1' into item using owner_id;
    output:=output||pg_catalog.jsonb_build_object('money_travel_calendar_links',item);
  end if;
  return pg_catalog.jsonb_build_object('schemaVersion',1,'exportedAt',pg_catalog.now(),'tables',output,
    'connections',lemma_money.connections(owner_id));
end;
$$;
revoke all on function public.money_export() from public, anon, authenticated, service_role;
grant execute on function public.money_export() to authenticated;
