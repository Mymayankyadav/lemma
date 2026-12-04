create function lemma_money.decimal(p jsonb,p_key text,p_required boolean default true)
returns numeric language plpgsql immutable set search_path = '' as $$
declare v text := p ->> p_key;
begin
  if v is null and not p_required then return null; end if;
  if v is null or v !~ '^(0|[1-9][0-9]{0,13})(\.[0-9]{1,10})?$' then
    raise exception '% must be a nonnegative decimal',p_key using errcode='22023';
  end if;
  return v::numeric;
end;
$$;
revoke all on function lemma_money.decimal(jsonb,text,boolean) from public, anon, authenticated, service_role;

create function lemma_money.translated_patch(p jsonb,p_fields text[]) returns jsonb
language plpgsql immutable set search_path = '' as $$
declare
  key text;
  val jsonb;
  renamed text;
  result jsonb:='{}'::jsonb;
begin
  perform lemma_money.only_keys(p,p_fields,'patch');
  for key,val in select * from pg_catalog.jsonb_each(p) loop
    renamed:=lower(pg_catalog.regexp_replace(key,'([A-Z])','_'||chr(92)||'1','g'));
    if key in ('label','title','area','unit','itemClass','vpa','source') then
      val:=pg_catalog.to_jsonb(lemma_money.text_value(p,key,case key when 'title' then 200 when 'unit' then 24
        when 'area' then 60 when 'vpa' then 160 else 120 end));
    elsif key like '%Minor' then
      val:=pg_catalog.to_jsonb(lemma_money.minor(p,key,false));
    elsif key like '%On' or key in ('lockedUntil') then
      val:=pg_catalog.to_jsonb(lemma_money.civil_date(p,key));
    elsif key='asOf' then
      val:=pg_catalog.to_jsonb(lemma_money.instant(p,key));
    elsif key in ('units','price','dailyRate','reorderAt','quantity','annualRate') then
      val:=pg_catalog.to_jsonb(lemma_money.decimal(p,key,false));
    elsif key in ('autopay','enabled','hard','rollover','includeLocked','blurAmounts','hideOnToday','countExpectedIncome','intakeEnabled','remindersEnabled')
      and pg_catalog.jsonb_typeof(val) is distinct from 'boolean' then
      raise exception '% must be true or false',key using errcode='22023';
    end if;
    result:=result||pg_catalog.jsonb_build_object(renamed,val);
  end loop;
  return result;
end;
$$;
revoke all on function lemma_money.translated_patch(jsonb,text[]) from public, anon, authenticated, service_role;

create function lemma_money.write_versioned(p_owner uuid,p_table text,p_id uuid,p_expected integer,p_patch jsonb,p_create boolean)
returns jsonb language plpgsql set search_path = '' as $$
declare
  prior jsonb;
  next_row jsonb;
  columns text;
  fields text;
  assignments text;
begin
  if p_table not in ('money_obligations','money_series','money_reservations','money_envelopes','money_policies',
    'money_wishlist_items','money_review_items','supply_items','supply_list_items','invest_holdings','money_goals',
    'invest_targets','invest_plans','money_payees','money_interest_rules') or p_patch ?| array['id','user_id','version','created_at','updated_at'] then
    raise exception 'Invalid Money command target' using errcode='22023';
  end if;
  select pg_catalog.string_agg(pg_catalog.format('%I',key),',' order by key),
    pg_catalog.string_agg(pg_catalog.format('n.%I',key),',' order by key),
    pg_catalog.string_agg(pg_catalog.format('%1$I=n.%1$I',key),',' order by key)
    into columns,fields,assignments from pg_catalog.jsonb_object_keys(p_patch) k(key);
  if p_create then
    perform lemma_money.require_version(0,p_expected);
    execute pg_catalog.format('insert into public.%1$I as t (id,user_id,%2$s)
      select $1,$2,%3$s from pg_catalog.jsonb_populate_record(null::public.%1$I,$3) n returning to_jsonb(t)',
      p_table,columns,fields) into next_row using p_id,p_owner,p_patch;
  else
    execute pg_catalog.format('select to_jsonb(t) from public.%I t where user_id=$1 and id=$2 for update',p_table)
      into prior using p_owner,p_id;
    perform lemma_money.require_version((prior ->> 'version')::integer,p_expected);
    execute pg_catalog.format('update public.%1$I t set %2$s,version=t.version+1,updated_at=pg_catalog.now()
      from pg_catalog.jsonb_populate_record(null::public.%1$I,$3) n
      where t.user_id=$1 and t.id=$2 returning to_jsonb(t)',p_table,assignments)
      into next_row using p_owner,p_id,p_patch;
  end if;
  return pg_catalog.jsonb_build_object('changed',pg_catalog.jsonb_build_array(lemma_money.change(
    p_table,p_id,(next_row ->> 'version')::integer)),'before',prior,'after',next_row);
end;
$$;
revoke all on function lemma_money.write_versioned(uuid,text,uuid,integer,jsonb,boolean) from public, anon, authenticated, service_role;

create function lemma_money.settings_update(p_owner uuid,p_expected integer,p_patch jsonb) returns jsonb
language plpgsql set search_path = '' as $$
declare
  prior public.money_settings%rowtype;
  patched public.money_settings%rowtype;
  updated public.money_settings%rowtype;
  normalized jsonb;
begin
  normalized:=lemma_money.translated_patch(p_patch,array['currency','timeZone','reserveMinor','certainty','horizonDays',
    'countExpectedIncome','blurAmounts','hideOnToday','retentionYears','engine','intakeEnabled','remindersEnabled','reviewDay',
    'upiHandoffCapMinor','upiDailyCapMinor']);
  if normalized='{}'::jsonb then raise exception 'Provide a setting to update' using errcode='22023'; end if;
  if p_patch ? 'timeZone' and not exists(select 1 from pg_catalog.pg_timezone_names where name=p_patch ->> 'timeZone') then
    raise exception 'Choose a supported time zone' using errcode='22023';
  end if;
  insert into public.money_settings(user_id) values(p_owner) on conflict(user_id) do nothing;
  select * into prior from public.money_settings where user_id=p_owner for update;
  perform lemma_money.require_version(prior.version,p_expected);
  patched:=pg_catalog.jsonb_populate_record(prior,normalized);
  update public.money_settings set currency=patched.currency,time_zone=patched.time_zone,
    reserve_minor=patched.reserve_minor,certainty=patched.certainty,horizon_days=patched.horizon_days,
    count_expected_income=patched.count_expected_income,blur_amounts=patched.blur_amounts,
    hide_on_today=patched.hide_on_today,retention_years=patched.retention_years,engine=patched.engine,
    intake_enabled=patched.intake_enabled,reminders_enabled=patched.reminders_enabled,review_day=patched.review_day,
    upi_handoff_cap_minor=patched.upi_handoff_cap_minor,upi_daily_cap_minor=patched.upi_daily_cap_minor,
    version=version+1,updated_at=pg_catalog.now()
    where user_id=p_owner returning * into updated;
  return pg_catalog.jsonb_build_object('changed',pg_catalog.jsonb_build_array(lemma_money.change('money_settings',
    p_owner,updated.version)),'before',pg_catalog.to_jsonb(prior),'after',pg_catalog.to_jsonb(updated));
end;
$$;
revoke all on function lemma_money.settings_update(uuid,integer,jsonb) from public, anon, authenticated, service_role;

create function lemma_money.command_supplies(p_owner uuid,p_resource text,p_op text,p_id uuid,p_expected integer,p_patch jsonb,p_source text)
returns jsonb language plpgsql set search_path = '' as $$
declare
  item public.supply_items%rowtype;
  obs_id uuid;
  item_id uuid;
  date_value date;
  result jsonb;
begin
  if p_op='observe' then
    perform lemma_money.only_keys(p_patch,array['itemId','quantity','observedOn','kind','noteText'],'patch');
    item_id:=case when p_resource='supply_items' then p_id else (p_patch ->> 'itemId')::uuid end;
    select * into item from public.supply_items where user_id=p_owner and id=item_id and not archived for update;
    if not found then raise exception 'Supply item not found' using errcode='P0002'; end if;
    perform lemma_money.require_version(case when p_resource='supply_items' then item.version else 0 end,p_expected);
    date_value:=lemma_money.civil_date(p_patch,'observedOn',lemma_money.owner_day(p_owner));
    if date_value>lemma_money.owner_day(p_owner) then raise exception 'Supply observations cannot be future dated' using errcode='22023'; end if;
    insert into public.supply_observations(id,user_id,item_id,quantity,observed_on,kind,note_text,created_via)
    values(case when p_resource='supply_observations' then p_id else pg_catalog.gen_random_uuid() end,p_owner,item_id,
      lemma_money.decimal(p_patch,'quantity'),date_value,coalesce(p_patch ->> 'kind','count'),
      lemma_money.text_value(p_patch,'noteText',120),p_source) returning id into obs_id;
    update public.supply_items set version=version+1,updated_at=pg_catalog.now() where user_id=p_owner and id=item_id;
    return pg_catalog.jsonb_build_object('changed',pg_catalog.jsonb_build_array(
      lemma_money.change('supply_items',item_id,item.version+1),lemma_money.change('supply_observations',obs_id,1)));
  end if;
  if p_op='archive' then
    perform lemma_money.only_keys(p_patch,array[]::text[],'patch');
    return lemma_money.write_versioned(p_owner,'supply_items',p_id,p_expected,'{"archived":true}',false);
  end if;
  perform lemma_money.only_keys(p_patch,array['label','area','unit','itemClass','dailyRate','reorderAt','quantity','observedOn','expiresOn'],'patch');
  result:=lemma_money.write_versioned(p_owner,'supply_items',p_id,p_expected,lemma_money.translated_patch(
    p_patch-array['quantity','observedOn'],array['label','area','unit','itemClass','dailyRate','reorderAt','expiresOn']),p_op='create');
  if p_patch ? 'quantity' then
    date_value:=lemma_money.civil_date(p_patch,'observedOn',lemma_money.owner_day(p_owner));
    if date_value>lemma_money.owner_day(p_owner) then raise exception 'Supply observations cannot be future dated' using errcode='22023'; end if;
    insert into public.supply_observations(user_id,item_id,quantity,observed_on,created_via)
    values(p_owner,p_id,lemma_money.decimal(p_patch,'quantity'),date_value,p_source) returning id into obs_id;
    result:=pg_catalog.jsonb_set(result,'{changed}',result -> 'changed' || pg_catalog.jsonb_build_array(
      lemma_money.change('supply_observations',obs_id,1)));
  end if;
  return result;
end;
$$;
revoke all on function lemma_money.command_supplies(uuid,text,text,uuid,integer,jsonb,text) from public, anon, authenticated, service_role;

create function lemma_money.enqueue_forecast(p_owner uuid) returns void
language sql set search_path = '' as $$
  insert into public.money_jobs(user_id,kind,idempotency_key,not_before)
  values(p_owner,'forecast','forecast:'||lemma_money.watermark(p_owner),pg_catalog.now()+interval '1 minute')
  on conflict(user_id,idempotency_key) do nothing;
$$;
revoke all on function lemma_money.enqueue_forecast(uuid) from public, anon, authenticated, service_role;

create function lemma_money.command_domain(p_owner uuid,p_resource text,p_op text,p_id uuid,p_expected integer,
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
revoke all on function lemma_money.command_domain(uuid,text,text,uuid,integer,jsonb,text,text) from public, anon, authenticated, service_role;

create function public.supply_command(p jsonb) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare owner_id uuid:=lemma_money.owner();
begin
  if p->>'resource' not in ('supply_items','supply_observations','supply_list_items') then
    raise exception 'Use a supplies resource' using errcode='22023';
  end if;
  return lemma_money.command(owner_id,p,'app',null);
end;
$$;
revoke all on function public.supply_command(jsonb) from public, anon, authenticated, service_role;
grant execute on function public.supply_command(jsonb) to authenticated;

create function public.invest_command(p jsonb) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare owner_id uuid:=lemma_money.owner();
begin
  if p->>'resource' not in ('invest_holdings','invest_trades','invest_goals','money_goals','invest_targets','invest_plans') then
    raise exception 'Use an investments resource' using errcode='22023';
  end if;
  return lemma_money.command(owner_id,p,'app',null);
end;
$$;
revoke all on function public.invest_command(jsonb) from public, anon, authenticated, service_role;
grant execute on function public.invest_command(jsonb) to authenticated;
