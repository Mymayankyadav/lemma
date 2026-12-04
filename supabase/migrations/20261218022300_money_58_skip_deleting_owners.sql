-- Skip owners with a pending account deletion when selecting shared Money work.
-- The owner-write guards still reject direct and in-flight writes.
create or replace function public.money_engine_enqueue_due(p_limit integer default 25) returns integer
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
      and not exists(select 1 from public.account_deletion_requests d where d.user_id=a.user_id)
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

create or replace function public.money_supply_level_enqueue_due(p_limit integer default 25) returns integer
language plpgsql security definer set search_path='' as $$
declare
  owner_id uuid;
  queued integer:=0;
begin
  if pg_catalog.current_setting('role',true) is distinct from 'service_role' then
    raise exception 'Money service authorization required' using errcode='42501';
  end if;
  if p_limit is null or p_limit not between 1 and 50 then
    raise exception 'Invalid Money scheduler limit' using errcode='22023';
  end if;
  for owner_id in
    select distinct s.user_id from public.supply_items s
    where not s.archived and s.reorder_at>0 and coalesce(s.expires_on,lemma_money.owner_day(s.user_id))>=lemma_money.owner_day(s.user_id)
      and not exists(select 1 from public.account_deletion_requests d where d.user_id=s.user_id)
      and exists(select 1 from public.supply_observations o where o.user_id=s.user_id and o.item_id=s.id
        and o.kind='level' and o.observed_on between lemma_money.owner_day(s.user_id)-60 and lemma_money.owner_day(s.user_id))
      and not exists(select 1 from public.money_jobs j where j.user_id=s.user_id
        and j.idempotency_key='insights:'||lemma_money.watermark(s.user_id))
    order by s.user_id limit p_limit
  loop
    perform lemma_money.enqueue_insights(owner_id);
    queued:=queued+1;
  end loop;
  return queued;
end;
$$;

create or replace function public.money_engine_claim(p_job_id uuid,p_lease_id uuid) returns jsonb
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
    select id from public.money_jobs j
    where kind='forecast' and (p_job_id is null or id=p_job_id) and status in ('queued','running')
      and attempts>=max_attempts and coalesce(lease_until,not_before)<=stamp
      and not exists(select 1 from public.account_deletion_requests d where d.user_id=j.user_id)
    order by not_before,id limit 25 for update skip locked
  )
  update public.money_jobs j set status='failed',lease_id=null,lease_until=null,updated_at=stamp
  from exhausted x where j.id=x.id;
  select * into claimed from public.money_jobs j
  where j.kind='forecast' and (p_job_id is null or j.id=p_job_id)
    and j.not_before<=stamp and j.attempts<j.max_attempts
    and not exists(select 1 from public.account_deletion_requests d where d.user_id=j.user_id)
    and (j.status='queued' or j.status='running' and j.lease_until<=stamp)
  order by j.not_before,j.id limit 1 for update skip locked;
  if claimed.id is null then return null; end if;
  if claimed.payload->>'watermark' is distinct from lemma_money.watermark(claimed.user_id) then
    update public.money_jobs set status='done',cursor=null,lease_id=null,lease_until=null,updated_at=stamp where id=claimed.id;
    return pg_catalog.jsonb_build_object('status','superseded','id',claimed.id);
  end if;
  inputs := case when claimed.payload->>'eventModelVersion'='1' then claimed.payload
    else lemma_money.engine_input(claimed.user_id,claimed.payload ->> 'watermark') end;
  update public.money_jobs set status='running',payload=inputs,attempts=attempts+1,
    lease_id=p_lease_id,lease_until=stamp+interval '2 minutes',updated_at=stamp where id=claimed.id;
  return pg_catalog.jsonb_build_object('status','running','id',claimed.id,'payload',inputs,'cursor',claimed.cursor);
end;
$$;

create or replace function public.money_insights_claim(p_lease_id uuid) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare
  job public.money_jobs%rowtype;
  watermark text;
  day date;
  output jsonb;
begin
  if pg_catalog.current_setting('role',true) is distinct from 'service_role' or p_lease_id is null then
    raise exception 'Money service authorization required' using errcode='42501';
  end if;
  select * into job from public.money_jobs j where j.kind='insights' and j.not_before<=pg_catalog.clock_timestamp()
    and (j.status='queued' or j.status='running' and j.lease_until<=pg_catalog.clock_timestamp())
    and not exists(select 1 from public.account_deletion_requests d where d.user_id=j.user_id)
    and j.attempts<j.max_attempts order by j.not_before desc,j.id limit 1 for update skip locked;
  if job.id is null then return null; end if;
  watermark:=lemma_money.watermark(job.user_id);
  if job.idempotency_key<>'insights:'||watermark then
    update public.money_jobs set status='done',lease_id=null,lease_until=null,updated_at=pg_catalog.clock_timestamp()
      where id=job.id;
    return pg_catalog.jsonb_build_object('id',job.id,'status','superseded');
  end if;
  update public.money_jobs set status='running',lease_id=p_lease_id,lease_until=pg_catalog.clock_timestamp()+interval '1 minute',
    attempts=attempts+1,updated_at=pg_catalog.clock_timestamp() where id=job.id;
  day:=lemma_money.owner_day(job.user_id);
  select pg_catalog.jsonb_build_object(
    'id',job.id,'owner',job.user_id,'watermark',watermark,'asOfOn',day,
    'entries',coalesce((select pg_catalog.jsonb_agg(pg_catalog.jsonb_build_object('id',e.id,'on',e.value_on,
      'occurredAt',e.occurred_at,'kind',e.kind,'amountMinor',p.amount_minor,'merchant',coalesce(e.merchant_text,c.name_text),
      'counterpartyId',e.counterparty_id,'accountId',p.account_id,'reference',e.ref_text,'method',e.method,
      'categoryId',f.splits#>>'{0,categoryId}','version',e.version) order by e.value_on,e.id)
      from (select * from public.money_entries where user_id=job.user_id and status='posted'
        and value_on between day-365 and day and kind not in ('opening','reversal')
        order by value_on desc,id limit 300) e
      join lateral (select account_id,amount_minor from public.money_postings where user_id=e.user_id and entry_id=e.id
        and account_id is not null order by amount_minor,id limit 1) p on true
      left join public.money_classifications f on f.user_id=e.user_id and f.entry_id=e.id
      left join public.money_counterparties c on c.user_id=e.user_id and c.id=e.counterparty_id),'[]'),
    'observations',coalesce((select pg_catalog.jsonb_agg(pg_catalog.jsonb_build_object('id',o.id,'source',
      case o.kind when 'statement_row' then 'statement' when 'card_row' then 'statement' when 'sms' then 'sms'
        when 'notification' then 'notification' when 'receipt' then 'receipt' when 'manual' then 'manual' else 'provider' end,
      'direction',case when o.amount_minor<0 then 'debit' else 'credit' end,'amountMinor',abs(o.amount_minor),
      'on',o.value_on,'observedAt',o.observed_at,'accountId',o.account_id,'accountMask',o.account_hint,
      'merchant',o.counterparty_text,'reference',o.ref_text,'rawHash',o.raw_hash,'pending',false,
      'entryId',(select l.entry_id from public.money_links l where l.user_id=o.user_id and l.observation_id=o.id
        and l.role in ('primary','confirms') order by l.created_at,l.id limit 1),
      'adjustableAmount',false) order by o.value_on,o.id)
      from (select * from public.money_observations o where o.user_id=job.user_id and o.value_on between day-90 and day
        and o.amount_minor is not null and (
          o.kind in ('statement_row','card_row') and exists(select 1 from public.money_import_batches b
            where b.user_id=o.user_id and b.id=o.batch_id and b.status='committed')
          or o.kind not in ('statement_row','card_row') and not exists(select 1 from public.money_links l
            where l.user_id=o.user_id and l.observation_id=o.id
              and l.role in ('primary','confirms','amount_adjust','refund_evidence')))
        order by o.value_on desc,o.id limit 250) o),'[]'),
    'categories',coalesce((select pg_catalog.jsonb_agg(pg_catalog.jsonb_build_object('id',c.id,'key',c.key) order by c.key)
      from (select * from public.money_categories where user_id=job.user_id and not archived order by key limit 100) c),'[]'),
    'categoryRules',lemma_money.category_rule_payload(job.user_id,true),
    'reconciliations',coalesce((select pg_catalog.jsonb_agg(pg_catalog.jsonb_build_object('id',r.id,'status',r.status,
      'differenceMinor',r.difference_minor,'unmatchedEntries',r.unmatched_entries,'unmatchedRows',r.unmatched_rows)
      order by r.created_at desc,r.id) from (select * from public.money_reconciliations where user_id=job.user_id
        and status='open' order by created_at desc,id limit 30) r),'[]'),
    'series',coalesce((select pg_catalog.jsonb_agg(pg_catalog.jsonb_build_object('label',s.label,'status',s.status,'kind',s.kind)
      order by s.label,s.id) from (select * from public.money_series where user_id=job.user_id and status in ('active','proposed')
      order by label,id limit 100) s),'[]'))
  into output;
  return output;
end;
$$;

create or replace function public.money_engine_close_origins(p_limit integer default 20) returns integer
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
      and not exists(select 1 from public.account_deletion_requests d where d.user_id=o.user_id)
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

create or replace function public.money_preferences_claim() returns jsonb
language plpgsql stable security definer set search_path='' as $$
declare payload jsonb;
begin
  if pg_catalog.current_setting('role',true) is distinct from 'service_role' then
    raise exception 'Money service required' using errcode='42501';
  end if;
  select pg_catalog.jsonb_build_object('owner',samples.user_id,'kind',samples.kind)||bounded.evidence into payload
  from (
    select e.user_id,e.kind,max(e.created_at) last_choice
    from public.money_preference_examples e join public.money_model_state c on c.user_id=e.user_id and c.model='preference-settings'
      and c.key='owner' and c.params->'enabled'='true'::jsonb
    where not exists(select 1 from public.account_deletion_requests d where d.user_id=e.user_id)
    group by e.user_id,e.kind
  ) samples
  left join public.money_model_state m on m.user_id=samples.user_id and m.model='pref-bt' and m.key=samples.kind
  cross join lateral (select lemma_money.preference_examples(samples.user_id,samples.kind) evidence) bounded
  where m.updated_from is distinct from bounded.evidence->>'fingerprint'
  order by samples.last_choice,samples.user_id,samples.kind limit 1;
  return payload;
end;
$$;

create or replace function public.money_execution_reconcile_due(p_limit integer default 20) returns jsonb
language plpgsql security definer set search_path='' as $$
declare
  x public.money_executions%rowtype;
  m public.money_mandates%rowtype;
  candidates uuid[];
  result jsonb;
  status_next text;
  mismatch_next jsonb;
  visible_change boolean;
  checked integer:=0;
  changed integer:=0;
  observed timestamptz;
  reconciliation timestamptz;
begin
  if pg_catalog.current_setting('role',true) is distinct from 'service_role' then
    raise exception 'Money service required' using errcode='42501';
  end if;
  if p_limit is null or p_limit not between 1 and 50 then raise exception 'Use 1 to 50 handoffs' using errcode='22023'; end if;
  for x in select * from public.money_executions e where
    ((e.status in ('prepared','handed_off','observed')
      and (e.last_checked_at is null or e.last_checked_at<=pg_catalog.now()-interval '5 minutes'))
      or lemma_money.late_handoff_evidence_due(e))
    and not exists(select 1 from public.account_deletion_requests d where d.user_id=e.user_id)
    order by e.last_checked_at nulls first,e.created_at,e.id limit p_limit for update skip locked loop
    if not pg_catalog.pg_try_advisory_xact_lock(pg_catalog.hashtextextended('lemma-money:'||x.user_id,0)) then
      continue;
    end if;
    checked:=checked+1;
    select * into m from public.money_mandates where user_id=x.user_id and id=x.mandate_id for update;
    result:=null;
    status_next:=x.status;
    if x.status='prepared' and m.valid_until<=pg_catalog.now() then
      status_next:='expired';
      update public.money_mandates set status='expired',version=version+1,updated_at=pg_catalog.now()
        where user_id=x.user_id and id=m.id and status='active';
    elsif x.status<>'prepared' then
      if x.channel='upi_intent' then
        -- Capture candidates before matching so an arrival after this check remains eligible.
        candidates:=lemma_money.upi_confirmed_evidence(x);
        perform lemma_money.record_upi_reconciliation_check(x.user_id,x.id,candidates);
        -- An alert cannot restore trust in a payment whose bank evidence is disputed.
        if x.status not in ('reconciled','mismatch') or cardinality(candidates)>0 then
          result:=lemma_money.reconcile_upi_handoff(x,m);
        end if;
        if x.status in ('reconciled','mismatch') and (result is null or result->>'status'='observed') then
          result:=pg_catalog.jsonb_build_object('status','mismatch',
            'mismatch',pg_catalog.jsonb_build_object('field','bankEvidence'));
        end if;
      elsif x.channel='kite_basket' then result:=lemma_money.reconcile_kite_handoff(x,m); end if;
      status_next:=coalesce(result->>'status',status_next);
      if status_next in ('handed_off','observed') and x.handed_off_at<=pg_catalog.now()-interval '3 days' then status_next:='expired'; end if;
    end if;
    observed:=coalesce(x.observed_at,(result->>'observedAt')::timestamptz);
    reconciliation:=case when status_next='reconciled' and result is not null then pg_catalog.now()
      when x.status='reconciled' and status_next<>'reconciled' then null else x.reconciled_at end;
    mismatch_next:=case when status_next='mismatch' then result->'mismatch'
      when status_next='reconciled' then null else x.mismatch end;
    visible_change:=status_next<>x.status or observed is distinct from x.observed_at
      or reconciliation is distinct from x.reconciled_at or mismatch_next is distinct from x.mismatch;
    update public.money_executions set status=status_next,last_checked_at=pg_catalog.now(),observed_at=observed,
      reconciled_at=reconciliation,mismatch=mismatch_next,
      version=case when visible_change then version+1 else version end,
      updated_at=case when visible_change then pg_catalog.now() else updated_at end
      where user_id=x.user_id and id=x.id;
    if x.handed_off_at is not null and status_next in ('handed_off','observed')
      and x.handed_off_at<=pg_catalog.now()-interval '10 minutes' then
      insert into public.money_review_items as review(user_id,kind,ref_id,label,detail,priority,metadata,origin_key)
      values(x.user_id,'execution_followup',x.id,'Check a Money handoff',
        'Check the provider’s history. Money is waiting for independent evidence.',6,
        pg_catalog.jsonb_build_object('executionId',x.id), 'handoff:'||x.id)
      on conflict(user_id,origin_key) do update
        set detail=excluded.detail,version=review.version+1,updated_at=pg_catalog.now()
        where review.kind='execution_followup' and review.status in ('open','snoozed') and review.detail is distinct from excluded.detail;
    elsif status_next not in ('prepared','handed_off','observed') then
      update public.money_review_items set status='done',version=version+1,updated_at=pg_catalog.now()
        where user_id=x.user_id and origin_key='handoff:'||x.id and status in ('open','snoozed');
    end if;
    if status_next<>x.status then changed:=changed+1; end if;
  end loop;
  return pg_catalog.jsonb_build_object('checked',checked,'changed',changed);
end;
$$;

create or replace function public.money_worker_kick(p_action text) returns boolean
language plpgsql security definer set search_path='' as $$
declare
  secret text;
  endpoint text:='https://yemqnhnztlbyxmjxidis.supabase.co/functions/v1/mcp/money-worker';
begin
  if pg_catalog.current_setting('role',true) is distinct from 'service_role' then
    raise exception 'Money service required' using errcode='42501';
  end if;
  if p_action is null or p_action not in ('forecast','insights','preferences','enqueue','close','amfi','handoffs') then
    raise exception 'Unknown Money worker action' using errcode='22023';
  end if;
  if pg_catalog.to_regprocedure('net.http_post(text,jsonb,jsonb,jsonb,integer)') is null
     or pg_catalog.to_regclass('vault.decrypted_secrets') is null then return false; end if;
  if p_action in ('forecast','insights') and not exists(
    select 1 from public.money_jobs j where j.kind=p_action and j.not_before<=pg_catalog.now()
      and (j.status='queued' or j.status='running' and j.lease_until<=pg_catalog.now())
      and j.attempts<j.max_attempts
      and not exists(select 1 from public.account_deletion_requests d where d.user_id=j.user_id)
  ) then return false; end if;
  if p_action='handoffs' and not exists(
    select 1 from public.money_executions e where (e.status in ('prepared','handed_off','observed')
      or lemma_money.late_handoff_evidence_due(e))
      and not exists(select 1 from public.account_deletion_requests d where d.user_id=e.user_id)
  ) then return false; end if;
  execute 'select decrypted_secret from vault.decrypted_secrets where name=$1 order by created_at desc limit 1'
    into secret using 'money_engine_worker_secret';
  if secret is null or char_length(secret)<32 then return false; end if;
  if p_action='amfi' then
    endpoint:='https://yemqnhnztlbyxmjxidis.supabase.co/functions/v1/mcp/money-sync/prices/amfi';
  end if;
  perform net.http_post(url:=endpoint||case p_action when 'forecast' then '' when 'amfi' then '' when 'enqueue' then '?enqueue=daily'
      else '?action='||p_action end,headers:=pg_catalog.jsonb_build_object('Content-Type','application/json','x-money-worker',secret),
    body:='{}'::jsonb,timeout_milliseconds:=15000);
  return true;
end;
$$;
