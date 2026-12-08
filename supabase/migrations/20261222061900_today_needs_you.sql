-- OS-L52 adds data to the existing summary only when the v8 client asks for it.
-- Eligibility here is read-only. The phone relay still applies its full claim
-- and signed-result checks before permitting any browser operation.
create function lemma_life.today_reviewable_site_requests(p_owner uuid,p_command uuid,p_at timestamptz)
returns table (
  id uuid,request_id uuid,session_id uuid,client_id uuid,origin text,access_level text,reason text,
  expires_at timestamptz,answer jsonb,delivered_at timestamptz,device_key_id uuid,command_status text,command_version bigint
)
language plpgsql stable set search_path = '' as $$
begin
  return query select r.command_id,r.request_id,r.session_id,r.client_id,r.origin,c.args->>'level',c.args->>'reason',
    least(r.deadline_at,c.expires_at,s.expires_at,g.expires_at,a.not_after),
    r.answer,r.delivered_at,c.device_key_id,c.status,c.version
  from lemma_life.site_access_requests r
  join public.life_device_commands c on (c.user_id,c.id,c.session_id) = (r.user_id,r.command_id,r.session_id)
  join public.life_browser_sessions s on (s.user_id,s.id,s.client_id,s.device_id,s.device_key_id,s.generation) =
    (r.user_id,r.session_id,r.client_id,c.device_id,c.device_key_id,c.generation)
  join public.life_policy p on (p.user_id,p.generation) = (s.user_id,s.generation) and p.enabled
  join public.life_device_keys k on (k.user_id,k.id,k.app_device_id) = (s.user_id,s.device_key_id,s.device_id)
    and k.purpose = 'device' and k.revoked_at is null
  join public.app_devices d on (d.user_id,d.id,d.platform) = (s.user_id,s.device_id,'android')
  join public.life_clients cl on (cl.user_id,cl.id) = (r.user_id,r.client_id) and cl.status = 'active'
  join auth.oauth_clients app on app.id = cl.oauth_client_id and app.deleted_at is null
  join auth.sessions a on (a.user_id,a.id,a.oauth_client_id) = (r.user_id,r.auth_session_id,app.id)
  join lemma_life.browser_bindings b on (b.user_id,b.session_id,b.client_id,b.grant_id,b.attachment_version) =
    (r.user_id,r.session_id,r.client_id,c.grant_id,r.attachment_version)
  join lemma_life.browser_attachment_versions v on (v.user_id,v.session_id,v.version) = (b.user_id,b.session_id,b.attachment_version)
  join public.life_grants g on (g.user_id,g.id,g.client_id,g.scope,g.generation) = (b.user_id,b.grant_id,b.client_id,b.scope,p.generation)
  join public.life_access_requests ar on (ar.user_id,ar.id) = (g.user_id,g.request_id) and ar.decision = 'approved'
  left join lemma_life.connection_revocations cr on (cr.user_id,cr.client_id) = (cl.user_id,cl.id)
  left join lemma_life.mcp_reconnected_sessions rs on (rs.user_id,rs.client_id,rs.auth_session_id,rs.revoked_at) =
    (cl.user_id,cl.id,a.id,cr.revoked_at)
  where r.user_id = p_owner and (p_command is null or r.command_id = p_command)
    and c.status in ('queued','claimed') and c.kind = 'tab' and c.args->>'request_id' = r.request_id::text
    and s.ended_at is null and s.state in ('active','paused','handed_over')
    and b.scope = case s.mode when 'drive' then 'life.browser' when 'watch' then 'life.watch' end
    and (cr.revoked_at is null or rs.auth_session_id is not null)
    and g.revoked_at is null and g.issued_at <= p_at
    and least(r.deadline_at,c.expires_at,s.expires_at,g.expires_at,a.not_after) > p_at;
end
$$;
revoke all on function lemma_life.today_reviewable_site_requests(uuid,uuid,timestamptz) from public,anon,authenticated,service_role;

-- OS-L47 can deploy after this migration. Resolve its optional relation when
-- Today is read and use the public run/projection field names from its contract.
create function lemma_life.today_research_reports(p_owner uuid)
returns jsonb language plpgsql stable set search_path = '' as $$
declare
  reports jsonb;
begin
  if to_regclass('public.life_research_runs') is null then return '[]'::jsonb; end if;
  execute $query$
    with runs as (select to_jsonb(r) as item from public.life_research_runs r where r.user_id = $1),
    done as (
      select coalesce(item->>'run_id',item->>'id') as id,item->>'question' as question,
        coalesce(item#>>'{report,reader_ref}',item->>'report_source_id',item->>'report_reader_ref') as report_id,
        coalesce(item->>'finished_at',item->>'updated_at',item->>'created_at') as finished_at
      from runs where coalesce(item->>'state',item->>'status') = 'done'
    )
    select coalesce(jsonb_agg(jsonb_build_object('id',d.id,'question',d.question,'reportId',d.report_id)
      order by d.finished_at desc nulls last,d.id),'[]'::jsonb)
    from done d join public.reader_books b on b.user_id = $1 and b.source_id::text = d.report_id
    where d.id is not null and d.question is not null and not exists (
      select from public.project_deletions x where (x.user_id,x.project_id) = ($1,b.project_id)
    ) and exists (
      select from public.reader_sections s where (s.user_id,s.source_id) = ($1,b.source_id) and s.active
    )
  $query$ into reports using p_owner;
  return reports;
end
$$;
revoke all on function lemma_life.today_research_reports(uuid) from public,anon,authenticated,service_role;

create function lemma_life.today_needs_you()
returns jsonb language plpgsql stable security definer set search_path = '' as $$
declare
  owner_id uuid;
  sources text[];
  now_at timestamptz := statement_timestamp();
  owner_zone text;
  civil_day date;
  money_day date;
  money_options jsonb;
  approvals jsonb := '[]'::jsonb;
  drive jsonb := '[]'::jsonb;
  bills jsonb := '[]'::jsonb;
  deadlines jsonb := '[]'::jsonb;
  research jsonb := '[]'::jsonb;
  reading jsonb;
begin
  select string_to_array(split_part(btrim(preference),'=',2),'.') into sources
  from unnest(string_to_array(nullif(current_setting('request.headers',true),'')::jsonb->>'prefer',',')) preference
  where btrim(preference) like 'lemma-today-needs-you=v8%' limit 1;
  if sources[1] is distinct from 'v8' then return '{}'::jsonb; end if;
  owner_id := lemma_life.first_party_owner();
  if owner_id is null then return '{}'::jsonb; end if;

  if 'life' = any(sources) then
    select coalesce(jsonb_agg(jsonb_build_object('id',a.id,'requestId',a.request_id,'sessionId',a.session_id,
      'host',split_part(a.origin,'://',2),
      'request',(case a.access_level when 'read-only' then 'Read-only access' else 'Everyday access' end) ||
        case when nullif(btrim(a.reason),'') is not null and not lemma_life.mcp_sensitive_text(a.reason)
          then ' · ' || a.reason else '' end,
      'expiresAt',a.expires_at,'onPhone',a.command_status = 'claimed') order by a.expires_at,a.id),'[]'::jsonb) into approvals
    from lemma_life.today_reviewable_site_requests(owner_id,null,now_at) a where a.answer is null;

    select coalesce(jsonb_agg(jsonb_build_object('id',s.id,'task',s.task,'expiresAt',s.expires_at)
      order by s.started_at desc,s.id),'[]'::jsonb) into drive
    from public.life_browser_sessions s
    join public.life_policy p on (p.user_id,p.generation) = (s.user_id,s.generation) and p.enabled
    join public.life_device_keys k on (k.user_id,k.id) = (s.user_id,s.device_key_id) and k.revoked_at is null
    where s.user_id = owner_id and s.mode = 'drive' and s.state = 'active' and s.expires_at > now_at;

    owner_zone := coalesce((select s.time_zone from public.settings s where s.user_id = owner_id),'UTC');
    civil_day := (now_at at time zone owner_zone)::date;
    with mail as (
      select a.id,a.title,a.summary,a.occurred_at,
        case when m.schedule_precision = 'date' then coalesce(m.schedule_date,(a.occurred_at at time zone owner_zone)::date) end as schedule_date
      from public.life_activity_items a left join lemma_life.sync_activity_metadata m
        on (m.user_id,m.activity_id) = (a.user_id,a.id)
      where a.user_id = owner_id and a.kind = 'deadline' and not a.dismissed and a.expires_at > now_at
        and m.schedule_precision is distinct from 'unknown' and exists (
          select from public.life_mail_messages msg
          where (msg.user_id,msg.dedupe_key) = (a.user_id,a.dedupe_key) and msg.expires_at > now_at
        )
    ), upcoming as (
      select mail.*,case when schedule_date is null then occurred_at
        else (schedule_date + time '23:59') at time zone owner_zone end as deadline_at
      from mail where case when schedule_date is null then occurred_at >= now_at else schedule_date >= civil_day end
    )
    select coalesce(jsonb_agg(jsonb_build_object('id',id,'title',title,'detail',summary,'at',deadline_at,
      'scheduleDate',schedule_date) order by deadline_at,id),'[]'::jsonb) into deadlines from upcoming;
  end if;

  if 'money' = any(sources) then
    money_options := lemma_money.settings(owner_id);
    money_day := lemma_money.owner_day(owner_id);
    if (money_options->>'hideOnToday')::boolean is false then
      select coalesce(jsonb_agg(jsonb_build_object('id',o.id,'label',o.label,'dueOn',o.due_on,'version',o.version,
        'amountMinor',o.amount_minor)
        order by o.due_on,o.id),'[]'::jsonb) into bills
      from public.money_obligations o where o.user_id = owner_id and o.kind <> 'income' and o.status = 'scheduled'
        and o.due_on between money_day and money_day + 3;
    end if;
  end if;

  if 'reader' = any(sources) then
    if 'life' = any(sources) then research := lemma_life.today_research_reports(owner_id); end if;
    -- Positions and progress share a revision sequence. Prefer a usable
    -- position for the book, with progress as a fallback for older reads.
    with positions as (
      select p.user_id,p.source_id,p.section_id,p.layer,p.version
      from public.reader_positions p join public.reader_sections s
        on (s.user_id,s.source_id,s.id) = (p.user_id,p.source_id,p.section_id) and s.active
      where p.user_id = owner_id
    ), visits as (
      select * from positions
      union all
      select p.user_id,p.source_id,p.section_id,p.layer,p.version
      from public.reader_progress p join public.reader_sections s
        on (s.user_id,s.source_id,s.id) = (p.user_id,p.source_id,p.section_id) and s.active
      where p.user_id = owner_id and p.status in ('reading','skimmed','done') and not exists (
        select from positions s where s.source_id = p.source_id
      )
    )
    select jsonb_build_object('id',src.id,'title',src.title,'sectionId',pos.section_id,'layer',pos.layer) into reading
    from visits pos
    join public.sources src on (src.user_id,src.id) = (pos.user_id,pos.source_id)
    where not exists (
      select from public.project_deletions x where (x.user_id,x.project_id) = (src.user_id,src.project_id)
    ) and exists (
      select from public.reader_sections s
      where (s.user_id,s.source_id) = (pos.user_id,pos.source_id) and s.active and s.kind <> 'part'
        and (s.kind in ('chapter','section','subsection') or not exists (
          select from public.reader_sections structural where (structural.user_id,structural.source_id) = (s.user_id,s.source_id)
            and structural.active and structural.kind in ('chapter','section','subsection')
        ))
        and not exists (select from public.reader_progress progress
          where (progress.user_id,progress.source_id,progress.section_id,progress.layer) = (s.user_id,s.source_id,s.id,pos.layer)
            and progress.status in ('done','skimmed'))
    )
    order by pos.version desc,pos.source_id limit 1;
  end if;

  return jsonb_build_object('needsYou',jsonb_build_object('approvals',approvals,'drive',drive,'bills',bills,
    'billDay',money_day,'mailDeadlines',deadlines,'research',research,'reading',reading));
end
$$;
revoke all on function lemma_life.today_needs_you() from public,anon,authenticated,service_role;
grant execute on function lemma_life.today_needs_you() to authenticated,service_role;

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
  ) || lemma_life.today_needs_you()
  from project_json p cross join resume_json r;
$$;
-- Store only the receipt for the refusal. Phone proofs, grants and claim
-- versions keep their existing authority and remain untouched by Undo.
set search_path = lemma_life, pg_catalog;
create table today_approval_denials (
  user_id uuid not null,
  operation_id uuid not null,
  command_id uuid not null,
  denied_at timestamptz not null,
  undone_at timestamptz,
  primary key (user_id,operation_id),
  foreign key (user_id,command_id) references public.life_device_commands(user_id,id) on delete cascade
);
alter table today_approval_denials enable row level security;
revoke insert, update, delete, truncate on table today_approval_denials from anon,authenticated;
revoke all on table today_approval_denials from public,anon,authenticated,service_role;
create index today_approval_denials_command on today_approval_denials(user_id,command_id);
reset search_path;

create function lemma_life.today_wake_approval(p_owner uuid,p_command uuid,p_device_key uuid,p_version bigint)
returns void language plpgsql set search_path = '' as $$
begin
  if to_regprocedure('realtime.send(jsonb,text,text,boolean)') is not null then
    perform realtime.send(jsonb_build_object('id',p_command,'version',p_version),'command_pending',
      lemma_life.life_command_topic(p_owner,p_device_key),true);
  end if;
end
$$;
revoke all on function lemma_life.today_wake_approval(uuid,uuid,uuid,bigint) from public,anon,authenticated,service_role;

create function public.today_needs_you_open_approval(p_expected_owner uuid,p_approval_id uuid)
returns boolean language plpgsql security definer set search_path = '' as $$
declare
  owner_id uuid := lemma_life.require_owner(p_expected_owner);
  pending record;
begin
  if p_approval_id is null then return false; end if;
  perform 1 from public.life_policy where user_id = owner_id and enabled for share;
  if not found then return false; end if;
  select * into pending from lemma_life.today_reviewable_site_requests(owner_id,p_approval_id,clock_timestamp());
  if not found or pending.answer is not null then return false; end if;
  if pending.command_status = 'queued' then
    perform lemma_life.today_wake_approval(owner_id,p_approval_id,pending.device_key_id,pending.command_version);
  end if;
  return true;
end
$$;
revoke all on function public.today_needs_you_open_approval(uuid,uuid) from public,anon,authenticated,service_role;
grant execute on function public.today_needs_you_open_approval(uuid,uuid) to authenticated;

create function public.today_needs_you_approval(p_expected_owner uuid,p_approval_id uuid,p_operation_id uuid,p_undo boolean default false)
returns boolean language plpgsql security definer set search_path = '' as $$
declare
  owner_id uuid := lemma_life.require_owner(p_expected_owner);
  prior lemma_life.today_approval_denials;
  pending record;
  changed_at timestamptz;
  refusal jsonb;
begin
  if p_approval_id is null or p_operation_id is null or p_undo is null then return false; end if;
  -- The phone claim holds this policy row FOR SHARE. Serialize with that
  -- transaction so a queued request cannot reach the native sheet after Deny.
  perform 1 from public.life_policy where user_id = owner_id and enabled for update;
  if not found then return false; end if;
  select * into prior from lemma_life.today_approval_denials d
    where (d.user_id,d.operation_id) = (owner_id,p_operation_id);
  if found and prior.command_id <> p_approval_id then return false; end if;
  if p_undo and prior.undone_at is not null then return true; end if;
  if not p_undo and prior.command_id is not null then return prior.undone_at is null; end if;
  changed_at := clock_timestamp();
  select * into pending from lemma_life.today_reviewable_site_requests(owner_id,p_approval_id,changed_at);
  if not found then return false; end if;
  refusal := jsonb_build_object('request_id',pending.request_id,'status','refused','reason','declined');

  if p_undo then
    -- Owner Undo restores only this exact, still-current refusal. Both chat
    -- result paths may already have observed it: clear their delivery marker
    -- consistently so a later phone decision can be delivered. No grant,
    -- cancelled command, expired binding or stopped session is restored.
    if prior.command_id is null or pending.answer is distinct from refusal
      then return false; end if;
    update lemma_life.site_access_requests set answer = null,answered_at = null,delivered_at = null
      where (user_id,command_id,answered_at) = (owner_id,p_approval_id,prior.denied_at);
    if not found then return false; end if;
    update lemma_life.today_approval_denials set undone_at = changed_at
      where (user_id,operation_id) = (owner_id,p_operation_id);
    if pending.command_status = 'queued' then
      perform lemma_life.today_wake_approval(owner_id,p_approval_id,pending.device_key_id,pending.command_version);
    end if;
  else
    -- A claimed Android sheet currently has only a local epoch/expiry fence:
    -- writing a Core refusal cannot cancel it. Do not report that as denied.
    -- Global Stop or an origin-wide Block would revoke unrelated access and
    -- cannot implement this action's Undo. Claimed requests stay on the phone.
    if pending.answer is not null or pending.command_status <> 'queued' then return false; end if;
    insert into lemma_life.today_approval_denials(user_id,operation_id,command_id,denied_at)
      values (owner_id,p_operation_id,p_approval_id,changed_at);
    update lemma_life.site_access_requests set answer = refusal,answered_at = changed_at
      where (user_id,command_id) = (owner_id,p_approval_id);
  end if;
  insert into lemma_life.site_access_audit(user_id,client_id,session_id,operation,outcome,origin,source,tool,summary,level)
    values (owner_id,pending.client_id,pending.session_id,case when p_undo then 'request' else 'refusal' end,
      case when p_undo then 'pending' else 'refused' end,pending.origin,'web','today_needs_you_approval',
      case when p_undo then 'Restored site access request' else 'Denied site access request' end,pending.access_level);
  return true;
end
$$;
revoke all on function public.today_needs_you_approval(uuid,uuid,uuid,boolean) from public,anon,authenticated,service_role;
grant execute on function public.today_needs_you_approval(uuid,uuid,uuid,boolean) to authenticated;

create function public.today_needs_you_stop_drive(p_expected_owner uuid,p_session_id uuid)
returns boolean language plpgsql security definer set search_path = '' as $$
declare
  owner_id uuid := lemma_life.require_owner(p_expected_owner);
  policy public.life_policy;
  session public.life_browser_sessions;
begin
  select * into policy from public.life_policy p where p.user_id = owner_id for update;
  if not found then return false; end if;
  select * into session from public.life_browser_sessions s where (s.user_id,s.id) = (owner_id,p_session_id) and s.mode = 'drive';
  if not found then return false; end if;
  if session.ended_at is not null then return session.end_reason = 'stopped'; end if;
  if not policy.enabled or session.generation <> policy.generation or session.expires_at <= clock_timestamp()
    or session.state not in ('active','paused','handed_over') then return false; end if;
  -- The established Stop advances the policy generation, cancels all work,
  -- revokes its grants and wakes the phone to close its native windows too.
  -- RULES invariant 8: one Stop ends everything, including in-flight Drive.
  perform lemma_life.stop_for_owner(owner_id);
  return true;
end
$$;
revoke all on function public.today_needs_you_stop_drive(uuid,uuid) from public,anon,authenticated,service_role;
grant execute on function public.today_needs_you_stop_drive(uuid,uuid) to authenticated;

create function public.today_needs_you_undo_bill(p_expected_owner uuid,p_bill_id uuid,p_action_no bigint)
returns boolean language plpgsql security definer set search_path = '' as $$
declare
  owner_id uuid := lemma_life.require_owner(p_expected_owner);
  paid public.money_action_history;
  current_bill public.money_obligations;
  reversed jsonb;
begin
  -- Use the same owner lock and versioned write path as Money's command API.
  perform pg_advisory_xact_lock(hashtextextended('lemma-money:' || owner_id,0));
  select * into paid from public.money_action_history h
    where (h.user_id,h.target_id,h.no,h.resource,h.operation,h.source) =
      (owner_id,p_bill_id,p_action_no,'money_obligations','mark_paid','app')
      and h.before_data->>'status' = 'scheduled' and h.after_data->>'status' = 'paid'
      and h.before_data->>'kind' <> 'income';
  if not found then return false; end if;
  if exists (select from public.money_action_history h
    where (h.user_id,h.target_id,h.resource,h.operation) = (owner_id,p_bill_id,'money_obligations','undo_mark_paid')
      and h.before_data = paid.after_data) then return true; end if;

  select * into current_bill from public.money_obligations b where (b.user_id,b.id) = (owner_id,p_bill_id) for update;
  if not found or to_jsonb(current_bill) is distinct from paid.after_data then return false; end if;
  perform set_config('lemma.source','app',true);
  perform set_config('lemma.tool','today_needs_you_undo_bill',true);
  perform set_config('lemma.summary','Restore scheduled bill',true);
  reversed := lemma_money.write_versioned(owner_id,'money_obligations',p_bill_id,current_bill.version,
    jsonb_build_object('status','scheduled','entry_id',paid.before_data->'entry_id'),false);
  insert into public.money_action_history(user_id,resource,operation,target_id,source,before_data,after_data)
    values (owner_id,'money_obligations','undo_mark_paid',p_bill_id,'app',reversed->'before',reversed->'after');
  return true;
end
$$;
revoke all on function public.today_needs_you_undo_bill(uuid,uuid,bigint) from public,anon,authenticated,service_role;
grant execute on function public.today_needs_you_undo_bill(uuid,uuid,bigint) to authenticated;
