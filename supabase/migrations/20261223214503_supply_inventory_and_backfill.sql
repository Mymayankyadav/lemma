-- Apply the worker bound to eligible inputs. The existing owner snapshot is the complete detail source.
create function public.money_supply_level_page(p_job_id uuid,p_lease_id uuid,p_after uuid) returns jsonb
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

  return (select coalesce(pg_catalog.jsonb_agg(batch.input order by batch.id),'[]'::jsonb) from (
    select s.id, pg_catalog.jsonb_build_object(
    'id',s.id,'on',day,'version',s.version,'sourceId',latest.id,'sourceOn',latest.observed_on,'expiresOn',s.expires_on,
    'dailyRate',s.daily_rate,'lowAt',s.reorder_at,'events',history.events)
    as input from public.supply_items s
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
    where s.user_id=job.user_id and not s.archived and s.reorder_at>0 and coalesce(s.expires_on,day)>=day
      and (p_after is null or s.id>p_after) and not exists(select 1 from public.money_supply_level_estimates e where e.user_id=job.user_id and e.item_id=s.id
      and e.item_version=s.version and e.source_id=latest.id and e.as_of_on=day)
    order by s.id limit 50) batch);
end;
$$;
revoke all on function public.money_supply_level_page(uuid,uuid,uuid) from public, anon, authenticated, service_role;
grant execute on function public.money_supply_level_page(uuid,uuid,uuid) to service_role;

create or replace function public.money_supply_level_inputs(p_job_id uuid,p_lease_id uuid) returns jsonb
language sql stable security definer set search_path='' as $$
 select public.money_supply_level_page(p_job_id,p_lease_id,null);
$$;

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
  from (select * from public.supply_items where user_id=p_owner) s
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
