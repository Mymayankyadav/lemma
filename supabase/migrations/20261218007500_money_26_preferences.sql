-- App-approved option vectors are the replayable learning evidence.
create table public.money_preference_examples (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users(id) on delete cascade,
  decision_id uuid not null,
  kind text not null check(kind in ('meal','transport')),
  selected jsonb not null check(jsonb_typeof(selected)='array' and jsonb_array_length(selected)=4),
  alternatives jsonb not null check(jsonb_typeof(alternatives)='array' and jsonb_array_length(alternatives) between 1 and 11),
  created_at timestamptz not null default now(),
  unique(user_id,decision_id),
  foreign key(user_id,decision_id) references public.money_decisions(user_id,id) on delete cascade
);
create index money_preference_example_recent on public.money_preference_examples(user_id,kind,created_at desc,id);
alter table public.money_preference_examples enable row level security;
revoke insert,update,delete,truncate on public.money_preference_examples from anon,authenticated;
grant select on public.money_preference_examples to authenticated;
create policy money_owner_select on public.money_preference_examples for select to authenticated
  using(user_id=(select auth.uid()) and not (select public.money_has_oauth_client()));

create function lemma_money.preference_vector(p jsonb) returns boolean
language plpgsql immutable set search_path='' as $$
begin
  if pg_catalog.jsonb_typeof(p) is distinct from 'array' or pg_catalog.jsonb_array_length(p)<>4 then return false; end if;
  return not exists(select from pg_catalog.jsonb_array_elements(p) a(value) where
    case when pg_catalog.jsonb_typeof(a.value)='number' then abs((a.value #>> '{}')::numeric)>10000 else true end);
end;
$$;
revoke all on function lemma_money.preference_vector(jsonb) from public,anon,authenticated,service_role;

create function lemma_money.preference_model(p_owner uuid,p_kind text) returns jsonb
language sql stable set search_path='' as $$
  select s.params from public.money_model_state s
  where s.user_id=p_owner and s.model='pref-bt' and s.key=p_kind and s.model_version='pref-bt-1'
    and exists(select from public.money_model_state c where c.user_id=p_owner and c.model='preference-settings'
      and c.key='owner' and c.params->'enabled'='true'::jsonb);
$$;
revoke all on function lemma_money.preference_model(uuid,text) from public,anon,authenticated,service_role;

create function lemma_money.preference_status(p_owner uuid,p_kind text,p_divisor numeric) returns jsonb
language sql stable set search_path='' as $$
  select pg_catalog.jsonb_build_object('observations',coalesce((learned.data->>'observations')::integer,0),
    'revealedMinorPerMinute',case when
      (learned.data->>'observations')::integer>=10 and (learned.data#>>'{weights,0}')::numeric>.0001 and
      (learned.data#>>'{weights,1}')::numeric>0
      then least(1000000,round(10000/p_divisor*(learned.data#>>'{weights,1}')::numeric/(learned.data#>>'{weights,0}')::numeric)) end)
  from (select lemma_money.preference_model(p_owner,p_kind) as data) learned;
$$;
revoke all on function lemma_money.preference_status(uuid,text,numeric) from public,anon,authenticated,service_role;

create function public.money_preferences_settings(p_enabled boolean default null) returns jsonb
language plpgsql security definer set search_path='' as $$
declare
  owner_id uuid:=lemma_money.owner();
  previous boolean;
  state_id uuid;
begin
  perform pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtextextended('lemma-money:'||owner_id,0));
  select (params->>'enabled')::boolean,id into previous,state_id from public.money_model_state where user_id=owner_id
    and model='preference-settings' and key='owner';
  if p_enabled is not null and coalesce(previous,false) is distinct from p_enabled then
    insert into public.money_model_state(user_id,model,key,model_version,updated_from,params)
    values(owner_id,'preference-settings','owner','pref-bt-1','app',
      pg_catalog.jsonb_build_object('enabled',p_enabled,'updatedAt',pg_catalog.now()))
    on conflict(user_id,model,key) do update set params=excluded.params,updated_at=pg_catalog.now()
    returning id into state_id;
    insert into public.money_action_history(user_id,resource,operation,target_id,source,before_data,after_data)
    values(owner_id,'money_preference_settings','set',state_id,'app',pg_catalog.jsonb_build_object('enabled',coalesce(previous,false)),
      pg_catalog.jsonb_build_object('enabled',p_enabled));
    previous:=p_enabled;
  end if;
  return pg_catalog.jsonb_build_object('enabled',coalesce(previous,false),'meal',lemma_money.preference_status(owner_id,'meal',30),
    'transport',lemma_money.preference_status(owner_id,'transport',60));
end;
$$;
revoke all on function public.money_preferences_settings(boolean) from public,anon,authenticated,service_role;
grant execute on function public.money_preferences_settings(boolean) to authenticated;

create function lemma_money.prelog_money_choice() returns trigger
language plpgsql security definer set search_path='' as $$
declare
  picks jsonb;
  selected_vector jsonb;
  other_vectors jsonb;
begin
  if old.status='chosen' or new.status<>'chosen' or new.kind not in ('meal','transport') or new.chosen_key is null
    or coalesce(pg_catalog.current_setting('lemma.source',true),'')<>'app'
    or not exists(select from public.money_model_state where user_id=new.user_id and model='preference-settings'
      and key='owner' and params->'enabled'='true'::jsonb) then return new; end if;
  picks:=new.proof->'options';
  if pg_catalog.jsonb_typeof(picks) is distinct from 'array' or pg_catalog.jsonb_array_length(picks)>13 then return new; end if;
  select x.value->'learningVector' into selected_vector from pg_catalog.jsonb_array_elements(picks) x(value)
    where x.value->>'key'=new.chosen_key and x.value->'feasible'='true'::jsonb
      and lemma_money.preference_vector(x.value->'learningVector') limit 1;
  if selected_vector is null then return new; end if;
  select pg_catalog.jsonb_agg(x.value->'learningVector' order by x.n) into other_vectors
    from pg_catalog.jsonb_array_elements(picks) with ordinality x(value,n)
    where x.value->>'key'<>new.chosen_key and x.value->'feasible'='true'::jsonb
      and lemma_money.preference_vector(x.value->'learningVector');
  if other_vectors is null or pg_catalog.jsonb_array_length(other_vectors) not between 1 and 11 then return new; end if;
  insert into public.money_preference_examples(user_id,decision_id,kind,selected,alternatives)
    values(new.user_id,new.id,new.kind,selected_vector,other_vectors) on conflict(user_id,decision_id) do nothing;
  return new;
end;
$$;
revoke all on function lemma_money.prelog_money_choice() from public,anon,authenticated,service_role;
create trigger money_prelog_app_choice after update of status,chosen_key on public.money_decisions
  for each row execute function lemma_money.prelog_money_choice();

create function lemma_money.preference_examples(p_owner uuid,p_kind text) returns jsonb
language sql stable set search_path='' as $$
  select pg_catalog.jsonb_build_object('fingerprint',lemma_money.digest(coalesce(pg_catalog.string_agg(e.id::text,':' order by e.created_at,e.id),'')),
    'samples',coalesce(pg_catalog.jsonb_agg(pg_catalog.jsonb_build_object('selected',e.selected,'alternatives',e.alternatives)
      order by e.created_at,e.id),'[]'::jsonb))
  from (select * from public.money_preference_examples where user_id=p_owner and kind=p_kind
    order by created_at desc,id desc limit 200) e;
$$;
revoke all on function lemma_money.preference_examples(uuid,text) from public,anon,authenticated,service_role;

create function public.money_preferences_claim() returns jsonb
language plpgsql stable security definer set search_path='' as $$
declare payload jsonb;
begin
  if pg_catalog.current_setting('role',true) is distinct from 'service_role' then
    raise exception 'Money service required' using errcode='42501';
  end if;
  select pg_catalog.jsonb_build_object('owner',samples.user_id,'kind',samples.kind)||bounded.evidence into payload
  from (
    select e.user_id,e.kind,max(e.created_at) last_choice
    from public.money_preference_examples e join public.money_model_state c on c.user_id=e.user_id and c.model='preference-settings'
      and c.key='owner' and c.params->'enabled'='true'::jsonb
    group by e.user_id,e.kind
  ) samples
  left join public.money_model_state m on m.user_id=samples.user_id and m.model='pref-bt' and m.key=samples.kind
  cross join lateral (select lemma_money.preference_examples(samples.user_id,samples.kind) evidence) bounded
  where m.updated_from is distinct from bounded.evidence->>'fingerprint'
  order by samples.last_choice,samples.user_id,samples.kind limit 1;
  return payload;
end;
$$;
revoke all on function public.money_preferences_claim() from public,anon,authenticated,service_role;
grant execute on function public.money_preferences_claim() to service_role;

create function public.money_preferences_save(p_user uuid,p_kind text,p_fingerprint text,p_state jsonb) returns boolean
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
      pg_catalog.jsonb_build_object('weights',p_state->'weights','precision',p_state->'precision','observations',p_state->'observations'))
    on conflict(user_id,model,key) do update set model_version=excluded.model_version,updated_from=excluded.updated_from,
      params=excluded.params,updated_at=pg_catalog.now() where public.money_model_state.updated_from is distinct from excluded.updated_from;
  return found;
end;
$$;
revoke all on function public.money_preferences_save(uuid,text,text,jsonb) from public,anon,authenticated,service_role;
grant execute on function public.money_preferences_save(uuid,text,text,jsonb) to service_role;

create function public.money_preferences_context(p_user uuid,p_kind text) returns jsonb
language plpgsql stable security definer set search_path='' as $$
begin
  if pg_catalog.current_setting('role',true) is distinct from 'service_role' then
    raise exception 'Money service required' using errcode='42501';
  end if;
  if p_kind is null or p_kind not in ('meal','transport') then return null; end if;
  return lemma_money.preference_model(p_user,p_kind);
end;
$$;
revoke all on function public.money_preferences_context(uuid,text) from public,anon,authenticated,service_role;
grant execute on function public.money_preferences_context(uuid,text) to service_role;
