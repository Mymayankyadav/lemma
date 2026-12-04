begin;
insert into auth.users(id) values('f7010000-0000-4000-8000-000000000001');

do $fixture$
declare
  owner_id uuid := 'f7010000-0000-4000-8000-000000000001';
  source_hash text := repeat('f',64);
  test_day date:=lemma_money.owner_day(owner_id);
  metrics jsonb:='{"matchingPrecision":1,"matchingRecall":1,"duplicateRate":0,"seriesPrecision":0.90,"nextDateCoverage":0.80,
    "forecastSkillShare":0.80,"forecastCoverage":0.90,"reserveBreachRate":0.05,"timingRobust":true,"supplyCoverage":0.80,
    "transportReliabilitySlope":1,"latencyP95Ms":100,"hardViolations":0}';
  missing_gate jsonb;
  current_gate jsonb;
  closed_gate jsonb;
  base_id uuid;
  pro_id uuid;
  mark text;
  started_on date;
  pairs jsonb:='[{"certainty":90,"amountMinor":12000},{"certainty":95,"amountMinor":10000},{"certainty":99,"amountMinor":0}]';
  higher jsonb:='[{"certainty":90,"amountMinor":15000},{"certainty":95,"amountMinor":14000},{"certainty":99,"amountMinor":0}]';
begin
  missing_gate:=lemma_money.engine_live_gate(owner_id,source_hash,.05);
  if missing_gate->'open'<>'false'::jsonb then raise exception 'No evidence must keep Advanced closed'; end if;
  if pg_catalog.has_function_privilege('authenticated','public.money_engine_attest_harness(jsonb)','execute')
    or pg_catalog.has_function_privilege('anon','public.money_engine_attest_components(uuid,jsonb)','execute')
    or pg_catalog.has_table_privilege('authenticated','public.money_engine_origins','UPDATE') then
    raise exception 'App can spoof engine evidence';
  end if;

  insert into lemma_money.engine_harness_attestations(artifact_sha256,source_sha256,policy_version,stage,target_alpha,metrics,passed)
    values(repeat('a',64),source_hash,'money-prob-1','validation',.05,metrics,lemma_money.engine_harness_passed(metrics,.05)),
      (repeat('b',64),source_hash,'money-prob-1','release',.05,metrics,lemma_money.engine_harness_passed(metrics,.05));
  insert into public.money_settings(user_id,engine,reserve_minor) values(owner_id,'advanced',100000);
  insert into public.money_model_state(user_id,model,key,model_version,updated_from,params)
  values(owner_id,'forecast-live-components','owner','money-prob-1',source_hash,
    pg_catalog.jsonb_build_object('sourceFingerprint',repeat('c',64),'observedThrough',test_day,'autoLinks',200,'reversedLinks',1,
      'seriesSuggested',20,'seriesConfirmed',18,'transportTrips',12,'transportReliabilitySlope',.9,
      'latencySamples',50,'latencyP95Ms',127));
  for i in 1..26 loop
    started_on:=test_day-(7*i);
    insert into public.money_forecast_runs(user_id,as_of,watermark,engine,policy_version,horizon_on,seed,points,safe_to_spend,calibration)
    values(owner_id,started_on::timestamptz,'fixture:'||i,'simple','money-native-1',started_on+5,10,'[]',pairs,'{}') returning id into base_id;
    insert into public.money_forecast_runs(user_id,as_of,watermark,engine,policy_version,horizon_on,seed,points,safe_to_spend,calibration)
    values(owner_id,started_on::timestamptz,'fixture:'||i,'advanced','money-prob-1',started_on+5,10,'[]',higher,
      pg_catalog.jsonb_build_object('sourceSha256',source_hash,'lastSliceElapsedMs',100)) returning id into pro_id;
    -- A local fixture is the only place an already-closed received outcome is staged.
    insert into public.money_engine_origins(user_id,candidate_id,baseline_id,origin_on,week_on,horizon_on,captured_at,
      target_alpha,applied_alpha,opening_minor,predicted_min_minor,reserve_minor,account_ids,input_fingerprint,
      eligible_source,actual_min_minor,missed,next_alpha,coverage_observations,coverage_hits,forecast_score,baseline_score,
      outcome_fingerprint,closed_at)
    values(owner_id,pro_id,base_id,started_on,pg_catalog.date_trunc('week',started_on::timestamp)::date,started_on+5,started_on::timestamptz,
      .05,.05,130000,110000,100000,array['f7010000-0000-4000-8000-000000000002'::uuid],source_hash,
      true,case when i=4 then 105000 else 112000 end,i=4,.05,10,9,1000,1400,source_hash,(started_on+6)::timestamptz);
    if i<=9 then
      insert into public.money_shadow_log(user_id,watermark,model_version,served,verified,hard_violations,elapsed_ms,created_at)
      values(owner_id,'fixture:shadow:'||i,'money-prob-1:'||source_hash,'simple',true,0,100,started_on::timestamptz);
    end if;
  end loop;
  if lemma_money.engine_live_gate(owner_id,source_hash,.05)->'open'<>'false'::jsonb then
    raise exception 'Owner component evidence from another engine source must keep Advanced closed';
  end if;
  update public.money_model_state set params=pg_catalog.jsonb_set(params,'{sourceFingerprint}',to_jsonb(source_hash))
    where user_id=owner_id and model='forecast-live-components';
  current_gate:=lemma_money.engine_live_gate(owner_id,source_hash,.05);
  if current_gate->'open'<>'true'::jsonb then raise exception 'Qualified fixture missed its gate: %',current_gate; end if;
  mark:=lemma_money.watermark(owner_id);
  insert into public.money_forecast_runs(user_id,watermark,engine,policy_version,horizon_on,seed,points,safe_to_spend,calibration)
    values(owner_id,mark,'simple','money-native-1',test_day+6,11,'[]',pairs,'{}'),
      (owner_id,mark,'advanced','money-prob-1',test_day+6,11,'[]',higher,
        pg_catalog.jsonb_build_object('sourceSha256',source_hash,'lastSliceElapsedMs',110));
  if lemma_money.forecast(owner_id)->>'engine'<>'advanced' or
    (lemma_money.forecast(owner_id) #>> '{safeToSpend,1,amountMinor}')::integer<>10000 then
    raise exception 'Qualified candidate missed conservative baseline cap';
  end if;
  update public.money_engine_origins set missed=true where user_id=owner_id and origin_on=test_day-35;
  closed_gate:=lemma_money.engine_live_gate(owner_id,source_hash,.05);
  if closed_gate->'open'<>'false'::jsonb or lemma_money.forecast(owner_id)->>'engine'<>'simple' then
    raise exception 'A failed live gate did not restore Simple';
  end if;
end
$fixture$;

-- Exercise the actual close path with an attested reconciliation and mixed spending.
insert into auth.users(id) values('f7010000-0000-4000-8000-000000000009');
do $close_setup$
declare
  owner_id uuid:='f7010000-0000-4000-8000-000000000009';
  account_id uuid:=gen_random_uuid();
  ledger_id uuid:=gen_random_uuid();
  flexible_id uuid:=gen_random_uuid();
  essential_id uuid:=gen_random_uuid();
  source_id uuid:=gen_random_uuid();
  batch_id uuid:=gen_random_uuid();
  entry_id uuid;
  first_day date:=current_date-12;
  minute timestamptz;
  next_kind text;
  amount bigint;
  category_id uuid;
  simple_points jsonb;
  advanced_points jsonb;
  thresholds jsonb:='[{"certainty":90,"amountMinor":25000},{"certainty":95,"amountMinor":20000},{"certainty":99,"amountMinor":0}]';
begin
  insert into public.money_ledger_accounts(id,user_id,type,path) values(ledger_id,owner_id,'asset','asset.calibration.cash');
  insert into public.money_accounts(id,user_id,kind,label_text,liquidity,ledger_account_id,opened_on)
    values(account_id,owner_id,'cash','Synthetic calibration account','liquid',ledger_id,first_day-30);
  insert into public.money_categories(id,user_id,kind,key,label_text,need)
    values(flexible_id,owner_id,'expense','test.flexible','Flexible fixture','flexible'),
      (essential_id,owner_id,'expense','test.essential','Essential fixture','essential');
  insert into public.money_sources(id,user_id,kind,label,account_id) values(source_id,owner_id,'statement_import','Synthetic reconciliation source',account_id);
  insert into public.money_import_batches(id,user_id,source_id,account_id,file_name,file_hash,template,opening_minor,closing_minor,from_on,to_on,status,grade)
    values(batch_id,owner_id,source_id,account_id,'synthetic.csv',repeat('c',64),'synthetic-fixture@1',120000,95000,first_day-1,first_day+3,'committed','confirmed');
  insert into public.money_reconciliations(user_id,account_id,batch_id,period_from,period_to,statement_opening_minor,statement_closing_minor,
    ledger_opening_minor,ledger_closing_minor,difference_minor,status,proof)
    values(owner_id,account_id,batch_id,first_day-1,first_day+3,120000,95000,120000,95000,0,'balanced','{}');
  for i in 1..3 loop
    entry_id:=gen_random_uuid();
    minute:=(first_day+i)::timestamptz+interval '1 hour';
    next_kind:=case when i=3 then 'refund' else 'purchase' end;
    amount:=case i when 1 then -20000 when 2 then -15000 else 10000 end;
    category_id:=case i when 2 then essential_id else flexible_id end;
    insert into public.money_entries(id,user_id,kind,value_on,occurred_at,grade)
      values(entry_id,owner_id,next_kind,first_day+i,minute,'confirmed');
    insert into public.money_postings(user_id,entry_id,ledger_account_id,account_id,amount_minor)
      values(owner_id,entry_id,ledger_id,account_id,amount);
    insert into public.money_classifications(user_id,entry_id,splits,decided_by)
      values(owner_id,entry_id,pg_catalog.jsonb_build_array(pg_catalog.jsonb_build_object('categoryId',category_id,'amountBaseMinor',-amount)),'user');
    update public.money_entries set status='posted',posted_at=minute where id=entry_id;
  end loop;
  select pg_catalog.jsonb_agg(pg_catalog.jsonb_build_object('date',first_day+i,'p50',120000) order by i),
    pg_catalog.jsonb_agg(pg_catalog.jsonb_build_object('date',first_day+i,'p05',100000,'p95',130000,'sample','[105000,120000]'::jsonb) order by i)
  into simple_points,advanced_points from pg_catalog.generate_series(0,3) s(i);
  insert into public.money_forecast_runs(user_id,watermark,engine,policy_version,horizon_on,seed,points,safe_to_spend,calibration)
    values(owner_id,'synthetic-close-origin','simple','money-native-1',first_day+3,1,simple_points,thresholds,'{}'),
      (owner_id,'synthetic-close-origin','advanced','money-prob-1',first_day+3,1,advanced_points,thresholds,
        pg_catalog.jsonb_build_object('sourceSha256',repeat('e',64),'lastSliceElapsedMs',160,'prelog',pg_catalog.jsonb_build_object(
          'capturedAt',first_day::timestamptz,'startOn',first_day,'targetAlpha',.05,'appliedAlpha',.05,'openingMinor',120000,
          'startingGrade','derived','reserveMinor',90000,'predictedMinimum',110000)));
end;
$close_setup$;
set constraints all immediate;
set local role service_role;
do $close_run$
begin
  if public.money_engine_close_origins(5)<>1 then raise exception 'One independently closed ledger origin was expected'; end if;
end;
$close_run$;
reset role;
do $close_check$
declare row public.money_engine_origins%rowtype;
begin
  select * into row from public.money_engine_origins where user_id='f7010000-0000-4000-8000-000000000009';
  if row.actual_min_minor<>105000 or not row.missed or row.next_alpha<>.04525
    or row.coverage_observations<>4 or row.coverage_hits<>4 or row.outcome_fingerprint is null then
    raise exception 'Ledger closure/chart/ACI evidence was incorrect: %',row;
  end if;
end;
$close_check$;
rollback;
