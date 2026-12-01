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

create or replace function lemma_money.reconcile_upi_handoff(x public.money_executions,m public.money_mandates) returns jsonb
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
