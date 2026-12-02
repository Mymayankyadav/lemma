create index money_broker_fills_basket_time on public.money_broker_fills(user_id,basket_tag,occurred_at);

-- The scheduler and worker must agree on expired handoffs that have new evidence.
create function lemma_money.late_handoff_evidence_due(e public.money_executions) returns boolean
language sql stable set search_path='' as $$
  select case
    when e.status is distinct from 'expired' or e.handed_off_at is null or e.handed_off_at<pg_catalog.now()-interval '45 days' then false
    when e.channel='upi_intent' then
      (e.last_checked_at is null or e.last_checked_at<=pg_catalog.now()-interval '1 day')
      and cardinality(lemma_money.upi_confirmed_evidence(e))>0
    -- A late sync can report a fill that occurred during the original handoff window.
    -- Already linked partial fills should not make the same expired basket due again.
    when e.channel='kite_basket' then exists(
      select 1 from public.money_broker_fills f where f.user_id=e.user_id and f.basket_tag=e.reference
        and f.occurred_at between e.handed_off_at and e.handed_off_at+interval '3 days'
        and not exists(select 1 from public.money_execution_matches y
          where y.user_id=e.user_id and y.broker_fill_id=f.id and y.execution_id=e.id))
    else false
  end;
$$;
revoke all on function lemma_money.late_handoff_evidence_due(public.money_executions) from public, anon, authenticated, service_role;

create or replace function public.money_execution_reconcile_due(p_limit integer default 20) returns jsonb
language plpgsql security definer set search_path='' as $$
declare
  x public.money_executions%rowtype;
  m public.money_mandates%rowtype;
  result jsonb;
  status_next text;
  checked integer:=0;
  changed integer:=0;
  observed timestamptz;
begin
  if pg_catalog.current_setting('role',true) is distinct from 'service_role' then
    raise exception 'Money service required' using errcode='42501';
  end if;
  if p_limit is null or p_limit not between 1 and 50 then raise exception 'Use 1 to 50 handoffs' using errcode='22023'; end if;
  for x in select * from public.money_executions e where
    (e.status in ('prepared','handed_off','observed')
      and (e.last_checked_at is null or e.last_checked_at<=pg_catalog.now()-interval '5 minutes'))
    or lemma_money.late_handoff_evidence_due(e)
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
      if x.channel='upi_intent' then result:=lemma_money.reconcile_upi_handoff(x,m);
      elsif x.channel='kite_basket' then result:=lemma_money.reconcile_kite_handoff(x,m); end if;
      status_next:=coalesce(result->>'status',status_next);
      if status_next in ('handed_off','observed') and x.handed_off_at<=pg_catalog.now()-interval '3 days' then status_next:='expired'; end if;
    end if;
    observed:=coalesce(x.observed_at,(result->>'observedAt')::timestamptz);
    update public.money_executions set status=status_next,last_checked_at=pg_catalog.now(),observed_at=observed,
      reconciled_at=case when status_next='reconciled' then pg_catalog.now() else reconciled_at end,
      mismatch=case when status_next='mismatch' then result->'mismatch' else mismatch end,
      version=case when status_next<>x.status or observed is distinct from x.observed_at then version+1 else version end,
      updated_at=case when status_next<>x.status or observed is distinct from x.observed_at then pg_catalog.now() else updated_at end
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
  ) then return false; end if;
  if p_action='handoffs' and not exists(
    select 1 from public.money_executions e where e.status in ('prepared','handed_off','observed')
      or lemma_money.late_handoff_evidence_due(e)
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
