-- Preserve the served allowance and its existing fact fields. Supply the
-- actual terms of the deterministic fallback while a new run is pending.
create function lemma_money.safe_to_spend(p_owner uuid,p_include_breakdown boolean) returns jsonb
language plpgsql stable set search_path = '' as $$
declare
  f jsonb := lemma_money.forecast(p_owner);
  settings jsonb := lemma_money.settings(p_owner);
  cash jsonb := lemma_money.available_now(p_owner);
  value_minor numeric;
  essentials_monthly numeric := (lemma_money.essential_history(p_owner)->>'medianMinor')::numeric;
  reserve numeric := (settings ->> 'reserveMinor')::numeric;
  today date := lemma_money.owner_day(p_owner);
  horizon date := today+(settings ->> 'horizonDays')::integer;
  scheduled_minor numeric;
  essentials_minor numeric;
  minimum_minor numeric;
begin
  if cash->>'value' is null or cash->>'grade'='stale' or essentials_monthly is null then return null; end if;
  if f is not null and f ->> 'grade' not in ('stale','missing') then
    select (row.value ->> 'amountMinor')::numeric into value_minor
    from pg_catalog.jsonb_array_elements(f -> 'safeToSpend') row(value)
    where row.value ->> 'certainty'=settings ->> 'certainty' limit 1;
    if value_minor is not null then return lemma_money.fact(value_minor,f ->> 'grade',
      (f ->> 'asOf')::timestamptz,array['forecast:' || (f ->> 'watermark')]); end if;
  end if;

  -- Card dues and reservations are already in available cash. Expected income
  -- is excluded while there is no current forecast with a timing model.
  select coalesce(sum(coalesce(upper_amount_minor,amount_minor)),0)
    into scheduled_minor from lemma_money.forecast_events(p_owner,today,horizon)
    where kind in ('bill','sip');
  essentials_minor := ceil(essentials_monthly*1.2*(horizon-today)/30);
  minimum_minor := (cash ->> 'value')::numeric-scheduled_minor-essentials_minor;
  value_minor := greatest(0,minimum_minor-reserve);
  return lemma_money.fact(value_minor,'estimated',pg_catalog.now(),array['available-now','scheduled-outflows','reserve','classified-completed-months'])
    || pg_catalog.jsonb_build_object('note','Simple baseline with 120% of observed median monthly essentials through '||horizon::text)
    || case when p_include_breakdown and greatest(scheduled_minor,essentials_minor,abs(minimum_minor))<=9007199254740991
      then pg_catalog.jsonb_build_object('cashBreakdown',pg_catalog.jsonb_build_object(
        'startOn',today,'minimumOn',horizon,'minimumMinor',minimum_minor,'startingMinor',(cash->>'value')::numeric,
        'incomeMinor',0,'scheduledMinor',scheduled_minor,'essentialsMinor',essentials_minor,'uncoveredMinor',0))
      else '{}'::jsonb end;
end;
$$;
revoke all on function lemma_money.safe_to_spend(uuid,boolean) from public, anon, authenticated, service_role;

-- Existing decision, Today and scoped chat callers retain the allowance fact.
create or replace function lemma_money.safe_to_spend(p_owner uuid) returns jsonb
language sql stable set search_path = '' as $$
  select lemma_money.safe_to_spend(p_owner,false);
$$;

-- Only owner-app callers of Overview and Snapshot receive a cash breakdown.
create or replace function lemma_money.overview(p_owner uuid) returns jsonb
language sql stable set search_path = '' as $$
  select pg_catalog.jsonb_build_object(
    'asOf',pg_catalog.now(),'watermark',lemma_money.watermark(p_owner),'mode','live','settings',lemma_money.settings(p_owner),
    'availableNow',lemma_money.available_now(p_owner),'investmentValue',lemma_money.investment_value(p_owner),
    'safeToSpend',lemma_money.safe_to_spend(p_owner,true),'forecast',lemma_money.forecast(p_owner),
    'accounts',lemma_money.accounts(p_owner));
$$;
