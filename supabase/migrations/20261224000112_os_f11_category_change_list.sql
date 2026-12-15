-- OS-F11 requires a real, undoable category approval through the Money command.
-- Keep the command's checks and ACL. Extract each ledger change list BEFORE
-- concatenation. Otherwise the -> operator selects from the accumulated array,
-- yielding null and a rejected command instead of the classification change.
create or replace function lemma_money.apply_money_proposal(p_owner uuid,p_proposal public.money_proposals,p_options jsonb)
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
      result:=result||(command_result->'changed');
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
    if exists(select 1 from pg_catalog.jsonb_array_elements(p->'items') t(value)
      where lemma_money.text_value(t.value,'label',120) is null
        or (t.value-array['label','amountMinor'])<>'{}'::jsonb) then
      raise exception 'Each reconciliation explanation needs a reason and signed amount' using errcode='22023';
    end if;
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
