-- Optional statement details stay attached to the same versioned card payment
-- already used by Bills, reminders and the forecast event list.
alter table public.money_obligations
  add column statement_on date,
  add column minimum_due_minor bigint,
  add column unbilled_minor bigint,
  add column unbilled_on date,
  add constraint money_card_statement_values check (
    (statement_on is null or (kind='card_due' and account_id is not null and statement_on<=due_on))
    and (minimum_due_minor is null or (statement_on is not null and minimum_due_minor between 0 and amount_minor))
    and ((unbilled_minor is null and unbilled_on is null) or (
      statement_on is not null and unbilled_minor is not null and unbilled_on is not null
      and unbilled_minor between 0 and 9007199254740991 and unbilled_on>=statement_on))
  );

create unique index money_card_statement_cycle on public.money_obligations(user_id,account_id,statement_on)
  where statement_on is not null;

create index money_balanced_reconciliation_period on public.money_reconciliations(user_id,account_id,period_to desc)
  where status='balanced';

create or replace function lemma_money.account_balance(p_owner uuid,p_account public.money_accounts,p_on date) returns jsonb
language plpgsql stable set search_path = '' as $$
declare
  observation public.money_balance_observations%rowtype;
  last_grade text;
  last_time timestamptz;
  booked numeric;
  available numeric;
  later numeric;
  pending_debits numeric;
  zone text := lemma_money.settings(p_owner) ->> 'timeZone';
  freshness integer;
  source_label text;
  with_entries boolean;
  with_manual boolean;
  pending_entry boolean;
  pending_manual boolean;
  statement_through date;
begin
  select * into observation from public.money_balance_observations
    where user_id=p_owner and account_id=p_account.id and as_of<=pg_catalog.now()
    order by as_of desc,case grade when 'confirmed' then 0 when 'alert' then 1 else 2 end,id desc limit 1;
  select coalesce(sum(p.amount_minor),0),max(e.updated_at),
    case when bool_or(e.grade='reported') then 'reported' when bool_or(e.grade='alert') then 'alert'
      when count(*)>0 and bool_and(e.grade='confirmed') then 'derived' when count(*)>0 then 'estimated' else 'missing' end,
    count(*)>0,coalesce(bool_or(e.grade='reported'),false)
  into booked,last_time,last_grade,with_entries,with_manual
  from public.money_postings p join public.money_entries e on e.user_id=p.user_id and e.id=p.entry_id
  where p.user_id=p_owner and p.account_id=p_account.id and e.value_on<=p_on and e.posted_at is not null;
  if observation.id is not null then
    select coalesce(sum(p.amount_minor),0),count(*)>0,coalesce(bool_or(e.grade='reported'),false)
      into later,with_entries,with_manual from public.money_postings p
    join public.money_entries e on e.user_id=p.user_id and e.id=p.entry_id
    where p.user_id=p_owner and p.account_id=p_account.id and e.value_on<=p_on and e.posted_at is not null
      and (e.value_on>(observation.as_of at time zone zone)::date
        or e.value_on=(observation.as_of at time zone zone)::date and coalesce(e.occurred_at,
          case when e.created_via in ('app','mcp_money') and e.kind<>'opening' then e.created_at end)>observation.as_of);
    available := coalesce(observation.available_minor,observation.ledger_minor)+later;
    booked := coalesce(observation.ledger_minor+later,booked);
    last_grade := case when later<>0 then
      case when observation.grade='confirmed' and last_grade='derived' then 'derived' else 'estimated' end
      else observation.grade end;
    freshness := case when p_account.kind in ('epf','ppf') then 400 when p_account.liquidity='market' then 7
      when p_account.coverage in ('sms_complete','sms_partial','api') then 3 else 35 end;
    if last_grade in ('confirmed','derived') and observation.as_of<pg_catalog.now()-pg_catalog.make_interval(days=>freshness) then
      last_grade:='stale';
    end if;
    last_time:=observation.as_of;
    source_label:=case observation.source
      when 'statement_open' then 'statement' when 'statement_close' then 'statement' when 'passbook' then 'statement'
      when 'sms' then 'alert' when 'notification' then 'alert' when 'api' then 'provider' else 'manual' end;
    if source_label='statement' then statement_through:=(observation.as_of at time zone zone)::date; end if;
  elsif last_grade<>'missing' then
    available:=booked;
    source_label:=case when last_grade='alert' then 'alert' else 'ledger' end;
    select max(r.period_to) into statement_through from public.money_reconciliations r
      join public.money_import_batches batch on batch.user_id=r.user_id and batch.id=r.batch_id
      where r.user_id=p_owner and r.account_id=p_account.id and r.status='balanced'
        and batch.status='committed' and r.period_to<=p_on;
  end if;
  if observation.available_minor is null then
    select coalesce(sum(least(p.amount_minor,0)),0),
      coalesce(bool_or(p.amount_minor<0),false),coalesce(bool_or(p.amount_minor<0 and e.grade='reported'),false)
      into pending_debits,pending_entry,pending_manual
    from public.money_postings p join public.money_entries e on e.user_id=p.user_id and e.id=p.entry_id
    where p.user_id=p_owner and p.account_id=p_account.id and e.value_on<=p_on and e.status='pending';
    available:=available+pending_debits;
    with_entries:=with_entries or pending_entry;
    with_manual:=with_manual or pending_manual;
  end if;
  return pg_catalog.jsonb_build_object(
    'balanceMinor',case when abs(booked)<=9007199254740991 then booked end,
    'availableMinor',case when abs(available)<=9007199254740991 then available end,
    'asOf',coalesce(last_time,p_account.created_at),'grade',last_grade,
    'balanceSource',source_label,'balanceIncludesEntries',with_entries,'balanceIncludesManual',with_manual,
    'statementThrough',statement_through);
end;
$$;
create or replace function lemma_money.command_domain(p_owner uuid,p_resource text,p_op text,p_id uuid,p_expected integer,
    p_patch jsonb,p_source text,p_client text)
returns jsonb language plpgsql set search_path = '' as $$
declare
  table_name text := case p_resource when 'money_wishlist' then 'money_wishlist_items' when 'invest_goals' then 'money_goals'
    else p_resource end;
  patch_keys text[];
  normalized jsonb;
  card_payment public.money_obligations%rowtype;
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
    when 'money_obligations' then array['label','dueOn','amountMinor','accountId','kind','autopay','seriesId',
      'statementOn','minimumDueMinor','unbilledMinor','unbilledOn']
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
  if table_name='money_obligations' and p_op in ('create','update') then
    if not is_create then
      select * into card_payment from public.money_obligations where user_id=p_owner and id=p_id for update;
      perform lemma_money.require_version(card_payment.version,p_expected);
    end if;
    if normalized ?| array['statement_on','minimum_due_minor','unbilled_minor','unbilled_on'] and p_source<>'app' then
      raise exception 'Record card statement details in Lemma' using errcode='42501';
    end if;
    card_payment:=pg_catalog.jsonb_populate_record(card_payment,normalized);
    if card_payment.statement_on is not null then
      if card_payment.statement_on>today or card_payment.unbilled_on>today then
        raise exception 'Card statement observations cannot be future dated' using errcode='22023';
      end if;
      if not exists(select 1 from public.money_accounts where user_id=p_owner and id=card_payment.account_id
        and kind='credit_card' and status='active') then
        raise exception 'Choose an active credit card' using errcode='22023';
      end if;
    end if;
  end if;
  if normalized='{}'::jsonb then raise exception 'Provide a Money field to update' using errcode='22023'; end if;
  result:=lemma_money.write_versioned(p_owner,table_name,p_id,p_expected,normalized,is_create);
  return result;
end;
$$;