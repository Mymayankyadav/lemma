create function lemma_money.string_array(p jsonb,p_key text,p_limit integer) returns text[]
language plpgsql immutable set search_path = '' as $$
declare result text[];
begin
  if pg_catalog.jsonb_typeof(p->p_key) is distinct from 'array'
    or pg_catalog.jsonb_array_length(p->p_key) not between 1 and p_limit or exists(
      select 1 from pg_catalog.jsonb_array_elements(p->p_key) t(value) where pg_catalog.jsonb_typeof(t.value)<>'string'
    ) then raise exception '% must be a bounded text list',p_key using errcode='22023'; end if;
  select array_agg(distinct value order by value) into result from pg_catalog.jsonb_array_elements_text(p->p_key);
  return result;
end;
$$;
revoke all on function lemma_money.string_array(jsonb,text,integer) from public, anon, authenticated, service_role;

create function lemma_money.command_grant(p_owner uuid,p_op text,p_id uuid,p_expected integer,p jsonb)
returns jsonb language plpgsql set search_path = '' as $$
declare
  g public.money_grants%rowtype;
  changes jsonb;
  raw_token text;
  oauth_client text;
  days integer;
begin
  if p_op='create' then
    perform lemma_money.require_version(0,p_expected);
    perform lemma_money.only_keys(p,array['label','scopes','purposes','days','oauthClientId','preset'],'patch');
    days:=coalesce(lemma_money.minor(p,'days',false),7);
    oauth_client:=lemma_money.text_value(p,'oauthClientId',128);
    if days not between 1 and 30 or (select count(*) from public.money_grants
      where user_id=p_owner and revoked_at is null and expires_at>pg_catalog.now())>=12 then
      raise exception 'Choose 1 to 30 days and keep at most 12 active connections' using errcode='22023';
    end if;
    if oauth_client is null then
      raw_token:=lemma_money.digest(pg_catalog.gen_random_uuid()::text||pg_catalog.gen_random_uuid()::text||pg_catalog.gen_random_uuid()::text);
    elsif exists(select 1 from public.money_grants where user_id=p_owner and oauth_client_id=oauth_client
      and revoked_at is null and expires_at>pg_catalog.now()) then
      raise exception 'Revoke the existing OAuth connection first' using errcode='22023';
    end if;
    insert into public.money_grants(id,user_id,label,token_hash,oauth_client_id,scopes,purposes,expires_at)
    values(p_id,p_owner,coalesce(lemma_money.text_value(p,'label',120),lemma_money.text_value(p,'preset',120),'Money chat'),
      lemma_money.digest(raw_token),oauth_client,lemma_money.string_array(p,'scopes',8),lemma_money.string_array(p,'purposes',6),
      pg_catalog.now()+pg_catalog.make_interval(days=>days)) returning * into g;
    return pg_catalog.jsonb_build_object('changed',pg_catalog.jsonb_build_array(lemma_money.change('money_grants',g.id,g.version)),
      'result',pg_catalog.jsonb_strip_nulls(pg_catalog.jsonb_build_object('token',raw_token,'expiresAt',g.expires_at,'grantId',g.id)));
  end if;
  perform lemma_money.only_keys(p,array[]::text[],'patch');
  if p_op='revoke_all' then
    with revoked as (
      update public.money_grants set revoked_at=pg_catalog.now(),version=version+1,updated_at=pg_catalog.now()
      where user_id=p_owner and revoked_at is null returning id,version
    )
    select coalesce(pg_catalog.jsonb_agg(lemma_money.change('money_grants',id,version)),'[]') into changes from revoked;
    if changes='[]'::jsonb then changes:=pg_catalog.jsonb_build_array(lemma_money.change('money_grants',p_id,0)); end if;
  else
    select * into g from public.money_grants where user_id=p_owner and id=p_id for update;
    perform lemma_money.require_version(g.version,p_expected);
    update public.money_grants set revoked_at=coalesce(revoked_at,pg_catalog.now()),version=version+1,updated_at=pg_catalog.now()
      where user_id=p_owner and id=p_id returning * into g;
    changes:=pg_catalog.jsonb_build_array(lemma_money.change('money_grants',g.id,g.version));
  end if;
  return pg_catalog.jsonb_build_object('changed',changes);
end;
$$;
revoke all on function lemma_money.command_grant(uuid,text,uuid,integer,jsonb) from public, anon, authenticated, service_role;

create function lemma_money.proposal_patch(p_kind text,p jsonb) returns jsonb
language plpgsql set search_path = '' as $$
declare fields text[];
begin
  fields:=case p_kind
    when 'categorise' then array['items']
    when 'rule' then array['label','enabled','effect','kind','limitMinor','categoryId','days','params']
    when 'envelope' then array['label','name','period','categoryId','budgetMinor','limitMinor','hard','hardness','rollover']
    when 'series_confirm' then array['seriesId','expectedVersion','edits']
    when 'merge_counterparty' then array['fromIds','intoId']
    when 'goal' then array['label','name','targetMinor','targetOn','allocatedMinor','monthlyMinor','priority']
    when 'targets' then array['targets','bands','includeLocked','expectedVersion']
    when 'plan' then array['kind','legs']
    when 'supply_item' then array['label','nameText','area','unit','itemClass','dailyRate','reorderAt','quantity','observedOn','expiresOn']
    when 'reconcile_explain' then array['reconciliationId','items']
    else null end;
  if fields is null or pg_catalog.octet_length(p::text)>12000 then
    raise exception 'Invalid Money proposal kind or size' using errcode='22023';
  end if;
  perform lemma_money.only_keys(p,fields,'proposal');
  if p='{}'::jsonb or (p_kind in ('categorise','reconcile_explain') and (
    pg_catalog.jsonb_typeof(p->'items') is distinct from 'array' or pg_catalog.jsonb_array_length(p->'items') not between 1 and 50
  )) then raise exception 'Provide a bounded proposal payload' using errcode='22023'; end if;
  return p;
end;
$$;
revoke all on function lemma_money.proposal_patch(text,jsonb) from public, anon, authenticated, service_role;

create function lemma_money.create_proposal(p_owner uuid,p_id uuid,p jsonb,p_grant uuid,p_client text)
returns public.money_proposals language plpgsql set search_path = '' as $$
declare
  proposed public.money_proposals%rowtype;
  kind text:=p->>'kind';
  payload jsonb:=coalesce(p->'payload',p->'patch');
  citations jsonb:=coalesce(p->'citations','[]'::jsonb);
begin
  perform lemma_money.only_keys(p,array['kind','title','payload','patch','rationale','reason','citations'],'proposal');
  if pg_catalog.jsonb_typeof(citations) is distinct from 'array' or pg_catalog.octet_length(citations::text)>3600 then
    raise exception 'Use up to 12 short citations' using errcode='22023';
  end if;
  insert into public.money_proposals(id,user_id,kind,title,patch,reason,citations,snapshot_hash,grant_id,created_by_client,expires_at)
  values(p_id,p_owner,kind,coalesce(lemma_money.text_value(p,'title',120),replace(initcap(kind),'_',' ')),
    lemma_money.proposal_patch(kind,payload),coalesce(lemma_money.text_value(p,'rationale',600),lemma_money.text_value(p,'reason',600),''),
    citations,lemma_money.watermark(p_owner),p_grant,p_client,pg_catalog.now()+case when kind='plan' then interval '14 days' else interval '30 days' end)
  returning * into proposed;
  return proposed;
end;
$$;
revoke all on function lemma_money.create_proposal(uuid,uuid,jsonb,uuid,text) from public, anon, authenticated, service_role;

create function lemma_money.apply_money_proposal(p_owner uuid,p_proposal public.money_proposals,p_options jsonb)
returns jsonb language plpgsql set search_path = '' as $$
declare
  p jsonb:=p_proposal.patch;
  result jsonb:='[]'::jsonb;
  command_result jsonb;
  item jsonb;
  selected jsonb:=p_options->'entryNos';
  target_id uuid:=pg_catalog.gen_random_uuid();
  category_id uuid;
  target_version integer:=0;
  k text:=p_proposal.kind;
  resource text;
  op text:='create';
  rec public.money_reconciliations%rowtype;
  amount numeric;
  from_ids uuid[];
begin
  perform lemma_money.only_keys(p_options,array['entryNos'],'approval');
  if k='categorise' then
    if selected is not null and (pg_catalog.jsonb_typeof(selected) is distinct from 'array' or pg_catalog.jsonb_array_length(selected) not between 1 and 50) then
      raise exception 'Select 1 to 50 entries for partial approval' using errcode='22023';
    end if;
    for item in select value from pg_catalog.jsonb_array_elements(p->'items') loop
      perform lemma_money.only_keys(item,array['entryNo','categoryKey','splits'],'proposal item');
      if selected is not null and not selected @> pg_catalog.jsonb_build_array(item->'entryNo') then continue; end if;
      select c.id,c.version into target_id,target_version from public.money_entries e
        join public.money_classifications c on c.user_id=e.user_id and c.entry_id=e.id
        where e.user_id=p_owner and e.entry_no=(item->>'entryNo')::bigint;
      if target_id is null then raise exception 'A proposed entry is unavailable' using errcode='P0002'; end if;
      if item ? 'splits' then
        command_result:=lemma_money.command_ledger(p_owner,'money_classifications','classify',target_id,target_version,
          pg_catalog.jsonb_build_object('splits',item->'splits'),'app',null);
      else
        select id into category_id from public.money_categories where user_id=p_owner and key=item->>'categoryKey' and not archived;
        if category_id is null then raise exception 'A proposed category is unavailable' using errcode='P0002'; end if;
        command_result:=lemma_money.command_ledger(p_owner,'money_classifications','classify',target_id,target_version,
          pg_catalog.jsonb_build_object('categoryId',category_id),'app',null);
      end if;
      result:=result||command_result->'changed';
    end loop;
    if result='[]'::jsonb then raise exception 'Select a proposal item' using errcode='22023'; end if;
    return result;
  end if;

  if k='merge_counterparty' then
    target_id:=(p->>'intoId')::uuid;
    select array_agg(value::uuid) into from_ids from pg_catalog.jsonb_array_elements_text(p->'fromIds');
    if cardinality(from_ids) not between 1 and 20 or target_id=any(from_ids)
      or not exists(select 1 from public.money_counterparties where user_id=p_owner and id=target_id)
      or (select count(*) from public.money_counterparties where user_id=p_owner and id=any(from_ids))<>cardinality(from_ids) then
      raise exception 'Merge only existing counterparties you own' using errcode='22023';
    end if;
    -- Preserve ledger fact IDs. Future matches resolve aliases to the target.
    update public.money_counterparty_aliases set counterparty_id=target_id,version=version+1,updated_at=pg_catalog.now()
      where user_id=p_owner and counterparty_id=any(from_ids);
    insert into public.money_counterparty_aliases(user_id,counterparty_id,alias_text,source)
      select p_owner,target_id,c.name_text,'user' from public.money_counterparties c
      where c.user_id=p_owner and c.id=any(from_ids)
      on conflict(user_id,lower(alias_text)) do nothing;
    update public.money_counterparties set version=version+1,updated_at=pg_catalog.now()
      where user_id=p_owner and id=target_id returning version into target_version;
    return pg_catalog.jsonb_build_array(lemma_money.change('money_counterparties',target_id,target_version));
  end if;

  if k='reconcile_explain' then
    select * into rec from public.money_reconciliations where user_id=p_owner and id=(p->>'reconciliationId')::uuid
      and status='open' for update;
    if not found then raise exception 'Reconciliation is no longer open' using errcode='P0002'; end if;
    select sum(lemma_money.minor(t.value,'amountMinor')) into amount from pg_catalog.jsonb_array_elements(p->'items') t(value);
    if amount is distinct from rec.difference_minor::numeric then
      raise exception 'Explanations must add up to the reconciliation difference' using errcode='22023';
    end if;
    update public.money_reconciliations set status='explained',version=version+1,
      proof=proof||pg_catalog.jsonb_build_array(pg_catalog.jsonb_build_object('acceptedExplanation',p->'items')),
      updated_at=pg_catalog.now() where user_id=p_owner and id=rec.id returning version into target_version;
    return pg_catalog.jsonb_build_array(lemma_money.change('money_reconciliations',rec.id,target_version));
  end if;

  resource:=case k when 'rule' then 'money_policies' when 'envelope' then 'money_envelopes'
    when 'goal' then 'money_goals' when 'targets' then 'invest_targets' when 'plan' then 'invest_plans'
    when 'supply_item' then 'supply_items' when 'series_confirm' then 'money_series' end;
  if k='envelope' then
    p:=(p-array['name','limitMinor','hardness'])||pg_catalog.jsonb_strip_nulls(pg_catalog.jsonb_build_object(
      'label',coalesce(p->'label',p->'name'),'budgetMinor',coalesce(p->'budgetMinor',p->'limitMinor'),
      'hard',coalesce(p->'hard',case when p ? 'hardness' then pg_catalog.to_jsonb(p->>'hardness'='hard') end)));
  elsif k='goal' then
    p:=(p-'name')||pg_catalog.jsonb_strip_nulls(pg_catalog.jsonb_build_object('label',coalesce(p->'label',p->'name')));
  elsif k='supply_item' then
    p:=(p-'nameText')||pg_catalog.jsonb_strip_nulls(pg_catalog.jsonb_build_object('label',coalesce(p->'label',p->'nameText')));
  elsif k='series_confirm' then
    target_id:=(p->>'seriesId')::uuid;
    target_version:=(p->>'expectedVersion')::integer;
    op:='confirm';
    p:=coalesce(p->'edits','{}');
  elsif k='targets' then
    target_version:=coalesce((p->>'expectedVersion')::integer,0);
    p:=p-'expectedVersion';
    op:='set';
  end if;
  command_result:=lemma_money.command_domain(p_owner,resource,op,target_id,target_version,p,'app',null);
  return command_result->'changed';
end;
$$;
revoke all on function lemma_money.apply_money_proposal(uuid,public.money_proposals,jsonb) from public, anon, authenticated, service_role;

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
      if chosen not in ('buy','replacement') and not exists(select 1 from pg_catalog.jsonb_array_elements(decision.proof->'options') r(value)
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
    update public.money_decisions set outcome=p->'outcome',version=version+1,updated_at=pg_catalog.now()
      where user_id=p_owner and id=p_id returning * into decision;
  end if;
  return pg_catalog.jsonb_build_object('changed',pg_catalog.jsonb_build_array(lemma_money.change(p_resource,p_id,decision.version))||changes,
    'before',before_value,'after',pg_catalog.to_jsonb(decision));
end;
$$;
revoke all on function lemma_money.command_interaction(uuid,text,text,uuid,integer,jsonb,text,text) from public, anon, authenticated, service_role;
