create or replace function lemma_money.command_execution(p_owner uuid,p_op text,p_id uuid,p_expected integer,p jsonb,p_source text)
returns jsonb language plpgsql set search_path = '' as $$
declare
  m public.money_mandates%rowtype;
  x public.money_executions%rowtype;
  d public.money_decisions%rowtype;
  o public.money_observations%rowtype;
  before_value jsonb;
  cart jsonb;
  output jsonb;
  link_id uuid;
  observed_amount numeric;
  confirmed_ids uuid[];
begin
  if p_source not in ('app','sync','import') or p_op in ('prepare','handoff','cancel','report_failed') and p_source<>'app' then
    raise exception 'Handoffs are available only in Lemma' using errcode='42501';
  end if;
  if p_op='prepare' then
    perform lemma_money.require_version(0,p_expected);
    perform lemma_money.only_keys(p,array['decisionId','channel','payeeId','planId','noteText'],'handoff');
    select * into d from public.money_decisions where user_id=p_owner and id=(p->>'decisionId')::uuid;
    if d.id is null then raise exception 'Decision not found' using errcode='P0002'; end if;
    if exists(select 1 from public.money_mandates prior where prior.user_id=p_owner
      and (prior.status='used' or prior.status='active' and prior.valid_until>pg_catalog.now())
      and (prior.decision_id=d.id or p->>'channel'='kite_basket' and prior.cart->>'channel'='kite_basket'
        and prior.cart->>'planId'=d.proof->>'planId')) then
      raise exception 'This decision or investment plan already has a handoff' using errcode='22023';
    end if;
    cart:=lemma_money.checked_cart(p_owner,d,p);
    insert into public.money_mandates(user_id,decision_id,snapshot_watermark,intent,cart,cart_hash,approval_method,valid_until)
    values(p_owner,d.id,d.proof->>'watermark',p,cart,lemma_money.digest(cart::text),'in_app_confirm',
      least((d.proof->>'expiresAt')::timestamptz,pg_catalog.now()+interval '5 minutes')) returning * into m;
    insert into public.money_executions(id,user_id,mandate_id,channel,reference)
    values(p_id,p_owner,m.id,p->>'channel','LM'||upper(substr(replace(p_id::text,'-',''),1,14))) returning * into x;
    output:=pg_catalog.jsonb_build_object('channel',x.channel,'reference',x.reference,'amountMinor',m.cart->'amountMinor','state','prepared');
  else
    select * into x from public.money_executions where user_id=p_owner and id=p_id for update;
    perform lemma_money.require_version(x.version,p_expected);
    select * into m from public.money_mandates where user_id=p_owner and id=x.mandate_id for update;
    before_value:=pg_catalog.to_jsonb(x);
    if p_op='handoff' then
      perform lemma_money.only_keys(p,array[]::text[],'handoff');
      if x.status<>'prepared' or m.status<>'active' or m.valid_until<=pg_catalog.now()
        or m.cart_hash<>lemma_money.digest(m.cart::text) then
        raise exception 'This handoff expired or was already used' using errcode='P4102';
      end if;
      select * into d from public.money_decisions where user_id=p_owner and id=m.decision_id;
      cart:=lemma_money.checked_cart(p_owner,d,m.intent);
      if cart<>m.cart then raise exception 'Handoff facts changed. Review the new cart.' using errcode='P4102'; end if;
      update public.money_mandates set status='used',version=version+1,updated_at=pg_catalog.now() where user_id=p_owner and id=m.id;
      update public.money_executions set status='handed_off',handed_off_at=pg_catalog.now(),
        handed_off_on=lemma_money.owner_day(p_owner),version=version+1,updated_at=pg_catalog.now()
        where user_id=p_owner and id=p_id returning * into x;
      output:=m.cart||pg_catalog.jsonb_build_object('reference',x.reference,'state','handed_off');
      if x.channel='kite_basket' then
        output:=output||pg_catalog.jsonb_build_object('orders',(
          select pg_catalog.jsonb_agg(order_element.value||pg_catalog.jsonb_build_object('tag',x.reference) order by order_element.seq)
          from pg_catalog.jsonb_array_elements(m.cart->'orders') with ordinality order_element(value,seq)));
      end if;
    elsif p_op='cancel' then
      perform lemma_money.only_keys(p,array[]::text[],'handoff');
      if x.status<>'prepared' then raise exception 'Only a preparation can be cancelled' using errcode='22023'; end if;
      update public.money_executions set status='cancelled',version=version+1,updated_at=pg_catalog.now()
        where user_id=p_owner and id=p_id returning * into x;
      update public.money_mandates set status='cancelled',version=version+1,updated_at=pg_catalog.now()
        where user_id=p_owner and id=m.id;
    elsif p_op='report_failed' then
      perform lemma_money.only_keys(p,array[]::text[],'report');
      if x.status not in ('handed_off','observed','expired') or x.handed_off_at is null or x.reported_failed_at is not null then
        raise exception 'This handoff cannot accept a new outcome report' using errcode='22023';
      end if;
      update public.money_executions set reported_failed_at=pg_catalog.now(),version=version+1,updated_at=pg_catalog.now()
        where user_id=p_owner and id=p_id returning * into x;
    else
      perform lemma_money.only_keys(p,array['evidenceLinkId'],'reconciliation');
      link_id:=(p->>'evidenceLinkId')::uuid;
      select obs.* into o from public.money_links l join public.money_observations obs
        on obs.user_id=l.user_id and obs.id=l.observation_id
      where l.user_id=p_owner and l.id=link_id and obs.grade='confirmed'
        and obs.kind in ('statement_row','card_row') and obs.amount_minor<0 and l.role in ('primary','confirms')
        and lemma_money.has_posted_bank_evidence(obs);
      confirmed_ids:=lemma_money.upi_confirmed_evidence(x);
      if x.status not in ('handed_off','observed','mismatch','expired') or o.id is null or x.channel<>'upi_intent'
        or x.handed_off_at<pg_catalog.now()-interval '45 days'
        or cardinality(confirmed_ids)<>1 or confirmed_ids[1] is distinct from o.id
        or p_op='observe' and x.status='expired' then
        raise exception 'Confirm with unique matching bank evidence from the handoff window' using errcode='22023';
      end if;
      if exists(select 1 from public.money_execution_matches a where a.user_id=p_owner
        and a.observation_id=o.id and a.execution_id<>x.id) then
        raise exception 'This evidence belongs to a different handoff' using errcode='22023';
      end if;
      insert into public.money_execution_matches(user_id,execution_id,evidence_kind,observation_id)
        values(p_owner,x.id,'bank_observation',o.id) on conflict(user_id,observation_id) do nothing;
      if lemma_money.handoff_payee_differs(o,m.cart->>'vpa') then
        raise exception 'The bank payee disagrees with the handoff' using errcode='22023';
      end if;
      observed_amount:=-o.amount_minor;
      update public.money_executions set status=case when observed_amount=(m.cart->>'amountMinor')::numeric
        then case p_op when 'observe' then 'observed' else 'reconciled' end else 'mismatch' end,
        observed_at=coalesce(observed_at,o.observed_at),
        reconciled_at=case when p_op='reconcile' and observed_amount=(m.cart->>'amountMinor')::numeric then pg_catalog.now() end,
        mismatch=case when observed_amount<>(m.cart->>'amountMinor')::numeric then pg_catalog.jsonb_build_object(
          'field','amountMinor','expected',m.cart->'amountMinor','observed',observed_amount) end,
        evidence_link_ids=array[link_id],version=version+1,updated_at=pg_catalog.now()
        where user_id=p_owner and id=p_id returning * into x;
    end if;
  end if;
  return pg_catalog.jsonb_build_object('changed',pg_catalog.jsonb_build_array(lemma_money.change('money_executions',p_id,x.version)),
    'before',before_value,'after',pg_catalog.to_jsonb(x),'result',coalesce(output,pg_catalog.jsonb_build_object('state',x.status)));
end;
$$;
