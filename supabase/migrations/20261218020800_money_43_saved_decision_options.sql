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
