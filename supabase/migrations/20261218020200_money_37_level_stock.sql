alter table public.supply_observations add column level_state text
  check (level_state is null or kind='level' and quantity=0 and level_state in ('enough','low','out'));

create table public.money_supply_level_estimates (
  user_id uuid not null,
  item_id uuid not null,
  item_version integer not null check (item_version>0),
  source_id uuid not null,
  as_of_on date not null,
  quantity numeric not null check (quantity between 0 and 1e18),
  low numeric not null check (low between 0 and quantity),
  high numeric not null check (high between quantity and 1e18),
  runout jsonb not null check (jsonb_typeof(runout)='object'),
  primary key (user_id,item_id),
  foreign key (user_id,item_id) references public.supply_items(user_id,id) on delete cascade,
  foreign key (user_id,source_id) references public.supply_observations(user_id,id) on delete cascade
);
alter table public.money_supply_level_estimates enable row level security;
revoke insert, update, delete, truncate on public.money_supply_level_estimates from anon, authenticated;

create function public.money_supply_level_enqueue_due(p_limit integer default 25) returns integer
language plpgsql security definer set search_path='' as $$
declare
  owner_id uuid;
  queued integer:=0;
begin
  if pg_catalog.current_setting('role',true) is distinct from 'service_role' then
    raise exception 'Money service authorization required' using errcode='42501';
  end if;
  if p_limit is null or p_limit not between 1 and 50 then
    raise exception 'Invalid Money scheduler limit' using errcode='22023';
  end if;
  for owner_id in
    select distinct s.user_id from public.supply_items s
    where not s.archived and s.reorder_at>0 and coalesce(s.expires_on,lemma_money.owner_day(s.user_id))>=lemma_money.owner_day(s.user_id)
      and exists(select 1 from public.supply_observations o where o.user_id=s.user_id and o.item_id=s.id
        and o.kind='level' and o.observed_on between lemma_money.owner_day(s.user_id)-60 and lemma_money.owner_day(s.user_id))
      and not exists(select 1 from public.money_jobs j where j.user_id=s.user_id
        and j.idempotency_key='insights:'||lemma_money.watermark(s.user_id))
    order by s.user_id limit p_limit
  loop
    perform lemma_money.enqueue_insights(owner_id);
    queued:=queued+1;
  end loop;
  return queued;
end;
$$;
revoke all on function public.money_supply_level_enqueue_due(integer) from public, anon, authenticated, service_role;
grant execute on function public.money_supply_level_enqueue_due(integer) to service_role;

create function public.money_supply_level_inputs(p_job_id uuid,p_lease_id uuid) returns jsonb
language plpgsql stable security definer set search_path='' as $$
declare
  job public.money_jobs%rowtype;
  day date;
begin
  if pg_catalog.current_setting('role',true) is distinct from 'service_role' then
    raise exception 'Money service authorization required' using errcode='42501';
  end if;
  select * into job from public.money_jobs j where j.id=p_job_id and j.kind='insights'
    and j.status='running' and j.lease_id=p_lease_id and j.lease_until>pg_catalog.statement_timestamp();
  if job.id is null or job.idempotency_key<>'insights:'||lemma_money.watermark(job.user_id) then return '[]'; end if;
  day:=lemma_money.owner_day(job.user_id);

  return (select coalesce(pg_catalog.jsonb_agg(pg_catalog.jsonb_build_object(
    'id',s.id,'on',day,'version',s.version,'sourceId',latest.id,'expiresOn',s.expires_on,
    'dailyRate',s.daily_rate,'lowAt',s.reorder_at,'events',history.events)
    order by latest.observed_on desc,s.id),'[]')
    from (select * from public.supply_items where user_id=job.user_id and not archived and reorder_at>0
      and coalesce(expires_on,day)>=day order by area,label,id limit 50) s
    join lateral (
      select o.id,o.observed_on from public.supply_observations o
      where o.user_id=job.user_id and o.item_id=s.id and o.observed_on between day-90 and day
      order by o.observed_at desc,o.id desc limit 1
    ) latest on true
    join lateral (
      select pg_catalog.jsonb_agg(pg_catalog.jsonb_build_object('id',o.id,'on',o.observed_on,'quantity',o.quantity,
        'kind',coalesce(o.level_state,o.kind))
        order by o.observed_on,o.observed_at,o.id) as events,
        bool_or(o.kind='level') as has_level
      from (select * from public.supply_observations where user_id=job.user_id and item_id=s.id
        and observed_on between day-90 and day order by observed_on desc,observed_at desc,id desc limit 80) o
    ) history on history.has_level
    where not exists(select 1 from public.money_supply_level_estimates e where e.user_id=job.user_id and e.item_id=s.id
      and e.item_version=s.version and e.source_id=latest.id and e.as_of_on=day));
end;
$$;
revoke all on function public.money_supply_level_inputs(uuid,uuid) from public, anon, authenticated, service_role;
grant execute on function public.money_supply_level_inputs(uuid,uuid) to service_role;

create function public.money_supply_level_store(p_job_id uuid,p_lease_id uuid,p_on date,p_results jsonb) returns integer
language plpgsql security definer set search_path='' as $$
declare
  job public.money_jobs%rowtype;
  owner_id uuid;
  saved integer;
begin
  if pg_catalog.current_setting('role',true) is distinct from 'service_role' then
    raise exception 'Money service authorization required' using errcode='42501';
  end if;
  if pg_catalog.jsonb_typeof(p_results) is distinct from 'array' or pg_catalog.jsonb_array_length(p_results)>50
      or pg_catalog.octet_length(p_results::text)>30000 then
    raise exception 'Provide at most 50 bounded level estimates' using errcode='22023';
  end if;
  select j.user_id into owner_id from public.money_jobs j where j.id=p_job_id and j.kind='insights';
  if owner_id is null then return 0; end if;
  perform pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtextextended('lemma-money:'||owner_id,0));
  select * into job from public.money_jobs j where j.id=p_job_id and j.kind='insights'
    and j.status='running' and j.lease_id=p_lease_id and j.lease_until>pg_catalog.statement_timestamp() for update;
  if job.id is null or p_on is distinct from lemma_money.owner_day(job.user_id)
      or job.idempotency_key<>'insights:'||lemma_money.watermark(job.user_id) then return 0; end if;

  insert into public.money_supply_level_estimates as current_estimate
    (user_id,item_id,item_version,source_id,as_of_on,quantity,low,high,runout)
  select job.user_id,s.id,s.version,o.id,p_on,result.quantity,result.low,result.high,result.runout
  from pg_catalog.jsonb_to_recordset(p_results) result(id uuid,version integer,"sourceId" uuid,
    quantity numeric,low numeric,high numeric,runout jsonb)
  join public.supply_items s on s.user_id=job.user_id and s.id=result.id and s.version=result.version and not s.archived
  join lateral (
    select obs.id from public.supply_observations obs where obs.user_id=job.user_id and obs.item_id=s.id
      and obs.observed_on between p_on-90 and p_on order by obs.observed_at desc,obs.id desc limit 1
  ) o on o.id=result."sourceId"
  on conflict (user_id,item_id) do update set item_version=excluded.item_version,source_id=excluded.source_id,
    as_of_on=excluded.as_of_on,quantity=excluded.quantity,low=excluded.low,high=excluded.high,runout=excluded.runout
    where current_estimate.as_of_on<excluded.as_of_on or
      current_estimate.as_of_on=excluded.as_of_on and current_estimate.item_version<=excluded.item_version;
  get diagnostics saved=row_count;
  return saved;
end;
$$;
revoke all on function public.money_supply_level_store(uuid,uuid,date,jsonb) from public, anon, authenticated, service_role;
grant execute on function public.money_supply_level_store(uuid,uuid,date,jsonb) to service_role;

create or replace function lemma_money.supplies(p_owner uuid) returns jsonb
language sql stable set search_path='' as $$
  with owner_day as (select lemma_money.owner_day(p_owner) as day)
  select coalesce(pg_catalog.jsonb_agg(pg_catalog.jsonb_build_object('id',s.id,'version',s.version,
    'label',s.label,'itemClass',s.item_class,'area',s.area,'unit',s.unit,
    'quantity',case when o.state is not null then '' else coalesce(o.quantity,0)::text end,
    'observedOn',coalesce(o.observed_on,s.created_at::date),
    'estimatedQuantity',case when s.expires_on<d.day or o.state='out' and e.item_id is null and changes.events=0 then '0'
      when e.item_id is not null then e.quantity::text when o.state is not null then '' else t.estimated::text end,
    'dailyRate',s.daily_rate,'reorderAt',s.reorder_at,'expiresOn',s.expires_on,'archived',s.archived,
    'status',case when o.id is null then 'check' when s.expires_on<d.day then 'out'
      when d.day-o.observed_on>case when s.expires_on is null then 60 else 14 end then 'check'
      when o.state is not null and e.item_id is null and changes.events>0 then 'check'
      when o.state is not null and (e.item_id is null or o.observed_on=d.day and changes.events=0) then o.state
      when coalesce(e.quantity,t.estimated)<=0 then 'out'
      when coalesce(e.quantity,t.estimated)<=s.reorder_at then 'low' else 'enough' end,
    'grade',case when o.id is null then 'missing'
      when d.day-o.observed_on>case when s.expires_on is null then 60 else 14 end then 'stale'
      when o.state is not null and e.item_id is not null then 'estimated'
      when o.state is not null and (o.state<>'out' or changes.events>0) and coalesce(s.expires_on,d.day)>=d.day then 'missing'
      when o.observed_on=d.day and changes.events=0 then 'reported'
      else 'estimated' end)
    || case when o.state is not null then pg_catalog.jsonb_build_object('levelState',o.state) else '{}'::jsonb end
    || case when e.item_id is not null then pg_catalog.jsonb_build_object('levelEstimate',
      pg_catalog.jsonb_build_object('low',e.low,'high',e.high,'runout',e.runout)) else '{}'::jsonb end
    order by s.archived,s.area,s.label,s.id),'[]'::jsonb)
  from (select * from public.supply_items where user_id=p_owner order by archived,area,label,id limit 50) s
  cross join owner_day d
  left join lateral (
    select o.*,o.level_state as state
    from public.supply_observations o where user_id=p_owner and item_id=s.id
      and kind in ('count','level') and observed_on<=d.day
    order by observed_on desc,observed_at desc,id desc limit 1
  ) o on true
  left join lateral (
    select id from public.supply_observations where user_id=p_owner and item_id=s.id and observed_on between d.day-90 and d.day
    order by observed_at desc,id desc limit 1
  ) latest on true
  left join public.money_supply_level_estimates e on e.user_id=p_owner and e.item_id=s.id and not s.archived
    and e.as_of_on=d.day and e.item_version=s.version and e.source_id=latest.id and coalesce(s.expires_on,d.day)>=d.day
  left join lateral (
    select coalesce(sum(case event.kind when 'purchase' then event.quantity else -event.quantity end),0) as units,
      count(*) as events
    from public.supply_observations event where event.user_id=p_owner and event.item_id=s.id
      and event.kind in ('purchase','use','waste') and event.observed_on<=d.day
      and (o.id is null or (event.observed_on,event.observed_at,event.id)>(o.observed_on,o.observed_at,o.id))
  ) changes on true
  left join lateral (
    select case when o.id is not null then greatest(0,o.quantity+changes.units-s.daily_rate*(d.day-o.observed_on))
      else greatest(0,changes.units) end estimated
  ) t on true;
$$;

-- A coarse observation carries a category, never a purchase count.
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
begin
  perform lemma_money.only_keys(p,array['kind','title','amountMinor','accountId','categoryId','supplyId','neededOn',
    'replacement','usableCount','decisionId','options','minutesAvailable','deadlineMinute','deadlineKind'],'evaluation');
  if kind is null or kind not in ('purchase','meal','transport','investment','debt_vs_invest','subscription')
    or amount<0 or pg_catalog.octet_length(p::text)>18000
    or (p ? 'options' and (pg_catalog.jsonb_typeof(p->'options') is distinct from 'array'
      or pg_catalog.jsonb_array_length(p->'options')>6)) then
    raise exception 'Invalid Money decision request' using errcode='22023';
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
  facts:=pg_catalog.jsonb_build_array(pg_catalog.jsonb_build_object('label','Price','fact',
    lemma_money.fact(amount,'reported',pg_catalog.now(),array['requested-price'])));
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
    'hardSpendMinor',hard_cap,'preference',preference,
    'input',pg_catalog.jsonb_strip_nulls(pg_catalog.jsonb_build_object('amountMinor',amount,
      'safeToSpendMinor',cash->'value','envelopeRemainingMinor',remaining,'envelopeHard',hard,'blocked',blocked,
      'blockReason',case when blocked then 'An owner spending rule blocks this option. Check the category and limit.' end,
      'waitingDays',wait_days,'replacement',coalesce((p->>'replacement')::boolean,false),
      'questionsAvailable',not (p ? 'usableCount') and not (p ? 'decisionId') and asked<3)));
end;
$$;

-- Coarse states are typed independently of notes and retained as immutable observations.
create or replace function lemma_money.command_supplies(p_owner uuid,p_resource text,p_op text,p_id uuid,p_expected integer,p_patch jsonb,p_source text)
returns jsonb language plpgsql set search_path = '' as $$
declare
  item public.supply_items%rowtype;
  obs_id uuid;
  item_id uuid;
  date_value date;
  result jsonb;
  level_value text:=p_patch->>'levelState';
begin
  if p_op='observe' then
    perform lemma_money.only_keys(p_patch,array['itemId','quantity','observedOn','kind','noteText','levelState'],'patch');
    if p_patch ? 'levelState' and (p_patch->>'kind' is distinct from 'level'
        or level_value is null or level_value not in ('enough','low','out')) then
      raise exception 'Choose Enough, Low or Finished for a level observation' using errcode='22023';
    end if;
    item_id:=case when p_resource='supply_items' then p_id else (p_patch ->> 'itemId')::uuid end;
    select * into item from public.supply_items where user_id=p_owner and id=item_id and not archived for update;
    if not found then raise exception 'Supply item not found' using errcode='P0002'; end if;
    perform lemma_money.require_version(case when p_resource='supply_items' then item.version else 0 end,p_expected);
    date_value:=lemma_money.civil_date(p_patch,'observedOn',lemma_money.owner_day(p_owner));
    if date_value>lemma_money.owner_day(p_owner) then raise exception 'Supply observations cannot be future dated' using errcode='22023'; end if;
    insert into public.supply_observations(id,user_id,item_id,quantity,observed_on,kind,level_state,note_text,created_via)
    values(case when p_resource='supply_observations' then p_id else pg_catalog.gen_random_uuid() end,p_owner,item_id,
      case when level_value is not null then 0 else lemma_money.decimal(p_patch,'quantity') end,
      date_value,coalesce(p_patch ->> 'kind','count'),level_value,
      lemma_money.text_value(p_patch,'noteText',120),p_source) returning id into obs_id;
    update public.supply_items set version=version+1,updated_at=pg_catalog.now() where user_id=p_owner and id=item_id;
    return pg_catalog.jsonb_build_object('changed',pg_catalog.jsonb_build_array(
      lemma_money.change('supply_items',item_id,item.version+1),lemma_money.change('supply_observations',obs_id,1)));
  end if;
  if p_op='archive' then
    perform lemma_money.only_keys(p_patch,array[]::text[],'patch');
    return lemma_money.write_versioned(p_owner,'supply_items',p_id,p_expected,'{"archived":true}',false);
  end if;
  perform lemma_money.only_keys(p_patch,array['label','area','unit','itemClass','dailyRate','reorderAt','quantity','observedOn','expiresOn'],'patch');
  result:=lemma_money.write_versioned(p_owner,'supply_items',p_id,p_expected,lemma_money.translated_patch(
    p_patch-array['quantity','observedOn'],array['label','area','unit','itemClass','dailyRate','reorderAt','expiresOn']),p_op='create');
  if p_patch ? 'quantity' then
    date_value:=lemma_money.civil_date(p_patch,'observedOn',lemma_money.owner_day(p_owner));
    if date_value>lemma_money.owner_day(p_owner) then raise exception 'Supply observations cannot be future dated' using errcode='22023'; end if;
    insert into public.supply_observations(user_id,item_id,quantity,observed_on,created_via)
    values(p_owner,p_id,lemma_money.decimal(p_patch,'quantity'),date_value,p_source) returning id into obs_id;
    result:=pg_catalog.jsonb_set(result,'{changed}',result -> 'changed' || pg_catalog.jsonb_build_array(
      lemma_money.change('supply_observations',obs_id,1)));
  end if;
  return result;
end;
$$;
