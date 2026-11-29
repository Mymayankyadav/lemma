-- Dedicated local job leases. Only the scheduler service can claim work or publish a run.
create function lemma_money.queue_forecast(p_owner uuid,p_delay integer) returns uuid
language plpgsql security definer set search_path = '' as $$
declare
  mark text := lemma_money.watermark(p_owner);
  job_key text := 'forecast:money-native-1:' || mark;
  job_id uuid;
begin
  insert into public.money_jobs(user_id,kind,idempotency_key,payload,not_before)
  values(p_owner,'forecast',job_key,pg_catalog.jsonb_build_object('watermark',mark),
    pg_catalog.now() + pg_catalog.make_interval(secs=>p_delay))
  on conflict(user_id,idempotency_key) do update
  set not_before=least(public.money_jobs.not_before,excluded.not_before)
  where public.money_jobs.status='queued' and excluded.not_before<public.money_jobs.not_before
  returning id into job_id;
  if job_id is null then
    select id into job_id from public.money_jobs where user_id=p_owner and idempotency_key=job_key;
  end if;
  return job_id;
end;
$$;
revoke all on function lemma_money.queue_forecast(uuid,integer) from public,anon,authenticated,service_role;

create function public.money_engine_enqueue() returns uuid
language sql security definer set search_path = '' as $$
  select lemma_money.queue_forecast(lemma_money.owner(),0);
$$;
revoke all on function public.money_engine_enqueue() from public,anon,authenticated,service_role;
grant execute on function public.money_engine_enqueue() to authenticated;

create function lemma_money.queue_forecast_after_action() returns trigger
language plpgsql security definer set search_path = '' as $$
begin
  if new.resource in ('money_accounts','money_entries','money_classifications','money_categories','money_obligations',
    'money_series','money_reservations','money_settings','money_import_batches','money_balance_observations') then
    perform lemma_money.queue_forecast(new.user_id,60);
  end if;
  return new;
end;
$$;
revoke all on function lemma_money.queue_forecast_after_action() from public,anon,authenticated,service_role;
create trigger money_queue_forecast_after_action after insert on public.money_action_history
  for each row execute function lemma_money.queue_forecast_after_action();

create function public.money_engine_enqueue_due(p_limit integer default 25) returns integer
language plpgsql security definer set search_path = '' as $$
declare
  owner_id uuid;
  queued integer := 0;
begin
  if pg_catalog.current_setting('role',true)<>'service_role' then
    raise exception 'Money scheduler session required' using errcode='42501';
  end if;
  if p_limit is null or p_limit not between 1 and 50 then
    raise exception 'Invalid Money scheduler limit' using errcode='22023';
  end if;
  for owner_id in
    select a.user_id from public.money_accounts a
    where a.status='active' and a.liquidity='liquid'
      and not exists (
        select from public.money_jobs j where j.user_id=a.user_id and j.kind='forecast'
          and j.created_at>(lemma_money.owner_day(a.user_id)::timestamp at time zone
            (lemma_money.settings(a.user_id) ->> 'timeZone'))
      )
    group by a.user_id order by a.user_id limit p_limit
  loop
    perform lemma_money.queue_forecast(owner_id,0);
    queued := queued+1;
  end loop;
  return queued;
end;
$$;
revoke all on function public.money_engine_enqueue_due(integer) from public,anon,authenticated,service_role;
grant execute on function public.money_engine_enqueue_due(integer) to service_role;

create function lemma_money.engine_input(p_owner uuid,p_mark text) returns jsonb
language plpgsql stable security invoker set search_path = '' as $$
declare
  today date := lemma_money.owner_day(p_owner);
  settings jsonb := lemma_money.settings(p_owner);
  cash jsonb := lemma_money.available_now(p_owner);
  horizon integer := (settings ->> 'horizonDays')::integer;
  events jsonb;
  history jsonb;
  gaps jsonb;
  observed_days integer;
begin
  select coalesce(pg_catalog.jsonb_agg(pg_catalog.jsonb_strip_nulls(pg_catalog.jsonb_build_object(
    'id',o.id,'on',o.due_on,'kind',o.kind,'amountMinor',o.amount_minor,
    'confirmed',o.grade in ('confirmed','derived'),
    'horizonAnchor',o.kind='income' and o.series_id is not null,
    'upperAmountMinor',case when s.amount_model->>'p90Minor' ~ '^[0-9]{1,16}$'
      and (s.amount_model->>'p90Minor')::numeric<=9007199254740991 then (s.amount_model->>'p90Minor')::bigint end,
    'offsets',case when pg_catalog.jsonb_typeof(s.timing_model->'offsets')='array' then s.timing_model->'offsets' end
  )) order by o.due_on,o.id),'[]'::jsonb) into events
  from (select * from public.money_obligations where user_id=p_owner and status='scheduled'
    and (kind='income' and due_on>=today or kind in ('bill','sip'))
    and due_on<=today+horizon+9 order by due_on,id limit 501) o
  left join public.money_series s on s.user_id=o.user_id and s.id=o.series_id and s.status='active';

  select greatest(0,least(90,coalesce(today-min(e.value_on),0))) into observed_days
  from public.money_entries e where e.user_id=p_owner and e.posted_at is not null and e.value_on<today;
  with postings as (
    select k.id,e.value_on,
      pg_catalog.jsonb_agg((split.value ->> 'amountBaseMinor')::bigint order by e.id)
        filter (where (split.value ->> 'amountBaseMinor')::bigint>0) as amounts,
      sum((split.value ->> 'amountBaseMinor')::numeric) as total
    from public.money_classifications c
    join public.money_entries e on e.user_id=c.user_id and e.id=c.entry_id
    cross join lateral pg_catalog.jsonb_array_elements(c.splits) split(value)
    join public.money_categories k on k.user_id=c.user_id and k.id::text=split.value ->> 'categoryId'
    where c.user_id=p_owner and e.status='posted' and e.kind in ('purchase','fee') and k.kind='expense'
      and k.need='essential' and e.value_on>=today-90 and e.value_on<today
    group by k.id,e.value_on
  ), categories as (
    select id from postings group by id order by sum(total) desc,id limit 8
  )
  select coalesce(pg_catalog.jsonb_agg(pg_catalog.jsonb_build_object(
    'id',cat.id,'days',(select pg_catalog.jsonb_agg(pg_catalog.jsonb_build_object(
      'on',today-d.i,'amountsMinor',coalesce(pt.amounts,'[]'::jsonb)) order by d.i desc)
      from pg_catalog.generate_series(1,observed_days) d(i) left join postings pt on pt.id=cat.id and pt.value_on=today-d.i)
  ) order by cat.id),'[]'::jsonb) into history from categories cat;

  with latest as (
    select distinct on (a.id) a.id, a.coverage, b.as_of,
      greatest(0,today-(b.as_of at time zone (settings ->> 'timeZone'))::date) as age
    from public.money_accounts a
    join public.money_balance_observations b on b.user_id=a.user_id and b.account_id=a.id and b.grade='confirmed'
      and b.as_of<=pg_catalog.now()
    where a.user_id=p_owner and a.liquidity='liquid' and a.status='active' and a.coverage in ('sms_complete','sms_partial','statement_only')
    order by a.id,b.as_of desc
  ), coverage as (
    select l.id,count(o.id) as statement_rows,
      count(o.id) filter (where exists (
        select 1 from public.money_links s
        join public.money_links a on a.user_id=s.user_id and a.entry_id=s.entry_id
        join public.money_observations alert on alert.user_id=a.user_id and alert.id=a.observation_id
        where s.user_id=p_owner and s.observation_id=o.id and alert.kind in ('sms','notification')
      )) as alert_count
    from latest l left join public.money_observations o on o.user_id=p_owner and o.account_id=l.id
      and o.kind='statement_row' and o.value_on>=today-90 and o.amount_minor<0
    group by l.id
  ), spend as (
    select l.id,count(p.entry_id) as outflows,avg(-p.amount_minor::numeric) as mean_outflow
    from latest l left join public.money_postings p on p.user_id=p_owner and p.account_id=l.id and p.amount_minor<0
      and exists (select 1 from public.money_entries e where e.user_id=p_owner and e.id=p.entry_id and e.status='posted'
        and e.value_on between today-90 and today and e.kind in ('purchase','fee'))
    group by l.id
  )
  select coalesce(pg_catalog.jsonb_agg(pg_catalog.jsonb_build_object(
    'id',l.id,'days',least(l.age,90),'statementRows',c.statement_rows,'alertsMatched',c.alert_count,
    'dailyOutflowRate',s.outflows::numeric/greatest(1,observed_days),'meanOutflowMinor',s.mean_outflow,
    'historicalGapP90Minor',least(9007199254740991,ceil(l.age*s.outflows::numeric/greatest(1,observed_days)*
      s.mean_outflow*1.5*(1-(1+c.alert_count)::numeric/(2+c.statement_rows))))) order by l.id),'[]'::jsonb)
  into gaps from latest l join coverage c on c.id=l.id join spend s on s.id=l.id where l.age>0 and s.outflows>0;

  return pg_catalog.jsonb_build_object('owner',p_owner,'watermark',p_mark,'startOn',today,
    'startingMinor',cash->'value','startingGrade',cash->'grade','reserveMinor',settings->'reserveMinor',
    'countExpectedIncome',settings->'countExpectedIncome','nominalHorizonDays',horizon,
    'days',least(62,greatest(horizon+10,30)),'events',events,'history',history,'gaps',gaps,
    'historyDays',observed_days,'capturedAt',pg_catalog.now(),'targetAlpha',1-(settings->>'certainty')::numeric/100);
end;
$$;
revoke all on function lemma_money.engine_input(uuid,text) from public,anon,authenticated,service_role;

create function public.money_engine_claim(p_job_id uuid,p_lease_id uuid) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare
  claimed public.money_jobs%rowtype;
  inputs jsonb;
  stamp timestamptz := pg_catalog.clock_timestamp();
begin
  if pg_catalog.current_setting('role',true)<>'service_role' then
    raise exception 'Money worker session required' using errcode='42501';
  end if;
  if p_lease_id is null then raise exception 'Money job lease required' using errcode='22023'; end if;
  with exhausted as (
    select id from public.money_jobs
    where kind='forecast' and (p_job_id is null or id=p_job_id) and status in ('queued','running')
      and attempts>=max_attempts and coalesce(lease_until,not_before)<=stamp
    order by not_before,id limit 25 for update skip locked
  )
  update public.money_jobs j set status='failed',lease_id=null,lease_until=null,updated_at=stamp
  from exhausted x where j.id=x.id;
  select * into claimed from public.money_jobs j
  where j.kind='forecast' and (p_job_id is null or j.id=p_job_id)
    and j.not_before<=stamp and j.attempts<j.max_attempts
    and (j.status='queued' or j.status='running' and j.lease_until<=stamp)
  order by j.not_before,j.id limit 1 for update skip locked;
  if claimed.id is null then return null; end if;
  if claimed.payload->>'watermark' is distinct from lemma_money.watermark(claimed.user_id) then
    update public.money_jobs set status='done',cursor=null,lease_id=null,lease_until=null,updated_at=stamp where id=claimed.id;
    return pg_catalog.jsonb_build_object('status','superseded','id',claimed.id);
  end if;
  inputs := case when claimed.payload ? 'startingGrade' then claimed.payload
    else lemma_money.engine_input(claimed.user_id,claimed.payload ->> 'watermark') end;
  update public.money_jobs set status='running',payload=inputs,attempts=attempts+1,
    lease_id=p_lease_id,lease_until=stamp+interval '2 minutes',updated_at=stamp where id=claimed.id;
  return pg_catalog.jsonb_build_object('status','running','id',claimed.id,'payload',inputs,'cursor',claimed.cursor);
end;
$$;
revoke all on function public.money_engine_claim(uuid,uuid) from public,anon,authenticated,service_role;
grant execute on function public.money_engine_claim(uuid,uuid) to service_role;

create function public.money_engine_checkpoint(
  p_job_id uuid,p_lease_id uuid,p_cursor jsonb,p_result jsonb default null,p_error text default null,p_elapsed_ms integer default null
) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare
  job public.money_jobs%rowtype;
  run jsonb;
  stamp timestamptz := pg_catalog.clock_timestamp();
  next_status text;
begin
  if pg_catalog.current_setting('role',true)<>'service_role' then
    raise exception 'Money worker session required' using errcode='42501';
  end if;
  select * into job from public.money_jobs where id=p_job_id and kind='forecast' and status='running'
    and p_lease_id is not null and lease_id=p_lease_id and lease_until>stamp for update;
  if job.id is null then return pg_catalog.jsonb_build_object('status','lease_lost'); end if;
  if job.payload->>'watermark' is distinct from lemma_money.watermark(job.user_id) then
    update public.money_jobs set status='done',cursor=null,lease_id=null,lease_until=null,updated_at=stamp where id=job.id;
    return pg_catalog.jsonb_build_object('status','superseded','id',job.id);
  end if;
  if p_error is not null then
    next_status:=case when p_error='invalid_input' or job.attempts>=job.max_attempts then 'failed' else 'queued' end;
    update public.money_jobs set status=next_status,lease_id=null,lease_until=null,
      not_before=stamp+pg_catalog.make_interval(secs=>least(900,60*job.attempts)),updated_at=stamp
    where id=job.id;
    return pg_catalog.jsonb_build_object('status',next_status,'id',job.id);
  end if;
  if p_result is null then
    if p_cursor is null or pg_catalog.jsonb_typeof(p_cursor)<>'object' or pg_catalog.pg_column_size(p_cursor)>6000000 then
      raise exception 'Invalid financial forecast checkpoint' using errcode='22023';
    end if;
    update public.money_jobs set cursor=p_cursor,attempts=0,lease_id=null,lease_until=null,status='queued',
      not_before=stamp,cpu_ms_last=p_elapsed_ms,updated_at=stamp where id=job.id;
    return pg_catalog.jsonb_build_object('status','queued','id',job.id);
  end if;
  if pg_catalog.jsonb_typeof(p_result)<>'array' or pg_catalog.jsonb_array_length(p_result)>2 then
    raise exception 'Invalid financial forecast publish payload' using errcode='22023';
  end if;
  for run in select value from pg_catalog.jsonb_array_elements(p_result) loop
    insert into public.money_forecast_runs(user_id,as_of,watermark,engine,policy_version,horizon_on,seed,points,safe_to_spend,calibration,assumptions,grade)
    values(job.user_id,stamp,job.payload->>'watermark',run->>'engine',run->>'policyVersion',(run->>'horizonOn')::date,
      (run->>'seed')::bigint,run->'points',run->'safeToSpend',run->'calibration',
      array(select value from pg_catalog.jsonb_array_elements_text(run->'assumptions')),run->>'grade')
    on conflict(user_id,watermark,engine,policy_version) do nothing;
  end loop;
  update public.money_jobs set status='done',cursor=null,lease_id=null,lease_until=null,cpu_ms_last=p_elapsed_ms,
    updated_at=stamp where id=job.id;
  return pg_catalog.jsonb_build_object('status','done','id',job.id);
end;
$$;
revoke all on function public.money_engine_checkpoint(uuid,uuid,jsonb,jsonb,text,integer) from public,anon,authenticated,service_role;
grant execute on function public.money_engine_checkpoint(uuid,uuid,jsonb,jsonb,text,integer) to service_role;

create function public.money_sync_begin_kite(p_owner uuid,p_account uuid,p_state_hash text) returns uuid
language plpgsql security definer set search_path = '' as $$
declare job_id uuid;
begin
  if pg_catalog.current_setting('role',true)<>'service_role' then raise exception 'Money service required' using errcode='42501'; end if;
  if p_state_hash is null or p_state_hash !~ '^[a-f0-9]{64}$'
    or not exists(select from public.money_accounts where user_id=p_owner and id=p_account and kind in ('demat','mf_folio') and status='active') then
    raise exception 'Select an active investment account' using errcode='22023';
  end if;
  insert into public.money_jobs(user_id,kind,idempotency_key,payload)
  values(p_owner,'kite_sync','kite:'||p_state_hash,pg_catalog.jsonb_build_object('accountId',p_account))
  returning id into job_id;
  return job_id;
end;
$$;
revoke all on function public.money_sync_begin_kite(uuid,uuid,text) from public,anon,authenticated,service_role;
grant execute on function public.money_sync_begin_kite(uuid,uuid,text) to service_role;

create function public.money_sync_claim_kite(p_state_hash text,p_lease_id uuid) returns uuid
language plpgsql security definer set search_path = '' as $$
declare job_id uuid;
begin
  if pg_catalog.current_setting('role',true)<>'service_role' then raise exception 'Money service required' using errcode='42501'; end if;
  if p_state_hash is null or p_state_hash !~ '^[a-f0-9]{64}$' or p_lease_id is null then return null; end if;
  with candidate as (
    select id from public.money_jobs where kind='kite_sync' and idempotency_key='kite:'||p_state_hash and status='queued'
      and created_at>pg_catalog.now()-interval '10 minutes' limit 1 for update skip locked
  )
  update public.money_jobs j set status='running',lease_id=p_lease_id,lease_until=pg_catalog.now()+interval '2 minutes',
    updated_at=pg_catalog.now(),attempts=1
  from candidate c where c.id=j.id returning j.id into job_id;
  return job_id;
end;
$$;
revoke all on function public.money_sync_claim_kite(text,uuid) from public,anon,authenticated,service_role;
grant execute on function public.money_sync_claim_kite(text,uuid) to service_role;

create function public.money_sync_finish_kite(p_job uuid,p_lease_id uuid,p_rows jsonb) returns integer
language plpgsql security definer set search_path = '' as $$
declare
  job public.money_jobs%rowtype;
  account_id_value uuid;
  source_id_value uuid;
  inserted integer;
begin
  if pg_catalog.current_setting('role',true)<>'service_role' then raise exception 'Money service required' using errcode='42501'; end if;
  select * into job from public.money_jobs where id=p_job and kind='kite_sync' and status='running'
    and lease_id=p_lease_id and lease_until>pg_catalog.now() for update;
  if job.id is null then return null; end if;
  if p_rows is null then
    update public.money_jobs set status='failed',lease_id=null,lease_until=null,updated_at=pg_catalog.now() where id=p_job;
    return null;
  end if;
  if pg_catalog.jsonb_typeof(p_rows)<>'array' or pg_catalog.jsonb_array_length(p_rows)>750 then
    raise exception 'Invalid Kite evidence batch' using errcode='22023';
  end if;
  account_id_value := (job.payload->>'accountId')::uuid;
  if not exists(select from public.money_accounts where user_id=job.user_id and id=account_id_value and status='active') then
    raise exception 'Investment account was closed' using errcode='22023';
  end if;
  insert into public.money_sources(user_id,kind,label,account_id,last_success_at)
  values(job.user_id,'broker_api','Kite Connect',account_id_value,pg_catalog.now())
  on conflict(user_id,kind,account_id) do update set last_success_at=excluded.last_success_at,updated_at=pg_catalog.now()
  returning id into source_id_value;
  insert into public.money_observations(user_id,source_id,account_id,kind,value_on,amount_minor,ref_text,counterparty_text,raw_hash,grade)
  select job.user_id,source_id_value,account_id_value,r.kind,r."valueOn",r."amountMinor",r.reference,r.label,
    pg_catalog.encode(pg_catalog.sha256(pg_catalog.convert_to(account_id_value::text||':'||r."rowHash",'UTF8')),'hex'),'confirmed'
  from pg_catalog.jsonb_to_recordset(p_rows) r(kind text,"valueOn" date,"amountMinor" bigint,reference text,label text,"rowHash" text)
  where r.kind in ('api_holding','trade') and r."rowHash" ~ '^[a-f0-9]{64}$'
  on conflict(user_id,raw_hash) do nothing;
  get diagnostics inserted = row_count;
  update public.money_jobs set status='done',cursor=pg_catalog.jsonb_build_object('rows',p_rows),
    lease_id=null,lease_until=null,updated_at=pg_catalog.now() where id=p_job;
  return inserted;
end;
$$;
revoke all on function public.money_sync_finish_kite(uuid,uuid,jsonb) from public,anon,authenticated,service_role;
grant execute on function public.money_sync_finish_kite(uuid,uuid,jsonb) to service_role;

alter table public.invest_instruments
  add column amfi_accumulating boolean,
  add column amfi_option_on date;

create function public.money_sync_store_nav(p_rows jsonb) returns integer
language plpgsql security definer set search_path = '' as $$
declare written integer;
begin
  if pg_catalog.current_setting('role',true)<>'service_role' then raise exception 'Money service required' using errcode='42501'; end if;
  if pg_catalog.jsonb_typeof(p_rows)<>'array' or pg_catalog.jsonb_array_length(p_rows)>25000 then
    raise exception 'Invalid AMFI quote batch' using errcode='22023';
  end if;
  insert into public.invest_prices(instrument_id,price_on,price,source)
  select distinct on (instrument.id,r.price_day) instrument.id,r.price_day,r.nav,'amfi'
  from pg_catalog.jsonb_to_recordset(p_rows) r(isin text,price_day date,nav numeric)
  join public.invest_instruments instrument on instrument.isin=r.isin and instrument.kind='mutual_fund'
  where r.nav>0 and r.price_day<=current_date and r.price_day>=current_date-365
  order by instrument.id,r.price_day,r.nav desc
  on conflict(instrument_id,price_on,source) do nothing;
  get diagnostics written = row_count;
  with observations as (
    select distinct on (r.isin) r.isin,r.price_day,bool_and(r.accumulating) as accumulating
    from pg_catalog.jsonb_to_recordset(p_rows) r(isin text,price_day date,nav numeric,accumulating boolean)
    where r.accumulating is not null and r.nav>0 and r.price_day<=lemma_money.today() and r.price_day>=lemma_money.today()-365
    group by r.isin,r.price_day order by r.isin,r.price_day desc
  )
  update public.invest_instruments i set amfi_accumulating=case when i.amfi_option_on=o.price_day
    then coalesce(i.amfi_accumulating,false) and o.accumulating else o.accumulating end,amfi_option_on=o.price_day
  from observations o where i.isin=o.isin and i.kind='mutual_fund' and (i.amfi_option_on is null or i.amfi_option_on<=o.price_day);
  return written;
end;
$$;
revoke all on function public.money_sync_store_nav(jsonb) from public,anon,authenticated,service_role;
grant execute on function public.money_sync_store_nav(jsonb) to service_role;

create function public.money_sync_store_nav_history(p_rows jsonb,p_from date,p_until date) returns integer
language plpgsql security definer set search_path='' as $$
declare written integer;
begin
  if pg_catalog.current_setting('role',true) is distinct from 'service_role' then
    raise exception 'Money service required' using errcode='42501';
  end if;
  if p_from is null or p_until is null or p_until<p_from or p_until-p_from>=90 or p_until>lemma_money.today()
    or pg_catalog.jsonb_typeof(p_rows) is distinct from 'array' or pg_catalog.jsonb_array_length(p_rows) not between 1 and 9000
    or pg_catalog.octet_length(p_rows::text)>2200000 then
    raise exception 'Use one bounded AMFI history window' using errcode='22023';
  end if;
  if exists(select from pg_catalog.jsonb_to_recordset(p_rows) r(scheme_code text,isin text,price_day date,nav numeric)
    where r.scheme_code is null or r.scheme_code !~ '^[0-9]{3,10}$' or r.isin is null or r.isin !~ '^[A-Z]{2}[A-Z0-9]{9}[0-9]$'
      or r.price_day is null or r.price_day not between p_from and p_until or r.nav is null or r.nav<=0 or r.nav>=10000000000
      or pg_catalog.scale(r.nav)>10) or exists (
    select from pg_catalog.jsonb_to_recordset(p_rows) r(isin text,price_day date)
    group by r.isin,r.price_day having count(*)>1
  ) then raise exception 'AMFI history contains invalid or conflicting rows' using errcode='22023'; end if;
  insert into public.invest_prices(instrument_id,price_on,price,source)
  select instrument.id,r.price_day,r.nav,'amfi'
  from pg_catalog.jsonb_to_recordset(p_rows) r(isin text,price_day date,nav numeric)
  join public.invest_instruments instrument on instrument.isin=r.isin and instrument.kind='mutual_fund'
  on conflict(instrument_id,price_on,source) do nothing;
  get diagnostics written=row_count;
  return written;
end;
$$;
revoke all on function public.money_sync_store_nav_history(jsonb,date,date) from public,anon,authenticated,service_role;
grant execute on function public.money_sync_store_nav_history(jsonb,date,date) to service_role;
