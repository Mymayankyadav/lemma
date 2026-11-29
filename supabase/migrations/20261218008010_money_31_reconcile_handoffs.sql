create function lemma_money.reconcile_upi_handoff(x public.money_executions,m public.money_mandates) returns jsonb
language plpgsql set search_path='' as $$
declare
  candidates uuid[];
  row public.money_observations%rowtype;
  expected bigint:=(m.cart->>'amountMinor')::bigint;
  started_on date:=(x.handed_off_at at time zone (lemma_money.settings(x.user_id)->>'timeZone'))::date;
  result_status text;
begin
  select array_agg(y.id) into candidates from (
    select o.id from public.money_observations o where o.user_id=x.user_id and o.amount_minor<0
      and o.grade in ('alert','confirmed') and o.kind in ('sms','notification','statement_row','card_row')
      and not exists(select 1 from public.money_execution_matches t where t.user_id=o.user_id and t.observation_id=o.id
        and t.execution_id<>x.id)
      and (
        o.ref_text=x.reference and o.value_on between started_on and started_on+3
        or o.observed_at between x.handed_off_at-interval '2 minutes' and x.handed_off_at+interval '30 minutes'
          and o.ref_text is null and -o.amount_minor=expected and lower(o.counterparty_text)=lower(m.cart->>'payeeLabel')
          and not exists(select 1 from public.money_executions z join public.money_mandates zn on zn.user_id=z.user_id and zn.id=z.mandate_id
            where z.user_id=x.user_id and z.id<>x.id and z.status in ('handed_off','observed')
              and z.channel='upi_intent' and z.handed_off_at between x.handed_off_at-interval '30 minutes' and x.handed_off_at+interval '30 minutes'
              and lower(zn.cart->>'payeeLabel')=lower(m.cart->>'payeeLabel') and zn.cart->>'amountMinor'=expected::text)
      ) order by (o.grade='confirmed') desc,o.observed_at,o.id limit 3
  ) y;
  if cardinality(candidates) is null then return null; end if;
  select * into row from public.money_observations where id=candidates[1] and user_id=x.user_id;
  if row.grade='alert' and (cardinality(candidates)<>1 or -row.amount_minor<>expected) then return null; end if;
  if row.grade='confirmed' and exists(select 1 from public.money_observations
    where user_id=x.user_id and id=any(candidates) and grade='confirmed' and amount_minor<>row.amount_minor) then
    return pg_catalog.jsonb_build_object('status','mismatch','mismatch',
      pg_catalog.jsonb_build_object('field','amountMinor','expected',expected,'observed',-row.amount_minor));
  end if;
  insert into public.money_execution_matches(user_id,execution_id,evidence_kind,observation_id)
    values(x.user_id,x.id,'bank_observation',row.id) on conflict(user_id,observation_id) do nothing;
  result_status:=case when row.grade='alert' then 'observed' when -row.amount_minor=expected then 'reconciled' else 'mismatch' end;
  return pg_catalog.jsonb_build_object('status',result_status,'observedAt',row.observed_at,'mismatch',
    case when result_status='mismatch' then pg_catalog.jsonb_build_object(
      'field','amountMinor','expected',expected,'observed',-row.amount_minor) end);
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
    if exists(
      select 1 from public.money_executions e join public.money_mandates mn on mn.user_id=e.user_id and mn.id=e.mandate_id
      cross join lateral pg_catalog.jsonb_array_elements(mn.cart->'orders') z(value)
      where e.user_id=x.user_id and e.id<>x.id and e.channel='kite_basket' and e.status in ('handed_off','observed')
        and abs(extract(epoch from e.handed_off_at-x.handed_off_at))<=259200
        and z.value->>'tradingsymbol'=order_row.tradingsymbol and z.value->>'exchange'=order_row.exchange
        and z.value->>'transaction_type'=order_row.transaction_type
    ) then continue; end if;
    insert into public.money_execution_matches(user_id,execution_id,evidence_kind,broker_fill_id)
    select x.user_id,x.id,'broker_fill',f.id from public.money_broker_fills f
      where f.user_id=x.user_id and f.symbol=order_row.tradingsymbol and f.exchange=order_row.exchange
        and f.side=order_row.transaction_type and f.occurred_at between x.handed_off_at and x.handed_off_at+interval '3 days'
        and (f.side='BUY' and f.price_minor<=order_row.limit_minor or f.side='SELL' and f.price_minor>=order_row.limit_minor)
    on conflict(user_id,broker_fill_id) do nothing;
    select coalesce(sum(f.units),0),min(f.occurred_at) into filled,candidate_time
      from public.money_execution_matches y join public.money_broker_fills f on f.user_id=y.user_id and f.id=y.broker_fill_id
      where y.user_id=x.user_id and y.execution_id=x.id and f.symbol=order_row.tradingsymbol
        and f.exchange=order_row.exchange and f.side=order_row.transaction_type;
    if candidate_time is not null then first_fill:=least(first_fill,candidate_time); end if;
    if filled=order_row.quantity then complete_orders:=complete_orders+1;
    elsif filled>order_row.quantity then inconsistent:=true; end if;
  end loop;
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
  for x in select * from public.money_executions e where e.status in ('prepared','handed_off','observed')
    and (e.last_checked_at is null or e.last_checked_at<=pg_catalog.now()-interval '5 minutes')
    order by e.last_checked_at nulls first,e.created_at,e.id limit p_limit for update skip locked loop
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
      if status_next='handed_off' and x.handed_off_at<=pg_catalog.now()-interval '3 days' then status_next:='expired'; end if;
    end if;
    observed:=coalesce(x.observed_at,(result->>'observedAt')::timestamptz);
    update public.money_executions set status=status_next,last_checked_at=pg_catalog.now(),observed_at=observed,
      reconciled_at=case when status_next='reconciled' then pg_catalog.now() else reconciled_at end,
      mismatch=case when status_next='mismatch' then result->'mismatch' else mismatch end,
      version=case when status_next<>x.status or observed is distinct from x.observed_at then version+1 else version end,
      updated_at=case when status_next<>x.status or observed is distinct from x.observed_at then pg_catalog.now() else updated_at end
      where user_id=x.user_id and id=x.id;
    if status_next<>x.status then changed:=changed+1; end if;
  end loop;
  return pg_catalog.jsonb_build_object('checked',checked,'changed',changed);
end;
$$;
revoke all on function public.money_execution_reconcile_due(integer) from public, anon, authenticated, service_role;
grant execute on function public.money_execution_reconcile_due(integer) to service_role;
