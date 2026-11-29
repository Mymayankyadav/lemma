create function lemma_money.recent_rows(p_owner uuid,p_table text,p_order text default 'updated_at desc,id desc',p_limit integer default 50)
returns jsonb language plpgsql stable set search_path = '' as $$
declare payload jsonb;
begin
  -- Table and order are fixed at private call sites. Accept only this exact
  -- catalog and never evaluate a public payload as an identifier.
  if p_table not in ('money_obligations','money_series','money_policies','money_reservations','money_wishlist_items',
    'money_goals','money_review_items','money_proposals','invest_holdings')
    or p_order not in ('updated_at desc,id desc','due_on,id','next_on,id','priority desc,id','created_at desc,id desc')
    or p_limit not between 1 and 100 then raise exception 'Invalid Money projection'; end if;
  execute pg_catalog.format('select coalesce(pg_catalog.jsonb_agg(pg_catalog.to_jsonb(t)-''user_id''),''[]''::jsonb)
    from (select * from public.%I where user_id=$1 order by %s limit $2) t',p_table,p_order)
  into payload using p_owner,p_limit;
  return payload;
end;
$$;
revoke all on function lemma_money.recent_rows(uuid,text,text,integer) from public, anon, authenticated, service_role;

create function lemma_money.supplies(p_owner uuid) returns jsonb
language sql stable set search_path = '' as $$
  select coalesce(pg_catalog.jsonb_agg(pg_catalog.jsonb_build_object('id',s.id,'version',s.version,
    'label',s.label,'itemClass',s.item_class,'area',s.area,'unit',s.unit,'quantity',coalesce(o.quantity,0)::text,
    'observedOn',coalesce(o.observed_on,s.created_at::date),'estimatedQuantity',coalesce(t.estimated,0)::text,
    'dailyRate',s.daily_rate,'reorderAt',s.reorder_at,'expiresOn',s.expires_on,'archived',s.archived,
    'status',case when o.id is null then 'check' when t.estimated<=0 then 'out'
      when t.estimated<=s.reorder_at then 'low'
      when lemma_money.owner_day(p_owner)-o.observed_on>case when s.expires_on is null then 60 else 14 end then 'check'
      else 'enough' end,
    'grade',case when o.id is null then 'missing' when lemma_money.owner_day(p_owner)=o.observed_on then 'reported'
      when lemma_money.owner_day(p_owner)-o.observed_on>case when s.expires_on is null then 60 else 14 end then 'stale'
      else 'estimated' end) order by s.archived,s.area,s.label,s.id),'[]'::jsonb)
  from (select * from public.supply_items where user_id=p_owner order by archived,area,label,id limit 50) s
  left join lateral (
    select * from public.supply_observations where user_id=p_owner and item_id=s.id
      and kind in ('count','level') and observed_on<=lemma_money.owner_day(p_owner)
    order by observed_on desc,observed_at desc,id desc limit 1
  ) o on true
  left join lateral (
    select coalesce(sum(case event.kind when 'purchase' then event.quantity else -event.quantity end),0) as units
    from public.supply_observations event
    where event.user_id=p_owner and event.item_id=s.id and event.kind in ('purchase','use','waste')
      and event.observed_on<=lemma_money.owner_day(p_owner)
      and (o.id is null or (event.observed_on,event.observed_at,event.id)>(o.observed_on,o.observed_at,o.id))
  ) changes on true
  left join lateral (
    select case when s.expires_on<lemma_money.owner_day(p_owner) then 0
      when o.id is not null then greatest(0,o.quantity+changes.units-s.daily_rate*(lemma_money.owner_day(p_owner)-o.observed_on))
      else greatest(0,changes.units) end estimated
  ) t on true;
$$;
revoke all on function lemma_money.supplies(uuid) from public, anon, authenticated, service_role;

create function lemma_money.round_even(p numeric) returns bigint
language sql immutable strict set search_path = '' as $$
  select (case when abs(p)-floor(abs(p))=0.5 then sign(p)*(
    floor(abs(p))+mod(floor(abs(p)),2)) else round(p) end)::bigint;
$$;
revoke all on function lemma_money.round_even(numeric) from public, anon, authenticated, service_role;

create function lemma_money.holding_priced(p_owner uuid,h public.invest_holdings) returns jsonb
language plpgsql stable set search_path = '' as $$
declare
  quote public.invest_prices%rowtype;
  owner_day date:=lemma_money.owner_day(p_owner);
  zone text:=lemma_money.settings(p_owner)->>'timeZone';
  balance_date date:=(h.as_of at time zone zone)::date;
  mark numeric:=h.price;
  valued_at timestamptz:=h.as_of;
  value_minor numeric:=h.value_minor;
  grade text:=h.grade;
  provider_source text;
begin
  if h.kind in ('mutual_fund','stock','etf') then
    select p.* into quote from public.invest_prices p
    join public.invest_instruments i on i.id=p.instrument_id
    where (i.id=h.instrument_id or h.isin is not null and i.isin=h.isin)
      and p.price_on between balance_date and owner_day
      and p.source in ('amfi','exchange','broker','statement')
    order by p.price_on desc,case p.source when 'amfi' then 0 when 'exchange' then 1 when 'broker' then 2 else 3 end,p.id
    limit 1;
    if quote.id is not null then
      mark:=quote.price;
      provider_source:=quote.source;
      value_minor:=case when h.units*quote.price*100 <= 9007199254740991 then lemma_money.round_even(h.units*quote.price*100) end;
      valued_at:=quote.price_on::timestamp at time zone zone;
      if h.grade='confirmed' then grade:='derived'; end if;
    end if;
  end if;
  if value_minor is null then grade:='missing';
  elsif grade in ('confirmed','derived') and owner_day-(valued_at at time zone zone)::date>
      (case when h.kind in ('epf','ppf') then 400 when h.kind='fd' then 35 else 7 end) then grade:='stale';
  end if;
  return (pg_catalog.to_jsonb(h)-'user_id') || pg_catalog.jsonb_build_object('units',h.units::text,'price',mark::text,
    'grade',grade,'value_minor',value_minor,'as_of',valued_at,'priceSource',provider_source);
end;
$$;
revoke all on function lemma_money.holding_priced(uuid,public.invest_holdings) from public, anon, authenticated, service_role;

create function lemma_money.holdings(p_owner uuid) returns jsonb
language sql stable set search_path = '' as $$
  select coalesce(pg_catalog.jsonb_agg(row.data order by (row.data->>'value_minor')::numeric desc nulls last,row.id),'[]'::jsonb)
  from (
    select h.id,lemma_money.holding_priced(p_owner,h) data
    from public.invest_holdings h where h.user_id=p_owner
    order by (lemma_money.holding_priced(p_owner,h)->>'value_minor')::numeric desc nulls last,h.id limit 50
  ) row;
$$;
revoke all on function lemma_money.holdings(uuid) from public, anon, authenticated, service_role;

create function lemma_money.investment_value(p_owner uuid) returns jsonb
language sql stable set search_path = '' as $$
  with placed as materialized (
    select lemma_money.holding_priced(p_owner,h) data from public.invest_holdings h where user_id=p_owner
  )
  select lemma_money.fact(case when bool_or(data->>'value_minor' is null) then null
      else sum((data->>'value_minor')::numeric) end,
    case when count(*)=0 or bool_or(data->>'grade'='missing') then 'missing'
      when bool_or(data->>'grade'='stale') then 'stale'
      when bool_and(data->>'grade' in ('confirmed','derived')) then 'derived'
      when bool_or(data->>'grade'='estimated') then 'estimated' else 'reported' end,
    coalesce(min((data->>'as_of')::timestamptz),pg_catalog.now()),array['portfolio-holdings'])
    from placed;
$$;
revoke all on function lemma_money.investment_value(uuid) from public, anon, authenticated, service_role;

create function lemma_money.proof_json(d public.money_decisions) returns jsonb
language sql immutable set search_path = '' as $$
  select d.proof || pg_catalog.jsonb_build_object('id',d.id,'version',d.version,'code','#'||d.decision_no,
    'chosenKey',d.chosen_key,'status',d.status,'outcome',d.outcome);
$$;
revoke all on function lemma_money.proof_json(public.money_decisions) from public, anon, authenticated, service_role;

create function lemma_money.import_json(p_owner uuid,b public.money_import_batches,p_limit integer default 100) returns jsonb
language sql stable set search_path = '' as $$
  select pg_catalog.jsonb_build_object('id',b.id,'version',b.version,'accountId',b.account_id,
    'fileName',b.file_name,'fileHash',b.file_hash,'template',b.template,'status',b.status,
    'openingMinor',b.opening_minor,'closingMinor',b.closing_minor,'fromOn',b.from_on,'toOn',b.to_on,
    'proofs',b.proofs,'createdAt',b.created_at,
    'summary',(select pg_catalog.jsonb_build_object('rowCount',count(*),
      'creditMinor',coalesce(sum(greatest(o.amount_minor,0)),0),'debitMinor',coalesce(sum(-least(o.amount_minor,0)),0),
      'linkedCount',count(*) filter(where r.disposition='link'),'newCount',count(*) filter(where r.disposition='create'),
      'ignoredCount',count(*) filter(where r.disposition='ignore'),'reviewCount',count(*) filter(where r.disposition='review'))
      from public.money_import_rows r join public.money_observations o on o.user_id=r.user_id and o.id=r.observation_id
      where r.user_id=p_owner and r.batch_id=b.id),
    'nextCursor',case when exists(select 1 from public.money_import_rows r where r.user_id=p_owner and r.batch_id=b.id
      and r.row_number>p_limit) then 'ir1:'||b.id||':'||p_limit end,
    'rows',coalesce((select pg_catalog.jsonb_agg(
      pg_catalog.jsonb_build_object('id',r.id,'valueOn',o.value_on,'amountMinor',o.amount_minor,
        'balanceMinor',o.balance_after_minor,'narrationText',coalesce(o.counterparty_text,''),
        'reference',o.ref_text,'disposition',r.disposition,'linkedEntryId',coalesce(r.linked_entry_id,r.created_entry_id))
      order by r.row_number)
      from (select * from public.money_import_rows where user_id=p_owner and batch_id=b.id order by row_number limit p_limit) r
      join public.money_observations o on o.user_id=r.user_id and o.id=r.observation_id),'[]'::jsonb));
$$;
revoke all on function lemma_money.import_json(uuid,public.money_import_batches,integer) from public, anon, authenticated, service_role;

create function public.money_import_read(p_id uuid,p_after text default null,p_limit integer default 50) returns jsonb
language plpgsql stable security definer set search_path = '' as $$
declare
  owner_id uuid:=lemma_money.owner();
  output jsonb;
  after_row integer:=0;
begin
  if p_after is not null then
    if p_after !~ '^ir1:[0-9a-f-]{36}:[0-9]{1,4}$' or split_part(p_after,':',2)<>p_id::text then
      raise exception 'Import cursor belongs to another batch' using errcode='22023';
    end if;
    after_row:=split_part(p_after,':',3)::integer;
  end if;
  if p_limit is null or p_limit not between 1 and 50 then
    raise exception 'Use an import page size between 1 and 50' using errcode='22023';
  end if;
  select lemma_money.import_json(owner_id,b,0) ||
    pg_catalog.jsonb_build_object(
      'nextCursor',case when exists(select 1 from public.money_import_rows where user_id=owner_id
        and batch_id=p_id and row_number>after_row+p_limit) then 'ir1:'||p_id||':'||(after_row+p_limit) end,
      'rows',coalesce((select pg_catalog.jsonb_agg(pg_catalog.jsonb_build_object(
      'id',r.id,'valueOn',o.value_on,'amountMinor',o.amount_minor,'balanceMinor',o.balance_after_minor,
      'narrationText',coalesce(o.counterparty_text,''),'reference',o.ref_text,'disposition',r.disposition,
      'linkedEntryId',coalesce(r.linked_entry_id,r.created_entry_id),'rowNumber',r.row_number) order by r.row_number)
      from (select * from public.money_import_rows where user_id=owner_id and batch_id=p_id and row_number>after_row
        order by row_number limit p_limit) r join public.money_observations o on o.user_id=r.user_id and o.id=r.observation_id
    ),'[]'::jsonb)) into output
  from public.money_import_batches b where b.user_id=owner_id and b.id=p_id;
  return output;
end;
$$;
revoke all on function public.money_import_read(uuid,text,integer) from public, anon, authenticated, service_role;
grant execute on function public.money_import_read(uuid,text,integer) to authenticated;

create function lemma_money.overview(p_owner uuid) returns jsonb
language sql stable set search_path = '' as $$
  select pg_catalog.jsonb_build_object(
    'asOf',pg_catalog.now(),'watermark',lemma_money.watermark(p_owner),'mode','live','settings',lemma_money.settings(p_owner),
    'availableNow',lemma_money.available_now(p_owner),'investmentValue',lemma_money.investment_value(p_owner),
    'safeToSpend',lemma_money.safe_to_spend(p_owner),'forecast',lemma_money.forecast(p_owner),
    'accounts',lemma_money.accounts(p_owner));
$$;
revoke all on function lemma_money.overview(uuid) from public, anon, authenticated, service_role;

create function public.money_overview_read() returns jsonb
language plpgsql stable security definer set search_path = '' as $$
begin
  return lemma_money.overview(lemma_money.owner());
end;
$$;
revoke all on function public.money_overview_read() from public, anon, authenticated, service_role;
grant execute on function public.money_overview_read() to authenticated;

create function public.money_snapshot() returns jsonb
language plpgsql stable security definer set search_path = '' as $$
declare owner_id uuid:=lemma_money.owner();
begin
  return lemma_money.overview(owner_id) || pg_catalog.jsonb_build_object(
    'categoryRules',lemma_money.category_rule_payload(owner_id,false),
    'entries',lemma_money.entries_page(owner_id,'{}',null,50) -> 'items',
    'categories',coalesce((select pg_catalog.jsonb_agg(pg_catalog.jsonb_build_object('id',c.id,'label',c.label_text,
      'essential',c.need='essential','key',c.key) order by c.label_text,c.id)
      from (select * from public.money_categories where user_id=owner_id and not archived order by label_text,id limit 100) c),'[]'::jsonb),
    'evidence',coalesce((select pg_catalog.jsonb_agg(pg_catalog.jsonb_build_object('id',o.id,'kind',
      case o.kind when 'statement_row' then 'statement' when 'card_row' then 'statement' when 'cas_txn' then 'cas' when 'cas_holding' then 'cas'
       when 'api_holding' then 'provider' when 'sms' then 'sms' when 'notification' then 'notification'
       when 'receipt' then 'receipt' when 'receipt_line' then 'receipt' else 'manual' end,
      'grade',o.grade,'asOf',o.observed_at,'label',coalesce(o.counterparty_text,o.kind),'accountId',o.account_id,'hash',o.raw_hash)
      order by o.observed_at desc,o.id desc)
      from (select * from public.money_observations where user_id=owner_id order by observed_at desc,id desc limit 50) o),'[]'::jsonb),
    'obligations',lemma_money.recent_rows(owner_id,'money_obligations','due_on,id'),
    'series',lemma_money.recent_rows(owner_id,'money_series','next_on,id'),
    'envelopes',lemma_money.envelopes(owner_id,lemma_money.owner_day(owner_id)),
    'policies',lemma_money.recent_rows(owner_id,'money_policies'),
    'reservations',lemma_money.recent_rows(owner_id,'money_reservations','due_on,id'),
    'wishlist',lemma_money.recent_rows(owner_id,'money_wishlist_items'),
    'supplies',lemma_money.supplies(owner_id),
    'shoppingList',coalesce((select pg_catalog.jsonb_agg(pg_catalog.jsonb_build_object(
      'id',l.id,'version',l.version,'supplyId',l.item_id,'title',i.label,'status',l.status,
      'quantity',l.quantity::text,'neededOn',l.needed_on) order by l.needed_on nulls last,l.created_at,l.id)
      from (select * from public.supply_list_items where user_id=owner_id order by needed_on nulls last,created_at,id limit 50) l
      join public.supply_items i on i.user_id=l.user_id and i.id=l.item_id),'[]'::jsonb),
    'holdings',lemma_money.holdings(owner_id),
    'investPlans',coalesce((select pg_catalog.jsonb_agg(lemma_money.plan_public(p) order by p.created_at desc,p.id desc)
      from (select * from public.invest_plans where user_id=owner_id order by created_at desc,id desc limit 50) p),'[]'::jsonb),
    'investTargets',(select pg_catalog.to_jsonb(t)-'user_id' from public.invest_targets t where t.user_id=owner_id),
    'goals',lemma_money.recent_rows(owner_id,'money_goals','priority desc,id'),
    'experiments',coalesce((select pg_catalog.jsonb_agg(lemma_money.money_experiment_json(e) order by e.created_at desc,e.id desc)
      from (select * from public.money_experiments where user_id=owner_id order by created_at desc,id desc limit 50) e),'[]'::jsonb),
    'decisions',coalesce((select pg_catalog.jsonb_agg(lemma_money.proof_json(d) order by d.created_at desc,d.id desc)
      from (select * from public.money_decisions where user_id=owner_id order by created_at desc,id desc limit 50) d),'[]'::jsonb),
    'proposals',lemma_money.recent_rows(owner_id,'money_proposals','created_at desc,id desc'),
    'connections',lemma_money.connections(owner_id),
    'payees',coalesce((select pg_catalog.jsonb_agg(pg_catalog.jsonb_build_object(
      'id',p.id,'version',p.version,'label',p.label,'source',p.source) order by p.label,p.id)
      from (select * from public.money_payees where user_id=owner_id order by label,id limit 50) p),'[]'::jsonb),
    'imports',coalesce((select pg_catalog.jsonb_agg(lemma_money.import_json(owner_id,b,50) order by b.created_at desc,b.id desc)
      from (select * from public.money_import_batches where user_id=owner_id order by created_at desc,id desc limit 10) b),'[]'::jsonb),
    'notices',coalesce((select pg_catalog.jsonb_agg(pg_catalog.jsonb_build_object('id',r.id,'label',r.label,
      'detail',r.detail,'href',case when r.kind in ('reconcile_difference','parse_uncertain') then '/money/imports' else '/money/spend' end,'severity','warning') order by r.priority desc,r.id)
      from (select * from public.money_review_items where user_id=owner_id and status='open' order by priority desc,id limit 5) r),'[]'::jsonb));
end;
$$;
revoke all on function public.money_snapshot() from public, anon, authenticated, service_role;
grant execute on function public.money_snapshot() to authenticated;

create function public.money_today_card() returns jsonb
language plpgsql stable security definer set search_path = '' as $$
declare
  owner_id uuid:=lemma_money.owner();
  settings jsonb:=lemma_money.settings(owner_id);
  hidden boolean:=(settings ->> 'hideOnToday')::boolean;
begin
  return pg_catalog.jsonb_build_object('availableNow',case when not hidden then lemma_money.available_now(owner_id) end,
    'safeToSpend',case when not hidden then lemma_money.safe_to_spend(owner_id) end,
    'urgent',case when not hidden then (select pg_catalog.jsonb_build_object('label',o.label,
      'dueOn',o.due_on,'amountMinor',o.amount_minor,'href','/money/bills')
      from public.money_obligations o where o.user_id=owner_id and o.status='scheduled' and o.kind<>'income'
        and o.due_on<=lemma_money.owner_day(owner_id)+7 order by o.due_on,o.id limit 1) end,
    'hidden',hidden,'blurAmounts',(settings ->> 'blurAmounts')::boolean,'asOf',pg_catalog.now());
end;
$$;
revoke all on function public.money_today_card() from public, anon, authenticated, service_role;
grant execute on function public.money_today_card() to authenticated;

create function public.money_home_summary(p_include_exam boolean default false) returns jsonb
language plpgsql stable security invoker set search_path = '' as $$
declare summary jsonb;
begin
  summary:=case when p_include_exam then public.exam_home_summary() else public.home_summary() end;
  return coalesce(summary,'{}'::jsonb)||pg_catalog.jsonb_build_object('money',public.money_today_card());
end;
$$;
revoke all on function public.money_home_summary(boolean) from public, anon, authenticated, service_role;
grant execute on function public.money_home_summary(boolean) to authenticated;

create function public.money_export() returns jsonb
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
    'money_envelopes','money_policies','money_wishlist_items','money_snapshots','money_decisions','money_experiments','money_forecast_runs',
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
  return pg_catalog.jsonb_build_object('schemaVersion',1,'exportedAt',pg_catalog.now(),'tables',output,
    'connections',lemma_money.connections(owner_id));
end;
$$;
revoke all on function public.money_export() from public, anon, authenticated, service_role;
grant execute on function public.money_export() to authenticated;
