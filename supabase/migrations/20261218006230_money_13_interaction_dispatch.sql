create function lemma_money.command_interaction(p_owner uuid,p_resource text,p_op text,p_id uuid,p_expected integer,
    p jsonb,p_source text,p_client text)
returns jsonb language plpgsql set search_path = '' as $$
declare
  proposal public.money_proposals%rowtype;
  decision public.money_decisions%rowtype;
  before_value jsonb;
  chosen text;
  reason text;
  changes jsonb:='[]'::jsonb;
  list_id uuid:=pg_catalog.gen_random_uuid();
  days integer;
  has_hard_fail boolean;
  outcome_on date;
  outcome_kind text;
  outcome_note text;
begin
  if p_resource='money_grants' then
    if p_source<>'app' then raise exception 'Manage connections in Lemma' using errcode='42501'; end if;
    return lemma_money.command_grant(p_owner,p_op,p_id,p_expected,p);
  end if;
  if p_resource='money_executions' then
    return lemma_money.command_execution(p_owner,p_op,p_id,p_expected,p,p_source);
  end if;
  if p_resource='money_proposals' then
    if p_source='mcp_money' then raise exception 'Review proposals in Lemma' using errcode='42501'; end if;
    if p_op='create' then
      perform lemma_money.require_version(0,p_expected);
      proposal:=lemma_money.create_proposal(p_owner,p_id,p,null,p_client);
    else
      select * into proposal from public.money_proposals where user_id=p_owner and id=p_id for update;
      perform lemma_money.require_version(proposal.version,p_expected);
      before_value:=pg_catalog.to_jsonb(proposal);
      if proposal.status<>'pending' then raise exception 'This proposal is already resolved' using errcode='22023'; end if;
      if p_op in ('approve','accept') then
        if proposal.expires_at<=pg_catalog.now() or proposal.snapshot_hash<>lemma_money.watermark(p_owner) then
          raise exception 'The proposal changed or expired. Review a fresh proposal.' using errcode='P4102';
        end if;
        changes:=lemma_money.apply_money_proposal(p_owner,proposal,p);
      else
        perform lemma_money.only_keys(p,array[]::text[],'patch');
      end if;
      update public.money_proposals set status=case when p_op in ('approve','accept') then 'accepted'
        when p_op='withdraw' then 'withdrawn' else 'rejected' end,decided_at=pg_catalog.now(),
        version=version+1,updated_at=pg_catalog.now() where user_id=p_owner and id=p_id returning * into proposal;
    end if;
    return pg_catalog.jsonb_build_object('changed',pg_catalog.jsonb_build_array(lemma_money.change(p_resource,p_id,proposal.version))||changes,
      'before',before_value,'after',pg_catalog.to_jsonb(proposal));
  end if;

  select * into decision from public.money_decisions where user_id=p_owner and id=p_id for update;
  perform lemma_money.require_version(decision.version,p_expected);
  before_value:=pg_catalog.to_jsonb(decision);
  if p_op='choose' then
    perform lemma_money.only_keys(p,array['chosenKey','saveWishlist','overridden','overrideReason','overrideReasonText'],'patch');
    chosen:=lemma_money.text_value(p,'chosenKey',120,true);
    reason:=coalesce(lemma_money.text_value(p,'overrideReason',300),lemma_money.text_value(p,'overrideReasonText',300));
    if decision.status<>'evaluated' then raise exception 'This decision was already chosen' using errcode='22023'; end if;
    if (decision.proof->>'expiresAt')::timestamptz<=pg_catalog.now()
      or (decision.proof->>'watermark') is distinct from lemma_money.watermark(p_owner) then
      raise exception 'Money evidence changed. Refresh the evaluation first.' using errcode='P4102';
    end if;
    if chosen not in ('wait','skip','dismiss') then
      select exists(select 1 from pg_catalog.jsonb_array_elements(coalesce(decision.proof->'rules','[]')) r(value)
        where r.value->'hard'='true'::jsonb and r.value->'passed' is distinct from 'true'::jsonb) into has_hard_fail;
      if has_hard_fail or decision.proof->>'verdict' in ('blocked','needs_input') then
        raise exception 'This option does not meet the current hard limits' using errcode='42501';
      end if;
      if not exists(select 1 from pg_catalog.jsonb_array_elements(decision.proof->'options') r(value)
        where r.value->>'key'=chosen and r.value->'feasible'='true'::jsonb) then
        raise exception 'Choose an evaluated option' using errcode='22023';
      end if;
      if decision.proof->>'strength'='friction' and (p_source<>'app' or reason is null) then
        raise exception 'Review the waiting rule in Lemma and enter an override reason' using errcode='42501';
      end if;
    end if;
    if chosen='wait' and p->'saveWishlist'='true'::jsonb then
      days:=coalesce((decision.proof->>'waitDays')::integer,3);
      insert into public.money_wishlist_items(id,user_id,title,amount_minor,added_on,check_on)
      values(list_id,p_owner,decision.title,decision.amount_minor,lemma_money.owner_day(p_owner),
        lemma_money.owner_day(p_owner)+greatest(1,least(days,365)));
      changes:=pg_catalog.jsonb_build_array(lemma_money.change('money_wishlist_items',list_id,1));
    end if;
    update public.money_decisions set status='chosen',chosen_key=chosen,override_reason_text=reason,
      version=version+1,updated_at=pg_catalog.now() where user_id=p_owner and id=p_id returning * into decision;
  else
    perform lemma_money.only_keys(p,array['outcome'],'patch');
    if decision.status<>'chosen' or pg_catalog.jsonb_typeof(p->'outcome') is distinct from 'object'
      or pg_catalog.octet_length((p->'outcome')::text)>2400 then
      raise exception 'Choose a decision and provide a short outcome' using errcode='22023';
    end if;
    perform lemma_money.only_keys(p->'outcome',array['kind','on','noteText'],'outcome');
    outcome_kind:=p #>> '{outcome,kind}';
    outcome_on:=coalesce(lemma_money.civil_date(p->'outcome','on'),lemma_money.owner_day(p_owner));
    outcome_note:=lemma_money.text_value(p->'outcome','noteText',400);
    if outcome_kind is null or outcome_kind not in ('went_ahead','skipped','changed_plan')
      or outcome_on<(decision.created_at at time zone (lemma_money.settings(p_owner)->>'timeZone'))::date
      or outcome_on>lemma_money.owner_day(p_owner) then
      raise exception 'Choose a reported outcome and its date' using errcode='22023';
    end if;
    update public.money_decisions set outcome=pg_catalog.jsonb_strip_nulls(pg_catalog.jsonb_build_object(
      'kind',outcome_kind,'on',outcome_on,'noteText',outcome_note,'grade','reported')),version=version+1,updated_at=pg_catalog.now()
      where user_id=p_owner and id=p_id returning * into decision;
  end if;
  return pg_catalog.jsonb_build_object('changed',pg_catalog.jsonb_build_array(lemma_money.change(p_resource,p_id,decision.version))||changes,
    'before',before_value,'after',pg_catalog.to_jsonb(decision));
end;
$$;
revoke all on function lemma_money.command_interaction(uuid,text,text,uuid,integer,jsonb,text,text) from public, anon, authenticated, service_role;
