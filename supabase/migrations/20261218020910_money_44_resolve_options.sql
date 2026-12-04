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

