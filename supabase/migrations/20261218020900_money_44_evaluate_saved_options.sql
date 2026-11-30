create function lemma_money.saved_recipe_cost(p_today date,p_ingredients jsonb,p_stock jsonb) returns jsonb
language plpgsql immutable set search_path='' as $$
declare
  i jsonb;
  supply jsonb;
  needed numeric;
  expires date;
  quantity numeric;
  cash numeric:=0;
  replacement numeric:=0;
  waste numeric:=0;
  uncertain_count integer:=0;
  top_ups integer:=0;
  missing boolean:=false;
begin
  for i in select value from pg_catalog.jsonb_array_elements(p_ingredients) loop
    needed:=(i->>'quantity')::numeric;
    replacement:=replacement+(i->>'replacementMinor')::numeric;
    select s.value into supply from pg_catalog.jsonb_array_elements(p_stock) s(value)
      where s.value->>'id'=i->>'itemId' and s.value->'archived'='false'::jsonb;
    expires:=(supply->>'expiresOn')::date;
    quantity:=nullif(supply->>'estimatedQuantity','')::numeric;
    if supply->>'grade'='reported' and quantity>=needed and coalesce(expires,p_today)>=p_today then
      if expires between p_today and p_today+2 then waste:=waste+(i->>'replacementMinor')::numeric; end if;
    elsif coalesce(expires,p_today)>=p_today and supply->>'grade'='estimated'
      and (supply#>>'{levelEstimate,low}')::numeric>=needed then
      uncertain_count:=uncertain_count+1;
    elsif (expires<p_today or supply->>'grade'='reported' and quantity<needed) and i ? 'topUpMinor' then
      top_ups:=top_ups+1;
      cash:=cash+(i->>'topUpMinor')::numeric;
    else
      missing:=true;
    end if;
  end loop;
  return pg_catalog.jsonb_build_object('amountMinor',cash,'costPerMealMinor',replacement,'wasteAvoidedMinor',waste,
    'topUps',top_ups,'stockProbability',case when missing or top_ups>2 then 0 else greatest(0,1-.1*uncertain_count) end);
end;
$$;
revoke all on function lemma_money.saved_recipe_cost(date,jsonb,jsonb) from public, anon, authenticated, service_role;

create function lemma_money.resolved_saved_decision_options(p_owner uuid,p_kind text,p_ids jsonb,p_departure jsonb) returns jsonb
language plpgsql stable set search_path='' as $$
declare
  saved public.money_decision_options%rowtype;
  option_id uuid;
  option jsonb;
  options jsonb:='[]';
  stock jsonb;
  today date:=lemma_money.owner_day(p_owner);
begin
  if p_kind not in ('meal','transport') or pg_catalog.jsonb_typeof(p_ids) is distinct from 'array'
    or pg_catalog.jsonb_array_length(p_ids) not between 1 and 6
    or (select count(distinct id) from pg_catalog.jsonb_array_elements_text(p_ids) e(id))
      <>pg_catalog.jsonb_array_length(p_ids) then
    raise exception 'Choose up to six distinct saved options for this decision' using errcode='22023';
  end if;
  for option_id in select e.id::uuid from pg_catalog.jsonb_array_elements_text(p_ids) e(id) loop
    select * into saved from public.money_decision_options r where r.user_id=p_owner and r.id=option_id
      and not r.archived and (r.kind='route')=(p_kind='transport');
    if saved.id is null then raise exception 'One of the saved options is no longer available' using errcode='22023'; end if;
    option:=pg_catalog.jsonb_build_object('key','saved-'||saved.id,'label',saved.label,'type',saved.kind,
      'amountMinor',saved.amount_minor,'minutes',saved.minutes,'priceAsOf',saved.updated_at);
    if saved.kind='cook' then
      if stock is null then stock:=lemma_money.supplies(p_owner); end if;
      option:=option||lemma_money.saved_recipe_cost(today,saved.details->'ingredients',stock);
    elsif saved.kind='route' then
      option:=option||saved.details||pg_catalog.jsonb_strip_nulls(pg_catalog.jsonb_build_object('departureMinute',p_departure));
    end if;
    options:=options||pg_catalog.jsonb_build_array(option);
  end loop;
  return options;
end;
$$;
revoke all on function lemma_money.resolved_saved_decision_options(uuid,text,jsonb,jsonb) from public, anon, authenticated, service_role;

create function lemma_money.decision_option_policy(p_owner uuid,p_kind text,p_category uuid) returns jsonb
language sql stable set search_path='' as $$
  with active as (
    select p.* from public.money_policies p where p.user_id=p_owner and p.enabled
      and (p.category_id is null or p.category_id=p_category)
  ), civil as (
    select pg_catalog.to_char(pg_catalog.now() at time zone (lemma_money.settings(p_owner)->>'timeZone'),'HH24:MI') as clock
  ), hours as (
    select p.params#>>'{forbidden,from}' start_time,p.params#>>'{forbidden,to}' end_time from active p
    where p.kind='time_window' and p.effect='block' and p_kind='meal'
      and p.params#>>'{forbidden,from}' ~ '^([01][0-9]|2[0-3]):[0-5][0-9]$'
      and p.params#>>'{forbidden,to}' ~ '^([01][0-9]|2[0-3]):[0-5][0-9]$'
  ), transport as (
    select p.params from active p where p_kind='transport' and p.kind='transport_risk'
    order by (p.category_id is not null) desc,p.created_at,p.id limit 1
  )
  select pg_catalog.jsonb_strip_nulls(pg_catalog.jsonb_build_object(
    'deliveryBlocked',exists(select 1 from hours h cross join civil c
      where h.start_time<h.end_time and c.clock>=h.start_time and c.clock<h.end_time
        or h.start_time>h.end_time and (c.clock>=h.start_time or c.clock<h.end_time)),
    'risk',(select case when t.params->>'hardMaxLateProb' ~ '^(0(\.[0-9]{1,8})?|1(\.0{1,8})?)$'
      then (t.params->>'hardMaxLateProb')::numeric end from transport t),
    'penaltyMinor',(select case when t.params->>'softPenaltyPerMinMinor' ~ '^[0-9]{1,15}$'
      then (t.params->>'softPenaltyPerMinMinor')::bigint end from transport t),
    'timeValueMinor',(select case when t.params->>'timeValueMinor' ~ '^[0-9]{1,15}$'
      then (t.params->>'timeValueMinor')::bigint end from transport t)));
$$;
revoke all on function lemma_money.decision_option_policy(uuid,text,uuid) from public, anon, authenticated, service_role;

create or replace function lemma_money.evaluation_context(p_owner uuid,p jsonb,p_chat boolean default false) returns jsonb
language plpgsql stable set search_path = '' as $$
<<evaluation_state>>
declare
  kind text:=p ->> 'kind';
  amount bigint:=lemma_money.minor(p,'amountMinor');
  label text:=lemma_money.text_value(p,'title',200,true);
  category_id uuid:=(p->>'categoryId')::uuid;
  account_id uuid:=(p->>'accountId')::uuid;
  supply_id uuid:=(p->>'supplyId')::uuid;
  day date:=lemma_money.owner_day(p_owner);
  cash jsonb:=lemma_money.safe_to_spend(p_owner);
  available jsonb:=lemma_money.available_now(p_owner);
  reserve bigint:=(lemma_money.settings(p_owner)->>'reserveMinor')::bigint;
  remaining numeric;
  hard boolean;
  blocked boolean;
  wait_days integer;
  hard_cap numeric;
  stock jsonb;
  facts jsonb:='[]'::jsonb;
  current_watermark text:=lemma_money.watermark(p_owner);
  asked integer;
  preference jsonb;
  saved_options jsonb;
begin
  perform lemma_money.only_keys(p,array['kind','title','amountMinor','accountId','categoryId','supplyId','neededOn',
    'replacement','usableCount','decisionId','options','minutesAvailable','deadlineMinute','deadlineKind','savedOptionIds','departureMinute'],'evaluation');
  if kind is null or kind not in ('purchase','meal','transport','investment','debt_vs_invest','subscription')
    or amount<0 or pg_catalog.octet_length(p::text)>18000
    or (p ? 'options' and (pg_catalog.jsonb_typeof(p->'options') is distinct from 'array'
      or pg_catalog.jsonb_array_length(p->'options')>6)) then
    raise exception 'Invalid Money decision request' using errcode='22023';
  end if;
  if p ? 'savedOptionIds' then
    if p_chat then raise exception 'Saved option data stays in Lemma' using errcode='42501'; end if;
    saved_options:=lemma_money.resolved_saved_decision_options(p_owner,kind,p->'savedOptionIds',p->'departureMinute');
    if pg_catalog.jsonb_array_length(saved_options)+coalesce(pg_catalog.jsonb_array_length(p->'options'),0)>6 then
      raise exception 'Compare at most six saved and manual options' using errcode='22023';
    end if;
  end if;
  if account_id is not null and not exists(select 1 from public.money_accounts a where a.user_id=p_owner and a.id=account_id
      and a.status='active') then raise exception 'Account not found' using errcode='P0002'; end if;
  if category_id is not null and not exists(select 1 from public.money_categories c where c.user_id=p_owner and c.id=category_id
      and not c.archived) then raise exception 'Category not found' using errcode='P0002'; end if;
  if p ? 'usableCount' and (p->>'usableCount' is null or p->>'usableCount' !~ '^[0-9]{1,4}$') then
    raise exception 'Use a nonnegative whole count' using errcode='22023';
  end if;
  select v.remains,v.hard into remaining,hard
  from (select (e.value->>'budgetMinor')::numeric-(e.value->>'spentMinor')::numeric as remains,
    (e.value->>'hard')::boolean as hard from pg_catalog.jsonb_array_elements(lemma_money.envelopes(p_owner,day)) e(value)
    where e.value->>'categoryId' is null or e.value->>'categoryId'=evaluation_state.category_id::text) v
  order by v.hard desc,v.remains limit 1;
  select coalesce(bool_or((mp.kind in ('purchase_cap','category_cap') and mp.effect='block' and amount>mp.limit_minor)
    or (mp.kind='reserve' and mp.effect='block' and (available->>'value')::numeric-amount<mp.limit_minor)
    or (mp.kind='cooldown' and mp.effect='block' and mp.days>0)),false),
    max(mp.days) filter(where mp.kind='cooldown' and mp.effect in ('warn','block')),
    min(case when mp.kind='reserve' then (available->>'value')::numeric-mp.limit_minor else mp.limit_minor end)
      filter(where mp.effect='block' and mp.kind in ('reserve','purchase_cap','category_cap'))
  into blocked,wait_days,hard_cap from public.money_policies mp where mp.user_id=p_owner and mp.enabled
    and (mp.effect='block' or lemma_money.money_experiment_advice_on(p_owner,mp.id,day))
    and (mp.category_id is null or mp.category_id=evaluation_state.category_id);
  if category_id is null and (exists(select 1 from public.money_envelopes e
    where e.user_id=p_owner and e.category_id is not null and e.hard) or exists(select 1 from public.money_policies mp
    where mp.user_id=p_owner and mp.enabled and mp.category_id is not null and mp.effect='block')) then
    blocked:=true;
  end if;
  if supply_id is not null then
    select pg_catalog.jsonb_build_object(
      'quantity',case when o.kind='count' then o.quantity end,'ageDays',day-o.observed_on,'dailyRate',s.daily_rate,
      'minimum',(
        select case when p.params->>'minimum' ~ '^[1-9][0-9]{0,3}$' then (p.params->>'minimum')::integer end
        from public.money_policies p where p.user_id=p_owner and p.kind='duplicate_check' and p.enabled
          and (p.effect='block' or lemma_money.money_experiment_advice_on(p_owner,p.id,day))
          and (p.category_id is null or p.category_id=evaluation_state.category_id)
          and (p.params->>'itemClass' is null or p.params->>'itemClass'=s.item_class)
        order by (p.params->>'itemClass' is not null) desc,p.id limit 1),
      'grade',case when o.observed_on=day then 'reported'
        when day-o.observed_on<=case when s.expires_on is null then 60 else 14 end then 'estimated' else 'stale' end)
    into stock from public.supply_items s
    join lateral (select * from public.supply_observations o where o.user_id=p_owner and o.item_id=s.id and o.observed_on<=day and o.kind in ('count','level')
      order by observed_on desc,observed_at desc,id desc limit 1) o on true
    where s.user_id=p_owner and s.id=supply_id and not s.archived;
  end if;
  select count(*) into asked from public.money_decisions d where d.user_id=p_owner and d.created_at>=pg_catalog.now()-interval '1 day'
    and pg_catalog.jsonb_array_length(coalesce(d.proof->'questions','[]'))>0;
  if kind not in ('meal','transport') then
    facts:=pg_catalog.jsonb_build_array(pg_catalog.jsonb_build_object('label','Price','fact',
      lemma_money.fact(amount,'reported',pg_catalog.now(),array['requested-price'])));
  end if;
  if cash is not null then
    facts:=facts||pg_catalog.jsonb_build_array(pg_catalog.jsonb_build_object('label','Safe to spend','fact',
      case when p_chat then cash||'{"basis":["cashflow-baseline"]}'::jsonb else cash end));
  end if;
  if not p_chat then
    facts:=facts||pg_catalog.jsonb_build_array(pg_catalog.jsonb_build_object('label','Protected reserve','fact',
      lemma_money.fact(reserve,'reported',pg_catalog.now(),array['money-settings'])));
  end if;
  if kind in ('meal','transport') and pg_catalog.to_regprocedure('lemma_money.preference_model(uuid,text)') is not null then
    execute 'select lemma_money.preference_model($1,$2)' into preference using p_owner,kind;
  end if;
  return pg_catalog.jsonb_build_object('kind',kind,'title',label,'amountMinor',amount,'facts',facts,
    'watermark',current_watermark,'asOf',pg_catalog.now(),'expiresAt',pg_catalog.now()+interval '10 minutes',
    'grade',coalesce(cash->>'grade','missing'),'engine','simple','policyVersion','money-native-1','stock',stock,
    'hardSpendMinor',hard_cap,'preference',preference,'savedOptions',saved_options,
    'optionPolicy',case when kind in ('meal','transport') then lemma_money.decision_option_policy(p_owner,kind,category_id) end,
    'input',pg_catalog.jsonb_strip_nulls(pg_catalog.jsonb_build_object('amountMinor',amount,
      'safeToSpendMinor',cash->'value','envelopeRemainingMinor',remaining,'envelopeHard',hard,'blocked',blocked,
      'blockReason',case when blocked then 'An owner spending rule blocks this option. Check the category and limit.' end,
      'waitingDays',wait_days,'replacement',coalesce((p->>'replacement')::boolean,false),
      'questionsAvailable',not (p ? 'usableCount') and not (p ? 'decisionId') and asked<3)));
end;
$$;

