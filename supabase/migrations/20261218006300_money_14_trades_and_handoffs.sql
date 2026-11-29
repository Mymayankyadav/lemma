create function lemma_money.record_trade(p_owner uuid,p_id uuid,p_expected integer,p jsonb,p_source text,p_client text)
returns jsonb language plpgsql set search_path = '' as $$
<<local_state>>
declare
  h public.invest_holdings%rowtype;
  cash_account public.money_accounts%rowtype;
  invest_account public.money_accounts%rowtype;
  lot public.invest_lots%rowtype;
  trade_date date:=lemma_money.civil_date(p,'tradeOn');
  side text:=p->>'side';
  units numeric:=lemma_money.decimal(p,'units');
  price numeric:=lemma_money.decimal(p,'price');
  gross bigint:=lemma_money.round_even(units*price*100);
  fee bigint:=coalesce(lemma_money.minor(p,'feeMinor',false),0);
  pending numeric:=units;
  cost_basis bigint:=0;
  used_units numeric;
  recorded_units numeric:=0;
  used_cost bigint;
  total_proceeds bigint:=0;
  lot_proceeds bigint;
  proceeds bigint;
  calculated_minor bigint;
  entry_id uuid:=pg_catalog.gen_random_uuid();
  changes jsonb;
  splits jsonb:='[]';
begin
  perform lemma_money.require_version(0,p_expected);
  perform lemma_money.only_keys(p,array['holdingId','cashAccountId','side','tradeOn','units','price','feeMinor','sourceRefHash'],'trade');
  if p_source='mcp_money' or p_source<>'import' and p ? 'sourceRefHash' or side is null or side not in ('buy','sell') or units<=0 or price<=0
    or fee<0 or gross<=0 or trade_date is null or trade_date>lemma_money.owner_day(p_owner) or fee>=gross then
    raise exception 'Enter a valid manual trade, amount, price, and completed date' using errcode='22023';
  end if;
  select * into h from public.invest_holdings where user_id=p_owner and id=(p->>'holdingId')::uuid for update;
  select * into cash_account from public.money_accounts where user_id=p_owner and id=(p->>'cashAccountId')::uuid
    and status='active' and liquidity in ('liquid','near_liquid') for update;
  select * into invest_account from public.money_accounts where user_id=p_owner and id=h.account_id
    and status='active' and liquidity in ('market','locked','near_liquid') for update;
  if h.id is null or cash_account.id is null or invest_account.id is null or cash_account.id=invest_account.id
    or trade_date<greatest(cash_account.opened_on,invest_account.opened_on) then
    raise exception 'Choose owned investment and settlement accounts' using errcode='22023';
  end if;
  if exists(select 1 from public.invest_trades t where t.user_id=p_owner and t.holding_id=h.id and t.trade_on>trade_date) then
    raise exception 'Record acquisition history before later trades for this holding' using errcode='22023';
  end if;
  select coalesce(sum(quantity_open),0),coalesce(sum(cost_minor),0) into recorded_units,cost_basis
    from public.invest_lots where user_id=p_owner and holding_id=h.id;
  if recorded_units<>h.units or cost_basis<>h.cost_minor then
    raise exception 'Opening lots are required before trading a manually entered holding' using errcode='22023';
  end if;
  if side='sell' and units>h.units then raise exception 'Trade exceeds available units' using errcode='22023'; end if;
  cost_basis:=case when side='buy' then gross else 0 end;
  proceeds:=gross-fee;

  insert into public.money_entries(id,user_id,kind,value_on,merchant_text,created_via,created_by_client)
    values(entry_id,p_owner,case side when 'buy' then 'invest_buy' else 'invest_sell' end,trade_date,h.label,p_source,p_client);
  insert into public.invest_trades(id,user_id,holding_id,entry_id,side,trade_on,units,price,gross_minor,fee_minor,source_ref_hash)
    values(p_id,p_owner,h.id,entry_id,side,trade_date,units,price,gross,fee,p->>'sourceRefHash');
  if side='buy' then
    insert into public.invest_lots(user_id,holding_id,trade_id,acquired_on,quantity_initial,quantity_open,original_cost_minor,cost_minor)
      values(p_owner,h.id,p_id,trade_date,units,units,gross,gross) returning * into lot;
    insert into public.money_postings(user_id,entry_id,ledger_account_id,account_id,amount_minor,instrument_id,quantity,lot_id)
      values(p_owner,entry_id,invest_account.ledger_account_id,invest_account.id,gross,h.instrument_id,units,lot.id);
  else
    for lot in select * from public.invest_lots where user_id=p_owner and holding_id=h.id and quantity_open>0
      order by acquired_on,fifo_seq for update loop
      used_units:=least(pending,lot.quantity_open);
      used_cost:=case when used_units=lot.quantity_open then lot.cost_minor
        else lemma_money.round_even(lot.cost_minor*used_units/lot.quantity_open) end;
      pending:=pending-used_units;
      recorded_units:=units-pending;
      -- Round cumulative shares so disposal proceeds sum exactly to the trade.
      calculated_minor:=lemma_money.round_even(proceeds*recorded_units/units);
      lot_proceeds:=calculated_minor-total_proceeds;
      total_proceeds:=calculated_minor;
      cost_basis:=cost_basis+used_cost;
      update public.invest_lots set quantity_open=quantity_open-used_units,cost_minor=cost_minor-used_cost
        where user_id=p_owner and id=lot.id;
      insert into public.invest_disposals(user_id,trade_id,lot_id,units,cost_minor,proceeds_minor)
        values(p_owner,p_id,lot.id,used_units,used_cost,lot_proceeds);
      insert into public.money_postings(user_id,entry_id,ledger_account_id,account_id,amount_minor,instrument_id,quantity,lot_id)
        values(p_owner,entry_id,invest_account.ledger_account_id,invest_account.id,-used_cost,h.instrument_id,-used_units,lot.id);
      exit when pending=0;
    end loop;
    if pending<>0 then raise exception 'Open lots cannot cover this trade' using errcode='22023'; end if;
    if gross<>cost_basis then splits:=pg_catalog.jsonb_build_array(pg_catalog.jsonb_build_object(
      'categoryId',lemma_money.default_category(p_owner,'income'),'amountBaseMinor',cost_basis-gross)); end if;
  end if;
  if fee>0 then splits:=splits||pg_catalog.jsonb_build_array(pg_catalog.jsonb_build_object(
    'categoryId',lemma_money.default_category(p_owner,'expense'),'amountBaseMinor',fee)); end if;
  if splits<>'[]'::jsonb then
    insert into public.money_classifications(user_id,entry_id,splits,decided_by) values(p_owner,entry_id,splits,'rule');
  end if;
  insert into public.money_postings(user_id,entry_id,ledger_account_id,account_id,amount_minor)
    values(p_owner,entry_id,cash_account.ledger_account_id,cash_account.id,case side when 'buy' then -(gross+fee) else proceeds end);
  update public.money_entries set status='posted',posted_at=pg_catalog.now()
    where user_id=p_owner and id=local_state.entry_id;
  perform lemma_money.assert_entry(p_owner,entry_id);
  update public.invest_holdings t set units=case side when 'buy' then t.units+local_state.units else t.units-local_state.units end,
    cost_minor=case side when 'buy' then t.cost_minor+gross else t.cost_minor-cost_basis end,
    price=local_state.price,value_minor=lemma_money.round_even((case side when 'buy' then
      t.units+local_state.units else t.units-local_state.units end)*local_state.price*100),
    as_of=case when (t.as_of at time zone 'Asia/Kolkata')::date=trade_date then pg_catalog.now()
      else trade_date::timestamp at time zone 'Asia/Kolkata' end,
    grade='reported',version=t.version+1,updated_at=pg_catalog.now() where t.user_id=p_owner and t.id=h.id;
  return pg_catalog.jsonb_build_object('changed',pg_catalog.jsonb_build_array(lemma_money.change('invest_trades',p_id,1),
    lemma_money.change('money_entries',entry_id,1),lemma_money.change('invest_holdings',h.id,h.version+1)));
end;
$$;
revoke all on function lemma_money.record_trade(uuid,uuid,integer,jsonb,text,text) from public, anon, authenticated, service_role;

create function lemma_money.checked_cart(p_owner uuid,p_decision public.money_decisions,p jsonb) returns jsonb
language plpgsql stable set search_path = '' as $$
declare
  channel text:=p->>'channel';
  note text:=coalesce(lemma_money.text_value(p,'noteText',50),'Lemma');
  payee public.money_payees%rowtype;
  plan public.invest_plans%rowtype;
  checked_legs jsonb:='[]';
  leg jsonb;
  quantity bigint;
  amount_minor bigint;
  sum_minor numeric:=0;
  buy_minor numeric:=0;
  fee_buffer numeric:=0;
  sell_required numeric;
  held_units numeric;
  matched_instrument uuid;
  cap_remaining numeric;
  settings jsonb:=lemma_money.settings(p_owner);
  available jsonb;
begin
  if channel not in ('manual','upi_intent','kite_basket') or channel is null then
    raise exception 'Select a supported provider handoff' using errcode='22023';
  end if;
  if p_decision.status<>'chosen' or p_decision.chosen_key in ('wait','skip','dismiss')
    or (p_decision.proof->>'watermark') is distinct from lemma_money.watermark(p_owner)
    or (p_decision.proof->>'expiresAt')::timestamptz<=pg_catalog.now()
    or p_decision.proof->>'verdict' in ('blocked','needs_input')
    or exists(select 1 from pg_catalog.jsonb_array_elements(coalesce(p_decision.proof->'rules','[]')) r(value)
      where r.value->'hard'='true'::jsonb and r.value->'passed' is distinct from 'true'::jsonb) then
    raise exception 'Refresh and choose an eligible decision before handing off' using errcode='P4102';
  end if;
  available:=lemma_money.safe_to_spend(p_owner);
  if channel='upi_intent' then
    if p_decision.kind<>'purchase' then raise exception 'UPI handoff requires a purchase decision' using errcode='42501'; end if;
    select * into payee from public.money_payees where user_id=p_owner and id=(p->>'payeeId')::uuid;
    if payee.id is null or p_decision.amount_minor not between 1 and (settings->>'upiHandoffCapMinor')::bigint then
      raise exception 'Choose a saved payee and stay within the owner handoff cap' using errcode='22023';
    end if;
    if available->>'value' is null or p_decision.amount_minor>(available->>'value')::numeric then
      raise exception 'The latest available cash would breach the protected reserve' using errcode='42501';
    end if;
    select (settings->>'upiDailyCapMinor')::numeric-coalesce(sum((m.cart->>'amountMinor')::numeric),0) into cap_remaining
    from public.money_executions e join public.money_mandates m on m.user_id=e.user_id and m.id=e.mandate_id
    where e.user_id=p_owner and e.channel='upi_intent' and e.handed_off_at is not null
      and (e.handed_off_at at time zone (settings->>'timeZone'))::date=lemma_money.owner_day(p_owner);
    if p_decision.amount_minor>cap_remaining then raise exception 'The daily handoff cap would be exceeded' using errcode='42501'; end if;
    return pg_catalog.jsonb_build_object('channel',channel,'payeeId',payee.id,'vpa',payee.vpa,'payeeLabel',payee.label,
      'amountMinor',p_decision.amount_minor,'noteText',note);
  elsif channel='kite_basket' then
    if p_decision.kind<>'rebalance' or p_decision.proof->>'planId' is distinct from p->>'planId'
      or p_decision.proof->'basketEligible' is distinct from 'true'::jsonb then
      raise exception 'The approved proof must bind this exact accepted exchange plan' using errcode='42501';
    end if;
    select * into plan from public.invest_plans where user_id=p_owner and id=(p->>'planId')::uuid and status='accepted'
       and watermark=lemma_money.watermark(p_owner);
    if plan.id is null then raise exception 'Review and accept a current investment plan' using errcode='P0002'; end if;
    for leg in select value from pg_catalog.jsonb_array_elements(plan.legs) loop
      perform lemma_money.only_keys(leg,array['symbol','exchange','side','quantity','priceMinor'],'order');
      quantity:=lemma_money.minor(leg,'quantity');
      amount_minor:=lemma_money.minor(leg,'priceMinor');
      if quantity not between 1 and 1000000 or amount_minor<1 or leg->>'symbol' is null or leg->>'symbol' !~ '^[A-Z0-9&.-]{1,30}$'
        or leg->>'exchange' not in ('NSE','BSE') or leg->>'side' not in ('BUY','SELL') then
        raise exception 'Every basket leg must be a priced exchange order' using errcode='22023';
      end if;
      sum_minor:=sum_minor+quantity::numeric*amount_minor;
      if leg->>'side'='BUY' then
        buy_minor:=buy_minor+quantity::numeric*amount_minor;
        fee_buffer:=fee_buffer+greatest(2000,ceil(quantity::numeric*amount_minor*0.005));
      end if;
      select i.id into matched_instrument from public.invest_instruments i
        join public.invest_prices q on q.instrument_id=i.id and q.source='exchange'
        where i.reference_key=lower(leg->>'exchange')||':'||(leg->>'symbol')
          and q.price_on between lemma_money.owner_day(p_owner)-7 and lemma_money.owner_day(p_owner)
          and q.price_on=(select max(latest.price_on) from public.invest_prices latest
            where latest.instrument_id=i.id and latest.source='exchange' and latest.price_on<=lemma_money.owner_day(p_owner))
          and lemma_money.round_even(q.price*100)=amount_minor limit 1;
      if matched_instrument is null then
        raise exception 'Market quotes changed. Review the basket again.' using errcode='P4102';
      end if;
      if leg->>'side'='SELL' then
        select sum((x.value->>'quantity')::numeric) into sell_required from pg_catalog.jsonb_array_elements(plan.legs) x(value)
          where x.value->>'side'='SELL' and x.value->>'symbol'=leg->>'symbol';
        select coalesce(sum(h.units),0) into held_units from public.invest_holdings h
          where h.user_id=p_owner and h.instrument_id=matched_instrument and h.provider_key like 'kite:%'
            and h.grade in ('confirmed','derived') and h.as_of>=pg_catalog.now()-interval '7 days';
        if held_units<sell_required then
          raise exception 'Verified broker units no longer cover the sell orders' using errcode='P4102';
        end if;
      end if;
      checked_legs:=checked_legs||pg_catalog.jsonb_build_array(pg_catalog.jsonb_build_object('tradingsymbol',leg->>'symbol',
        'exchange',leg->>'exchange','transaction_type',leg->>'side','quantity',quantity,'price',amount_minor::numeric/100,
        'variety','regular','order_type','LIMIT','product','CNC'));
    end loop;
    if sum_minor>20000000 then raise exception 'The basket exceeds the ₹2,00,000 cap' using errcode='42501'; end if;
    if buy_minor>0 and (available->>'value' is null or buy_minor+fee_buffer>(available->>'value')::numeric) then
      raise exception 'Buy orders would breach the protected reserve before sales settle' using errcode='42501';
    end if;
    return pg_catalog.jsonb_build_object('channel',channel,'planId',plan.id,'amountMinor',sum_minor,'feeBufferMinor',fee_buffer,'orders',checked_legs);
  end if;
  return pg_catalog.jsonb_build_object('channel',channel,'amountMinor',p_decision.amount_minor,'noteText',note);
end;
$$;
revoke all on function lemma_money.checked_cart(uuid,public.money_decisions,jsonb) from public, anon, authenticated, service_role;

create function lemma_money.command_execution(p_owner uuid,p_op text,p_id uuid,p_expected integer,p jsonb,p_source text)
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
begin
  if p_source not in ('app','sync','import') or p_op in ('prepare','handoff','cancel','report_failed') and p_source<>'app' then
    raise exception 'Handoffs are available only in Lemma' using errcode='42501';
  end if;
  if p_op='prepare' then
    perform lemma_money.require_version(0,p_expected);
    perform lemma_money.only_keys(p,array['decisionId','channel','payeeId','planId','noteText'],'handoff');
    select * into d from public.money_decisions where user_id=p_owner and id=(p->>'decisionId')::uuid;
    if d.id is null then raise exception 'Decision not found' using errcode='P0002'; end if;
    if exists(select 1 from public.money_mandates where user_id=p_owner and decision_id=d.id
      and status in ('active','used') and valid_until>pg_catalog.now()) then
      raise exception 'This decision already has a current handoff' using errcode='22023';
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
      update public.money_executions set status='handed_off',handed_off_at=pg_catalog.now(),version=version+1,updated_at=pg_catalog.now()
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
      if x.status not in ('handed_off','observed','mismatch') or o.id is null or o.observed_at<x.handed_off_at-interval '5 minutes'
        or o.observed_at>x.handed_off_at+interval '30 minutes'
        or x.channel<>'upi_intent'
        or o.ref_text is distinct from x.reference then
        raise exception 'Confirm with matching bank evidence after the handoff' using errcode='22023';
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
revoke all on function lemma_money.command_execution(uuid,text,uuid,integer,jsonb,text) from public, anon, authenticated, service_role;
