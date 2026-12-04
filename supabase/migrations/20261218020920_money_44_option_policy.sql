create function lemma_money.decision_option_policy(p_owner uuid,p_kind text,p_category uuid) returns jsonb
language sql stable set search_path='' as $$
  with active as (
    select p.* from public.money_policies p where p.user_id=p_owner and p.enabled
      and (p.category_id is null or p.category_id=p_category)
  ), civil as (
    select pg_catalog.to_char(pg_catalog.now() at time zone (lemma_money.settings(p_owner)->>'timeZone'),'HH24:MI') as clock
  ), hours as (
    select p.params#>>'{forbidden,from}' start_time,p.params#>>'{forbidden,to}' end_time from active p
    where p.kind='time_window' and p.effect='block' and p_kind='meal'
      and p.params#>>'{forbidden,from}' ~ '^([01][0-9]|2[0-3]):[0-5][0-9]$'
      and p.params#>>'{forbidden,to}' ~ '^([01][0-9]|2[0-3]):[0-5][0-9]$'
  ), transport as (
    select p.params from active p where p_kind='transport' and p.kind='transport_risk'
    order by (p.category_id is not null) desc,p.created_at,p.id limit 1
  )
  select pg_catalog.jsonb_strip_nulls(pg_catalog.jsonb_build_object(
    'deliveryBlocked',exists(select 1 from hours h cross join civil c
      where h.start_time<h.end_time and c.clock>=h.start_time and c.clock<h.end_time
        or h.start_time>h.end_time and (c.clock>=h.start_time or c.clock<h.end_time)),
    'risk',(select case when t.params->>'hardMaxLateProb' ~ '^(0(\.[0-9]{1,8})?|1(\.0{1,8})?)$'
      then (t.params->>'hardMaxLateProb')::numeric end from transport t),
    'penaltyMinor',(select case when t.params->>'softPenaltyPerMinMinor' ~ '^[0-9]{1,15}$'
      then (t.params->>'softPenaltyPerMinMinor')::bigint end from transport t),
    'timeValueMinor',(select case when t.params->>'timeValueMinor' ~ '^[0-9]{1,15}$'
      then (t.params->>'timeValueMinor')::bigint end from transport t)));
$$;
revoke all on function lemma_money.decision_option_policy(uuid,text,uuid) from public, anon, authenticated, service_role;

