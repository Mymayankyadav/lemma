-- Recover the state of a handoff even when its one-time response was lost.
-- Selecting a decision or plan finds the mandate that would block another preparation.
create function public.money_execution_status(
  p_execution_id uuid default null, p_decision_id uuid default null, p_plan_id uuid default null
) returns jsonb
language plpgsql stable security definer set search_path='' as $$
declare owner_id uuid:=lemma_money.owner();
begin
  if pg_catalog.num_nonnulls(p_execution_id,p_decision_id,p_plan_id)<>1 then
    raise exception 'Choose one handoff, payment decision or Kite plan' using errcode='22023';
  end if;
  return (
    select pg_catalog.jsonb_build_object(
      'id',x.id,'version',x.version,'decisionId',m.decision_id,'planId',m.cart->'planId',
      'channel',x.channel,'status',x.status,'createdAt',x.created_at,
      'expiresAt',case when x.handed_off_at is null then m.valid_until else x.handed_off_at+interval '3 days' end,
      'handedOffAt',x.handed_off_at,'observedAt',x.observed_at,'reconciledAt',x.reconciled_at,'mismatch',x.mismatch,
      'reportedOutcome',case when x.reported_failed_at is not null then 'provider_did_not_complete' end)
      || case when p_execution_id is null then '{}'::jsonb else pg_catalog.jsonb_build_object(
        'amountMinor',m.cart->'amountMinor','reference',x.reference) end
    from public.money_executions x
    join public.money_mandates m on m.user_id=x.user_id and m.id=x.mandate_id
    where x.user_id=owner_id and (
      x.id=p_execution_id or (
        (m.status='used' or m.status='active' and m.valid_until>pg_catalog.now()) and (
          (x.channel='upi_intent' and m.decision_id=p_decision_id) or
          (x.channel='kite_basket' and m.cart->>'planId'=p_plan_id::text)
        )
      )
    )
    order by (m.status='used') desc,x.created_at desc,x.id desc
    limit 1
  );
end;
$$;
revoke all on function public.money_execution_status(uuid,uuid,uuid) from public, anon, authenticated, service_role;
grant execute on function public.money_execution_status(uuid,uuid,uuid) to authenticated;
