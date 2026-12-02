create function lemma_money.has_posted_bank_evidence(o public.money_observations) returns boolean
language sql stable set search_path='' as $$
  select o.grade='confirmed' and o.kind in ('statement_row','card_row') and o.amount_minor<0 and exists(
    select 1 from public.money_links l join public.money_entries e on e.user_id=l.user_id and e.id=l.entry_id
    join public.money_postings p on p.user_id=e.user_id and p.entry_id=e.id
    where l.user_id=o.user_id and l.observation_id=o.id and l.role in ('primary','confirms')
      and e.status='posted' and e.grade='confirmed' and p.account_id=o.account_id and p.amount_minor=o.amount_minor
      and (o.batch_id is null or exists(select 1 from public.money_import_batches b
        where b.user_id=o.user_id and b.id=o.batch_id and b.status='committed' and b.grade='confirmed'))
      and not exists (select 1 from public.money_entries r where r.user_id=e.user_id and r.reverses_entry_id=e.id and r.status='posted')
  );
$$;
revoke all on function lemma_money.has_posted_bank_evidence(public.money_observations) from public, anon, authenticated, service_role;

create function lemma_money.handoff_payee_differs(o public.money_observations, p_vpa text) returns boolean
language sql immutable set search_path='' as $$
  select p_vpa is not null and exists(select 1 from pg_catalog.regexp_matches(
    lower(o.counterparty_text),'([a-z0-9._-]{2,128}@[a-z0-9.-]{2,32})','g') r(v)
    where r.v[1]<>lower(p_vpa));
$$;
revoke all on function lemma_money.handoff_payee_differs(public.money_observations,text) from public, anon, authenticated, service_role;

-- Keep the value-date window anchored to the civil day of the handoff.
alter table public.money_executions add column handed_off_on date;

create function lemma_money.has_upi_handoff_reference(o public.money_observations,p_reference text) returns boolean
language sql immutable set search_path='' as $$
  select coalesce(p_reference ~ '^LM[A-F0-9]{14}$' and (
    upper(o.ref_text)=p_reference or o.counterparty_text ~* (
      '(^|[^[:alnum:]])(TR|(?:MERCHANT|TRANSACTION)[[:space:]_-]+REF(?:ERENCE)?)[[:space:]:=#-]+'
      ||p_reference||'([^[:alnum:]]|$)')),false);
$$;
revoke all on function lemma_money.has_upi_handoff_reference(public.money_observations,text) from public, anon, authenticated, service_role;

create function lemma_money.upi_confirmed_evidence(x public.money_executions) returns uuid[]
language sql stable set search_path='' as $$
  select coalesce(array_agg(candidate.id),array[]::uuid[]) from (
    select o.id from public.money_observations o
    cross join lateral (select coalesce(x.handed_off_on,
      (x.handed_off_at at time zone (lemma_money.settings(x.user_id)->>'timeZone'))::date) as value_on) handoff
    where o.user_id=x.user_id and o.currency='INR' and o.grade='confirmed' and o.kind in ('statement_row','card_row')
      and o.amount_minor<0
      and o.value_on between handoff.value_on and handoff.value_on+3
      and o.observed_at>=x.handed_off_at-interval '5 minutes'
      and lemma_money.has_upi_handoff_reference(o,x.reference)
      and lemma_money.has_posted_bank_evidence(o)
    order by o.created_at,o.id limit 2
  ) candidate;
$$;
revoke all on function lemma_money.upi_confirmed_evidence(public.money_executions) from public, anon, authenticated, service_role;

create function lemma_money.reconcile_upi_handoff(x public.money_executions,m public.money_mandates) returns jsonb
language plpgsql set search_path='' as $$
declare
  confirmed uuid[]:=lemma_money.upi_confirmed_evidence(x);
  alerts uuid[];
  evidence public.money_observations%rowtype;
  expected bigint:=(m.cart->>'amountMinor')::bigint;
  started_on date:=coalesce(x.handed_off_on,(x.handed_off_at at time zone (lemma_money.settings(x.user_id)->>'timeZone'))::date);
  result_status text;
  payee_differs boolean;
begin
  if cardinality(confirmed)>1 then
    return pg_catalog.jsonb_build_object('status','mismatch','mismatch',pg_catalog.jsonb_build_object('field','reference'));
  end if;
  if cardinality(confirmed)=1 then
    select * into evidence from public.money_observations o where o.user_id=x.user_id and o.id=confirmed[1];
  elsif x.status<>'expired' then
    select array_agg(candidate.id) into alerts from (
      select o.id from public.money_observations o where o.user_id=x.user_id and o.amount_minor=-expected
        and o.currency='INR' and o.grade='alert' and o.kind in ('sms','notification') and o.value_on=started_on
        and o.observed_at between x.handed_off_at-interval '2 minutes' and x.handed_off_at+interval '30 minutes'
        and not lemma_money.handoff_payee_differs(o,m.cart->>'vpa')
        and (lemma_money.has_upi_handoff_reference(o,x.reference)
          or o.ref_text is null and lower(o.counterparty_text)=lower(m.cart->>'payeeLabel')
            and not exists(select 1 from public.money_executions z
              join public.money_mandates zn on zn.user_id=z.user_id and zn.id=z.mandate_id
              where z.user_id=x.user_id and z.id<>x.id and z.status in ('handed_off','observed')
                and z.channel='upi_intent' and z.handed_off_at between x.handed_off_at-interval '30 minutes'
                  and x.handed_off_at+interval '30 minutes'
                and lower(zn.cart->>'payeeLabel')=lower(m.cart->>'payeeLabel') and zn.cart->>'amountMinor'=expected::text))
      order by o.observed_at,o.id limit 2
    ) candidate;
    if cardinality(alerts)=1 then
      select * into evidence from public.money_observations o where o.user_id=x.user_id and o.id=alerts[1];
    end if;
  end if;
  if evidence.id is null then return null; end if;
  insert into public.money_execution_matches(user_id,execution_id,evidence_kind,observation_id)
    values(x.user_id,x.id,'bank_observation',evidence.id) on conflict(user_id,observation_id) do nothing;
  if not exists(select 1 from public.money_execution_matches t where t.user_id=x.user_id and t.execution_id=x.id
    and t.observation_id=evidence.id) then return null; end if;
  payee_differs:=lemma_money.handoff_payee_differs(evidence,m.cart->>'vpa');
  result_status:=case when evidence.grade='alert' then 'observed' when -evidence.amount_minor=expected
    and not payee_differs then 'reconciled' else 'mismatch' end;
  return pg_catalog.jsonb_build_object('status',result_status,'observedAt',evidence.observed_at,'mismatch',
    case when result_status='mismatch' then pg_catalog.jsonb_build_object(
      'field',case when payee_differs then 'payee' else 'amountMinor' end,
      'expected',case when not payee_differs then expected end,
      'observed',case when not payee_differs then -evidence.amount_minor end) end);
end;
$$;
revoke all on function lemma_money.reconcile_upi_handoff(public.money_executions,public.money_mandates)
  from public, anon, authenticated, service_role;

create function lemma_money.reconcile_kite_handoff(x public.money_executions,m public.money_mandates) returns jsonb
language plpgsql set search_path='' as $$
declare
  order_row record;
  count_orders integer:=0;
  complete_orders integer:=0;
  filled numeric;
  inconsistent boolean:=false;
  first_fill timestamptz;
  candidate_time timestamptz;
begin
  for order_row in select r.tradingsymbol,r.exchange,r.transaction_type,sum(r.quantity) quantity,
    min(lemma_money.round_even(r.price*100)) limit_minor
    from pg_catalog.jsonb_to_recordset(m.cart->'orders') r(tradingsymbol text,exchange text,transaction_type text,quantity numeric,price numeric)
    group by r.tradingsymbol,r.exchange,r.transaction_type loop
    count_orders:=count_orders+1;
    insert into public.money_execution_matches(user_id,execution_id,evidence_kind,broker_fill_id)
    select x.user_id,x.id,'broker_fill',f.id from public.money_broker_fills f
      where f.user_id=x.user_id and f.symbol=order_row.tradingsymbol and f.exchange=order_row.exchange
        and f.side=order_row.transaction_type and f.basket_tag=x.reference
        and f.occurred_at between x.handed_off_at and x.handed_off_at+interval '3 days'
    on conflict(user_id,broker_fill_id) do nothing;
    select coalesce(sum(f.units),0),min(f.occurred_at) into filled,candidate_time
      from public.money_execution_matches y join public.money_broker_fills f on f.user_id=y.user_id and f.id=y.broker_fill_id
      where y.user_id=x.user_id and y.execution_id=x.id and f.symbol=order_row.tradingsymbol
        and f.exchange=order_row.exchange and f.side=order_row.transaction_type;
    if candidate_time is not null then first_fill:=least(first_fill,candidate_time); end if;
    if exists(select 1 from public.money_execution_matches y
      join public.money_broker_fills f on f.user_id=y.user_id and f.id=y.broker_fill_id
      where y.user_id=x.user_id and y.execution_id=x.id and f.symbol=order_row.tradingsymbol
        and f.exchange=order_row.exchange and f.side=order_row.transaction_type and
        (f.side='BUY' and f.price_minor>order_row.limit_minor or f.side='SELL' and f.price_minor<order_row.limit_minor)) then
      inconsistent:=true;
    end if;
    if filled=order_row.quantity then complete_orders:=complete_orders+1;
    elsif filled>order_row.quantity then inconsistent:=true; end if;
  end loop;
  if exists(select 1 from public.money_broker_fills f where f.user_id=x.user_id and f.basket_tag=x.reference
    and f.occurred_at between x.handed_off_at and x.handed_off_at+interval '3 days'
    and not exists(select 1 from public.money_execution_matches y where y.user_id=x.user_id and y.broker_fill_id=f.id
      and y.execution_id=x.id)) then
    return pg_catalog.jsonb_build_object('status','mismatch','mismatch',pg_catalog.jsonb_build_object('field','basketLegs'));
  end if;
  if first_fill is null then return null; end if;
  return pg_catalog.jsonb_build_object('status',case when inconsistent then 'mismatch'
    when complete_orders=count_orders then 'reconciled' else 'observed' end,'observedAt',first_fill,'mismatch',
    case when inconsistent then pg_catalog.jsonb_build_object('field','quantity') end);
end;
$$;
revoke all on function lemma_money.reconcile_kite_handoff(public.money_executions,public.money_mandates)
  from public, anon, authenticated, service_role;

create function public.money_execution_reconcile_due(p_limit integer default 20) returns jsonb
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
    -- The provider can post within the original payment window even when the
    -- corresponding statement reaches the owner after the initial wait ends.
    or (e.status='expired' and e.channel='upi_intent' and e.handed_off_at>=pg_catalog.now()-interval '45 days'
      and (e.last_checked_at is null or e.last_checked_at<=pg_catalog.now()-interval '1 day')
      and cardinality(lemma_money.upi_confirmed_evidence(e))>0)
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
      insert into public.money_review_items(user_id,kind,ref_id,label,detail,priority,metadata,origin_key)
      values(x.user_id,'execution_followup',x.id,'Check a Money handoff',
        'The provider opened. Money is still waiting for independent evidence.',6,
        pg_catalog.jsonb_build_object('executionId',x.id), 'handoff:'||x.id)
      on conflict(user_id,origin_key) do nothing;
    elsif status_next not in ('prepared','handed_off','observed') then
      update public.money_review_items set status='done',version=version+1,updated_at=pg_catalog.now()
        where user_id=x.user_id and origin_key='handoff:'||x.id and status in ('open','snoozed');
    end if;
    if status_next<>x.status then changed:=changed+1; end if;
  end loop;
  return pg_catalog.jsonb_build_object('checked',checked,'changed',changed);
end;
$$;
revoke all on function public.money_execution_reconcile_due(integer) from public, anon, authenticated, service_role;
grant execute on function public.money_execution_reconcile_due(integer) to service_role;
