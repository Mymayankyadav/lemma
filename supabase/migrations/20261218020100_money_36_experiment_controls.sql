create function lemma_money.money_experiment_add_controls(p_owner uuid,p_id uuid,p_output jsonb) returns jsonb
language plpgsql stable set search_path='' as $$
declare
  experiment public.money_experiments%rowtype;
  target_category uuid;
  first_day date;
  last_day date;
  owner_zone text;
begin
  select * into experiment from public.money_experiments e where e.user_id=p_owner and e.id=p_id;
  if experiment.design is distinct from 'before_after' or experiment.metric is distinct from 'category_spend'
    or pg_catalog.jsonb_array_length(p_output->'days')<84 then return p_output; end if;
  select p.category_id into target_category from public.money_policies p
    where p.user_id=p_owner and p.id=experiment.policy_id;
  if target_category is null then return p_output; end if;
  first_day:=experiment.started_on-56;
  last_day:=(p_output->'days' -> -1 ->> 'on')::date;
  owner_zone:=lemma_money.settings(p_owner)->>'timeZone';
  return (with excluded_categories as materialized (
    select p.category_id from public.money_policies p where p.user_id=p_owner and p.id<>experiment.policy_id
      and p.effect='warn' and p.enabled and (p.created_at at time zone owner_zone)::date<=last_day
    union
    select (h.before_data->>'category_id')::uuid from public.money_action_history h
    where h.user_id=p_owner and h.resource='money_policies'
      and h.before_data->>'effect'='warn' and h.before_data->'enabled'='true'::jsonb
      and (h.created_at at time zone owner_zone)::date>=first_day
      and ((h.before_data->>'updated_at')::timestamptz at time zone owner_zone)::date<=last_day
    union
    select p.category_id from public.money_experiments e
    join public.money_policies p on p.user_id=e.user_id and p.id=e.policy_id
    where e.user_id=p_owner and e.id<>p_id and e.started_on<=last_day and coalesce(e.stopped_on,last_day)>=first_day
    union
    select (related.value->>'categoryId')::uuid from public.money_entries e
    join public.money_classifications f on f.user_id=e.user_id and f.entry_id=e.id
    cross join lateral pg_catalog.jsonb_array_elements(f.splits) related(value)
    where e.user_id=p_owner and e.kind in ('purchase','refund','fee','reversal') and e.posted_at is not null
      and e.value_on between experiment.started_on and last_day
      and f.splits @> pg_catalog.jsonb_build_array(pg_catalog.jsonb_build_object('categoryId',target_category))
  ), eligible as (
    select c.id,c.key from public.money_categories c where c.user_id=p_owner and c.kind='expense'
      and not c.archived and c.id<>target_category and c.key not like 'uncategorised.%'
      and not exists(select 1 from excluded_categories x where x.category_id is null or x.category_id=c.id)
  ), daily as materialized (
    select c.id,e.value_on,sum((s.value->>'amountBaseMinor')::numeric) value
    from public.money_entries e
    join public.money_classifications f on f.user_id=e.user_id and f.entry_id=e.id
    cross join lateral pg_catalog.jsonb_array_elements(f.splits) s(value)
    join eligible c on c.id=(s.value->>'categoryId')::uuid
    where e.user_id=p_owner and e.posted_at is not null and e.value_on between first_day and last_day
      and e.kind in ('purchase','refund','fee','reversal')
    group by c.id,e.value_on
  ), controls as materialized (
    select c.id,c.key from eligible c join daily d on d.id=c.id
    group by c.id,c.key
    having count(distinct (d.value_on-first_day)/7) filter(where d.value_on<experiment.started_on)=8
      and max(abs(d.value))<=9007199254740991
    order by c.key,c.id limit 4
  )
  select case when not exists(select 1 from controls) then p_output else p_output||pg_catalog.jsonb_build_object(
    'controlIds',(select pg_catalog.jsonb_agg(c.id order by c.key,c.id) from controls c),
    'days',(select pg_catalog.jsonb_agg(d.value||pg_catalog.jsonb_build_object('controls',
      (select pg_catalog.jsonb_agg(coalesce(s.value,0) order by c.key,c.id) from controls c left join daily s
        on s.id=c.id and s.value_on=(d.value->>'on')::date)) order by d.seq)
      from pg_catalog.jsonb_array_elements(p_output->'days') with ordinality d(value,seq))
  ) end);
end;
$$;
revoke all on function lemma_money.money_experiment_add_controls(uuid,uuid,jsonb) from public, anon, authenticated, service_role;

create or replace function public.money_experiment_inputs_service(p_owner uuid,p_id uuid) returns jsonb
language plpgsql stable security definer set search_path='' as $$
declare
  output jsonb;
begin
  if pg_catalog.current_setting('role',true) is distinct from 'service_role' then
    raise exception 'Money service required' using errcode='42501';
  end if;
  output:=lemma_money.money_experiment_data(p_owner,p_id);
  if output is null then return null; end if;
  return lemma_money.money_experiment_add_controls(p_owner,p_id,output);
end;
$$;
