-- BUG1792: list calendar blocks for the active study day, including after midnight.
create function public.lemma_study_rollover_instant(p_wall timestamp,p_zone text)
returns timestamptz language plpgsql stable strict set search_path = '' as $rollover$
declare
 v_after timestamptz := public.lemma_civil_instant(p_wall,p_zone,0);
 v_before timestamptz;
 v_probe timestamptz;
begin
 if v_after is not null then
  return v_after;
 end if;
 -- A skipped wall time round-trips later by the size of the gap. This
 -- brackets the transition on the timeline. Zone transitions use whole seconds.
 v_after := p_wall at time zone p_zone;
 v_before := v_after - ((v_after at time zone p_zone) - p_wall);
 v_before := pg_catalog.date_trunc('second',v_before);
 v_after := pg_catalog.date_trunc('second',v_after);
 while v_after - v_before > interval '1 second' loop
  v_probe := pg_catalog.date_trunc('second',v_before + (v_after - v_before) / 2);
  if (v_probe at time zone p_zone) < p_wall then
   v_before := v_probe;
  else
   v_after := v_probe;
  end if;
 end loop;
 return v_after;
end
$rollover$;
revoke all on function public.lemma_study_rollover_instant(timestamp,text) from public,anon,authenticated,service_role;

-- Replace the RPC in place to retain its signature and service-role-only grants.
create or replace function public.mcp_read(p_user uuid,p_what text,p_args jsonb default '{}'::jsonb)
returns jsonb language plpgsql security definer set search_path = '' as $read$
declare
 v_s public.settings%rowtype; v_today date; v_tz text; v_ds timestamp; v_de timestamptz; v_ws integer;
 v_we integer; v_free pg_catalog.int4multirange; v_r pg_catalog.int4range; v_busy record;
 v_rollover interval; v_study_start timestamp; v_study_end timestamp;
 v_block_start timestamptz; v_block_end timestamptz;
 v_now integer; v_total integer := 0; v_left integer := 0; v_days integer;
 v_page jsonb; v_tasks jsonb; v_blocks jsonb; v_timer jsonb; v_deadlines jsonb; v_home jsonb;
begin
 if pg_catalog.current_setting('role',true) <> 'service_role' then raise exception 'Service role required'; end if;
 if p_user is null then raise exception 'Owner required'; end if;
 select * into v_s from public.settings where user_id = p_user;
 if not found then raise exception 'Owner not found'; end if;
 if p_args is null or pg_catalog.jsonb_typeof(p_args) is distinct from 'object' then raise exception 'args must be an object'; end if;
 perform pg_catalog.set_config('request.jwt.claims',
  pg_catalog.jsonb_build_object('sub',p_user,'role','authenticated')::text,true);
 if p_what = 'progress' then
  v_days := coalesce((p_args->>'days')::integer,30);
  if v_days not between 1 and 365 then raise exception 'days must be 1..365'; end if;
  return pg_catalog.jsonb_build_object('what','progress','days',v_days,'report',public.insights(v_days));
 elsif p_what = 'export' then
  v_page := public.lemma_export_page_for(p_user,nullif(p_args->>'table',''),nullif(p_args->>'cursor',''),
   coalesce((p_args->>'limit')::integer,100));
  return pg_catalog.jsonb_build_object('what','export','page',v_page);
 elsif p_what = 'devices' then
  return pg_catalog.jsonb_build_object('what','devices','devices',
   (select coalesce(pg_catalog.jsonb_agg(pg_catalog.jsonb_build_object('id',d.id,'label',d.label,'platform',d.platform,
     'last_seen_at',d.last_seen_at,'minutes_since_seen',floor(extract(epoch from (pg_catalog.now() - d.last_seen_at)) / 60)::integer)
     order by d.last_seen_at desc),'[]'::jsonb) from public.app_devices d where d.user_id = p_user));
 elsif p_what = 'connection' then
  -- Health of the chat connection and the owner's devices. Never a secret, endpoint or key.
  return pg_catalog.jsonb_build_object('what','connection',
   'connector',pg_catalog.jsonb_build_object('last_seen_at',v_s.connector_last_seen_at,'last_client',v_s.connector_last_client,
    'minutes_since_seen',case when v_s.connector_last_seen_at is null then null
     else floor(extract(epoch from (pg_catalog.now() - v_s.connector_last_seen_at)) / 60)::integer end),
   'devices',(select coalesce(pg_catalog.jsonb_agg(pg_catalog.jsonb_build_object('id',d.id,'label',d.label,
      'platform',d.platform,'last_ok_at',d.last_ok_at,'failures',d.failures,'disabled_at',d.disabled_at,
      'disabled_reason',d.disabled_reason,'version',d.version) order by d.created_at),'[]'::jsonb)
     from public.push_devices d where d.user_id = p_user),
   'notifications',pg_catalog.jsonb_build_object(
    'queued',(select count(*) from public.notifications n where n.user_id = p_user and n.status = 'queued'),
    'sent_24h',(select count(*) from public.notifications n where n.user_id = p_user and n.status = 'sent' and n.sent_at > pg_catalog.now() - interval '24 hours'),
    'failed_24h',(select count(*) from public.notifications n where n.user_id = p_user and n.status = 'failed' and n.created_at > pg_catalog.now() - interval '24 hours')),
   'pending_confirmations',(select coalesce(pg_catalog.jsonb_agg(c.action),'[]'::jsonb)
     from public.account_confirmations c where c.user_id = p_user and c.used_at is null and c.expires_at > pg_catalog.now()));
 elsif p_what <> 'today' then
  raise exception 'Unknown read';
 end if;

 -- Use the same captured settings for the study date and both of its boundaries.
 v_tz := v_s.time_zone;
 v_rollover := pg_catalog.make_interval(hours => v_s.rollover_hour);
 v_today := ((pg_catalog.now() at time zone v_tz) - v_rollover)::date;
 -- Planning uses wall-clock minutes from civil midnight.
 v_ds := v_today::timestamp; v_de := (v_ds + interval '1 day') at time zone v_tz;
 -- The block list uses the study day. Convert both civil boundaries separately.
 v_study_start := v_ds + v_rollover;
 v_study_end := v_study_start + interval '1 day';
 v_block_start := public.lemma_study_rollover_instant(v_study_start,v_tz);
 v_block_end := public.lemma_study_rollover_instant(v_study_end,v_tz);
 -- If the clock moved back across rollover, the wall date still selects the
 -- preceding study date. Use the next occurrence of its end boundary.
 if v_block_end <= pg_catalog.now() then
  v_block_end := coalesce(public.lemma_civil_instant(v_study_end,v_tz,1),v_block_end);
 end if;
 select coalesce(pg_catalog.jsonb_agg(t order by t->>'due_date' nulls last,t->>'priority_rank',t->>'title'),'[]'::jsonb) into v_tasks from (
  select pg_catalog.jsonb_build_object('id',k.id,'title',k.title,'priority',k.priority,
    'priority_rank',case k.priority when 'high' then 0 when 'normal' then 1 else 2 end,'status',k.status,
    'due_kind',k.due_kind,'due_date',coalesce(k.due_date,(k.due_at at time zone v_tz)::date),'due_at',k.due_at,
    'estimate_minutes',k.estimate_minutes,'version',k.version,'series_id',k.series_id,
    'overdue',coalesce(k.due_date,(k.due_at at time zone v_tz)::date) < v_today) as t
  from public.tasks k where k.user_id = p_user and k.status in ('backlog','in_progress')
   and (k.status = 'in_progress' or coalesce(k.due_date,(k.due_at at time zone v_tz)::date) <= v_today)
  order by coalesce(k.due_date,(k.due_at at time zone v_tz)::date) nulls last limit 50) q;
 select coalesce(pg_catalog.jsonb_agg(pg_catalog.jsonb_build_object('id',b.id,'title',b.title,'kind',b.kind,
   'status',b.status,'starts_at',b.starts_at,'ends_at',b.ends_at,'task_id',b.task_id,'version',b.version)
   order by b.starts_at),'[]'::jsonb) into v_blocks
  from public.calendar_blocks b where b.user_id = p_user and b.status <> 'cancelled'
   and b.ends_at > v_block_start and b.starts_at < v_block_end;
 select pg_catalog.jsonb_build_object('id',e.id,'status',e.status,'intent',e.intent,'mode',e.mode,'version',e.version,
   'intervals',(select coalesce(pg_catalog.jsonb_agg(pg_catalog.jsonb_build_object('kind',i.kind,
     'started_at',i.started_at,'ended_at',i.ended_at) order by i.started_at),'[]'::jsonb)
     from public.study_intervals i where i.user_id = p_user and i.entry_id = e.id))
  into v_timer from public.study_entries e where e.user_id = p_user and e.status in ('running','paused')
  order by e.created_at desc limit 1;
 select coalesce(pg_catalog.jsonb_agg(pg_catalog.jsonb_build_object('id',d.id,'title',d.title,'kind',d.kind,
   'due_date',coalesce(d.due_date,(d.due_at at time zone v_tz)::date),'remaining_minutes',d.remaining_minutes,
   'version',d.version) order by coalesce(d.due_date,(d.due_at at time zone v_tz)::date)),'[]'::jsonb) into v_deadlines
  from public.deadlines d where d.user_id = p_user and d.status = 'open'
   and coalesce(d.due_date,(d.due_at at time zone v_tz)::date) <= v_today + 14;
 -- Free time: the working window minus every live block, and what is left of it from now on.
 v_ws := split_part(v_s.planning->>'window_start',':',1)::integer * 60 + split_part(v_s.planning->>'window_start',':',2)::integer;
 v_we := split_part(v_s.planning->>'window_end',':',1)::integer * 60 + split_part(v_s.planning->>'window_end',':',2)::integer;
 v_free := pg_catalog.int4multirange(pg_catalog.int4range(v_ws,v_we));
 for v_busy in select b.starts_at at time zone v_tz as ls,b.ends_at at time zone v_tz as le
   from public.calendar_blocks b where b.user_id = p_user and b.status <> 'cancelled'
    and b.ends_at > (v_ds at time zone v_tz) and b.starts_at < v_de loop
  v_free := v_free - pg_catalog.int4multirange(pg_catalog.int4range(
   greatest(0,floor(extract(epoch from (v_busy.ls - v_ds)) / 60)::integer),
   least(1440,ceil(extract(epoch from (v_busy.le - v_ds)) / 60)::integer)));
 end loop;
 v_now := least(1440,greatest(0,ceil(extract(epoch from ((pg_catalog.now() at time zone v_tz) - v_ds)) / 60)::integer));
 for v_r in select unnest(v_free) loop
  v_total := v_total + (upper(v_r) - lower(v_r));
  v_left := v_left + greatest(0,upper(v_r) - greatest(lower(v_r),v_now));
 end loop;
 begin v_home := public.home_summary(); exception when others then v_home := null; end;
 return pg_catalog.jsonb_build_object('what','today','date',v_today,'time_zone',v_tz,
  'tasks',v_tasks,'blocks',v_blocks,'timer',v_timer,'deadlines',v_deadlines,
  'availability',pg_catalog.jsonb_build_object('window_start',v_s.planning->>'window_start',
   'window_end',v_s.planning->>'window_end','free_minutes',v_total,'free_minutes_remaining',v_left),
  'reviews',v_home,'review_budget',v_s.review_budget);
end
$read$;
