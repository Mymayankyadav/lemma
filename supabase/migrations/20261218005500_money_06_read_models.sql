create function lemma_money.settings(p_owner uuid) returns jsonb
language sql stable set search_path = '' as $$
  select pg_catalog.jsonb_build_object('version',1,'currency','INR','timeZone','Asia/Kolkata','reserveMinor',0,
    'certainty',95,'horizonDays',7,'countExpectedIncome',true,'blurAmounts',true,'hideOnToday',false,
    'retentionYears',8,'engine','simple','intakeEnabled',false,'remindersEnabled',false,'reviewDay',null,'upiHandoffCapMinor',1000000,'upiDailyCapMinor',2500000) || coalesce((
    select pg_catalog.jsonb_build_object('version',s.version,'currency',s.currency,'timeZone',s.time_zone,
      'reserveMinor',s.reserve_minor,'certainty',s.certainty,'horizonDays',s.horizon_days,
      'countExpectedIncome',s.count_expected_income,'blurAmounts',s.blur_amounts,
      'hideOnToday',s.hide_on_today,'retentionYears',s.retention_years,'engine',s.engine,'intakeEnabled',s.intake_enabled,'remindersEnabled',s.reminders_enabled,'reviewDay',s.review_day,
      'upiHandoffCapMinor',s.upi_handoff_cap_minor,'upiDailyCapMinor',s.upi_daily_cap_minor)
    from public.money_settings s where s.user_id=p_owner
  ),'{}'::jsonb);
$$;
revoke all on function lemma_money.settings(uuid) from public, anon, authenticated, service_role;

create function lemma_money.owner_day(p_owner uuid) returns date
language sql stable set search_path = '' as $$
  select (pg_catalog.now() at time zone coalesce(
    (select time_zone from public.money_settings where user_id=p_owner),'Asia/Kolkata'))::date;
$$;
revoke all on function lemma_money.owner_day(uuid) from public, anon, authenticated, service_role;

create function lemma_money.fact(p_value numeric,p_grade text,p_as_of timestamptz,p_basis text[])
returns jsonb language sql immutable set search_path = '' as $$
  select pg_catalog.jsonb_build_object('value',case when abs(p_value)<=9007199254740991 then p_value end,
    'unit','INR_minor','grade',case when p_value is null or abs(p_value)>9007199254740991 then 'missing' else p_grade end,
    'asOf',p_as_of,'basis',p_basis);
$$;
revoke all on function lemma_money.fact(numeric,text,timestamptz,text[]) from public, anon, authenticated, service_role;

create function lemma_money.account_balance(p_owner uuid,p_account public.money_accounts,p_on date) returns jsonb
language plpgsql stable set search_path = '' as $$
declare
  observation public.money_balance_observations%rowtype;
  last_grade text;
  last_time timestamptz;
  booked numeric;
  available numeric;
  later numeric;
  pending_debits numeric;
  zone text := lemma_money.settings(p_owner) ->> 'timeZone';
  freshness integer;
begin
  select * into observation from public.money_balance_observations
    where user_id=p_owner and account_id=p_account.id and as_of<=pg_catalog.now()
    order by as_of desc,case grade when 'confirmed' then 0 when 'alert' then 1 else 2 end,id desc limit 1;
  select coalesce(sum(p.amount_minor),0),max(e.updated_at),
    case when bool_or(e.grade='reported') then 'reported' when bool_or(e.grade='alert') then 'alert'
      when count(*)>0 and bool_and(e.grade='confirmed') then 'derived' when count(*)>0 then 'estimated' else 'missing' end
  into booked,last_time,last_grade
  from public.money_postings p join public.money_entries e on e.user_id=p.user_id and e.id=p.entry_id
  where p.user_id=p_owner and p.account_id=p_account.id and e.value_on<=p_on and e.posted_at is not null;
  if observation.id is not null then
    select coalesce(sum(p.amount_minor),0) into later from public.money_postings p
    join public.money_entries e on e.user_id=p.user_id and e.id=p.entry_id
    where p.user_id=p_owner and p.account_id=p_account.id and e.value_on<=p_on and e.posted_at is not null
      and (e.value_on>(observation.as_of at time zone zone)::date
        or e.value_on=(observation.as_of at time zone zone)::date and coalesce(e.occurred_at,
          case when e.created_via in ('app','mcp_money') and e.kind<>'opening' then e.created_at end)>observation.as_of);
    available := coalesce(observation.available_minor,observation.ledger_minor)+later;
    booked := coalesce(observation.ledger_minor+later,booked);
    last_grade := case when later<>0 then
      case when observation.grade='confirmed' and last_grade='derived' then 'derived' else 'estimated' end
      else observation.grade end;
    freshness := case when p_account.kind in ('epf','ppf') then 400 when p_account.liquidity='market' then 7
      when p_account.coverage in ('sms_complete','sms_partial','api') then 3 else 35 end;
    if last_grade in ('confirmed','derived') and observation.as_of<pg_catalog.now()-pg_catalog.make_interval(days=>freshness) then
      last_grade:='stale';
    end if;
    last_time:=observation.as_of;
  elsif last_grade<>'missing' then
    available:=booked;
  end if;
  if observation.available_minor is null then
    select coalesce(sum(least(p.amount_minor,0)),0) into pending_debits
    from public.money_postings p join public.money_entries e on e.user_id=p.user_id and e.id=p.entry_id
    where p.user_id=p_owner and p.account_id=p_account.id and e.value_on<=p_on and e.status='pending';
    available:=available+pending_debits;
  end if;
  return pg_catalog.jsonb_build_object(
    'balanceMinor',case when abs(booked)<=9007199254740991 then booked end,
    'availableMinor',case when abs(available)<=9007199254740991 then available end,
    'asOf',coalesce(last_time,p_account.created_at),'grade',last_grade);
end;
$$;
revoke all on function lemma_money.account_balance(uuid,public.money_accounts,date) from public, anon, authenticated, service_role;

create function lemma_money.accounts(p_owner uuid) returns jsonb
language sql stable set search_path = '' as $$
  select coalesce(pg_catalog.jsonb_agg(row.data order by row.sort,row.label,row.id),'[]'::jsonb)
  from (
    select a.id,a.label_text as label,case a.status when 'active' then 0 else 1 end as sort,
      pg_catalog.jsonb_build_object('id',a.id,'version',a.version,'label',a.label_text,
        'kind',case when a.kind in ('credit_card','cash','upi_lite','wallet') then a.kind
          when a.kind in ('bnpl','loan','payable') then 'loan' when a.liquidity in ('market','locked') then 'investment'
          else 'bank' end,
        'currency',a.currency,'mask',a.mask,'includeInAvailable',a.liquidity='liquid' and a.include_in_available,
        'liquidity',case when a.liquidity='liquid' then 'instant' when a.liquidity='near_liquid' then 'delayed' else 'locked' end,
        'coverage',a.coverage,'archived',a.status='archived','statementDay',a.statement_day,'dueDay',a.due_day)
      || lemma_money.account_balance(p_owner,a,lemma_money.owner_day(p_owner)) as data
    from public.money_accounts a where a.user_id=p_owner order by sort,label,a.id limit 50
  ) row;
$$;
revoke all on function lemma_money.accounts(uuid) from public, anon, authenticated, service_role;

create function lemma_money.available_now(p_owner uuid) returns jsonb
language plpgsql stable set search_path = '' as $$
declare
  value_minor numeric;
  hold_amount numeric;
  grade text;
  basis text[];
  as_of timestamptz;
begin
  with balances as (
    select a.id,a.liquidity,a.kind,lemma_money.account_balance(p_owner,a,lemma_money.owner_day(p_owner)) b
    from public.money_accounts a where a.user_id=p_owner and a.status='active'
      and (a.liquidity='liquid' and a.include_in_available or a.kind in ('credit_card','bnpl'))
  )
  select case when bool_or(b->>'availableMinor' is null) then null else
      sum(case when liquidity='liquid' then (b->>'availableMinor')::numeric
        else least((b->>'availableMinor')::numeric,0) end) end,
    case when bool_or(b->>'grade'='missing') or count(*)=0 then 'missing'
      when bool_or(b->>'grade'='stale') then 'stale'
      when bool_or(b->>'grade'='reported') then 'reported'
      when bool_or(b->>'grade'='alert') then 'alert'
      when bool_or(b->>'grade'='estimated') then 'estimated' else 'derived' end,
    array_agg('account:'||id order by id),min((b->>'asOf')::timestamptz)
  into value_minor,grade,basis,as_of from balances;
  select coalesce(sum(amount_minor),0) into hold_amount from public.money_reservations
    where user_id=p_owner and status='active';
  return lemma_money.fact(value_minor-hold_amount,grade,coalesce(as_of,pg_catalog.now()),
    coalesce(basis,array[]::text[])||case when hold_amount>0 then array['active-reservations'] else array[]::text[] end);
end;
$$;
revoke all on function lemma_money.available_now(uuid) from public, anon, authenticated, service_role;

create function lemma_money.forecast_events(p_owner uuid,p_from date,p_through date)
returns table(id text,due_on date,kind text,amount_minor bigint,confirmed boolean,horizon_anchor boolean,
  upper_amount_minor bigint,offsets jsonb,offset_unit text,skip_probability jsonb,amount_model jsonb)
language sql stable set search_path = '' as $$
  with active_series as (
    select s.*,greatest(0,case s.cadence
      when 'weekly' then (p_from-s.next_on)/7
      when 'monthly' then (extract(year from p_from)::integer-extract(year from s.next_on)::integer)*12
        +extract(month from p_from)::integer-extract(month from s.next_on)::integer
      else extract(year from p_from)::integer-extract(year from s.next_on)::integer end) as first_cycle
    from public.money_series s where s.user_id=p_owner and s.status='active' and s.next_on<=p_through
  ), nominal_dates as (
    select s.id,s.cadence,s.kind,s.amount_minor,s.timing_model,occurrence.n,
      case s.cadence when 'weekly' then s.next_on+7*occurrence.n
        when 'monthly' then (s.next_on+pg_catalog.make_interval(months=>occurrence.n))::date
        else (s.next_on+pg_catalog.make_interval(years=>occurrence.n))::date end as nominal
    from active_series s cross join lateral pg_catalog.generate_series(s.first_cycle,s.first_cycle+9) occurrence(n)
  ), inferred_dates as (
    select s.id,s.kind,s.amount_minor,
      case when s.n=0 or s.cadence<>'monthly' then s.nominal
        when s.timing_model #>> '{anchor,kind}'='last_working_day' then
          m.last_on-greatest(0,extract(isodow from m.last_on)::integer-5)
        when s.timing_model #>> '{anchor,kind}'='day_of_month'
          and s.timing_model #>> '{anchor,day}' ~ '^([1-9]|[12][0-9]|3[01])$' then
          m.first_on+least(extract(day from m.last_on)::integer,(s.timing_model #>> '{anchor,day}')::integer)-1
        else s.nominal end as due_on
    from nominal_dates s cross join lateral (
      select pg_catalog.date_trunc('month',s.nominal::timestamp)::date as first_on,
        (pg_catalog.date_trunc('month',s.nominal::timestamp)+interval '1 month - 1 day')::date as last_on
    ) m
  ), planned as (
    select o.id::text as id,o.due_on,o.kind,o.amount_minor,o.grade in ('confirmed','derived') as confirmed,o.series_id
    from public.money_obligations o where o.user_id=p_owner and o.status='scheduled' and o.due_on<=p_through
      and (o.kind='income' and o.due_on>=p_from or o.kind in ('bill','sip'))
    union all
    select 'series:'||s.id::text||':'||s.due_on::text,s.due_on,
      case when s.kind='income' then 'income' else 'bill' end,s.amount_minor,false,s.id
    from inferred_dates s where s.due_on between p_from and p_through
      and not exists(select 1 from public.money_obligations o
        where o.user_id=p_owner and o.series_id=s.id and o.due_on=s.due_on)
  )
  select p.id,p.due_on,p.kind,p.amount_minor,p.confirmed,p.kind='income' and p.series_id is not null,
    case when not p.confirmed and (s.amount_model->>'centerMinor' is null or s.amount_model->'centerMinor'=pg_catalog.to_jsonb(p.amount_minor))
      and s.amount_model->>'p90Minor' ~ '^[0-9]{1,16}$' then
      case when (s.amount_model->>'p90Minor')::bigint<=9007199254740991 then greatest(p.amount_minor,(s.amount_model->>'p90Minor')::bigint) end
    end,
    case when not p.confirmed and pg_catalog.jsonb_typeof(s.timing_model->'offsets')='array' then s.timing_model->'offsets' end,
    case when not p.confirmed and s.timing_model->>'offsetUnit'='business_days' then 'business_days' end,
    case when not p.confirmed and pg_catalog.jsonb_typeof(s.timing_model->'skipProbability')='number' then s.timing_model->'skipProbability' end,
    case when not p.confirmed and s.amount_model->>'kind'='variable'
      and s.amount_model->'centerMinor'=pg_catalog.to_jsonb(p.amount_minor)
      and pg_catalog.jsonb_typeof(s.amount_model->'model')='object' then s.amount_model->'model' end
  from planned p left join public.money_series s on s.id=p.series_id and s.user_id=p_owner and s.status='active';
$$;
revoke all on function lemma_money.forecast_events(uuid,date,date) from public,anon,authenticated,service_role;

create function lemma_money.watermark(p_owner uuid) returns text
language sql stable set search_path = '' as $$
  select 'wm:' || pg_catalog.encode(pg_catalog.sha256(pg_catalog.convert_to(
    coalesce((select max(no) from public.money_action_history
      where user_id=p_owner and resource not in ('money_grants','money_proposals','money_decisions','money_review_items','money_executions','invest_plans')),0)::text
    ||':'|| coalesce((select max(updated_at)::text from public.money_entries where user_id=p_owner),'')
    ||':'|| (select count(*)||':'||coalesce(max(observed_at)::text,'') from public.money_observations where user_id=p_owner)
    ||':'|| coalesce((select max(updated_at)::text from public.invest_holdings where user_id=p_owner),'')
    || coalesce((select ':'||count(*)||':'||sum(version) from public.money_series where user_id=p_owner group by user_id),'')
    ||':'|| lemma_money.owner_day(p_owner)::text,'UTF8')),'hex');
$$;
revoke all on function lemma_money.watermark(uuid) from public, anon, authenticated, service_role;

create function lemma_money.envelopes(p_owner uuid,p_on date) returns jsonb
language sql stable set search_path = '' as $$
  select coalesce(pg_catalog.jsonb_agg(pg_catalog.jsonb_build_object(
    'id',e.id,'version',e.version,'label',e.label,'period',e.period,'categoryId',e.category_id,
    'budgetMinor',e.budget_minor,'spentMinor',coalesce(t.spent,0),'hard',e.hard) order by e.label,e.id),'[]'::jsonb)
  from (select * from public.money_envelopes where user_id=p_owner order by label,id limit 50) e
  left join lateral (
    select sum((s.value ->> 'amountBaseMinor')::numeric) spent
    from public.money_classifications c
    join public.money_entries j on j.user_id=c.user_id and j.id=c.entry_id
    cross join lateral pg_catalog.jsonb_array_elements(c.splits) s(value)
    join public.money_categories k on k.user_id=c.user_id and k.id::text=s.value ->> 'categoryId'
    where c.user_id=p_owner and j.posted_at is not null and k.kind='expense'
      and (e.category_id is null or k.id=e.category_id)
      and ((e.period in ('week','month','year') and j.value_on between pg_catalog.date_trunc(e.period,p_on::timestamp)::date and p_on)
        or (e.period ~ '^[0-9]{4}-[0-9]{2}$' and pg_catalog.to_char(j.value_on,'YYYY-MM')=e.period and j.value_on<=p_on))
  ) t on true;
$$;
revoke all on function lemma_money.envelopes(uuid,date) from public, anon, authenticated, service_role;

create function lemma_money.forecast(p_owner uuid) returns jsonb
language sql stable set search_path = '' as $$
  select pg_catalog.jsonb_build_object('asOf',f.as_of,'watermark',f.watermark,'engine',f.engine,
    'seed',f.seed,'horizonOn',f.horizon_on,'points',f.points,'safeToSpend',f.safe_to_spend,
    'calibration',f.calibration,'assumptions',f.assumptions,
    'grade',case when f.watermark=lemma_money.watermark(p_owner) then f.grade else 'stale' end)
  from public.money_forecast_runs f
  where f.user_id=p_owner and f.status='ok' and f.engine='simple'
  order by f.as_of desc,f.id desc limit 1;
$$;
revoke all on function lemma_money.forecast(uuid) from public, anon, authenticated, service_role;

create function lemma_money.essential_history(owner_id uuid) returns jsonb
language plpgsql stable set search_path='' as $$
declare
  day date:=lemma_money.owner_day(owner_id);
  cutoff date:=pg_catalog.date_trunc('month',day::timestamp)::date;
  output jsonb;
begin
  with history as (
    select pg_catalog.date_trunc('month',e.value_on::timestamp)::date as month,
      greatest(0,sum((s.value->>'amountBaseMinor')::numeric)) amount,
      count(distinct e.id) entry_count,bool_and(e.grade='confirmed') fully_confirmed
    from public.money_entries e join public.money_classifications c on c.user_id=e.user_id and c.entry_id=e.id
    cross join lateral pg_catalog.jsonb_array_elements(c.splits) s(value)
    join public.money_categories k on k.user_id=e.user_id and k.id::text=s.value->>'categoryId'
    where e.user_id=owner_id and e.posted_at is not null and k.need='essential' and k.kind='expense'
      and e.value_on>=(cutoff-interval '12 months')::date and e.value_on<cutoff
    group by pg_catalog.date_trunc('month',e.value_on::timestamp)::date
  )
  select pg_catalog.jsonb_build_object('asOfOn',day,'months',coalesce(pg_catalog.jsonb_agg(pg_catalog.jsonb_build_object(
    'month',pg_catalog.to_char(month,'YYYY-MM'),'amountMinor',amount,'entryCount',entry_count) order by month),'[]'::jsonb),
    'medianMinor',case when count(*)>=3 and max(amount)<=9007199254740991
      then lemma_money.round_even((
        (pg_catalog.percentile_disc(0.5) within group(order by amount))
        +(pg_catalog.percentile_disc(0.5) within group(order by amount desc)))/2) end,
    'grade',case when count(*)<3 or max(amount)>9007199254740991 then 'missing'
      when bool_and(fully_confirmed) then 'derived' else 'reported' end)
  into output from history;
  return output;
end;
$$;
revoke all on function lemma_money.essential_history(uuid) from public, anon, authenticated, service_role;

create function lemma_money.safe_to_spend(p_owner uuid) returns jsonb
language plpgsql stable set search_path = '' as $$
declare
  f jsonb := lemma_money.forecast(p_owner);
  settings jsonb := lemma_money.settings(p_owner);
  cash jsonb := lemma_money.available_now(p_owner);
  value_minor numeric;
  essentials_monthly numeric := (lemma_money.essential_history(p_owner)->>'medianMinor')::numeric;
  reserve numeric := (settings ->> 'reserveMinor')::numeric;
  today date := lemma_money.owner_day(p_owner);
  horizon date := today+(settings ->> 'horizonDays')::integer;
begin
  if cash->>'value' is null or cash->>'grade'='stale' or essentials_monthly is null then return null; end if;
  if f is not null and f ->> 'grade' not in ('stale','missing') then
    select (row.value ->> 'amountMinor')::numeric into value_minor
    from pg_catalog.jsonb_array_elements(f -> 'safeToSpend') row(value)
    where row.value ->> 'certainty'=settings ->> 'certainty' limit 1;
    if value_minor is not null then return lemma_money.fact(value_minor,f ->> 'grade',
      (f ->> 'asOf')::timestamptz,array['forecast:' || (f ->> 'watermark')]); end if;
  end if;
  -- Deterministic reserve floor. Card dues and earmarks are already removed
  -- from available. Allow 120% of sampled monthly essentials over the horizon
  -- and count scheduled bills/SIPs independently when their overlap is unknown.
  select greatest(0,(cash ->> 'value')::numeric-reserve-coalesce(sum(coalesce(upper_amount_minor,amount_minor)),0)
    -ceil(essentials_monthly*1.2*(horizon-today)/30))
    into value_minor from lemma_money.forecast_events(p_owner,today,horizon)
    where kind in ('bill','sip');
  return lemma_money.fact(value_minor,'estimated',pg_catalog.now(),array['available-now','scheduled-outflows','reserve','classified-completed-months'])
    || pg_catalog.jsonb_build_object('note','Simple baseline with 120% of observed median monthly essentials through '||horizon::text);
end;
$$;
revoke all on function lemma_money.safe_to_spend(uuid) from public, anon, authenticated, service_role;

create function lemma_money.entry_json(p_owner uuid,p_entry public.money_entries) returns jsonb
language sql stable set search_path = '' as $$
  select pg_catalog.jsonb_build_object('id',p_entry.id,'entryNo',p_entry.entry_no,'version',p_entry.version,
    'accountId',p.account_id,'valueOn',p_entry.value_on,'amountMinor',p.amount_minor,'currency',coalesce(p.currency,'INR'),
    'kind',case p_entry.kind when 'purchase' then 'expense' when 'fee' then 'expense' when 'refund' then 'income'
      when 'interest' then 'income' when 'dividend' then 'income' when 'invest_buy' then 'transfer' when 'invest_sell' then 'transfer'
      when 'adjustment' then case when p.amount_minor<0 then 'expense' else 'income' end else p_entry.kind end,
    'status',case p_entry.status when 'pending' then 'draft' else p_entry.status end,
    'categoryId',c.splits #>> '{0,categoryId}','merchantText',coalesce(p_entry.merchant_text,cp.name_text,''),
    'noteText',coalesce(c.splits #>> '{0,noteText}',p_entry.description_text,''),
    'grade',p_entry.grade,'createdAt',p_entry.created_at,'reversesEntryId',p_entry.reverses_entry_id,
    'classificationId',c.id,'classificationVersion',c.version,
    'importBatchId',(select l.batch_id from public.money_links l where l.user_id=p_owner and l.entry_id=p_entry.id and l.batch_id is not null
      order by l.created_at desc,l.id limit 1),
    'postings',coalesce((select pg_catalog.jsonb_agg(pg_catalog.jsonb_build_object('id',t.id,'entryId',t.entry_id,
      'accountId',t.account_id,'bucket',null,'amountMinor',t.amount_minor,'currency',t.currency) order by t.id)
      from public.money_postings t where t.user_id=p_owner and t.entry_id=p_entry.id),'[]'::jsonb),
    'splits',coalesce((select pg_catalog.jsonb_agg(pg_catalog.jsonb_build_object('categoryId',s.value->'categoryId',
      'amountMinor',s.value->'amountBaseMinor') order by s.n)
      from pg_catalog.jsonb_array_elements(c.splits) with ordinality s(value,n)),'[]'::jsonb))
  from (select 1) singleton
  left join lateral (select account_id,amount_minor,currency from public.money_postings
    where user_id=p_owner and entry_id=p_entry.id and account_id is not null order by amount_minor,id limit 1) p on true
  left join public.money_classifications c on c.user_id=p_owner and c.entry_id=p_entry.id
  left join public.money_counterparties cp on cp.user_id=p_owner and cp.id=p_entry.counterparty_id;
$$;
revoke all on function lemma_money.entry_json(uuid,public.money_entries) from public, anon, authenticated, service_role;

create function public.money_entry_read(p_id uuid) returns jsonb
language plpgsql stable security definer set search_path = '' as $$
declare owner_id uuid := lemma_money.owner();
begin
  return (select lemma_money.entry_json(owner_id,e) from public.money_entries e where e.user_id=owner_id and e.id=p_id);
end;
$$;
revoke all on function public.money_entry_read(uuid) from public, anon, authenticated, service_role;
grant execute on function public.money_entry_read(uuid) to authenticated;

create function public.money_accounts_read() returns jsonb
language plpgsql stable security definer set search_path = '' as $$
begin
  return lemma_money.accounts(lemma_money.owner());
end;
$$;
revoke all on function public.money_accounts_read() from public, anon, authenticated, service_role;
grant execute on function public.money_accounts_read() to authenticated;

create function public.money_available_now() returns jsonb
language plpgsql stable security definer set search_path = '' as $$
begin
  return lemma_money.available_now(lemma_money.owner());
end;
$$;
revoke all on function public.money_available_now() from public, anon, authenticated, service_role;
grant execute on function public.money_available_now() to authenticated;

create function lemma_money.entries_page(p_owner uuid,p_filters jsonb,p_cursor text,p_limit integer) returns jsonb
language plpgsql stable set search_path = '' as $$
declare
  today date := lemma_money.owner_day(p_owner);
  date_from date := lemma_money.civil_date(p_filters,'fromOn',pg_catalog.date_trunc('month',today::timestamp)::date);
  date_to date := lemma_money.civil_date(p_filters,'toOn',today);
  account_id_filter uuid := (p_filters ->> 'accountId')::uuid;
  category_id_filter uuid := (p_filters ->> 'categoryId')::uuid;
  text_filter text := lower(lemma_money.text_value(p_filters,'text',120));
  kind_filter text := p_filters ->> 'kind';
  grade_filter text := p_filters ->> 'grade';
  merchant_filter text := lower(lemma_money.text_value(p_filters,'merchantName',60));
  merchant_text_filter text := lower(lemma_money.text_value(p_filters,'merchantText',120));
  categories_filter text[] := case when p_filters ? 'categoryKeys' then
    lemma_money.string_array(p_filters,'categoryKeys',20) end;
  min_filter bigint:=lemma_money.minor(p_filters,'minMinor',false);
  max_filter bigint:=lemma_money.minor(p_filters,'maxMinor',false);
  posted_only boolean:=coalesce((p_filters->>'postedOnly')::boolean,false);
  token text;
  cursor_value jsonb;
  cursor_day date;
  cursor_id uuid;
  output jsonb;
begin
  perform lemma_money.only_keys(p_filters,array['fromOn','toOn','accountId','categoryId','categoryKeys','text','kind','grade','merchantName',
    'merchantText','minMinor','maxMinor','postedOnly','cursor','limit'],'filters');
  if p_limit is null or p_limit not between 1 and 50 or date_to<date_from or date_to-date_from>399
    or min_filter<0 or max_filter<0 or min_filter>max_filter
    or (grade_filter is not null and grade_filter not in ('confirmed','derived','alert','reported','estimated','stale','missing'))
    or (kind_filter is not null and kind_filter not in ('expense','income','transfer','opening','reversal')) then
    raise exception 'Money entry query requires up to 400 days and 1 to 50 rows' using errcode='22023';
  end if;
  token:=pg_catalog.encode(pg_catalog.sha256(pg_catalog.convert_to(pg_catalog.jsonb_build_array(
    p_owner,date_from,date_to,account_id_filter,category_id_filter,categories_filter,text_filter,kind_filter,grade_filter,
    merchant_filter,merchant_text_filter,min_filter,max_filter,posted_only)::text,'UTF8')),'hex');
  if p_cursor is not null then
    if p_cursor !~ '^m1:[A-Za-z0-9+/=]{20,400}$' then raise exception 'Invalid Money cursor' using errcode='22023'; end if;
    cursor_value:=pg_catalog.convert_from(pg_catalog.decode(substr(p_cursor,4),'base64'),'UTF8')::jsonb;
    if cursor_value ->> 'filter' is distinct from token then
      raise exception 'Money cursor filters changed' using errcode='22023';
    end if;
    cursor_day:=(cursor_value ->> 'day')::date;
    cursor_id:=(cursor_value ->> 'id')::uuid;
    if cursor_day is null or cursor_id is null then raise exception 'Invalid Money cursor' using errcode='22023'; end if;
  end if;
  with filtered as materialized (
    select e.*,p.amount_minor as display_amount
    from public.money_entries e
    left join lateral (select x.amount_minor from public.money_postings x where x.user_id=p_owner and x.entry_id=e.id
      and x.account_id is not null and (account_id_filter is null or x.account_id=account_id_filter)
      order by x.amount_minor,x.id limit 1) p on true
    where e.user_id=p_owner and e.value_on between date_from and date_to
      and (grade_filter is null or e.grade=grade_filter)
      and (not posted_only or e.posted_at is not null)
      and (account_id_filter is null or p.amount_minor is not null)
      and (min_filter is null or abs(p.amount_minor)>=min_filter)
      and (max_filter is null or abs(p.amount_minor)<=max_filter)
      and (merchant_filter is null or lower(lemma_money.chat_name(e.merchant_text))=merchant_filter)
      and (merchant_text_filter is null or strpos(lower(lemma_money.chat_name(e.merchant_text)),merchant_text_filter)>0)
      and (kind_filter is null or e.kind=kind_filter or kind_filter='expense' and e.kind in ('purchase','fee')
        or kind_filter='income' and e.kind in ('interest','dividend','refund')
        or kind_filter='transfer' and e.kind in ('invest_buy','invest_sell'))
      and (category_id_filter is null or exists(select 1 from public.money_classifications c
        where c.user_id=p_owner and c.entry_id=e.id and c.splits @> pg_catalog.jsonb_build_array(
          pg_catalog.jsonb_build_object('categoryId',category_id_filter))))
      and (categories_filter is null or exists(select 1 from public.money_classifications c
        cross join lateral pg_catalog.jsonb_array_elements(c.splits) s(value)
        join public.money_categories k on k.user_id=c.user_id and k.id::text=s.value->>'categoryId'
        where c.user_id=p_owner and c.entry_id=e.id and k.key=any(categories_filter)))
      and (text_filter is null or strpos(lower(coalesce(e.description_text,'')||' '||coalesce(e.merchant_text,'')),text_filter)>0)
  ), slice as materialized (
    select f.* from filtered f where cursor_day is null or (f.value_on,f.id)<(cursor_day,cursor_id)
    order by f.value_on desc,f.id desc limit p_limit+1
  ), page as (
    select * from slice order by value_on desc,id desc limit p_limit
  ), totals as (
    select count(*) as total,
      coalesce(sum(-least(display_amount,0)) filter(where kind not in ('transfer','opening','invest_buy','invest_sell')),0) debit,
      coalesce(sum(greatest(display_amount,0)) filter(where kind not in ('transfer','opening','invest_buy','invest_sell')),0) credit
    from filtered
  )
  select pg_catalog.jsonb_build_object('items',coalesce((select pg_catalog.jsonb_agg(
    lemma_money.entry_json(p_owner,e) order by p.value_on desc,p.id desc)
    from page p join public.money_entries e on e.user_id=p_owner and e.id=p.id),'[]'::jsonb),
    'total',t.total,'totals',pg_catalog.jsonb_build_object('debitMinor',t.debit,'creditMinor',t.credit),
    'nextCursor',case when (select count(*) from slice)>p_limit then
      (select 'm1:'||replace(pg_catalog.encode(pg_catalog.convert_to(pg_catalog.jsonb_build_object(
        'filter',token,'day',p.value_on,'id',p.id)::text,'UTF8'),'base64'),E'\n','')
        from page p order by p.value_on,p.id limit 1) end)
  into output from totals t;
  return output;
end;
$$;
revoke all on function lemma_money.entries_page(uuid,jsonb,text,integer) from public, anon, authenticated, service_role;

create function public.money_entries_page(p_filters jsonb default '{}',p_cursor text default null,p_limit integer default 20) returns jsonb
language plpgsql stable security definer set search_path = '' as $$
begin
  return lemma_money.entries_page(lemma_money.owner(),p_filters,p_cursor,p_limit);
end;
$$;
revoke all on function public.money_entries_page(jsonb,text,integer) from public, anon, authenticated, service_role;
grant execute on function public.money_entries_page(jsonb,text,integer) to authenticated;
