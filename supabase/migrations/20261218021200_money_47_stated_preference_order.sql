create function lemma_money.valid_preference_order(p_order jsonb) returns boolean
language plpgsql immutable set search_path='' as $$
begin
  if pg_catalog.jsonb_typeof(p_order) is distinct from 'array' then return false; end if;
  if pg_catalog.jsonb_array_length(p_order)=0 then return true; end if;
  return pg_catalog.jsonb_array_length(p_order)=4
    and not exists(select 1 from pg_catalog.jsonb_array_elements(p_order) x(value)
      where pg_catalog.jsonb_typeof(x.value) is distinct from 'number' or (x.value#>>'{}') !~ '^[0-3]$')
    and (select count(distinct x.value) from pg_catalog.jsonb_array_elements(p_order) x(value))=4;
end;
$$;
revoke all on function lemma_money.valid_preference_order(jsonb) from public, anon, authenticated, service_role;

create function lemma_money.stated_preference_order(p_owner uuid,p_kind text) returns jsonb
language sql stable set search_path='' as $$
  select coalesce((select m.params#>array['statedOrder',p_kind]
    from public.money_model_state m where m.user_id=p_owner and m.model='preference-settings' and m.key='owner'),'[]');
$$;
revoke all on function lemma_money.stated_preference_order(uuid,text) from public, anon, authenticated, service_role;

create or replace function lemma_money.preference_model(p_owner uuid,p_kind text) returns jsonb
language sql stable set search_path='' as $$
  with stated as (select lemma_money.stated_preference_order(p_owner,p_kind) as priority_order),
  learned as (
    select s.params from public.money_model_state s cross join stated
    where s.user_id=p_owner and s.model='pref-bt' and s.key=p_kind and s.model_version='pref-bt-1'
      and coalesce(s.params->'statedOrder','[]')=stated.priority_order
      and exists(select 1 from public.money_model_state c where c.user_id=p_owner and c.model='preference-settings'
        and c.key='owner' and c.params->'enabled'='true'::jsonb)
  )
  select coalesce((select l.params from learned l),
    (select pg_catalog.jsonb_build_object('statedOrder',s.priority_order,'observations',0,
      'precision',pg_catalog.jsonb_build_array(1,1,1,1),'weights',(
        select pg_catalog.jsonb_agg((5-o.rank)::numeric/5 order by o.dimension::integer)
        from pg_catalog.jsonb_array_elements_text(s.priority_order) with ordinality o(dimension,rank)))
      from stated s where pg_catalog.jsonb_array_length(s.priority_order)=4));
$$;

create function lemma_money.preference_settings_json(p_owner uuid) returns jsonb
language sql stable set search_path='' as $$
  select pg_catalog.jsonb_build_object(
    'enabled',coalesce((select m.params->'enabled' from public.money_model_state m
      where m.user_id=p_owner and m.model='preference-settings' and m.key='owner'),'false'),
    'meal',lemma_money.preference_status(p_owner,'meal',30),
    'transport',lemma_money.preference_status(p_owner,'transport',60),
    'statedOrder',pg_catalog.jsonb_build_object('meal',lemma_money.stated_preference_order(p_owner,'meal'),
      'transport',lemma_money.stated_preference_order(p_owner,'transport')));
$$;
revoke all on function lemma_money.preference_settings_json(uuid) from public, anon, authenticated, service_role;

create or replace function public.money_preferences_settings(p_enabled boolean default null) returns jsonb
language plpgsql security definer set search_path='' as $$
declare
  owner_id uuid:=lemma_money.owner();
  previous jsonb;
  enabled_before boolean;
  state_id uuid;
begin
  perform pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtextextended('lemma-money:'||owner_id,0));
  select params into previous from public.money_model_state where user_id=owner_id and model='preference-settings' and key='owner';
  enabled_before:=coalesce((previous->>'enabled')::boolean,false);
  if p_enabled is not null and enabled_before is distinct from p_enabled then
    insert into public.money_model_state(user_id,model,key,model_version,updated_from,params)
    values(owner_id,'preference-settings','owner','pref-bt-1','app',
      coalesce(previous,'{}')||pg_catalog.jsonb_build_object('enabled',p_enabled,'updatedAt',pg_catalog.now()))
    on conflict(user_id,model,key) do update set params=excluded.params,updated_at=pg_catalog.now()
    returning id into state_id;
    insert into public.money_action_history(user_id,resource,operation,target_id,source,before_data,after_data)
    values(owner_id,'money_preference_settings','set',state_id,'app',pg_catalog.jsonb_build_object('enabled',enabled_before),
      pg_catalog.jsonb_build_object('enabled',p_enabled));
  end if;
  return lemma_money.preference_settings_json(owner_id);
end;
$$;

create function public.money_set_preference_order(p_kind text,p_order jsonb) returns jsonb
language plpgsql security definer set search_path='' as $$
declare
  owner_id uuid:=lemma_money.owner();
  previous jsonb;
  before_order jsonb;
  new_order jsonb;
  state_id uuid;
begin
  if p_kind is null or p_kind not in ('meal','transport') or not lemma_money.valid_preference_order(p_order) then
    raise exception 'Order each of the four factors once, or clear the stated order' using errcode='22023';
  end if;
  perform pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtextextended('lemma-money:'||owner_id,0));
  select params into previous from public.money_model_state where user_id=owner_id and model='preference-settings' and key='owner';
  before_order:=coalesce(previous#>array['statedOrder',p_kind],'[]');
  if before_order is distinct from p_order then
    new_order:=coalesce(previous->'statedOrder','{}')||pg_catalog.jsonb_build_object(p_kind,p_order);
    insert into public.money_model_state(user_id,model,key,model_version,updated_from,params)
    values(owner_id,'preference-settings','owner','pref-bt-1','app',
      coalesce(previous,'{"enabled":false}')||pg_catalog.jsonb_build_object('statedOrder',new_order,'updatedAt',pg_catalog.now()))
    on conflict(user_id,model,key) do update set params=excluded.params,updated_at=pg_catalog.now()
    returning id into state_id;
    insert into public.money_action_history(user_id,resource,operation,target_id,source,before_data,after_data)
    values(owner_id,'money_preference_settings','order',state_id,'app',pg_catalog.jsonb_build_object(p_kind,before_order),
      pg_catalog.jsonb_build_object(p_kind,p_order));
  end if;
  return lemma_money.preference_settings_json(owner_id);
end;
$$;
revoke all on function public.money_set_preference_order(text,jsonb) from public, anon, authenticated, service_role;
grant execute on function public.money_set_preference_order(text,jsonb) to authenticated;

create or replace function lemma_money.preference_examples(p_owner uuid,p_kind text) returns jsonb
language sql stable set search_path='' as $$
  select pg_catalog.jsonb_build_object(
    'fingerprint',lemma_money.digest(lemma_money.stated_preference_order(p_owner,p_kind)::text||':'||
      coalesce(pg_catalog.string_agg(e.id::text,':' order by e.created_at,e.id),'')),
    'statedOrder',lemma_money.stated_preference_order(p_owner,p_kind),
    'samples',coalesce(pg_catalog.jsonb_agg(pg_catalog.jsonb_build_object('selected',e.selected,'alternatives',e.alternatives)
      order by e.created_at,e.id),'[]'::jsonb))
  from (select * from public.money_preference_examples where user_id=p_owner and kind=p_kind
    order by created_at desc,id desc limit 200) e;
$$;

create or replace function public.money_preferences_save(p_user uuid,p_kind text,p_fingerprint text,p_state jsonb) returns boolean
language plpgsql security definer set search_path='' as $$
declare evidence jsonb;
begin
  if pg_catalog.current_setting('role',true) is distinct from 'service_role' then
    raise exception 'Money service required' using errcode='42501';
  end if;
  if p_kind is null or p_kind not in ('meal','transport') or p_fingerprint is null or p_fingerprint !~ '^[a-f0-9]{64}$'
    or not lemma_money.preference_vector(p_state->'weights')
    or pg_catalog.jsonb_typeof(p_state->'precision') is distinct from 'array'
    or pg_catalog.jsonb_array_length(p_state->'precision')<>4
    or exists(select from pg_catalog.jsonb_array_elements(p_state->'precision') a(value) where
      case when pg_catalog.jsonb_typeof(a.value)='number' then (a.value #>> '{}')::numeric not between 1 and 10000000000000 else true end)
    or pg_catalog.jsonb_typeof(p_state->'observations') is distinct from 'number' then
    raise exception 'Invalid Money preference state' using errcode='22023';
  end if;
  perform pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtextextended('lemma-money:'||p_user,0));
  if not exists(select from public.money_model_state c where c.user_id=p_user and c.model='preference-settings'
    and c.key='owner' and c.params->'enabled'='true'::jsonb) then return false; end if;
  evidence:=lemma_money.preference_examples(p_user,p_kind);
  if evidence->>'fingerprint' is distinct from p_fingerprint or
    (p_state->>'observations')::integer<>pg_catalog.jsonb_array_length(evidence->'samples') then return false; end if;
  insert into public.money_model_state(user_id,model,key,model_version,updated_from,params)
    values(p_user,'pref-bt',p_kind,'pref-bt-1',p_fingerprint,
      pg_catalog.jsonb_build_object('weights',p_state->'weights','precision',p_state->'precision','observations',p_state->'observations','statedOrder',evidence->'statedOrder'))
    on conflict(user_id,model,key) do update set model_version=excluded.model_version,updated_from=excluded.updated_from,
      params=excluded.params,updated_at=pg_catalog.now() where public.money_model_state.updated_from is distinct from excluded.updated_from;
  return found;
end;
$$;
