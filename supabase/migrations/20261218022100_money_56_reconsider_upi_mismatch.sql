-- Remember the last inspected bank evidence so corrections can revisit a UPI mismatch.
create table public.money_upi_reconciliation_checks (
  user_id uuid not null,
  execution_id uuid not null,
  candidate_ids uuid[] not null check (cardinality(candidate_ids)<=2),
  primary key (user_id,execution_id),
  foreign key (user_id,execution_id) references public.money_executions(user_id,id) on delete cascade
);
alter table public.money_upi_reconciliation_checks enable row level security;
revoke all on public.money_upi_reconciliation_checks from public, anon, authenticated, service_role;

create function lemma_money.record_upi_reconciliation_check(p_user uuid,p_execution uuid,p_candidate_ids uuid[]) returns void
language sql set search_path='' as $$
  insert into public.money_upi_reconciliation_checks as previous(user_id,execution_id,candidate_ids)
  values(p_user,p_execution,p_candidate_ids)
  on conflict(user_id,execution_id) do update set candidate_ids=excluded.candidate_ids
    where previous.candidate_ids is distinct from excluded.candidate_ids;
$$;
revoke all on function lemma_money.record_upi_reconciliation_check(uuid,uuid,uuid[]) from public, anon, authenticated, service_role;

-- The explicit reconciliation command records the one bank link it already verified.
create function lemma_money.record_explicit_upi_reconciliation_check() returns trigger
language plpgsql set search_path='' as $$
begin
  perform lemma_money.record_upi_reconciliation_check(new.user_id,new.id,array[l.observation_id])
    from public.money_links l where l.user_id=new.user_id and l.id=new.evidence_link_ids[1];
  return new;
end;
$$;
revoke all on function lemma_money.record_explicit_upi_reconciliation_check() from public, anon, authenticated, service_role;

create trigger money_record_explicit_upi_reconciliation_check
  after update of evidence_link_ids on public.money_executions
  for each row when (new.channel='upi_intent' and new.status in ('observed','reconciled','mismatch')
    and cardinality(new.evidence_link_ids)=1)
  execute function lemma_money.record_explicit_upi_reconciliation_check();

create or replace function lemma_money.late_handoff_evidence_due(e public.money_executions) returns boolean
language sql stable set search_path='' as $$
  select case
    when e.handed_off_at is null or e.handed_off_at<pg_catalog.now()-interval '45 days' then false
    when e.channel='upi_intent' and e.status in ('reconciled','mismatch') then (
      select case
        when previous.execution_id is not null then previous.candidate_ids is distinct from candidate.ids
        -- Existing mismatches have no checkpoint. Only a unique candidate can restore them.
        when e.status='mismatch' then cardinality(candidate.ids)=1
        else cardinality(candidate.ids)<>1 or not exists(
          select 1 from public.money_execution_matches y where y.user_id=e.user_id and y.execution_id=e.id
            and y.observation_id=candidate.ids[1])
      end
      from (select lemma_money.upi_confirmed_evidence(e) ids) candidate
      left join public.money_upi_reconciliation_checks previous
        on previous.user_id=e.user_id and previous.execution_id=e.id
    )
    when e.channel='upi_intent' and e.status='expired' then
      (e.last_checked_at is null or e.last_checked_at<=pg_catalog.now()-interval '1 day')
      and cardinality(lemma_money.upi_confirmed_evidence(e))>0
    when e.channel='kite_basket' and e.status in ('expired','reconciled') then exists(
      select 1 from public.money_broker_fills f where f.user_id=e.user_id and f.basket_tag=e.reference
        and f.occurred_at between e.handed_off_at and e.handed_off_at+interval '3 days'
        and not exists(select 1 from public.money_execution_matches y
          where y.user_id=e.user_id and y.broker_fill_id=f.id and y.execution_id=e.id))
    else false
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
