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

