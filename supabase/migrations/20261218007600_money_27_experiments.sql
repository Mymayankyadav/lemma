create table public.money_experiments (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users(id) on delete cascade,
  policy_id uuid not null,
  design text not null check (design in ('before_after','abab')),
  metric text not null check (metric in ('category_spend','purchase_count')),
  started_on date not null,
  stopped_on date check (stopped_on>=started_on),
  assignments jsonb not null default '{}' check (jsonb_typeof(assignments)='object'),
  status text not null default 'running' check (status in ('running','stopped','concluded')),
  result jsonb,
  version integer not null default 1 check (version>0),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique(user_id,id),
  foreign key(user_id,policy_id) references public.money_policies(user_id,id) deferrable
);
create unique index money_experiments_active_policy on public.money_experiments(user_id,policy_id)
  where status='running';
alter table public.money_experiments enable row level security;
revoke insert, update, delete, truncate on public.money_experiments from anon, authenticated;
grant select on public.money_experiments to authenticated;
create policy money_owner_select on public.money_experiments for select to authenticated using
  (user_id=(select auth.uid()) and not (select public.money_has_oauth_client()));
insert into public.money_command_resources(resource,operations) values ('money_experiments',array['start','stop']);

create function lemma_money.money_experiment_json(e public.money_experiments) returns jsonb
language sql immutable set search_path='' as $$
  select pg_catalog.jsonb_build_object('id',e.id,'version',e.version,'policyId',e.policy_id,
    'design',e.design,'metric',e.metric,'startedOn',e.started_on,'stoppedOn',e.stopped_on,'status',e.status,'result',e.result);
$$;
revoke all on function lemma_money.money_experiment_json(public.money_experiments) from public, anon, authenticated, service_role;

create function lemma_money.command_money_experiment(p_owner uuid,p_op text,p_id uuid,p_expected integer,p jsonb,p_source text)
returns jsonb language plpgsql set search_path='' as $$
declare
  e public.money_experiments%rowtype;
  policy public.money_policies%rowtype;
  previous jsonb;
  scope_day date:=lemma_money.owner_day(p_owner);
  schedule jsonb:='{}';
  pair integer;
  first_week boolean;
  p_label text;
begin
  if p_source<>'app' then raise exception 'Start or stop a Money experiment in Lemma' using errcode='42501'; end if;
  if p_op='start' then
    perform lemma_money.require_version(0,p_expected);
    perform lemma_money.only_keys(p,array['policyId','design','metric'],'experiment');
    select * into policy from public.money_policies where user_id=p_owner and id=(p->>'policyId')::uuid;
    if policy.id is null or policy.effect<>'warn' or not policy.enabled then
      raise exception 'Choose an enabled advisory rule for the experiment' using errcode='22023';
    end if;
    if p->>'metric'='category_spend' and policy.category_id is null then
      raise exception 'Choose an advisory rule tied to a category' using errcode='22023';
    end if;
    if p->>'design'='abab' then
      for pair in 0..3 loop
        p_label:=substr(lemma_money.digest(p_id::text||':'||pair),1,1);
        first_week:=p_label between '0' and '7';
        schedule:=schedule||pg_catalog.jsonb_build_object((2*pair)::text,first_week,(2*pair+1)::text,not first_week);
      end loop;
    end if;
    insert into public.money_experiments(id,user_id,policy_id,design,metric,started_on,assignments)
    values(p_id,p_owner,policy.id,p->>'design',p->>'metric',scope_day,schedule) returning * into e;
  else
    perform lemma_money.only_keys(p,array[]::text[],'experiment');
    select * into e from public.money_experiments where user_id=p_owner and id=p_id for update;
    perform lemma_money.require_version(e.version,p_expected);
    if e.status<>'running' then raise exception 'This experiment is already stopped' using errcode='22023'; end if;
    previous:=lemma_money.money_experiment_json(e);
    update public.money_experiments set status='stopped',stopped_on=scope_day,version=version+1,updated_at=pg_catalog.now()
      where user_id=p_owner and id=p_id returning * into e;
  end if;
  return pg_catalog.jsonb_build_object('changed',pg_catalog.jsonb_build_array(lemma_money.change('money_experiments',p_id,e.version)),
    'before',previous,'after',lemma_money.money_experiment_json(e));
end;
$$;
revoke all on function lemma_money.command_money_experiment(uuid,text,uuid,integer,jsonb,text)
  from public, anon, authenticated, service_role;

create function lemma_money.money_experiment_advice_on(p_owner uuid,p_policy uuid,p_day date) returns boolean
language sql stable set search_path='' as $$
  select coalesce((select (e.assignments->>((p_day-e.started_on)/7)::text)::boolean from public.money_experiments e
    where e.user_id=p_owner and e.policy_id=p_policy and e.design='abab' and e.status='running'
      and p_day between e.started_on and e.started_on+55),true);
$$;
revoke all on function lemma_money.money_experiment_advice_on(uuid,uuid,date) from public, anon, authenticated, service_role;

create function lemma_money.money_experiment_data(p_owner uuid,p_id uuid) returns jsonb
language plpgsql stable set search_path='' as $$
declare
  e public.money_experiments%rowtype;
  policy_row public.money_policies%rowtype;
  until_on date;
  since_on date;
  output jsonb;
begin
  select * into e from public.money_experiments where user_id=p_owner and id=p_id;
  if e.id is null then return null; end if;
  select * into policy_row from public.money_policies where user_id=p_owner and id=e.policy_id;
  until_on:=least(coalesce(e.stopped_on,lemma_money.owner_day(p_owner)),e.started_on+56);
  since_on:=case e.design when 'abab' then e.started_on else e.started_on-56 end;
  with days as (
    select since_on+x as day from pg_catalog.generate_series(0,greatest(0,until_on-since_on-1)) x
    where since_on<until_on
  ), observations as (
    select d.day,
      case e.metric when 'purchase_count' then coalesce(t.purchase_count,0) else coalesce(t.category_spend,0) end as value,
      case e.design when 'before_after' then d.day>=e.started_on
        else coalesce((e.assignments->>((d.day-e.started_on)/7)::text)::boolean,true) end enabled
    from days d left join lateral (
      select count(distinct q.id) filter(where q.kind='purchase') purchase_count,
        sum((s.value->>'amountBaseMinor')::numeric) filter(where s.value->>'categoryId'=policy_row.category_id::text) category_spend
      from public.money_entries q left join public.money_classifications c on c.user_id=q.user_id and c.entry_id=q.id
      left join lateral pg_catalog.jsonb_array_elements(c.splits) s(value) on true
      where q.user_id=p_owner and q.posted_at is not null and q.value_on=d.day and q.kind in ('purchase','refund','fee','reversal')
    ) t on true
  )
  select pg_catalog.jsonb_build_object('id',e.id,'version',e.version,'design',e.design,'metric',e.metric,'status',e.status,
    'watermark',lemma_money.watermark(p_owner),'coverage',pg_catalog.jsonb_build_object(
      'preWeeks',(select count(distinct (e.started_on-1-entry.value_on)/7) from public.money_entries entry
        where entry.user_id=p_owner and entry.posted_at is not null and entry.kind<>'opening'
          and entry.value_on between since_on and e.started_on-1),
      'postWeeks',(select count(distinct (entry.value_on-e.started_on)/7) from public.money_entries entry
        where entry.user_id=p_owner and entry.posted_at is not null and entry.kind<>'opening'
          and entry.value_on between e.started_on and until_on-1)),
    'days',coalesce(pg_catalog.jsonb_agg(pg_catalog.jsonb_build_object(
      'on',o.day,'value',o.value,'enabled',o.enabled) order by o.day),'[]'))
    into output from observations o;
  return output;
end;
$$;
revoke all on function lemma_money.money_experiment_data(uuid,uuid) from public, anon, authenticated, service_role;

create function public.money_experiment_inputs(p_id uuid) returns jsonb
language plpgsql stable security definer set search_path='' as $$
begin
  return lemma_money.money_experiment_data(lemma_money.owner(),p_id);
end;
$$;
revoke all on function public.money_experiment_inputs(uuid) from public, anon, authenticated, service_role;
grant execute on function public.money_experiment_inputs(uuid) to authenticated;

create function public.money_experiment_store(p_owner uuid,p_id uuid,p_version integer,p_watermark text,p_result jsonb) returns jsonb
language plpgsql security definer set search_path='' as $$
declare e public.money_experiments%rowtype; low bigint; mid bigint; high bigint; coverage jsonb;
begin
  if pg_catalog.current_setting('role',true) is distinct from 'service_role' then
    raise exception 'Money service required' using errcode='42501';
  end if;
  perform lemma_money.only_keys(p_result,array['estimateMinor','lowMinor','highMinor','basis'],'experiment result');
  low:=lemma_money.minor(p_result,'lowMinor');
  mid:=lemma_money.minor(p_result,'estimateMinor');
  high:=lemma_money.minor(p_result,'highMinor');
  if low>mid or high<mid or pg_catalog.jsonb_typeof(p_result->'basis') is distinct from 'array'
    or pg_catalog.jsonb_array_length(p_result->'basis') not between 1 and 10
    or exists(select 1 from pg_catalog.jsonb_array_elements(p_result->'basis') b(value)
      where pg_catalog.jsonb_typeof(b.value)<>'string' or char_length(b.value#>>'{}')>240) then
    raise exception 'Provide a bounded result and ordered uncertainty interval' using errcode='22023';
  end if;
  perform pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtextextended('lemma-money:'||p_owner,0));
  select * into e from public.money_experiments where user_id=p_owner and id=p_id and status='stopped' for update;
  perform lemma_money.require_version(e.version,p_version);
  if p_watermark is distinct from lemma_money.watermark(p_owner) then
    raise exception 'Money evidence changed. Refresh the experiment analysis.' using errcode='P4102';
  end if;
  coverage:=lemma_money.money_experiment_data(p_owner,p_id)->'coverage';
  if e.stopped_on-e.started_on<(case e.design when 'abab' then 56 else 28 end)
    or (coverage->>'postWeeks')::integer < (case e.design when 'abab' then 8 else 4 end)
    or e.design='before_after' and (coverage->>'preWeeks')::integer<8 then
    raise exception 'More observed periods are needed for the experiment result' using errcode='22023';
  end if;
  update public.money_experiments set result=p_result,status='concluded',version=version+1,updated_at=pg_catalog.now()
    where user_id=p_owner and id=p_id returning * into e;
  return lemma_money.money_experiment_json(e);
end;
$$;
revoke all on function public.money_experiment_store(uuid,uuid,integer,text,jsonb) from public, anon, authenticated, service_role;
grant execute on function public.money_experiment_store(uuid,uuid,integer,text,jsonb) to service_role;

create function public.money_experiment_inputs_service(p_owner uuid,p_id uuid) returns jsonb
language plpgsql stable security definer set search_path='' as $$
begin
  if pg_catalog.current_setting('role',true) is distinct from 'service_role' then
    raise exception 'Money service required' using errcode='42501';
  end if;
  return lemma_money.money_experiment_data(p_owner,p_id);
end;
$$;
revoke all on function public.money_experiment_inputs_service(uuid,uuid) from public, anon, authenticated, service_role;
grant execute on function public.money_experiment_inputs_service(uuid,uuid) to service_role;
