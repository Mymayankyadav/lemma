create table public.money_decision_options (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users(id) on delete cascade,
  kind text not null check(kind in ('cook','nearby','delivery','route')),
  label text not null check(char_length(btrim(label)) between 1 and 120),
  amount_minor bigint not null check(amount_minor between 0 and 9007199254740991),
  minutes smallint not null check(minutes between 1 and 360),
  details jsonb not null default '{}' check(jsonb_typeof(details)='object'),
  archived boolean not null default false,
  version integer not null default 1 check(version>0),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique(user_id,id)
);
create index money_decision_options_owner on public.money_decision_options(user_id,kind,updated_at desc,id) where not archived;
alter table public.money_decision_options enable row level security;
revoke insert, update, delete, truncate on public.money_decision_options from anon, authenticated;
insert into public.money_command_resources(resource,operations)
  values('money_decision_options',array['create','update','archive']);

create function lemma_money.saved_decision_option_json(s public.money_decision_options) returns jsonb
language sql immutable set search_path='' as $$
  select pg_catalog.jsonb_build_object('id',s.id,'version',s.version,'kind',s.kind,'label',s.label,
    'amountMinor',s.amount_minor,'minutes',s.minutes,'asOf',s.updated_at)||s.details;
$$;
revoke all on function lemma_money.saved_decision_option_json(public.money_decision_options) from public, anon, authenticated, service_role;

create function public.money_decision_options_read(p_kind text default null) returns jsonb
language plpgsql stable security definer set search_path='' as $$
declare owner_id uuid:=lemma_money.owner();
begin
  if p_kind is not null and p_kind not in ('meal','transport') then
    raise exception 'Choose meal or transport options' using errcode='22023';
  end if;
  return (select coalesce(pg_catalog.jsonb_agg(lemma_money.saved_decision_option_json(row)
    order by row.updated_at desc,row.id),'[]')
    from (select * from public.money_decision_options s where s.user_id=owner_id and not s.archived
      and (p_kind is null or (s.kind='route')=(p_kind='transport'))
      order by s.updated_at desc,s.id limit 40) row);
end;
$$;
revoke all on function public.money_decision_options_read(text) from public, anon, authenticated, service_role;
grant execute on function public.money_decision_options_read(text) to authenticated;

create function lemma_money.saved_route_leg_valid(p jsonb) returns boolean
language plpgsql immutable set search_path='' as $$
begin
  if pg_catalog.jsonb_typeof(p) is distinct from 'object' then return false; end if;
  case p->>'type'
    when 'wait' then
      perform lemma_money.only_keys(p,array['type','headway','empirical'],'saved route leg');
      if p ? 'empirical' and (pg_catalog.jsonb_typeof(p->'empirical') is distinct from 'array'
        or pg_catalog.jsonb_array_length(p->'empirical') not between 1 and 120
        or exists(select 1 from pg_catalog.jsonb_array_elements(p->'empirical') sample(value)
          where pg_catalog.jsonb_typeof(sample.value) is distinct from 'number'
            or (sample.value#>>'{}')::numeric not between 0 and 180)) then
        return false;
      end if;
      return pg_catalog.jsonb_typeof(p->'headway')='number' and (p->>'headway')::numeric between 0 and 180;
    when 'walk','ride' then
      perform lemma_money.only_keys(p,array['type','mean','sd','delayProbability','delayMean'],'saved route leg');
      return pg_catalog.jsonb_typeof(p->'mean')='number' and (p->>'mean')::numeric between 0 and 360
        and pg_catalog.jsonb_typeof(p->'sd')='number' and (p->>'sd')::numeric between 0 and 120
        and (not (p ? 'delayProbability') or pg_catalog.jsonb_typeof(p->'delayProbability')='number'
          and (p->>'delayProbability')::numeric between 0 and 1)
        and (not (p ? 'delayMean') or pg_catalog.jsonb_typeof(p->'delayMean')='number'
          and (p->>'delayMean')::numeric between 0 and 240);
    when 'pickup','drive' then
      perform lemma_money.only_keys(p,array['type','median','logSd'],'saved route leg');
      return pg_catalog.jsonb_typeof(p->'median')='number' and (p->>'median')::numeric between 0 and 360
        and pg_catalog.jsonb_typeof(p->'logSd')='number' and (p->>'logSd')::numeric between 0 and 2;
    else return false;
  end case;
end;
$$;
revoke all on function lemma_money.saved_route_leg_valid(jsonb) from public, anon, authenticated, service_role;

create function lemma_money.command_decision_option(p_owner uuid,p_op text,p_id uuid,p_expected integer,p jsonb,p_source text)
returns jsonb language plpgsql set search_path='' as $$
declare
  saved public.money_decision_options%rowtype;
  before_value jsonb;
  option_kind text:=p->>'kind';
  detail jsonb:='{}';
  ingredient jsonb;
  supply_id uuid;
  quantity numeric;
  price bigint;
  top_up bigint;
  minutes_value bigint;
  ids uuid[]:='{}';
begin
  if p_source<>'app' then raise exception 'Edit saved options in Lemma' using errcode='42501'; end if;
  select * into saved from public.money_decision_options s where s.user_id=p_owner and s.id=p_id and not s.archived for update;
  perform lemma_money.require_version(case when p_op='create' and saved.id is null then 0 else saved.version end,p_expected);
  before_value:=case when saved.id is not null then lemma_money.saved_decision_option_json(saved) end;
  if p_op='archive' then
    perform lemma_money.only_keys(p,array[]::text[],'archive saved option');
    update public.money_decision_options set archived=true,version=version+1,updated_at=pg_catalog.now()
      where user_id=p_owner and id=p_id returning * into saved;
  else
    perform lemma_money.only_keys(p,array['kind','label','amountMinor','minutes','bufferMinutes','legs','ingredients'],'saved option');
    minutes_value:=lemma_money.minor(p,'minutes');
    price:=lemma_money.minor(p,'amountMinor');
    if option_kind is null or option_kind not in ('cook','nearby','delivery','route') or minutes_value not between 1 and 360 or price<0 then
      raise exception 'Enter a saved option with a price and 1 to 360 minutes' using errcode='22023';
    end if;
    if option_kind='cook' then
      if price<>0 or p ?| array['bufferMinutes','legs'] or pg_catalog.jsonb_typeof(p->'ingredients') is distinct from 'array'
        or pg_catalog.jsonb_array_length(p->'ingredients') not between 1 and 12 then
        raise exception 'A recipe needs 1 to 12 tracked ingredients and their prices' using errcode='22023';
      end if;
      for ingredient in select value from pg_catalog.jsonb_array_elements(p->'ingredients') loop
        perform lemma_money.only_keys(ingredient,array['itemId','quantity','replacementMinor','topUpMinor'],'recipe ingredient');
        supply_id:=(ingredient->>'itemId')::uuid;
        quantity:=lemma_money.decimal(ingredient,'quantity');
        if quantity<=0 or supply_id=any(ids) or not exists(select 1 from public.supply_items s
          where s.user_id=p_owner and s.id=supply_id and not s.archived) then
          raise exception 'Choose each active tracked ingredient once and enter a positive quantity' using errcode='22023';
        end if;
        top_up:=lemma_money.minor(ingredient,'topUpMinor',false);
        if lemma_money.minor(ingredient,'replacementMinor')<0 or top_up<0 then
          raise exception 'Enter a nonnegative ingredient cost' using errcode='22023';
        end if;
        ids:=array_append(ids,supply_id);
      end loop;
      if (select sum((part.value->>'replacementMinor')::numeric) from pg_catalog.jsonb_array_elements(p->'ingredients') part(value))>9007199254740991
        or (select sum((part.value->>'topUpMinor')::numeric) from pg_catalog.jsonb_array_elements(p->'ingredients') part(value))>9007199254740991 then
        raise exception 'Recipe cost exceeds the supported amount range' using errcode='22023';
      end if;
      detail:=pg_catalog.jsonb_build_object('ingredients',p->'ingredients');
    elsif option_kind='route' then
      if p ? 'ingredients' then raise exception 'Only recipes have ingredients' using errcode='22023'; end if;
      if p ? 'legs' and (pg_catalog.jsonb_typeof(p->'legs') is distinct from 'array'
        or pg_catalog.jsonb_array_length(p->'legs') not between 1 and 12
        or exists(select 1 from pg_catalog.jsonb_array_elements(p->'legs') leg(value)
          where lemma_money.saved_route_leg_valid(leg.value) is distinct from true)) then
        raise exception 'Use up to 12 valid route legs' using errcode='22023';
      end if;
      if p ? 'bufferMinutes' and lemma_money.minor(p,'bufferMinutes') not between 1 and 240 then
        raise exception 'Use a travel buffer of 1 to 240 minutes' using errcode='22023';
      end if;
      detail:=pg_catalog.jsonb_strip_nulls(pg_catalog.jsonb_build_object('legs',p->'legs','bufferMinutes',p->'bufferMinutes'));
    elsif p ?| array['ingredients','legs','bufferMinutes'] then
      raise exception 'Save a nearby or delivery estimate with just price and time' using errcode='22023';
    end if;
    if p_op='create' then
      if (select count(*) from public.money_decision_options where user_id=p_owner and not archived)>=40 then
        raise exception 'Archive a saved option before adding another' using errcode='22023';
      end if;
      insert into public.money_decision_options(id,user_id,kind,label,amount_minor,minutes,details)
      values(p_id,p_owner,option_kind,lemma_money.text_value(p,'label',120,true),price,minutes_value,detail) returning * into saved;
    else
      update public.money_decision_options set kind=option_kind,label=lemma_money.text_value(p,'label',120,true),
        amount_minor=price,minutes=minutes_value,details=detail,version=version+1,updated_at=pg_catalog.now()
        where user_id=p_owner and id=p_id returning * into saved;
    end if;
  end if;
  return pg_catalog.jsonb_build_object('changed',pg_catalog.jsonb_build_array(lemma_money.change('money_decision_options',p_id,saved.version)),
    'before',before_value,'after',lemma_money.saved_decision_option_json(saved),'result',lemma_money.saved_decision_option_json(saved));
end;
$$;
revoke all on function lemma_money.command_decision_option(uuid,text,uuid,integer,jsonb,text) from public, anon, authenticated, service_role;

create or replace function lemma_money.command_domain(p_owner uuid,p_resource text,p_op text,p_id uuid,p_expected integer,
    p_patch jsonb,p_source text,p_client text)
returns jsonb language plpgsql set search_path = '' as $$
declare
  table_name text := case p_resource when 'money_wishlist' then 'money_wishlist_items' when 'invest_goals' then 'money_goals'
    else p_resource end;
  patch_keys text[];
  normalized jsonb;
  result jsonb;
  state text;
  existing_status text;
  is_create boolean:=p_op in ('create','add');
  today date:=lemma_money.owner_day(p_owner);
begin
  if p_resource='money_travel_outcomes' then return lemma_money.command_travel_outcome(p_owner,p_op,p_id,p_expected,p_patch,p_source); end if;
  if p_resource='money_decision_options' then return lemma_money.command_decision_option(p_owner,p_op,p_id,p_expected,p_patch,p_source); end if;
  if p_resource='money_experiments' then
    return lemma_money.command_money_experiment(p_owner,p_op,p_id,p_expected,p_patch,p_source);
  end if;
  if p_resource='money_settings' then return lemma_money.settings_update(p_owner,p_expected,p_patch); end if;
  if p_resource in ('supply_items','supply_observations') then
    return lemma_money.command_supplies(p_owner,p_resource,p_op,p_id,p_expected,p_patch,p_source);
  end if;
  if p_resource in ('money_import_batches','money_observations') then
    return lemma_money.command_evidence(p_owner,p_resource,p_op,p_id,p_expected,p_patch,p_source,p_client);
  end if;
  if p_resource in ('money_grants','money_proposals','money_decisions','money_executions') then
    return lemma_money.command_interaction(p_owner,p_resource,p_op,p_id,p_expected,p_patch,p_source,p_client);
  end if;
  if p_resource='money_links' then
    return lemma_money.command_unmatch(p_owner,p_id,p_expected,p_patch,p_source);
  end if;
  if p_resource='money_category_rules' then
    return lemma_money.command_category_rule(p_owner,p_op,p_id,p_expected,p_patch,p_source);
  end if;
  if p_resource='money_review_items' and p_op='reopen' then
    return lemma_money.reopen_money_review(p_owner,p_id,p_expected,p_patch,p_source);
  end if;
  if p_resource='money_review_items' and p_op in ('complete','snooze','dismiss') then
    perform lemma_money.require_review_budget(p_owner,p_id);
  end if;
  if p_resource='money_review_items' and p_op='accept' then
    return lemma_money.accept_review_item(p_owner,p_id,p_expected,p_patch,p_source);
  end if;
  if p_resource='money_receipts' then return lemma_money.command_receipt(p_owner,p_op,p_id,p_expected,p_patch,p_source); end if;
  if p_resource='invest_import_batches' then
    return lemma_money.command_invest_import(p_owner,p_op,p_id,p_expected,p_patch,p_source);
  end if;
  if p_resource='invest_trades' then return lemma_money.record_trade(p_owner,p_id,p_expected,p_patch,p_source,p_client); end if;

  patch_keys:=case table_name
    when 'money_obligations' then array['label','dueOn','amountMinor','accountId','kind','autopay','seriesId']
    when 'money_series' then array['label','amountMinor','cadence','nextOn','accountId','kind','amountModel','timingModel']
    when 'money_envelopes' then array['label','period','categoryId','budgetMinor','hard','rollover']
    when 'money_policies' then array['label','enabled','effect','kind','limitMinor','categoryId','days','params']
    when 'money_reservations' then array['label','amountMinor','dueOn','decisionId','accountId']
    when 'money_wishlist_items' then array['title','amountMinor','checkOn','url']
    when 'money_goals' then array['label','targetMinor','targetOn','allocatedMinor','monthlyMinor','priority']
    when 'supply_list_items' then array['itemId','supplyId','quantity','neededOn']
    when 'invest_holdings' then array['label','units','price','costMinor','valueMinor','kind','assetClass','accountId','instrumentId','asOf','isin','lockedUntil','taxClass']
    when 'invest_targets' then array['targets','bands','includeLocked']
    when 'invest_plans' then array['kind','legs','scheduledRebuyOn','basis']
    when 'money_payees' then array['label','vpa','source']
    when 'money_interest_rules' then array['accountId','annualRate','compounding','dayCount','startedOn','maturityOn','principalMinor']
    else array[]::text[] end;

  if p_op='set' and table_name='invest_targets' then
    select t.id into p_id from public.invest_targets t where t.user_id=p_owner;
    is_create:=not found;
    p_id:=coalesce(p_id,pg_catalog.gen_random_uuid());
    if pg_catalog.jsonb_typeof(p_patch->'targets') is distinct from 'object' or exists(
      select 1 from pg_catalog.jsonb_each(p_patch -> 'targets') e(key,value)
        where not (key=any(array['equity','debt','gold','cash'])) or pg_catalog.jsonb_typeof(value)<>'number'
          or value::numeric not between 0 and 1)
      or (select sum(value::numeric) from pg_catalog.jsonb_each(p_patch -> 'targets')) is distinct from 1::numeric then
      raise exception 'Investment target weights must add to one' using errcode='22023';
    end if;
  end if;
  if not (p_op in ('create','update','add','set')) then
    patch_keys:=case p_op when 'mark_paid' then array['entryId'] when 'mark_bought' then array['entryId']
      when 'set_enabled' then array['enabled'] when 'answer_check' then array['checkOn','answer']
      when 'confirm' then patch_keys when 'snooze' then array['dueOn'] else array[]::text[] end;
  end if;
  normalized:=lemma_money.translated_patch(p_patch,patch_keys);

  if p_op='mark_paid' then
    if p_patch ? 'entryId' and p_patch ->> 'entryId' is not null and not exists(
      select 1 from public.money_entries where user_id=p_owner and id=(p_patch->>'entryId')::uuid and status='posted'
    ) then raise exception 'Choose a posted ledger entry' using errcode='22023'; end if;
    state:='paid';
  elsif p_op='skip' then state:='skipped';
  elsif p_op='confirm' then state:='active';
  elsif p_op='pause' then state:='paused';
  elsif p_op='end' then state:='ended';
  elsif p_op='release' then state:='released';
  elsif p_op='mark_bought' then
    state:='bought';
    if table_name='money_wishlist_items' then normalized:=normalized-'entry_id'; end if;
  elsif p_op='drop' then state:='dropped';
  elsif p_op='answer_check' then
    state:=case when p_patch->>'answer'='wait' then 'waiting' else 'ready' end;
    normalized:=normalized-'answer';
  elsif p_op='remove' then state:='removed';
  elsif p_op='complete' then state:='done';
  elsif p_op='snooze' then
    if not coalesce(lemma_money.civil_date(p_patch,'dueOn') between today+1 and today+365,false) then
      raise exception 'Choose a future review date' using errcode='22023';
    end if;
    state:='snoozed';
  elsif p_op='dismiss' then state:='dismissed';
  elsif p_op='accept' and table_name='invest_plans' then
    if not exists(select 1 from public.invest_plans where user_id=p_owner and id=p_id and status='proposed'
      and watermark=lemma_money.watermark(p_owner)) then raise exception 'Refresh the investment plan before accepting' using errcode='22023'; end if;
    state:='accepted';
  end if;
  if state is not null then
    normalized:=normalized||pg_catalog.jsonb_build_object('status',state);
  end if;

  if is_create and table_name='supply_list_items' and normalized ? 'supply_id' then
    normalized:=(normalized-'supply_id')||pg_catalog.jsonb_build_object('item_id',normalized -> 'supply_id');
  end if;
  if is_create and table_name='money_wishlist_items' then
    normalized:=pg_catalog.jsonb_build_object('added_on',today,'check_on',today+3)||normalized;
  elsif is_create and table_name='money_reservations' then
    normalized:=pg_catalog.jsonb_build_object('due_on',today)||normalized;
  elsif is_create and table_name='money_payees' then
    normalized:=pg_catalog.jsonb_build_object('source','saved')||normalized;
  elsif is_create and table_name='invest_plans' then
    normalized:=normalized||pg_catalog.jsonb_build_object('watermark',lemma_money.watermark(p_owner),
      'legs',lemma_money.plan_legs(p_patch->'legs'));
    if p_patch->>'kind' in ('harvest_gain','harvest_loss') and exists(
      select 1 from pg_catalog.jsonb_array_elements(p_patch->'legs') t(value)
      where t.value->>'side' is distinct from 'SELL'
    ) then raise exception 'A harvesting plan may only contain reviewed sell legs' using errcode='22023'; end if;
    if p_patch ? 'scheduledRebuyOn' and (p_patch->>'kind' not in ('harvest_gain','harvest_loss')
      or not coalesce(lemma_money.civil_date(p_patch,'scheduledRebuyOn') between today+1 and today+30,false)) then
      raise exception 'Choose a rebuy review date from tomorrow through 30 days' using errcode='22023';
    end if;
    if p_patch ? 'basis' then
      normalized:=normalized||pg_catalog.jsonb_build_object('basis',lemma_money.plan_basis(p_patch->'basis',
        pg_catalog.jsonb_array_length(p_patch->'legs'),today));
    end if;
  end if;
  if table_name='money_interest_rules' and normalized ? 'account_id' and not exists(
    select 1 from public.money_accounts where user_id=p_owner and id=(normalized->>'account_id')::uuid
      and kind in ('fd','rd') and status='active'
  ) then raise exception 'Choose an active deposit account for its interest terms' using errcode='22023'; end if;
  if table_name='invest_holdings' then
    if not is_create and (normalized ?| array['account_id','instrument_id','units','cost_minor']) and exists(
      select 1 from public.invest_trades where user_id=p_owner and holding_id=p_id
    ) then raise exception 'Record a trade to change units or cost' using errcode='22023'; end if;
    if normalized ? 'cost_minor' then
      normalized:=normalized||'{"cost_known":true}'::jsonb;
    elsif is_create and coalesce((normalized->>'units')::numeric,0)>0 then
      normalized:=normalized||'{"cost_known":false}'::jsonb;
    end if;
    if is_create and not (normalized ? 'instrument_id') then
      normalized:=normalized||pg_catalog.jsonb_build_object('instrument_id',pg_catalog.gen_random_uuid());
    end if;
  end if;
  if is_create and table_name='money_envelopes' and
      (select count(*) from public.money_envelopes where user_id=p_owner)>=50 then
    raise exception 'You can keep up to 50 active envelopes' using errcode='22023';
  end if;
  if normalized='{}'::jsonb then raise exception 'Provide a Money field to update' using errcode='22023'; end if;
  result:=lemma_money.write_versioned(p_owner,table_name,p_id,p_expected,normalized,is_create);
  return result;
end;
$$;

create or replace function public.money_export() returns jsonb
language plpgsql stable security definer set search_path = '' as $$
declare
  owner_id uuid:=lemma_money.owner();
  output jsonb:='{}'::jsonb;
  item jsonb;
  t text;
begin
  foreach t in array array['money_settings','money_accounts','money_institutions','money_categories','money_category_rules','money_ledger_accounts',
    'money_counterparties','money_counterparty_aliases','money_entries','money_postings','money_classifications',
    'money_balance_observations','money_sources','money_import_batches','money_observations','money_import_rows',
    'money_links','money_reconciliations','money_receipts','money_receipt_lines','money_review_items','money_series','money_obligations','money_reservations',
    'money_envelopes','money_policies','money_wishlist_items','money_snapshots','money_decisions','money_decision_options','money_experiments','money_forecast_runs',
    'money_model_state','money_calibration','money_engine_origins','money_preference_examples','money_proposals','money_payees','money_mandates','money_executions','money_broker_fills','money_execution_matches',
    'supply_items','supply_observations','supply_list_items','invest_holdings','invest_trades','invest_lots','invest_disposals',
    'money_goals','money_interest_rules','invest_targets','invest_plans','invest_import_batches','invest_external_cashflows','money_action_history']
  loop
    execute pg_catalog.format('select coalesce(pg_catalog.jsonb_agg(pg_catalog.to_jsonb(t)-''user_id''),''[]''::jsonb)
      from public.%I t where user_id=$1',t) into item using owner_id;
    if t='money_payees' then
      select coalesce(pg_catalog.jsonb_agg(value-'vpa'),'[]'::jsonb) into item
        from pg_catalog.jsonb_array_elements(item);
    elsif t='money_mandates' then
      select coalesce(pg_catalog.jsonb_agg(value#-'{cart,vpa}'),'[]'::jsonb) into item
        from pg_catalog.jsonb_array_elements(item);
    elsif t='money_action_history' then
      select coalesce(pg_catalog.jsonb_agg(value#-'{before_data,vpa}'#-'{after_data,vpa}'
        #-'{before_data,vpa_text}'#-'{after_data,vpa_text}'),'[]'::jsonb) into item
        from pg_catalog.jsonb_array_elements(item);
    elsif t='money_counterparties' then
      select coalesce(pg_catalog.jsonb_agg(value-'vpa_text'),'[]'::jsonb) into item
        from pg_catalog.jsonb_array_elements(item);
    end if;
    output:=output||pg_catalog.jsonb_build_object(t,item);
  end loop;
  if pg_catalog.to_regclass('public.money_travel_calendar_links') is not null then
    execute 'select coalesce(pg_catalog.jsonb_agg(pg_catalog.to_jsonb(t)-''user_id''),''[]''::jsonb)
      from public.money_travel_calendar_links t where user_id=$1' into item using owner_id;
    output:=output||pg_catalog.jsonb_build_object('money_travel_calendar_links',item);
  end if;
  return pg_catalog.jsonb_build_object('schemaVersion',1,'exportedAt',pg_catalog.now(),'tables',output,
    'connections',lemma_money.connections(owner_id));
end;
$$;
