-- Life's provider-specific projections are separate from owner-editable rows.
create table lemma_life.sync_activity_metadata (
  user_id uuid not null,
  activity_id uuid not null,
  external_url text check (char_length(external_url) <= 500),
  schedule_precision text check (schedule_precision in ('exact','date','unknown')),
  schedule_date date check (schedule_date is null or schedule_precision is not distinct from 'date'),
  primary key (user_id,activity_id),
  foreign key (user_id,activity_id) references public.life_activity_items(user_id,id) on delete cascade
);
create table lemma_life.sync_mail_metadata (
  user_id uuid not null,
  message_id uuid not null,
  sender text check (char_length(sender) <= 120),
  important boolean not null default false,
  primary key (user_id,message_id),
  foreign key (user_id,message_id) references public.life_mail_messages(user_id,id) on delete cascade
);
alter table lemma_life.sync_activity_metadata enable row level security;
alter table lemma_life.sync_mail_metadata enable row level security;
create policy life_sync_activity_owner on lemma_life.sync_activity_metadata for select to authenticated
  using (user_id = (select lemma_life.first_party_owner()));
create policy life_sync_mail_owner on lemma_life.sync_mail_metadata for select to authenticated
  using (user_id = (select lemma_life.first_party_owner()));
grant select on lemma_life.sync_activity_metadata,lemma_life.sync_mail_metadata to authenticated;

-- Keep the original home_summary() signature, visibility and study fields.
create function lemma_life.home_card()
returns jsonb language plpgsql stable security definer set search_path = '' as $$
declare
  owner_id uuid := lemma_life.first_party_owner();
  owner_zone text;
  today date;
  rows jsonb;
begin
  if owner_id is null then return null; end if;
  owner_zone := coalesce((select time_zone from public.settings where user_id = owner_id), 'UTC');
  today := (statement_timestamp() at time zone owner_zone)::date;
  with candidates as (
    (select 1 as priority,'delivery' as kind,a.id,a.title,a.summary,a.occurred_at,null::integer as minutes,null::text as precision,null::date as schedule_date,null::date as measured_on
      from public.life_activity_items a where a.user_id = owner_id and not a.dismissed
        and a.kind in ('delivery','order') and a.expires_at > statement_timestamp()
        and a.occurred_at between statement_timestamp() - interval '7 days' and statement_timestamp() + interval '7 days'
      order by a.occurred_at desc,a.id limit 1)
    union all
    (select 2,a.kind,a.id,a.title,a.summary,a.occurred_at,null::integer,meta.schedule_precision,meta.schedule_date,null::date
      from public.life_activity_items a left join lemma_life.sync_activity_metadata meta
        on (meta.user_id,meta.activity_id)=(a.user_id,a.id)
      where a.user_id = owner_id and not a.dismissed
        and a.kind in ('seminar','deadline') and meta.schedule_precision is distinct from 'unknown'
        and a.expires_at > statement_timestamp()
        and case when meta.schedule_date is not null then meta.schedule_date between today and today + 7
          else a.occurred_at >= case when meta.schedule_precision = 'date'
            then today::timestamp at time zone owner_zone else statement_timestamp() end
          and a.occurred_at <= statement_timestamp() + interval '7 days' end
      order by case when meta.schedule_date is not null then
        (meta.schedule_date + case when a.kind = 'deadline' then time '23:59' else time '09:00' end) at time zone owner_zone
        else a.occurred_at end,a.id limit 1)
    union all
    (select 3,'mail',a.id,a.title,''::text,a.occurred_at,null::integer,null::text,null::date,null::date
      from public.life_activity_items a where a.user_id = owner_id and not a.dismissed
        and a.kind = 'mail' and a.expires_at > statement_timestamp()
        and not exists (select from public.life_mail_messages m join lemma_life.sync_mail_metadata meta
          on (meta.user_id,meta.message_id)=(m.user_id,m.id)
          where (m.user_id,m.dedupe_key)=(a.user_id,a.dedupe_key) and not meta.important)
        and a.occurred_at between statement_timestamp() - interval '7 days' and statement_timestamp()
      order by a.occurred_at desc,a.id limit 1)
    union all
    (select 4,'sleep',null::uuid,case when h.day = today - 1 then 'Last night’s sleep' else 'Sleep' end,
      '',null::timestamptz,h.sleep_minutes,null::text,null::date,h.day
      from public.life_health_daily h where h.user_id = owner_id and h.day between today - 7 and today - 1
        and h.sleep_minutes is not null order by h.day desc limit 1)
  )
  select coalesce(jsonb_agg(jsonb_build_object('id',coalesce(id::text,'sleep'),'kind',kind,'title',title,
    'detail',summary,'at',occurred_at,'minutes',minutes,'schedule_precision',precision,'schedule_date',schedule_date,
    'measured_on',measured_on) order by priority),'[]'::jsonb)
    into rows from candidates;
  return jsonb_build_object('rows',rows);
end
$$;
revoke all on function lemma_life.home_card() from public,anon,authenticated,service_role;
grant execute on function lemma_life.home_card() to authenticated,service_role;

create or replace function public.home_summary()
returns jsonb
language sql stable security invoker set search_path = ''
as $$
  with prefs as (
    select s.user_id, s.reviews_per_day, s.new_per_day,
      ((date_trunc('day', now() at time zone s.time_zone
          - make_interval(hours => s.rollover_hour))
        + make_interval(hours => s.rollover_hour))
        at time zone s.time_zone) as day_start,
      ((date_trunc('day', now() at time zone s.time_zone
          - make_interval(hours => s.rollover_hour))
        + interval '1 day' + make_interval(hours => s.rollover_hour))
        at time zone s.time_zone) as day_end
    from public.settings s where s.user_id = (select auth.uid())
  ),
  library as (
    select value as item from public.project_summaries() as value
  ),
  project_json as (
    select coalesce(jsonb_agg(item - 'sourceTitles' order by item->>'lastActivityAt' desc nulls last, item->>'id'), '[]'::jsonb) as items
    from library where item->>'status' <> 'archived'
  ),
  visible as (
    select item from library where item->>'status' <> 'archived'
  ),
  active as (
    select sess.project_id, sess.checkpoint_id, sess.number,
      sess.resume_step, sess.resume_question, sess.last_activity_at
    from public.sessions sess
    join public.projects p on p.id = sess.project_id and p.user_id = sess.user_id
    where sess.user_id = (select auth.uid()) and sess.state <> 'ended'
      and p.system = false and p.status <> 'archived'
    order by sess.last_activity_at desc, sess.id
    limit 1
  ),
  target as (
    select v.item, a.number, a.resume_step, a.resume_question,
      a.last_activity_at as session_activity, a.checkpoint_id
    from visible v
    left join active a on (v.item->>'id')::uuid = a.project_id
    order by case when a.project_id is null then 1 else 0 end,
      v.item->>'lastActivityAt' desc nulls last, v.item->>'id'
    limit 1
  ),
  resume_json as (
    select case when t.item is null then null::jsonb else jsonb_build_object(
      'projectSlug', t.item->>'slug',
      'projectTitle', t.item->>'title',
      'glyph', t.item->'subject'->>'glyph',
      'checkpointCode', cp.code,
      'checkpointTitle', cp.title,
      'step', coalesce(t.resume_step, cp.current_step, 0),
      'stepsTotal', coalesce(jsonb_array_length(cp.steps), 0),
      'question', t.resume_question,
      'objective', cp.objective,
      'pausedAt', coalesce(t.session_activity, (t.item->>'lastActivityAt')::timestamptz),
      'sessionNumber', t.number
    ) end as resume
    from (select 1) one
    left join target t on true
    left join lateral (
      select c.code, c.title, c.current_step, c.steps, c.objective
      from public.checkpoints c
      where c.user_id = (select auth.uid())
        and c.project_id = (t.item->>'id')::uuid
        and (c.id = t.checkpoint_id
             or c.code = t.item->'current'->>'code')
      order by case when c.id = t.checkpoint_id then 0 else 1 end
      limit 1
    ) cp on true
  ),
  answered as (
    select count(*)::integer as total,
      count(*) filter (where r.state_before = 0)::integer as fresh
    from public.reviews r
    cross join prefs s
    where r.user_id = s.user_id and r.undone_at is null
      and r.reviewed_at >= s.day_start
  ),
  eligible as (
    select c.note_id, c.id, c.state, c.due
    from public.cards c
    join public.notes n on n.id = c.note_id and n.user_id = c.user_id
    join public.projects p on p.id = n.project_id and p.user_id = n.user_id
    cross join prefs s
    where c.user_id = s.user_id and n.status = 'active'
      and p.status <> 'archived' and p.system = false
      and (c.state = 0 or c.due < s.day_end)
  ),
  due_notes as (
    select distinct on (e.note_id) e.note_id
    from eligible e
    where e.state <> 0
    order by e.note_id, case when e.state in (1,3) and e.due <= now() then 0 else 1 end,
      e.due, e.id
  ),
  fresh_notes as (
    select count(distinct e.note_id)::integer as total
    from eligible e where e.state = 0
      and not exists (select 1 from due_notes d where d.note_id = e.note_id)
  ),
  due_count as (
    select least(
      greatest(s.reviews_per_day - a.total, 0),
      (select count(*) from due_notes)
        + least(greatest(s.new_per_day - a.fresh, 0), f.total)
    )::integer as total
    from prefs s cross join answered a cross join fresh_notes f
  )
  select jsonb_build_object(
    'projects', p.items,
    'resume', r.resume,
    'due', coalesce((select total from due_count), 0),
    'life', lemma_life.home_card(),
    'pendingProposals', (
      select count(*)::integer from public.proposals x
      where x.user_id = (select auth.uid()) and x.status = 'pending'
    )
  )
  from project_json p cross join resume_json r;
$$;
-- Compact default-round preview. Use the existing owner deck tree and ranked
-- queue so the order and eligibility match Review without transferring card bodies.
create function lemma_life.today_review_projects()
returns jsonb language sql stable security invoker set search_path = '' as $$
  with decks as materialized (
    select d.item as deck from public.deck_tree() d(item)
  ), eligible as (
    select q.item->>'projectSlug' as slug,q.sequence
    from public.review_items('{}',null,null,true,false) with ordinality q(item,sequence)
    join decks d on d.deck->>'key' = 'project:' || (q.item->>'projectSlug')
    where case when q.item->>'checkpointCode' is not null and exists (
        select from jsonb_array_elements(d.deck->'children') c where (c->>'due')::integer > 0
      ) then exists (
        select from jsonb_array_elements(d.deck->'children') c
        where (c->>'due')::integer > 0
          and c->>'key' = 'cp:' || (q.item->>'projectSlug') || ':' || (q.item->>'checkpointCode')
      ) else coalesce((d.deck->>'due')::integer,0) > 0 end
    order by q.sequence
    limit coalesce((select reviews_per_day from public.settings where user_id = auth.uid()),0)
  )
  select coalesce(jsonb_agg(slug order by sequence),'[]'::jsonb) from eligible
$$;
revoke all on function lemma_life.today_review_projects() from public,anon,authenticated,service_role;
grant execute on function lemma_life.today_review_projects() to authenticated;

-- With Life enabled Today reads its existing schedule and active focus as one snapshot.
-- The function has the same owner RLS as the individual study reads.
create function public.life_today_day(p_day date,p_zone text)
returns jsonb language plpgsql stable security invoker set search_path = '' as $$
declare
  plan_released boolean := false;
begin
  -- The planning rollout can be absent on an independently upgraded study stack.
  if pg_catalog.to_regprocedure('public.lemma_plan_released()') is not null then
    execute 'select public.lemma_plan_released()' into plan_released;
  end if;
  return (
  with owner_scope as (select lemma_life.first_party_owner() as id),
  bounds as (
    select p_day::timestamp at time zone p_zone as starts_at,
      (p_day + 1)::timestamp at time zone p_zone as ends_at
    where isfinite(p_day)
  ), entries as materialized (
    select e.id,e.status,e.created_at,to_jsonb(e)-'user_id' || jsonb_build_object(
      'study_intervals',coalesce((
        select jsonb_agg(to_jsonb(i)-'user_id' order by i.started_at,i.id) from public.study_intervals i
        where i.user_id = e.user_id and i.entry_id = e.id
      ),'[]'::jsonb)
    ) as row
    from public.study_entries e cross join owner_scope o cross join bounds b
    where e.user_id = o.id and (e.status in ('running','paused') or exists (
      select 1 from public.study_intervals i where i.user_id = e.user_id and i.entry_id = e.id
        and i.started_at < b.ends_at and (i.ended_at is null or i.ended_at > b.starts_at)
    ))
  ), blocks as (
    select c.* from public.calendar_blocks c cross join owner_scope o cross join bounds b
    where c.user_id = o.id and c.starts_at < b.ends_at and c.ends_at > b.starts_at and c.status <> 'cancelled'
    order by c.starts_at,c.id limit 500
  ), path_checkpoints as (
    select c.id,c.code,c.title,c.project_id,c.position,c.status,c.plan_state,c.tier,c.needs_revisit,
      c.steps->>greatest(0,c.current_step) as current_step_text
    from public.checkpoints c join public.projects p on (p.user_id,p.id) = (c.user_id,c.project_id)
    cross join owner_scope o
    where c.user_id = o.id and c.plan_state = 'active'
      and p.status <> 'archived' and not p.system
  ), topics as (
    select t.* from public.practice_topics t cross join owner_scope o
    where t.user_id = o.id and t.archived_at is null
      and (t.next_due_date <= p_day or (t.last_practiced_at at time zone p_zone)::date = p_day)
  ), tasks as (
    select t.* from public.tasks t cross join owner_scope o
     where t.user_id = o.id and t.status in ('backlog','in_progress')
    order by t.status,t.position,t.created_at,t.id limit 500
  )
  select case when o.id is null then null else jsonb_build_object(
    'blocks',coalesce((select jsonb_agg(to_jsonb(blocks)-'user_id' order by starts_at,id) from blocks),'[]'::jsonb),
    'entries',coalesce((select jsonb_agg(row order by created_at,id) from entries),'[]'::jsonb),
    'active',(select row from entries where status in ('running','paused') order by created_at desc,id limit 1),
    'topics',coalesce((select jsonb_agg(to_jsonb(topics)-'user_id' order by next_due_date,id) from topics),'[]'::jsonb),
    'tasks',coalesce((select jsonb_agg(to_jsonb(tasks)-'user_id' order by status,position,created_at,id) from tasks),'[]'::jsonb),
    'subjects',coalesce((select jsonb_agg(jsonb_build_object('id',s.id,'name',s.name) order by s.position,s.id)
        from public.subjects s where s.user_id = o.id),'[]'::jsonb),
    'reviewOpen',exists(select 1 from public.review_runs r where r.user_id = o.id and r.status in ('running','paused')),
    'reviewProjects',lemma_life.today_review_projects(),
    'weekdaysConfigured',coalesce((select (s.capacity->'weekday_minutes') <> 'null'::jsonb
      from public.settings s where s.user_id = o.id),false),
    'planReleased',plan_released,
    'checkpointSources',jsonb_build_object(
      'checkpoints',coalesce((select jsonb_agg(to_jsonb(c) order by c.position,c.id) from path_checkpoints c),'[]'::jsonb),
      'cpConcepts',coalesce((select jsonb_agg(jsonb_build_object('checkpoint_id',l.checkpoint_id,'concept_id',l.concept_id))
        from public.checkpoint_concepts l join path_checkpoints c on c.id = l.checkpoint_id where l.user_id = o.id),'[]'::jsonb),
      'prereqs',coalesce((select jsonb_agg(jsonb_build_object('checkpoint_id',r.checkpoint_id,'prereq_id',r.prereq_id))
        from public.checkpoint_prereqs r join path_checkpoints c on c.id = r.checkpoint_id where r.user_id = o.id),'[]'::jsonb)
    ),
    'closed',exists(select 1 from public.day_plans p where p.user_id = o.id and p.plan_date = p_day and p.status = 'closed'),
    'lateDeadlines',
      (select count(*) from public.deadlines d where d.user_id = o.id and d.status = 'open'
        and coalesce(d.due_date,(d.due_at at time zone p_zone)::date) < p_day) +
      (select count(*) from public.projects p where p.user_id = o.id and p.status <> 'done' and p.target_date < p_day) +
      (select count(*) from public.checkpoints c join public.projects p on (p.user_id,p.id) = (c.user_id,c.project_id)
        where c.user_id = o.id and c.status <> 'demonstrated' and c.due_on < p_day)
    ) end from owner_scope o
  );
end
$$;
revoke all on function public.life_today_day(date,text) from public,anon,authenticated,service_role;
grant execute on function public.life_today_day(date,text) to authenticated;


-- For a first-party visit to Today, add the day's schedule and the small
-- recommendation inputs to the existing Home response.
create function public.life_workspace_home(p_include_money boolean,p_include_exam boolean)
returns jsonb language sql stable security invoker set search_path = '' as $$
  with owner_scope as (select lemma_life.first_party_owner() as id),
  preferences as (
    select coalesce((select time_zone from public.settings where user_id = o.id),'UTC') as zone from owner_scope o
    where o.id is not null
  )
  select (case when p_include_money then public.money_home_summary(p_include_exam)
    when p_include_exam then public.exam_home_summary()
    else public.home_summary() end) ||
    jsonb_build_object('todayWorkspace',(
      select public.life_today_day((statement_timestamp() at time zone zone)::date,zone)
        || jsonb_build_object('day',(statement_timestamp() at time zone zone)::date,'zone',zone)
      from preferences
    ))
$$;
revoke all on function public.life_workspace_home(boolean,boolean) from public,anon,authenticated,service_role;
grant execute on function public.life_workspace_home(boolean,boolean) to authenticated;
