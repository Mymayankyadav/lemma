create function lemma_money.plan_legs(p jsonb) returns jsonb
language plpgsql immutable set search_path = '' as $$
declare
  row jsonb;
  output jsonb:='[]';
  quantity bigint;
  price bigint;
  value_minor bigint;
  is_exchange boolean;
  first_exchange boolean;
begin
  if pg_catalog.jsonb_typeof(p) is distinct from 'array' or pg_catalog.jsonb_array_length(p) not between 1 and 50 then
    raise exception 'Choose 1 to 50 investment plan legs' using errcode='22023';
  end if;
  for row in select value from pg_catalog.jsonb_array_elements(p) loop
    is_exchange:=row ? 'symbol';
    if first_exchange is null then first_exchange:=is_exchange; end if;
    if first_exchange<>is_exchange then
      raise exception 'Review exchange orders and allocation amounts as separate plans' using errcode='22023';
    end if;
    if is_exchange then
      perform lemma_money.only_keys(row,array['symbol','exchange','side','quantity','priceMinor'],'exchange leg');
      quantity:=lemma_money.minor(row,'quantity');
      price:=lemma_money.minor(row,'priceMinor');
      if row->>'symbol' is null or row->>'symbol' !~ '^[A-Z0-9&.-]{1,30}$'
        or row->>'exchange' is null or row->>'exchange' not in ('NSE','BSE')
        or row->>'side' is null or row->>'side' not in ('BUY','SELL')
        or quantity not between 1 and 1000000 or price<1 or quantity::numeric*price>9007199254740991 then
        raise exception 'Enter an exchange symbol, side, whole units and a valid limit price' using errcode='22023';
      end if;
      if exists(select 1 from pg_catalog.jsonb_array_elements(output) x(value)
        where x.value->>'symbol'=row->>'symbol' and x.value->>'exchange'=row->>'exchange' and x.value->>'side'=row->>'side') then
        raise exception 'Combine orders with the same exchange, symbol and side into one reviewed leg' using errcode='22023';
      end if;
    else
      perform lemma_money.only_keys(row,array['assetClass','amountMinor'],'allocation leg');
      value_minor:=lemma_money.minor(row,'amountMinor');
      if row->>'assetClass' is null or row->>'assetClass' not in ('equity','debt','gold','cash') or value_minor<=0 then
        raise exception 'Choose an asset class and positive amount' using errcode='22023';
      end if;
    end if;
    output:=output||pg_catalog.jsonb_build_array(row);
  end loop;
  return output;
end;
$$;
revoke all on function lemma_money.plan_legs(jsonb) from public, anon, authenticated, service_role;

create function lemma_money.plan_basis(p jsonb,p_leg_count integer,p_day date) returns jsonb
language plpgsql immutable set search_path='' as $$
declare
  item jsonb;
  calculated date:=lemma_money.civil_date(p,'calculatedOn');
  output jsonb:='[]';
  fee bigint;
  load bigint;
  tax bigint;
  rebuy bigint:=lemma_money.minor(p,'estimatedRebuyChargeMinor',false);
begin
  perform lemma_money.only_keys(p,array['calculatedOn','legs','estimatedRebuyChargeMinor','calendarSource'],'plan basis');
  if calculated is null or calculated>p_day or rebuy<0
    or pg_catalog.jsonb_typeof(p->'legs') is distinct from 'array'
    or pg_catalog.jsonb_array_length(p->'legs')<>p_leg_count then
    raise exception 'Provide dated estimates for each plan leg' using errcode='22023';
  end if;
  for item in select value from pg_catalog.jsonb_array_elements(p->'legs') loop
    perform lemma_money.only_keys(item,array['estimatedGainMinor','estimatedTaxMinor','chargesMinor','exitLoadMinor','source'],'leg basis');
    fee:=lemma_money.minor(item,'chargesMinor');
    load:=lemma_money.minor(item,'exitLoadMinor');
    tax:=lemma_money.minor(item,'estimatedTaxMinor',false);
    if fee<0 or load<0 or tax<0 then raise exception 'Plan costs must be nonnegative' using errcode='22023'; end if;
    output:=output||pg_catalog.jsonb_build_array(pg_catalog.jsonb_build_object(
      'estimatedGainMinor',lemma_money.minor(item,'estimatedGainMinor',false),'estimatedTaxMinor',tax,
      'chargesMinor',fee,'exitLoadMinor',load,'source',lemma_money.text_value(item,'source',180,true)));
  end loop;
  return pg_catalog.jsonb_strip_nulls(pg_catalog.jsonb_build_object('calculatedOn',calculated,'legs',output,
    'estimatedRebuyChargeMinor',rebuy,'calendarSource',lemma_money.text_value(p,'calendarSource',180)));
end;
$$;
revoke all on function lemma_money.plan_basis(jsonb,integer,date) from public, anon, authenticated, service_role;

create function lemma_money.plan_public(p public.invest_plans) returns jsonb
language sql immutable set search_path = '' as $$
  select pg_catalog.jsonb_build_object('id',p.id,'version',p.version,'kind',p.kind,
    'status',p.status,'watermark',p.watermark,'createdAt',p.created_at,'legs',p.legs,
    'scheduledRebuyOn',p.scheduled_rebuy_on,'basis',p.basis);
$$;
revoke all on function lemma_money.plan_public(public.invest_plans) from public, anon, authenticated, service_role;

create function public.money_invest_plan_decision(p_id uuid) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare
  owner_id uuid:=lemma_money.owner();
  plan public.invest_plans%rowtype;
  created public.money_decisions%rowtype;
  snap_id uuid;
  wm text;
  as_of timestamptz:=pg_catalog.now();
  expiry timestamptz:=pg_catalog.now()+interval '5 minutes';
  total numeric:=0;
  buy_total numeric:=0;
  fee_buffer numeric:=0;
  sell_required numeric;
  safe jsonb;
  legs_valid boolean:=true;
  all_pass boolean;
  is_basket boolean;
  rules jsonb;
  proof jsonb;
  day date:=lemma_money.owner_day(owner_id);
  stock_units numeric;
  leg record;
  owned_quote record;
begin
  perform pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtextextended('lemma-money:'||owner_id,0));
  select * into plan from public.invest_plans where user_id=owner_id and id=p_id and status='accepted';
  wm:=lemma_money.watermark(owner_id);
  if plan.id is null then raise exception 'Review and accept this plan in Lemma' using errcode='P0002'; end if;
  if plan.watermark<>wm or plan.updated_at<pg_catalog.now()-interval '14 days' then
    raise exception 'The portfolio changed. Review a new allocation plan.' using errcode='P4102';
  end if;
  perform lemma_money.plan_legs(plan.legs);
  is_basket:=(plan.legs->0) ? 'symbol';
  for leg in select value from pg_catalog.jsonb_array_elements(plan.legs) loop
    if is_basket then
      select i.id,p.price,p.price_on into owned_quote from public.invest_instruments i
      join public.invest_prices p on p.instrument_id=i.id and p.source='exchange'
      where i.reference_key=lower(leg.value->>'exchange')||':'||(leg.value->>'symbol')
        and i.kind in ('stock','etf','bond') and p.price_on between day-7 and day
      order by p.price_on desc,p.id limit 1;
      if not found or lemma_money.round_even(owned_quote.price*100)<>(leg.value->>'priceMinor')::bigint then
        legs_valid:=false;
      elsif leg.value->>'side'='SELL' then
        select coalesce(sum(h.units),0) into stock_units from public.invest_holdings h
          where h.user_id=owner_id and h.instrument_id=owned_quote.id and h.provider_key like 'kite:%'
            and h.grade in ('confirmed','derived') and h.as_of>=as_of-interval '7 days';
        select sum((x.value->>'quantity')::numeric) into sell_required
          from pg_catalog.jsonb_array_elements(plan.legs) x(value)
          where x.value->>'side'='SELL' and x.value->>'symbol'=leg.value->>'symbol';
        if stock_units<sell_required then legs_valid:=false; end if;
      end if;
      total:=total+(leg.value->>'quantity')::numeric*(leg.value->>'priceMinor')::numeric;
      if leg.value->>'side'='BUY' then
        buy_total:=buy_total+(leg.value->>'quantity')::numeric*(leg.value->>'priceMinor')::numeric;
        fee_buffer:=fee_buffer+greatest(2000,ceil((leg.value->>'quantity')::numeric*(leg.value->>'priceMinor')::numeric*0.005));
      end if;
    else
      total:=total+(leg.value->>'amountMinor')::numeric;
      buy_total:=total;
    end if;
  end loop;
  if total>9007199254740991 then raise exception 'The plan amount exceeds the supported range' using errcode='22023'; end if;
  safe:=lemma_money.safe_to_spend(owner_id);
  all_pass:=legs_valid and (not is_basket or total<=20000000)
    and (buy_total=0 or safe->>'value' is not null and (safe->>'value')::numeric>=buy_total+fee_buffer);
  rules:=pg_catalog.jsonb_build_array(
    pg_catalog.jsonb_build_object('label','Latest verified quote and owned units','hard',true,'passed',legs_valid),
    pg_catalog.jsonb_build_object('label','Basket limits','hard',true,'passed',not is_basket or total<=20000000),
    pg_catalog.jsonb_build_object('label','Buy orders fit the protected reserve without assuming sales settle first',
      'hard',true,'passed',buy_total=0 or safe->>'value' is not null and (safe->>'value')::numeric>=buy_total+fee_buffer));
  proof:=pg_catalog.jsonb_build_object('kind','rebalance','title','Review investment plan','amountMinor',total,'currency','INR',
    'asOf',as_of,'watermark',wm,'expiresAt',expiry,'grade','estimated','verdict',case when all_pass then 'buy' else 'blocked' end,
    'summary',case when all_pass and is_basket then 'The price and reserve checks passed. Review orders with your broker.'
      when all_pass then 'The allocation fits the protected reserve. Record it as a checklist.'
      else 'The plan needs a current quote, sufficient owned units or a smaller amount.' end,'rules',rules,
    'facts',case when safe is not null then pg_catalog.jsonb_build_array(pg_catalog.jsonb_build_object('label','Safe to spend','fact',safe))
      else '[]'::jsonb end,
    'options',pg_catalog.jsonb_build_array(pg_catalog.jsonb_build_object('key','buy','label',
      case when is_basket then 'Review market orders' else 'Save this checklist' end,
      'amountMinor',buy_total+fee_buffer,'feasible',all_pass,'reasons','[]'::jsonb,'utility',null),
      pg_catalog.jsonb_build_object('key','wait','label','Wait','amountMinor',0,'feasible',true,'reasons','[]'::jsonb,'utility',null)),
    'assumptions',pg_catalog.jsonb_build_array('Estimated fees include a conservative allowance. Actual costs are confirmed at the broker.'),
    'questions','[]'::jsonb,'evidenceIds','[]'::jsonb,'planId',plan.id,'basketEligible',is_basket,
    'scheduledRebuyOn',plan.scheduled_rebuy_on,'reportedPlanBasis',plan.basis,
    'engine','simple','policyVersion','money-plan-1');
  insert into public.money_snapshots(user_id,purpose,watermark,content,redaction,expires_at)
    values(owner_id,'investment',wm,proof,'app',expiry) returning id into snap_id;
  insert into public.money_decisions(user_id,snapshot_id,kind,title,amount_minor,proof)
    values(owner_id,snap_id,'rebalance','Review investment plan',total,proof) returning * into created;
  return lemma_money.proof_json(created);
end;
$$;
revoke all on function public.money_invest_plan_decision(uuid) from public, anon, authenticated, service_role;
grant execute on function public.money_invest_plan_decision(uuid) to authenticated;
