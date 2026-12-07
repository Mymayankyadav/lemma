create or replace function public.life_security_audit(p_expected_owner uuid,p_day date,p_client uuid,p_kind text,
  p_before_at timestamptz default null,p_before_id uuid default null,p_time_zone text default 'UTC')
returns jsonb language plpgsql stable security definer set search_path = '' as $$
declare
  owner_id uuid := lemma_life.require_owner(p_expected_owner);
  day_start timestamptz := '-infinity';
  day_end timestamptz := 'infinity';
  matching_tools text[] := case p_kind
    when 'life_context' then array['life_context','life.context.read']
    when 'life_items' then array['life_search','life_get','life.items.read']
    when 'propose' then array['propose','life.propose']
    when 'browser' then array['browser_read','browser_act','browser_request_site','site_access_revoke','life.browser','life.watch']
    when 'lookup' then array['lookup','life.lookup']
    else array[p_kind]
  end;
  lines jsonb;
begin
  if (p_before_at is null) <> (p_before_id is null) then
    raise exception 'Both audit cursor fields are required' using errcode = '22023';
  end if;
  if p_time_zone is distinct from 'UTC' and not exists (
    select 1 from pg_catalog.pg_timezone_names tz where tz.name = p_time_zone
  ) then
    raise exception 'Unknown audit time zone' using errcode = '22023';
  end if;
  if p_day between date '0001-01-01' and date '9999-12-31' then
    -- Bound the index scan in UTC. The local-date check also covers a clock
    -- change that repeats midnight, when converting midnight would pick one occurrence.
    day_start := (p_day - 1)::timestamp at time zone 'UTC';
    day_end := (p_day + 2)::timestamp at time zone 'UTC';
  end if;
  with activity as (
    select g.request_key as id,g.created_at as at,g.client_id as client,
      coalesce(d.tool,g.scope) as tool,d.operation,coalesce(d.outcome,g.decision) as outcome,d.session_id as session,'{}'::jsonb as site_access
    from public.life_grant_uses g left join lemma_life.mcp_call_details d
      on (d.user_id,d.request_key) = (g.user_id,g.request_key) where g.user_id = owner_id
      and not exists (select 1 from lemma_life.site_access_audit a where (a.user_id,a.id) = (g.user_id,g.request_key))
    union all
    select b.id,b.created_at,s.client_id,'browser_act',b.step_kind,b.decision,b.session_id,'{}'::jsonb
    from public.life_browser_steps b join public.life_browser_sessions s
      on (s.user_id,s.id) = (b.user_id,b.session_id) where b.user_id = owner_id
    union all
    select b.id,g.created_at,g.client_id,'browser_act',b.step_kind,b.outcome,b.session_id,'{}'::jsonb
    from lemma_life.mcp_browser_step_receipts b join public.life_grant_uses g
      on (g.user_id,g.request_key) = (b.user_id,b.request_key) where b.user_id = owner_id
    union all
    select a.id,a.created_at,a.client_id,case when a.operation = 'revoke' then 'site_access_revoke' else 'browser_request_site' end,
      a.operation,a.outcome,a.session_id,jsonb_build_object('site_access',jsonb_strip_nulls(jsonb_build_object(
        'origin',a.origin,'level',a.level,'duration',a.duration,'source',coalesce(a.revoked_from,a.source))))
    from lemma_life.site_access_audit a where a.user_id = owner_id
  ), with_safety as (
    select a.*,null::text as event,null::text as origin from activity a
    union all
    select r.id,coalesce(r.performed_at,r.created_at),r.client_id,'browser_act',r.step_kind,r.outcome,r.session_id,'{}'::jsonb,r.event,r.origin
      from lemma_life.mcp_browser_safety_receipts r where r.user_id = owner_id
  ), filtered as (
    select a.* from with_safety a
    where a.at between day_start and day_end
      and (p_day is null or (a.at at time zone p_time_zone)::date = p_day)
      and (p_client is null or p_client = a.client) and (p_kind is null or a.tool = any(matching_tools))
      and (p_before_at is null or a.at < p_before_at or (a.at = p_before_at and a.id > p_before_id))
    order by a.at desc,a.id limit 100
  )
  select coalesce(jsonb_agg(
    (to_jsonb(f) - 'site_access' - case when f.event is null then array['event','origin'] else '{}'::text[] end)
      || f.site_access order by f.at desc,f.id),'[]'::jsonb) into lines from filtered f;
  return lines;
end
$$;
