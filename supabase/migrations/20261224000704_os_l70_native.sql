-- Native execution is an explicit owner handoff to this active Drive session.
-- Existing starts, schedules, and host jobs are never phone input grants.
create table lemma_life.workflow_phone_inputs (
  task_id uuid not null,
  run_id uuid primary key,
  browser_session uuid not null,
  input_ref text not null,
  inputs jsonb,
  expires_at timestamptz not null,
  seat jsonb,
  lease_id uuid,
  foreign key (task_id,run_id) references lemma_life.workflow_runs(task_id,run_id) on delete cascade
);
alter table lemma_life.workflow_phone_inputs enable row level security;
revoke all on lemma_life.workflow_phone_inputs from public,anon,authenticated,service_role;

-- An explicit session binding needs no external host. If L71 is installed,
-- its separate workspace binding must also remain verified, current and live.
create function lemma_life.workflow_phone_grant(t lemma_life.drive_tasks,r lemma_life.workflow_runs,b uuid)
returns timestamptz language plpgsql security definer set search_path='' as $$
declare until_at timestamptz;
begin
  if r.binding_id=b::text then return r.grant_expires; end if;
  if to_regclass('lemma_life.workflow_hosts') is null then return null; end if;
  execute 'select h.expires_at from lemma_life.workflow_hosts h where h.binding_id::text=$1 and h.task_id=$2
    and h.generation=$3 and h.participant_id=$4 and h.participant_epoch=$5 and h.verified_at is not null
    and h.revoked_at is null and h.expires_at>clock_timestamp() and lemma_life.workflow_host_enabled($6)
    for share of h' into until_at using r.binding_id,t.id,t.generation,r.participant_id,r.participant_epoch,t.user_id;
  if until_at is null then return null; end if;
  return least(until_at,r.grant_expires);
end $$;
revoke all on function lemma_life.workflow_phone_grant(lemma_life.drive_tasks,lemma_life.workflow_runs,uuid)
  from public,anon,authenticated,service_role;

-- A workflow may reserve one actual Drive offer. This is never a new path
-- to upload bytes, approve a decision, or grant the Main a manager role.
create table lemma_life.workflow_candidates (
  task_id uuid not null,
  run_id uuid primary key references lemma_life.workflow_phone_inputs on delete cascade,
  version_id uuid not null unique,
  file_ref text not null,
  expected_version integer not null,
  grant_ref text not null,
  alias text not null,
  candidate jsonb not null,
  stage_node text not null,
  approval_node text not null,
  write_node text not null,
  stage_ref uuid not null default gen_random_uuid(),
  stage_delivery uuid unique,
  request_ref text unique,
  revision integer,
  digest text,
  write_delivery uuid unique,
  claim uuid unique,
  session_id uuid,
  completed boolean not null default false
);
alter table lemma_life.workflow_candidates enable row level security;
revoke all on lemma_life.workflow_candidates from public,anon,authenticated,service_role;

create function lemma_life.workflow_reserve_candidate(t lemma_life.drive_tasks,r lemma_life.workflow_runs,plan jsonb,inputs jsonb)
returns void language plpgsql security definer set search_path='' as $$
declare
  stage jsonb;
  approval jsonb;
  writer jsonb;
  destination jsonb;
  v lemma_life.drive_task_file_versions;
  f lemma_life.drive_task_files;
  doc jsonb;
  fingerprint text;
begin
  if not exists(select from jsonb_path_query(plan,'$.root.**.nodes[*]') n where n->>'kind' in ('stage','write','request_approval'))
    then return; end if;
  -- Only a single, explicit current-version destination and an owner-selected
  -- uploaded candidate are supported. Transform output cannot stand in for bytes.
  select distinct n into strict stage from jsonb_path_query(plan,'$.root.**.nodes[*]') n where n->>'kind'='stage';
  select distinct n into strict approval from jsonb_path_query(plan,'$.root.**.nodes[*]') n where n->>'kind'='request_approval';
  select distinct n into strict writer from jsonb_path_query(plan,'$.root.**.nodes[*]') n where n->>'kind'='write';
  select n into strict destination from jsonb_array_elements(plan->'resources') n
    where n->>'alias'=stage->>'alias' and n->>'kind' in ('workspace','file');
  if stage#>>'{document,kind}' is distinct from 'input'
    or not exists(select from jsonb_array_elements(plan->'input_schema') n
      where n->>'name'=stage#>>'{document,port}' and n->>'value_type'='document')
    or stage->'expected_version' is distinct from destination->'version'
    or writer->'expected_version' is distinct from destination->'version'
    or writer->'alias' is distinct from destination->'alias'
    or approval->'staged_by' is distinct from stage->'node_id'
    or writer->'staged_by' is distinct from stage->'node_id'
    or writer->'approved_by' is distinct from approval->'node_id'
    then raise exception 'Explicit Drive candidate required' using errcode='42501'; end if;
  select * into v from lemma_life.drive_task_file_versions x where x.task_id=t.id and x.generation=t.generation
    and x.ref=inputs->>(stage#>>'{document,port}') and x.offered_by=r.participant_id
    and x.version=(destination->>'version')::integer+1 and x.admitted is null
    and x.expires>clock_timestamp() and x.deleted is null and x.cleanup_claim is null for update;
  if not found then raise exception 'Candidate unavailable' using errcode='42501'; end if;
  select * into strict f from lemma_life.drive_task_files where task_id=t.id and id=v.file_id and state='admitted';
  if not exists(select from lemma_life.drive_task_grants g where g.task_id=t.id and g.generation=t.generation
    and g.participant_id=r.participant_id and g.resource='file' and g.resource_ref=f.ref and g.file_version=v.version-1
    and g.access='upload' and g.revoked is null and g.expires>clock_timestamp() and 'g'||g.ref=destination->>'grant_ref')
    then raise exception 'Destination unavailable' using errcode='42501'; end if;
  doc:=jsonb_build_object('version_ref',v.ref,'version',v.version,'sha256',v.sha256,'size',v.size,'mime',v.mime);
  fingerprint:=encode(sha256(convert_to(jsonb_build_object('run',r.run_id,'generation',r.generation,'candidate',doc,
    'file_ref',f.ref,'expected_version',v.version-1,'grant_ref',destination->>'grant_ref')::text,'UTF8')),'hex');
  insert into lemma_life.workflow_candidates(task_id,run_id,version_id,file_ref,expected_version,
    grant_ref,alias,candidate,stage_node,approval_node,write_node)
    values(t.id,r.run_id,v.id,f.ref,v.version-1,substr(destination->>'grant_ref',2),destination->>'alias',
      doc||jsonb_build_object('digest',fingerprint),stage->>'node_id',approval->>'node_id',writer->>'node_id');
end $$;
revoke all on function lemma_life.workflow_reserve_candidate(lemma_life.drive_tasks,lemma_life.workflow_runs,jsonb,jsonb)
  from public,anon,authenticated,service_role;

create function lemma_life.workflow_candidate_live(t lemma_life.drive_tasks,r lemma_life.workflow_runs,
  d lemma_life.workflow_candidates)
returns boolean language plpgsql security definer set search_path='' as $$
declare v lemma_life.drive_task_file_versions;
begin
  if d.task_id is distinct from t.id or d.run_id is distinct from r.run_id or d.completed
    or not lemma_life.workflow_run_live(t,r) or to_regclass('storage.objects') is null then return false; end if;
  select * into v from lemma_life.drive_task_file_versions x where x.id=d.version_id and x.task_id=t.id
    and x.generation=t.generation and x.version=d.expected_version+1 and x.admitted is null
    and x.expires>clock_timestamp() and x.deleted is null and x.cleanup_claim is null and x.offered_by=r.participant_id;
  if not found or d.candidate-'digest' is distinct from jsonb_build_object('version_ref',v.ref,
      'version',v.version,'sha256',v.sha256,'size',v.size,'mime',v.mime) then return false; end if;
  return exists(select from storage.objects x where x.bucket_id='drive-workspace' and x.name=v.staging_path
      and x.metadata->>'size'=v.size::text and x.metadata->>'mimetype'=v.mime)
    and exists(select from lemma_life.drive_task_participants m join public.life_clients c
        on m.principal=c.oauth_client_id::text and c.user_id=t.user_id and c.status='active'
      where m.task_id=t.id and m.role='workspace' and m.state='active' and m.id<>r.participant_id)
    and exists(select from lemma_life.drive_task_files f join lemma_life.drive_task_file_versions prev on prev.file_id=f.id
      join lemma_life.drive_task_grants g on g.task_id=t.id and g.participant_id=r.participant_id
      where f.id=v.file_id and f.task_id=t.id and f.ref=d.file_ref and f.state='admitted'
        and prev.version=d.expected_version and prev.admitted is not null and prev.expires>clock_timestamp()
        and prev.deleted is null and prev.cleanup_claim is null
        and g.resource='file' and g.resource_ref=f.ref and g.file_version=d.expected_version and g.access='upload'
        and g.generation=t.generation and g.ref=d.grant_ref and g.expires>clock_timestamp() and g.revoked is null)
    and exists(select from lemma_life.drive_task_grants g where g.task_id=t.id and g.participant_id=r.participant_id
      and g.generation=t.generation and g.resource='file' and g.resource_ref=d.file_ref and g.file_version is null
      and g.access in ('offer','upload') and g.expires>clock_timestamp() and g.revoked is null)
    and not exists(select from lemma_life.drive_task_file_versions newer where newer.file_id=v.file_id
      and newer.version>d.expected_version and newer.admitted is not null);
end $$;
revoke all on function lemma_life.workflow_candidate_live(lemma_life.drive_tasks,lemma_life.workflow_runs,lemma_life.workflow_candidates)
  from public,anon,authenticated,service_role;

create function lemma_life.workflow_start_for(owner_id uuid,p_task text,p_plan text,p_revision integer,p_slot text,
  p_due timestamptz,p_participant text,p_binding text,p_grant_expires timestamptz,p_input_ref text,p_scheduled boolean)
returns uuid language plpgsql security definer set search_path='' as $$
declare
  t lemma_life.drive_tasks;
  actor lemma_life.drive_task_participants;
  plan jsonb;
  run uuid;
  until_at timestamptz;
begin
  t := lemma_life.drive_task_lock(owner_id,p_task);
  select * into actor from lemma_life.drive_task_participants where task_id=t.id and ref=p_participant
    and state='active' and role='main' for share;
  if not found or t.state='paused' or p_due is null or p_grant_expires is null
    or not isfinite(p_due) or p_grant_expires<=greatest(p_due,clock_timestamp())
    or p_grant_expires>t.retention_until or (p_input_ref ~ '^[A-Za-z0-9_-]{8,96}$') is not true then
    raise exception 'Workflow grant refused' using errcode='42501';
  end if;
  select body into strict plan from lemma_life.workflow_plans
    where task_id=t.id and plan_id=p_plan and revision=p_revision;
  until_at := least(t.retention_until,p_due+(plan#>>'{budgets,deadline_ms}')::integer * interval '1 millisecond');
  if until_at <= clock_timestamp() then raise exception 'Start expired' using errcode='22023'; end if;
  if p_scheduled and not exists(select from lemma_life.workflow_schedules
    where task_id=t.id and plan_id=p_plan and revision=p_revision) then
    raise exception 'Schedule paused' using errcode='42501';
  end if;
  insert into lemma_life.workflow_occurrences(task_id,plan_id,revision,slot,due_at,scheduled)
    values(t.id,p_plan,p_revision,p_slot,p_due,p_scheduled) on conflict do nothing returning run_id into run;
  if not found then
    select o.run_id into strict run from lemma_life.workflow_occurrences o
      where o.task_id=t.id and o.plan_id=p_plan and o.revision=p_revision and o.slot=p_slot;
    return run;
  end if;
  insert into lemma_life.workflow_runs(task_id,run_id,generation,participant_id,participant_epoch,binding_id,
    grant_expires,deadline,state,checkpoint)
    values(t.id,run,t.generation,actor.id,actor.epoch,p_binding,p_grant_expires,until_at,'running',
      jsonb_build_object('state','running','node_id',plan#>>'{root,nodes,0,node_id}',
        'loop_path','[]'::jsonb,'steps',0,'value_ref',p_input_ref));
  return run;
end $$;
revoke all on function lemma_life.workflow_start_for(uuid,text,text,integer,text,timestamptz,text,text,timestamptz,text,boolean)
  from public,anon,authenticated,service_role;
create or replace function public.workflow_start(p_task text,p_plan text,p_revision integer,p_slot text,
  p_due timestamptz,p_participant text,p_binding text,p_grant_expires timestamptz,p_input_ref text,p_scheduled boolean default false)
returns uuid language sql security definer set search_path='' as $$
  select lemma_life.workflow_start_for(lemma_life.first_party_owner(),p_task,p_plan,p_revision,p_slot,p_due,p_participant,
    p_binding,p_grant_expires,p_input_ref,p_scheduled)
$$;

-- An alarm is a hint. Only the currently enabled revision and its owner-
-- signed Drive session can mint one occurrence of a calendar slot.
alter table lemma_life.workflow_schedules add column enabled_at timestamptz not null default clock_timestamp();
create function lemma_life.workflow_schedule_changed()
returns trigger language plpgsql set search_path='' as $$
begin
  if new.revision<>old.revision then new.enabled_at:=clock_timestamp(); end if;
  return new;
end $$;
revoke all on function lemma_life.workflow_schedule_changed() from public,anon,authenticated,service_role;
create trigger workflow_schedule_changed before update of revision on lemma_life.workflow_schedules
  for each row execute function lemma_life.workflow_schedule_changed();

create function lemma_life.workflow_due(t lemma_life.drive_tasks,b public.life_browser_sessions,until_at timestamptz,
  selection jsonb default null)
returns jsonb language plpgsql security definer set search_path='' as $$
declare
  m lemma_life.drive_task_participants;
  schedule record;
  local_day date;
  zone text;
  anchor timestamp;
  due timestamptz;
  latest timestamptz;
  deadline timestamptz;
  instant timestamptz:=clock_timestamp();
  slot_id text;
  input_id text;
  run uuid;
  active boolean;
  unavailable jsonb:='[]';
  slots jsonb:='[]';
  pref jsonb;
  quiet jsonb;
  reason text;
begin
  select p.* into m from lemma_life.drive_task_participants p join public.life_clients c
    on c.user_id=t.user_id and c.oauth_client_id::text=p.principal and c.status='active'
    where p.task_id=t.id and p.role='main' and p.state='active' for share of p,c;
  if not found or exists(select from public.account_deletion_requests where user_id=t.user_id)
    then raise exception 'Main unavailable' using errcode='42501'; end if;
  until_at:=date_trunc('milliseconds',least(until_at,b.expires_at,t.retention_until));
  if selection is not null then
    select w.run_id into run from lemma_life.workflow_runs w join lemma_life.workflow_occurrences o using(task_id,run_id)
      join lemma_life.workflow_phone_inputs i using(task_id,run_id) where w.task_id=t.id and o.scheduled
      and o.plan_id=selection->>'plan_id' and o.revision=(selection->>'revision')::integer and o.slot=selection->>'slot'
      and w.binding_id=b.id::text and i.browser_session=b.id and w.generation=t.generation
      and w.participant_id=m.id and w.participant_epoch=m.epoch and w.state not in ('stopped','expired','failed');
    if found then return jsonb_build_object('run_id',run); end if;
  end if;
  for schedule in select s.plan_id,s.revision,s.enabled_at,p.body,p.body->'trigger' as rule
    from lemma_life.workflow_schedules s join lemma_life.workflow_plans p using(task_id,plan_id,revision)
    where s.task_id=t.id and (selection is null or
      (s.plan_id=selection->>'plan_id' and s.revision=(selection->>'revision')::integer))
    order by s.plan_id limit 100 for share of s loop
    reason:=case when schedule.body->'input_schema' is distinct from '[]'::jsonb then 'needs_input'
      when schedule.rule->>'kind' is distinct from 'calendar' or not exists(
        select from pg_timezone_names z where z.name=schedule.rule->>'zone') then 'unsupported_trigger'
      when exists(select from jsonb_array_elements(schedule.body->'resources') x where x->>'kind'<>'tab')
        or exists(select from jsonb_path_query(schedule.body,'$.root.**.nodes[*]') n
          where n->>'kind' not in ('start','end','wait','branch','repeat')
            or (n->>'kind'='wait' and n->>'signal' not in ('time','page_ready')))
        then 'unsupported_resource' end;
    if reason is not null then
      unavailable:=unavailable||jsonb_build_array(jsonb_build_object('plan_id',schedule.plan_id,
        'revision',schedule.revision,'reason',reason));
      continue;
    end if;
    zone:=schedule.rule->>'zone';
    local_day:=(instant at time zone zone)::date;
    for offset_days in 0..7 loop
      if not (schedule.rule->'weekdays' @> to_jsonb(extract(isodow from local_day+offset_days)::int)) then continue; end if;
      anchor:=(local_day+offset_days)::timestamp+(schedule.rule->>'minute_of_day')::int*interval '1 minute';
      due:=anchor at time zone zone;
      -- Skip nonexistent local times. A fold has one date/minute slot.
      if due at time zone zone<>anchor or due<date_trunc('minute',schedule.enabled_at) or due>=until_at then continue; end if;
      deadline:=least(t.retention_until,due+(schedule.body#>>'{budgets,deadline_ms}')::integer*interval '1 millisecond');
      latest:=least(deadline,((local_day+offset_days)::timestamp+
        ((schedule.rule->>'latest_minute')::int+1)*interval '1 minute') at time zone zone);
      if latest<=instant or latest<=due then continue; end if;
      slot_id:='cal_'||to_char(anchor,'YYYYMMDD_HH24MI');
      if exists(select from lemma_life.workflow_occurrences o where o.task_id=t.id and o.plan_id=schedule.plan_id
        and o.revision=schedule.revision and o.slot=slot_id) then continue; end if;
      input_id:=encode(sha256(convert_to(jsonb_build_array(t.id,schedule.plan_id,schedule.revision,slot_id,b.id)::text,
        'UTF8')),'hex');
      active:=exists(select from lemma_life.workflow_occurrences o join lemma_life.workflow_runs w using(task_id,run_id)
        where o.task_id=t.id and o.plan_id=schedule.plan_id and w.generation=t.generation and o.due_at<=instant
          and ((w.state not in ('done','stopped','expired','failed') and lemma_life.workflow_run_live(t,w))
            or (schedule.rule->>'active'='skip' and o.due_at<due and exists(
              select from lemma_life.workflow_events e where e.run_id=w.run_id and e.version=w.version and e.created_at>=due))));
      if selection is null then
        slots:=slots||jsonb_build_array(jsonb_build_object('plan_id',schedule.plan_id,'revision',schedule.revision,
          'slot',slot_id,'due_ms',floor(extract(epoch from due)*1000),'latest_ms',floor(extract(epoch from latest)*1000),
          'deadline_ms',floor(extract(epoch from deadline)*1000),'grant_expires_ms',floor(extract(epoch from until_at)*1000),
          'policy',schedule.rule->'active','active',schedule.rule->'active','missed',schedule.rule->'missed',
          'has_active_run',active,'binding_id',b.id,'participant_ref',m.ref,'input_ref',input_id));
        exit;
      end if;
      if selection->>'slot'=slot_id and not active and due<=clock_timestamp() and clock_timestamp()<least(latest,until_at) then
        run:=lemma_life.workflow_start_for(t.user_id,t.ref,schedule.plan_id,schedule.revision,slot_id,due,
          m.ref,b.id::text,until_at,input_id,true);
        insert into lemma_life.workflow_phone_inputs(task_id,run_id,browser_session,input_ref,inputs,expires_at)
          values(t.id,run,b.id,input_id,'{}',least(deadline,until_at));
        -- The start, unlike a pending schedule, survives future schedule pause.
        update lemma_life.workflow_runs set started_at=clock_timestamp() where run_id=run;
        return jsonb_build_object('run_id',run);
      end if;
    end loop;
  end loop;
  if selection is not null then raise exception 'Schedule unavailable' using errcode='42501'; end if;
  select notify,jsonb_build_object('timeZone',time_zone,'start',notify#>>'{quiet,start}','end',notify#>>'{quiet,end}')
    into pref,quiet from public.settings where user_id=t.user_id;
  return jsonb_build_object('slots',slots,'unavailable',unavailable,'notifications',
    coalesce(pref @> '{"enabled":true,"mode":"live"}' and coalesce(pref#>'{kinds,resume}','true')='true'::jsonb,false),
    'quiet',quiet);
end $$;
revoke all on function lemma_life.workflow_due(lemma_life.drive_tasks,public.life_browser_sessions,timestamptz,jsonb)
  from public,anon,authenticated,service_role;

-- First-party discovery offers a session identifier, never a tab origin or an
-- input. workflow_start_inputs repeats the authority check inside its lock.
create function public.workflow_phone_context(p_task text)
returns jsonb language sql security definer set search_path='' as $$
  select jsonb_build_object('browser_session_ref',b.id,'participant_ref',m.ref,'generation',t.generation,
    'expires_at',least(b.expires_at,t.retention_until))
    from lemma_life.drive_tasks t join lemma_life.drive_task_sessions s on s.task_id=t.id and s.generation=t.generation
    join public.life_browser_sessions b on b.id::text=s.browser_session_ref and b.user_id=t.user_id
    join public.life_policy p on p.user_id=t.user_id and p.enabled and p.generation=b.generation
    join public.life_device_keys k on k.user_id=t.user_id and k.id=b.device_key_id and k.app_device_id=b.device_id
    join lemma_life.drive_device_capabilities c on c.user_id=t.user_id and c.device_id=b.device_id and c.device_key_id=k.id
    join lemma_life.drive_task_participants m on m.task_id=t.id and m.state='active' and m.role='main'
    join public.life_clients l on l.user_id=t.user_id and l.oauth_client_id::text=m.principal and l.status='active'
    join public.settings pref on pref.user_id=t.user_id and pref.flags @> '{"workflows":true,"driveTasks":true}'
    where t.ref=p_task and t.user_id=lemma_life.first_party_owner() and t.state='active' and t.retention_until>clock_timestamp()
      and s.ended is null and s.owner_signed and b.state='active' and b.mode='drive' and b.ended_at is null
      and b.expires_at>clock_timestamp() and k.purpose='device' and k.revoked_at is null
      and c.capabilities @> array['drive_task_v1'] and not exists(select from public.account_deletion_requests where user_id=t.user_id)
$$;
revoke all on function public.workflow_phone_context(text) from public,anon,authenticated,service_role;
grant execute on function public.workflow_phone_context(text) to authenticated;

create function public.workflow_start_inputs(p_task text,p_plan text,p_revision integer,p_slot text,
  p_due timestamptz,p_participant text,p_binding text,p_grant_expires timestamptz,p_input_ref text,p_inputs jsonb)
returns uuid language plpgsql security definer set search_path='' as $$
declare
  t lemma_life.drive_tasks;
  r lemma_life.workflow_runs;
  b public.life_browser_sessions;
  prior lemma_life.workflow_phone_inputs;
  ports jsonb;
  port jsonb;
  v jsonb;
  run uuid;
  previous uuid;
  usable timestamptz;
begin
  t:=lemma_life.drive_task_lock(lemma_life.first_party_owner(),p_task);
  select x.* into b from lemma_life.drive_task_sessions s join public.life_browser_sessions x
    on x.id::text=s.browser_session_ref and x.user_id=t.user_id where s.task_id=t.id
      and s.generation=t.generation and s.ended is null and s.owner_signed and t.state='active';
  if not found or not exists(select from public.settings where user_id=t.user_id
    and flags @> '{"workflows":true,"driveTasks":true}') then
    raise exception 'Drive session required' using errcode='42501';
  end if;
  b:=lemma_life.drive_owner_browser(t,b.device_id,b.id::text);
  if public.workflow_phone_context(p_task)->>'browser_session_ref' is distinct from b.id::text then
    raise exception 'Phone capability required' using errcode='42501'; end if;
  select body->'input_schema' into ports from lemma_life.workflow_plans
    where task_id=t.id and plan_id=p_plan and revision=p_revision;
  if jsonb_typeof(ports) is distinct from 'array' or jsonb_typeof(p_inputs) is distinct from 'object'
    or pg_column_size(p_inputs)>65536 or jsonb_array_length(ports)>32
    or jsonb_array_length(ports)<>(select count(*) from jsonb_object_keys(p_inputs))
    or jsonb_array_length(ports)<>(select count(distinct p->>'name') from jsonb_array_elements(ports) p)
    then raise exception 'Invalid input set' using errcode='22023'; end if;
  for port in select value from jsonb_array_elements(ports) loop
    v:=p_inputs->(port->>'name');
    if (port->>'name' ~ '^[A-Za-z][A-Za-z0-9_.-]{0,63}$') is not true or
      (case port->>'value_type'
        when 'boolean' then jsonb_typeof(v)='boolean'
        when 'number' then case when jsonb_typeof(v)='number' then abs((v::text)::numeric)<=1.7976931348623157e308 else false end
        when 'text' then jsonb_typeof(v)='string' and length(btrim(v#>>'{}'))>0 and length(v#>>'{}')<=512
        else port->>'value_type' in ('document','record','table','capture') and jsonb_typeof(v)='string'
          and (v#>>'{}') ~ '^[A-Za-z0-9_-]{8,96}$' and left(v#>>'{}',4)<>'rt1_'
       end) is not true then raise exception 'Invalid workflow value' using errcode='22023'; end if;
  end loop;
  select run_id into previous from lemma_life.workflow_occurrences
    where task_id=t.id and plan_id=p_plan and revision=p_revision and slot=p_slot;
  run:=public.workflow_start(p_task,p_plan,p_revision,p_slot,p_due,p_participant,p_binding,p_grant_expires,p_input_ref,false);
  select * into strict r from lemma_life.workflow_runs where run_id=run and task_id=t.id for update;
  usable:=lemma_life.workflow_phone_grant(t,r,b.id);
  if usable is null or r.binding_id<>p_binding or r.grant_expires<>p_grant_expires or not lemma_life.workflow_run_live(t,r)
    or not exists(select from lemma_life.drive_task_participants m where m.task_id=t.id
      and m.id=r.participant_id and m.ref=p_participant)
    then raise exception 'Binding unavailable' using errcode='42501'; end if;
  if previous is not null then
    select * into prior from lemma_life.workflow_phone_inputs where run_id=run;
    if not found or prior.inputs is distinct from p_inputs or prior.input_ref<>p_input_ref or prior.browser_session<>b.id
      or prior.expires_at<=clock_timestamp() or not exists(select from lemma_life.workflow_occurrences
        where task_id=t.id and run_id=run and not scheduled and due_at=p_due)
      then raise exception 'Conflicting handoff' using errcode='23505'; end if;
    return run;
  end if;
  insert into lemma_life.workflow_phone_inputs(task_id,run_id,browser_session,input_ref,inputs,expires_at)
    values(t.id,run,b.id,p_input_ref,p_inputs,least(usable,r.deadline,b.expires_at,clock_timestamp()+interval '5 minutes'));
  perform lemma_life.workflow_reserve_candidate(t,r,(select body from lemma_life.workflow_plans
    where task_id=t.id and plan_id=p_plan and revision=p_revision),p_inputs);
  return run;
end $$;
revoke all on function public.workflow_start_inputs(text,text,integer,text,timestamptz,text,text,timestamptz,text,jsonb)
  from public,anon,authenticated,service_role;
grant execute on function public.workflow_start_inputs(text,text,integer,text,timestamptz,text,text,timestamptz,text,jsonb)
  to authenticated;

-- Clear values on the first committed transition, including host takeover.
-- Owner controls alone leave the initial, short-lived snapshot untouched.
create function lemma_life.workflow_forget_inputs()
returns trigger language plpgsql security definer set search_path='' as $$
begin
  if new.command->>'kind'='stop' or new.command#>>'{checkpoint,state}' in ('failed','expired','done') then
    update lemma_life.workflow_candidates set session_id=null where run_id=new.run_id and session_id is not null;
  end if;
  if new.command->>'kind' is null or new.command->>'kind'='stop' then
    update lemma_life.workflow_phone_inputs set inputs=null where run_id=new.run_id and inputs is not null;
  end if;
  return new;
end $$;
revoke all on function lemma_life.workflow_forget_inputs() from public,anon,authenticated,service_role;
create trigger workflow_forget_inputs after insert on lemma_life.workflow_events
  for each row execute function lemma_life.workflow_forget_inputs();

-- The owner and signed device share the same Stop and contiguous-control
-- implementation. The public owner RPCs retain their exact signatures/ACLs.
create function lemma_life.workflow_stop_for(actor uuid,p_task text,p_run uuid)
returns integer language plpgsql security definer set search_path='' as $$
declare
  task uuid;
  r lemma_life.workflow_runs;
  evt uuid := gen_random_uuid();
begin
  perform lemma_life.drive_owner_writable(actor);
  select id into task from lemma_life.drive_tasks where user_id=actor and ref=p_task for update;
  select * into r from lemma_life.workflow_runs where task_id=task and run_id=p_run for update;
  if not found then raise exception 'Workflow unavailable' using errcode='42501'; end if;
  if r.state in ('stopped','done','expired','failed') then return r.epoch; end if;
  update lemma_life.workflow_runs set state='stopped',epoch=epoch+1,version=version+1,lease_id=null,
    lease_until=null,checkpoint=checkpoint||'{"state":"stopped"}'::jsonb where run_id=p_run returning * into r;
  update lemma_life.workflow_wakes set state='cancelled' where run_id=p_run and state in ('queued','claimed');
  insert into lemma_life.workflow_events(task_id,run_id,version,event_id,epoch,command,receipt)
    values(r.task_id,r.run_id,r.version,evt,r.epoch,'{"kind":"stop"}',jsonb_build_object('epoch',r.epoch));
  return r.epoch;
end $$;
revoke all on function lemma_life.workflow_stop_for(uuid,text,uuid) from public,anon,authenticated,service_role;
create or replace function public.workflow_stop(p_task text,p_run uuid)
returns integer language sql security definer set search_path='' as $$
  select lemma_life.workflow_stop_for(lemma_life.first_party_owner(),p_task,p_run)
$$;

create function lemma_life.workflow_controls_for(actor uuid,p_task text,p_run uuid,p_from_version integer)
returns jsonb language plpgsql security definer set search_path='' as $$
declare
  t lemma_life.drive_tasks;
  r lemma_life.workflow_runs;
  controls jsonb;
begin
  select * into t from lemma_life.drive_tasks where user_id=actor and ref=p_task for share;
  if not found then return null; end if;
  select * into r from lemma_life.workflow_runs where task_id=t.id and run_id=p_run;
  if not found or p_from_version is null or p_from_version<0 or p_from_version>=r.version
    or r.owner_resume_state is not null or r.state not in ('running','waiting','pending','needs_owner')
    or r.state is distinct from (r.checkpoint->>'state') or not lemma_life.workflow_run_live(t,r)
    or lemma_life.workflow_unresolved(p_run) then return null; end if;
  select jsonb_agg(jsonb_build_object('version',e.version,'epoch',e.epoch,'kind',e.command->>'kind')
    order by e.version) into controls from lemma_life.workflow_events e
    where e.task_id=t.id and e.run_id=p_run and e.version between p_from_version+1 and r.version
      and e.epoch=r.epoch and e.command->'checkpoint'=r.checkpoint
      and e.command->'generation'=to_jsonb(r.generation)
      and e.command->>'kind'=case when (r.version-e.version)%2=0 then 'owner_resume' else 'owner_pause' end;
  if jsonb_array_length(controls) is distinct from r.version-p_from_version then return null; end if;
  return jsonb_build_object('run_id',r.run_id,'generation',r.generation,'epoch',r.epoch,
    'from_version',p_from_version,'version',r.version,'checkpoint',r.checkpoint,'controls',controls);
end $$;
revoke all on function lemma_life.workflow_controls_for(uuid,text,uuid,integer) from public,anon,authenticated,service_role;
create or replace function public.workflow_control_receipt(p_task text,p_run uuid,p_from_version integer)
returns jsonb language sql security definer set search_path='' as $$
  select lemma_life.workflow_controls_for(lemma_life.first_party_owner(),p_task,p_run,p_from_version)
$$;

create function lemma_life.workflow_phone_choice(o lemma_life.workflow_occurrences,r lemma_life.workflow_runs)
returns jsonb language sql security definer set search_path='' as $$
  select jsonb_build_object('run_id',r.run_id,'plan_id',o.plan_id,'revision',o.revision,'state',r.state,
    'version',r.version,'epoch',r.epoch,'owner_paused',r.state='paused' and r.owner_resume_state is not null,
    'can_resume',r.state='paused' and r.owner_resume_state is not null
      and r.owner_resume_state=r.checkpoint->>'state' and not lemma_life.workflow_unresolved(r.run_id))
$$;
revoke all on function lemma_life.workflow_phone_choice(lemma_life.workflow_occurrences,lemma_life.workflow_runs)
  from public,anon,authenticated,service_role;

create function lemma_life.workflow_card(d lemma_life.workflow_candidates)
returns jsonb language sql stable security definer set search_path='' as $$
  select jsonb_strip_nulls(jsonb_build_object('stage_ref',d.stage_ref,'alias',d.alias,'expected_version',d.expected_version,
    'request_ref',d.request_ref,'revision',d.revision,'digest',d.digest,'decision_ref',
    (select x.statement_id from lemma_life.drive_task_decisions x
      where x.task_id=d.task_id and x.ref=d.request_ref and x.revision=d.revision and x.digest=d.digest)))
$$;
revoke all on function lemma_life.workflow_card(lemma_life.workflow_candidates) from public,anon,authenticated,service_role;

-- Stage, review and dispatch each use the same exact current delivery.
-- Reconcile is read-only. A missing response is not permission to redispatch.
create function lemma_life.workflow_phone_effect(t lemma_life.drive_tasks,r lemma_life.workflow_runs,
  tab lemma_life.drive_task_transient,phone uuid,sid uuid,client uuid,delivery uuid,reconcile boolean)
returns jsonb language plpgsql security definer set search_path='' as $$
declare
  d lemma_life.workflow_candidates;
  a lemma_life.workflow_assignments;
  req lemma_life.drive_requests_all;
  dec lemma_life.drive_task_decisions;
  response jsonb:=jsonb_build_object('delivery_id',delivery);
  binding jsonb;
  ticket jsonb;
  card jsonb;
  expiry timestamptz;
begin
  select * into d from lemma_life.workflow_candidates where run_id=r.run_id and task_id=t.id for update;
  if not found or (not d.completed and not lemma_life.workflow_candidate_live(t,r,d)) then
    raise exception 'Candidate unavailable' using errcode='42501'; end if;
  select z.* into a from lemma_life.workflow_assignments z join lemma_life.workflow_wakes w
    on (w.task_id,w.run_id,w.assignment_id)=(z.task_id,z.run_id,z.id)
    where w.task_id=t.id and w.run_id=r.run_id and w.delivery_id=delivery and w.state='claimed'
      and w.expires_at>clock_timestamp() and z.node_id=r.checkpoint->>'node_id' and to_jsonb(z.loop_path)=r.checkpoint->'loop_path';
  if not found then raise exception 'Effect unavailable' using errcode='42501'; end if;
  if a.operation='stage' and a.node_id=d.stage_node and d.stage_delivery is null then
    if reconcile then return null; end if;
    if tab.payload->>'frame' is distinct from 'top' or tab.payload->>'field' is distinct from 'page'
      or tab.payload->>'site' is distinct from tab.payload->>'recipient' then
      raise exception 'Page unavailable' using errcode='42501'; end if;
    binding:=jsonb_build_object('tab_ref',tab.ref,'profile','personal','tab_version',tab.payload->'tab_version',
      'site',tab.payload->'site','recipient',tab.payload->'site','generation',t.generation,'frame','top','field','page',
      'file_ref',d.file_ref,'file_version',d.expected_version);
    select least(r.grant_expires,r.deadline,tab.expires,v.expires,clock_timestamp()+interval '15 minutes')
      into expiry from lemma_life.drive_task_file_versions v where v.id=d.version_id;
    card:=public.drive_task_request(t.user_id,t.ref,client,binding,'save','screen_lock',expiry);
    -- Bind the destination card and proposed bytes before classification.
    update lemma_life.drive_task_requests x set digest=encode(sha256(convert_to(
        jsonb_build_object('destination_digest',x.digest,'candidate_digest',d.candidate->>'digest')::text,'UTF8')),'hex')
      where x.task_id=t.id and x.ref=card->>'ref' and x.revision=(card->>'revision')::integer and x.state='classifying'
      returning x.digest into strict d.digest;
    update lemma_life.workflow_candidates set request_ref=card->>'ref',revision=(card->>'revision')::integer,
      digest=d.digest,stage_delivery=delivery where run_id=r.run_id returning * into d;
  end if;
  select * into req from lemma_life.drive_requests_all x where x.task_id=t.id and x.ref=d.request_ref
    order by x.revision desc limit 1;
  if not found or req.revision is distinct from d.revision or req.digest is distinct from d.digest
    or req.effect<>'save' or req.binding->>'profile'<>'personal' or req.binding->>'tab_ref'<>tab.ref
    or req.binding->'tab_version' is distinct from tab.payload->'tab_version' or req.expires<=clock_timestamp()
    then return null; end if;
  if a.operation='stage' and a.node_id=d.stage_node and d.stage_delivery=delivery then
    if req.state='classifying' then return response||lemma_life.workflow_card(d)||'{"state":"classifying"}'; end if;
    if req.state<>'waiting' or lemma_life.drive_request_live(t,req) is not true then return null; end if;
    return response||lemma_life.workflow_card(d)||jsonb_build_object('result_ref',d.stage_ref);
  end if;
  select * into dec from lemma_life.drive_task_decisions x where x.task_id=t.id and x.ref=d.request_ref
    and x.revision=d.revision and x.digest=d.digest and x.device_id=phone;
  if a.operation='approval' and a.node_id=d.approval_node and a.input_ref=d.request_ref then
    if not found and req.state='waiting' then return response||'{"state":"waiting"}'; end if;
    if dec.statement_id is null or req.state is distinct from dec.outcome or
      (dec.outcome='approved' and lemma_life.drive_execution_live(t,req,phone,sid) is not true)
      then return null; end if;
    return response||lemma_life.workflow_card(d)||jsonb_build_object('state',dec.outcome,'result_ref',dec.statement_id);
  end if;
  if a.operation<>'write' or a.node_id<>d.write_node or dec.outcome is distinct from 'approved' then return null; end if;
  if d.completed and d.write_delivery=delivery and exists(select from lemma_life.drive_task_receipts x
    where x.claim=d.claim and x.outcome='confirmed') then
    return response||lemma_life.workflow_card(d)||jsonb_build_object('receipt_ref',d.claim,'result_ref',d.candidate->>'version_ref');
  end if;
  if reconcile then
    if d.write_delivery=delivery and d.claim is not null then return response||'{"state":"waiting"}'; end if;
    return null;
  end if;
  if d.write_delivery is null and req.state='approved' and lemma_life.drive_execution_live(t,req,phone,sid) is true then
    ticket:=lemma_life.drive_record_action(t,req,phone,jsonb_build_object('action','claim','revision',d.revision,
      'digest',d.digest,'generation',t.generation));
    update lemma_life.workflow_candidates set write_delivery=delivery,claim=(ticket->>'claim')::uuid,session_id=sid
      where run_id=r.run_id returning * into d;
  end if;
  if d.write_delivery=delivery and d.claim is not null then return response||'{"state":"waiting"}'; end if;
  return null;
end $$;
revoke all on function lemma_life.workflow_phone_effect(lemma_life.drive_tasks,lemma_life.workflow_runs,
  lemma_life.drive_task_transient,uuid,uuid,uuid,uuid,boolean) from public,anon,authenticated,service_role;

-- Only the independent Drive workspace manager can reach this admission
-- through drive_file_admit, after its storage verification. A late write,
-- changed predecessor or stale approval aborts admission and receipt together.
create function lemma_life.workflow_admission_fence()
returns trigger language plpgsql security definer set search_path='' as $$
declare
  d lemma_life.workflow_candidates;
  t lemma_life.drive_tasks;
  r lemma_life.workflow_runs;
  i lemma_life.workflow_phone_inputs;
  req lemma_life.drive_requests_all;
  phone uuid;
begin
  select * into d from lemma_life.workflow_candidates x where x.version_id=old.id for update;
  if not found then return new; end if;
  select * into strict t from lemma_life.drive_tasks x where x.id=d.task_id for update;
  select * into strict r from lemma_life.workflow_runs x where x.run_id=d.run_id for update;
  select * into strict i from lemma_life.workflow_phone_inputs x where x.run_id=d.run_id;
  phone:=(i.seat->>'device')::uuid;
  select * into req from lemma_life.drive_requests_all x where x.task_id=t.id and x.ref=d.request_ref
    order by x.revision desc limit 1;
  if not found or d.claim is null or d.completed or req.state<>'claimed' or req.digest<>d.digest or req.revision<>d.revision
    or r.state<>'pending' or r.lease_id is null or r.lease_id is distinct from i.lease_id or r.lease_until<=clock_timestamp()
    or (lemma_life.workflow_phone_grant(t,r,i.browser_session)>clock_timestamp()) is not true
    or not exists(select from public.settings where user_id=t.user_id and flags @> '{"workflows":true,"driveTasks":true}')
    or not exists(select from lemma_life.drive_device_capabilities cap
      where cap.user_id=t.user_id and cap.device_id=phone and cap.device_key_id=(i.seat->>'key')::uuid
        and cap.capabilities @> array['drive_task_v1'] for share)
    or not exists(select from lemma_life.workflow_wakes w where w.delivery_id=d.write_delivery
      and w.run_id=r.run_id and w.state='claimed' and w.expires_at>clock_timestamp())
    or not exists(select from lemma_life.drive_task_participants m join public.life_clients c
      on m.principal=c.oauth_client_id::text and c.user_id=t.user_id and c.status='active'
      where m.task_id=t.id and m.role='workspace' and m.state='active' and m.id=new.admitted_by and m.id<>r.participant_id)
    or lemma_life.workflow_candidate_live(t,r,d) is not true
    or lemma_life.drive_execution_live(t,req,phone,d.session_id) is not true
    or (new.version,new.file_id,new.sha256,new.size,new.mime) is distinct from (old.version,old.file_id,old.sha256,old.size,old.mime)
    then raise exception 'Workflow admission unavailable' using errcode='42501'; end if;
  perform lemma_life.drive_owner_browser(t,phone,i.browser_session::text);
  perform lemma_life.drive_record_action(t,req,phone,jsonb_build_object('action','receipt','revision',d.revision,
    'digest',d.digest,'generation',t.generation,'claim',d.claim,'outcome','confirmed'));
  update lemma_life.workflow_candidates set completed=true,session_id=null where run_id=r.run_id;
  return new;
end $$;
revoke all on function lemma_life.workflow_admission_fence() from public,anon,authenticated,service_role;
create trigger workflow_admission_fence before update of admitted on lemma_life.drive_task_file_versions
  for each row when (old.admitted is null and new.admitted is not null)
  execute function lemma_life.workflow_admission_fence();

-- Only the signed device transport calls this RPC. The client cannot choose
-- an OAuth principal, submit a plan, or move an issued lease to another tab.
create function public.workflow_phone_action(p_owner uuid,p_auth_session uuid,p_statement jsonb)
returns jsonb language plpgsql security definer set search_path='' as $$
declare
  op text:=p_statement->>'action';
  a jsonb:=p_statement->'args';
  cmd jsonb:=case when op='workflow_advance' then a->'batch' else a end;
  t lemma_life.drive_tasks;
  b public.life_browser_sessions;
  tab lemma_life.drive_task_transient;
  o lemma_life.workflow_occurrences;
  r lemma_life.workflow_runs;
  i lemma_life.workflow_phone_inputs;
  phone uuid;
  principal uuid;
  member text;
  session_expiry timestamptz;
  usable timestamptz;
  plan jsonb;
  bound_seat jsonb;
  result jsonb;
  versions jsonb;
  capabilities jsonb:='[]';
  stages jsonb:='[]';
  d lemma_life.workflow_candidates;
begin
  if p_statement->>'domain' is distinct from 'lemma.drive-device.v1' or op is null or op not in
    ('workflow_list','workflow_context','workflow_claim','workflow_advance','workflow_stop','workflow_control_receipt','workflow_effect','workflow_reconcile',
     'workflow_due','workflow_schedule_start')
    then raise exception 'Invalid channel' using errcode='42501'; end if;
  phone:=lemma_life.drive_require_device(p_owner,p_auth_session,p_statement,false);
  delete from lemma_life.drive_transport_nonces where expires<=clock_timestamp();
  insert into lemma_life.drive_transport_nonces(device_id,nonce,expires)
    values(phone,(p_statement->>'statement_id')::uuid,(p_statement->>'expires_at')::timestamptz);
  t:=lemma_life.drive_task_lock(p_owner,p_statement->>'task');
  b:=lemma_life.drive_owner_browser(t,phone,a->>'browser_session_ref');
  if t.state<>'active' or a->'generation' is distinct from to_jsonb(t.generation)
    or a->>'profile' is distinct from 'personal' or not exists(select from lemma_life.drive_task_sessions s
      where s.task_id=t.id and s.generation=t.generation and s.browser_session_ref=b.id::text and s.owner_signed and s.ended is null)
    then raise exception 'Stale Drive session' using errcode='42501'; end if;
  select * into tab from lemma_life.drive_task_transient x where x.task_id=t.id and x.generation=t.generation
    and x.category='tab' and x.ref=a->>'tab_ref' and x.tab_ref=x.ref and x.current_tab
    and x.payload->>'profile'='personal' and x.payload->'tab_version'=a->'tab_version' and x.expires>clock_timestamp() for share;
  if not found then raise exception 'Stale tab' using errcode='42501'; end if;
  select not_after into session_expiry from auth.sessions where user_id=t.user_id and id=p_auth_session
    and oauth_client_id is null and (not_after is null or not_after>clock_timestamp()) for share;
  if not found or (p_statement->>'expires_at')::timestamptz<=clock_timestamp() then
    raise exception 'Expired session' using errcode='42501'; end if;
  bound_seat:=jsonb_build_object('device',phone,'key',b.device_key_id,'browser_session_ref',b.id,'generation',t.generation,
    'tab_ref',tab.ref,'profile','personal','tab_version',tab.payload->'tab_version');
  if op='workflow_stop' then
    select * into r from lemma_life.workflow_runs where task_id=t.id and run_id=(a->>'run_id')::uuid for update;
    if not found or r.generation<>t.generation or not exists(select from lemma_life.workflow_phone_inputs x
        where x.run_id=r.run_id and x.browser_session=b.id)
      or (r.epoch is distinct from (a->>'epoch')::integer and
        (r.state<>'stopped' or r.epoch is distinct from (a->>'epoch')::integer+1))
      then raise exception 'Unknown Stop' using errcode='42501'; end if;
    return jsonb_build_object('epoch',lemma_life.workflow_stop_for(p_owner,t.ref,r.run_id));
  end if;
  perform 1 from public.settings where user_id=t.user_id and flags @> '{"workflows":true,"driveTasks":true}' for share;
  if not found then raise exception 'Workflow disabled' using errcode='42501'; end if;
  update lemma_life.workflow_phone_inputs x set inputs=null
    where x.task_id=t.id and x.inputs is not null and x.expires_at<=clock_timestamp();
  if op in ('workflow_due','workflow_schedule_start') then
    return lemma_life.workflow_due(t,b,least(session_expiry,tab.expires),case when op='workflow_schedule_start' then a end);
  end if;
  if op='workflow_list' then
    select coalesce(jsonb_agg(q.item),'[]') into result from (
      select lemma_life.workflow_phone_choice(occ,w) as item
      from lemma_life.workflow_runs w join lemma_life.workflow_occurrences occ using(task_id,run_id)
      join lemma_life.workflow_phone_inputs x using(task_id,run_id)
      where w.task_id=t.id and occ.due_at<=clock_timestamp()
        and x.browser_session=b.id and (x.seat is null or x.seat=bound_seat) and (x.inputs is not null or w.started_at is not null)
        and w.state in ('running','pending','waiting','needs_owner','paused','needs_reconciliation')
        and lemma_life.workflow_run_live(t,w) and lemma_life.workflow_phone_grant(t,w,b.id)>clock_timestamp()
      order by occ.due_at,w.run_id limit 100) q;
    return jsonb_build_object('runs',result);
  end if;
  select * into r from lemma_life.workflow_runs x where x.task_id=t.id and x.run_id=(cmd->>'run_id')::uuid for update;
  if not found or not lemma_life.workflow_run_live(t,r) then raise exception 'Run unavailable' using errcode='42501'; end if;
  select m.ref,c.oauth_client_id into member,principal from lemma_life.drive_task_participants m
    join public.life_clients c on c.oauth_client_id::text=m.principal and c.user_id=t.user_id and c.status='active'
    where m.task_id=t.id and m.id=r.participant_id and m.epoch=r.participant_epoch and m.role='main' and m.state='active';
  if not found then raise exception 'Main unavailable' using errcode='42501'; end if;
  r:=lemma_life.workflow_locked(p_owner,t.ref,principal,r.run_id,
    case when op='workflow_context' then r.binding_id else cmd->>'binding_id' end,(cmd->>'epoch')::integer);
  select * into i from lemma_life.workflow_phone_inputs x where x.run_id=r.run_id and x.task_id=t.id
    and x.browser_session=b.id and (x.seat is null or x.seat=bound_seat) and (x.inputs is not null or r.started_at is not null) for update;
  if not found then raise exception 'Handoff unavailable' using errcode='42501'; end if;
  select * into o from lemma_life.workflow_occurrences x where x.task_id=t.id and x.run_id=r.run_id
    and x.due_at<=clock_timestamp();
  if not found then raise exception 'Occurrence unavailable' using errcode='42501'; end if;
  usable:=lemma_life.workflow_phone_grant(t,r,b.id);
  if usable is null then raise exception 'Grant unavailable' using errcode='42501'; end if;
  usable:=least(usable,b.expires_at,tab.expires,session_expiry,r.deadline);
  if usable<=clock_timestamp() then raise exception 'Handoff expired' using errcode='42501'; end if;
  select body into strict plan from lemma_life.workflow_plans where task_id=t.id and plan_id=o.plan_id and revision=o.revision;
  -- A tab alias is a live site grant, never a URL or a caller assertion.
  select coalesce(jsonb_object_agg(resource->>'alias',a->'tab_version'),'{}') into versions
    from jsonb_array_elements(plan->'resources') z(resource)
    where resource->>'kind'='tab' and resource->'version'=a->'tab_version'
      and lemma_life.drive_site_scope_live(t,r.participant_id,b.id,tab.payload->>'site')
      and exists(select from lemma_life.drive_task_grants g join lemma_life.drive_task_transient x
        on x.task_id=t.id and x.category='scope' and x.ref=g.ref and x.generation=t.generation
        where g.task_id=t.id and g.generation=t.generation and g.participant_id=r.participant_id
          and g.resource='site' and g.resource_ref=b.id::text and g.access='read_page' and g.revoked is null
          and g.expires>clock_timestamp() and x.tab_ref=tab.ref and x.payload->>'site'=tab.payload->>'site'
          and x.expires>clock_timestamp() and 'g'||g.ref=z.resource->>'grant_ref');
  if versions<>'{}' then capabilities:='["page_ready"]'; end if;
  select * into d from lemma_life.workflow_candidates where run_id=r.run_id;
  if found and ((d.completed and exists(select from lemma_life.drive_task_file_versions saved
        where saved.id=d.version_id and saved.admitted is not null and saved.deleted is null and saved.expires>clock_timestamp()
          and not exists(select from lemma_life.drive_task_file_versions more where more.file_id=saved.file_id
            and more.version>saved.version and more.admitted is not null)))
      or (lemma_life.workflow_candidate_live(t,r,d)
        and lemma_life.drive_site_scope_live(t,r.participant_id,b.id,tab.payload->>'site'))) then
    versions:=versions||jsonb_build_object(d.alias,case when d.completed then d.expected_version+1 else d.expected_version end);
    capabilities:=capabilities||case when d.completed then '["reconcile"]'::jsonb else '["stage","request_approval","write"]'::jsonb end;
    if d.request_ref is not null then stages:=jsonb_build_array(lemma_life.workflow_card(d)); end if;
  end if;
  if op='workflow_context' then
    if a->'version' is distinct from to_jsonb(r.version) or r.state in ('done','failed','expired') then return null; end if;
    return lemma_life.workflow_phone_choice(o,r)||(bound_seat-array['device','key'])||jsonb_build_object(
      'binding_id',r.binding_id,'participant_ref',member,'grant_expires',usable,'deadline',r.deadline,
      'input_ref',i.input_ref,'checkpoint',r.checkpoint,'plan',plan,
      'versions',versions,'capabilities',capabilities,'stages',stages);
  end if;
  if op='workflow_control_receipt' then
    return lemma_life.workflow_controls_for(p_owner,t.ref,r.run_id,(a->>'from_version')::integer);
  end if;
  if exists(select from jsonb_array_elements(plan->'resources') p where p->>'kind'='tab' and not versions ? (p->>'alias'))
    then raise exception 'Tab grant unavailable' using errcode='42501'; end if;
  if d.run_id is not null and not versions ? d.alias then
    raise exception 'Workspace unavailable' using errcode='42501'; end if;
  if op='workflow_claim' then
    result:=public.workflow_claim(t.user_id,t.ref,principal,r.run_id,r.binding_id,r.epoch);
    if result is null then return null; end if;
    update lemma_life.workflow_runs set lease_until=least(lease_until,usable) where run_id=r.run_id returning * into r;
    update lemma_life.workflow_phone_inputs set seat=bound_seat,lease_id=r.lease_id where run_id=r.run_id;
    return result||jsonb_build_object('lease_until',r.lease_until,'inputs',coalesce(i.inputs,'{}'));
  end if;
  if i.lease_id is null or i.lease_id is distinct from (cmd->>'lease_id')::uuid or i.seat is distinct from bound_seat
    then raise exception 'Unverified native handoff' using errcode='42501'; end if;
  if op in ('workflow_effect','workflow_reconcile') then
    if r.lease_id is distinct from i.lease_id or r.lease_until<=clock_timestamp() then
      raise exception 'Lease expired' using errcode='42501'; end if;
    if op='workflow_effect' and d.completed then raise exception 'Reconcile only' using errcode='42501'; end if;
    return lemma_life.workflow_phone_effect(t,r,tab,phone,p_auth_session,principal,(cmd->>'delivery_id')::uuid,
      op='workflow_reconcile');
  end if;
  -- Only the first native submission needs effects checked. An exact replay
  -- returns its already committed receipt via the original event guard.
  if not exists(select from lemma_life.workflow_events e where e.run_id=r.run_id and e.command=cmd) then
    if (d.completed and jsonb_array_length(cmd->'requests')>0)
      or exists(select from jsonb_array_elements(cmd->'requests') job where
        (case job->>'operation'
          when 'wait' then false
          when 'stage' then job->>'node_id'=d.stage_node and d.stage_delivery is null
          when 'approval' then job->>'node_id'=d.approval_node and job->>'input_ref'=d.request_ref
            and exists(select from lemma_life.workflow_effect_receipts v where v.run_id=r.run_id
              and v.delivery_id=d.stage_delivery and v.result_ref=d.stage_ref::text)
          when 'write' then job->>'node_id'=d.write_node and exists(select from lemma_life.drive_task_decisions h
            join lemma_life.workflow_effect_receipts v on v.result_ref=h.statement_id::text and v.run_id=r.run_id
            join lemma_life.workflow_assignments z on z.run_id=r.run_id and z.id=v.assignment_id
              and z.operation='approval' and z.node_id=d.approval_node and z.input_ref=d.request_ref
            where h.task_id=t.id and h.ref=d.request_ref and h.revision=d.revision and h.digest=d.digest and h.outcome='approved')
          else false end) is not true)
      or exists(select from jsonb_array_elements(cmd->'receipts') item join lemma_life.workflow_wakes w
        on w.run_id=r.run_id and w.delivery_id=(item->>'delivery_id')::uuid
        join lemma_life.workflow_assignments z on z.id=w.assignment_id and z.run_id=w.run_id
        where (case z.operation
          when 'wait' then false
          when 'stage' then d.stage_delivery=w.delivery_id and item->>'result_ref'=d.stage_ref::text
            and exists(select from lemma_life.drive_task_requests h where h.task_id=t.id and h.ref=d.request_ref
              and h.revision=d.revision and h.digest=d.digest and h.state='waiting')
          when 'approval' then z.input_ref=d.request_ref and exists(select from lemma_life.drive_task_decisions h
            where h.task_id=t.id and h.ref=d.request_ref and h.revision=d.revision and h.digest=d.digest
              and h.device_id=phone and h.statement_id::text=item->>'result_ref')
          when 'write' then d.completed and d.write_delivery=w.delivery_id and item->>'result_ref'=d.candidate->>'version_ref'
          else false end) is not true)
      then raise exception 'Unverified native operation' using errcode='42501'; end if;
  end if;
  return public.workflow_advance(p_owner,t.ref,principal,cmd);
end $$;
revoke all on function public.workflow_phone_action(uuid,uuid,jsonb) from public,anon,authenticated,service_role;
grant execute on function public.workflow_phone_action(uuid,uuid,jsonb) to service_role;

-- Preserve ordinary Drive cards and the existing single approval signer.
-- Candidate metadata is added to the native status envelope only.
create or replace function lemma_life.drive_phone_status(t lemma_life.drive_tasks,phone uuid,sid uuid)
returns jsonb language sql security definer set search_path='' as $$
 select jsonb_build_object('task',t.ref,'generation',t.generation,'state',t.state,
  'browser_session_ref',(select ds.browser_session_ref from lemma_life.drive_task_sessions ds
    where ds.task_id=t.id and ds.generation=t.generation and ds.ended is null and lemma_life.drive_live_session(t)),
  'participants',coalesce((select jsonb_agg(jsonb_build_object('ref',p.ref,'role',p.role,'revision',p.epoch,
    'display_name',p.display_name,'state',p.state,'digest',lemma_life.drive_participant_digest(t,p),
    'expires_at',case when p.state='requested' then i.expires else t.retention_until end,
    'inputs',i.input_file_refs,'output',i.output_kind))
   from lemma_life.drive_task_participants p left join lemma_life.drive_task_invitations i on i.task_id=t.id and i.reserved_by=p.id
   where p.task_id=t.id and p.state in ('requested','active') and p.principal<>'owner'
    and (p.state='active' or (i.retired is null and i.expires>clock_timestamp()))),'[]'::jsonb),
  'pending_classifications',coalesce((select jsonb_agg(jsonb_strip_nulls(jsonb_build_object('ref',r.ref,'revision',r.revision,
    'digest',r.digest,'effect',r.effect,'binding',r.binding,'expires_at',r.expires,'file',r.artifact->'name',
    'candidate',(select w.candidate from lemma_life.workflow_candidates w where w.task_id=r.task_id and w.request_ref=r.ref
       and w.revision=r.revision and w.digest=r.digest),
    'sha256',r.artifact->'sha256','size',r.artifact->'size','mime',r.artifact->'mime')) order by r.created_at)
   from lemma_life.drive_requests_all r where r.task_id=t.id and r.state='classifying'
    and r.expires>clock_timestamp() and lemma_life.drive_proposal_live(t,r.actor,r.binding)
    and r.artifact is not distinct from lemma_life.drive_artifact(t,r.binding)),'[]'::jsonb),
  'requests',coalesce((select jsonb_agg(jsonb_strip_nulls(jsonb_build_object('task',t.ref,'ref',r.ref,'revision',r.revision,
    'actor',r.actor,'digest',r.digest,'tier',r.tier,'effect',r.effect,'binding',r.binding,
    'file',r.artifact->'name',
    'candidate',(select w.candidate from lemma_life.workflow_candidates w where w.task_id=r.task_id and w.request_ref=r.ref
       and w.revision=r.revision and w.digest=r.digest),'sha256',r.artifact->'sha256','size',r.artifact->'size','mime',r.artifact->'mime',
    'consequence',r.consequence,'expires_at',r.expires,
    'state',case when r.state in ('waiting','approved') and r.expires<=clock_timestamp() then 'expired'
     when r.state='waiting' and not lemma_life.drive_request_live(t,r) then 'stale'
     when r.state in ('approved','claimed','uncertain') and not authority.live then 'stale'
     else r.state end,'transient',r.binding->>'profile'='private','review',r.review,
    'claim',case when authority.live then
     coalesce(c.claim::text,y.payload->>'claim') end,
    'released',case when authority.live then
     case when c.claim is not null then c.released is not null when y.payload is not null then y.payload?'released' end end,
    'receipt',case when r.binding->>'profile'='private' then x.payload when d.claim is not null
     then jsonb_build_object('claim',d.claim,'outcome',d.outcome,'evidence',d.evidence) end)) order by r.created_at desc)
   from lemma_life.drive_requests_all r
   cross join lateral (select case when r.state in ('approved','claimed','uncertain') then
     lemma_life.drive_execution_live(t,r,phone,sid) is true else false end as live) authority
   left join lemma_life.drive_task_claims c on c.task_id=t.id and c.ref=r.ref and c.revision=r.revision
   left join lemma_life.drive_task_receipts d on d.claim=c.claim
   left join lemma_life.drive_task_transient y on y.task_id=t.id and y.ref=r.ref and y.revision=r.revision
    and y.category='claim' and y.expires>clock_timestamp()
   left join lemma_life.drive_task_transient x on x.task_id=t.id and x.ref=r.ref and x.revision=r.revision
    and x.category='receipt' and x.expires>clock_timestamp()
   where r.task_id=t.id and r.state<>'classifying' and (r.binding->>'profile'='personal' or (lemma_life.drive_live_session(t)
    and r.expires>clock_timestamp() and exists(select 1 from lemma_life.drive_task_transient tab
    where tab.task_id=t.id and tab.ref=r.binding->>'tab_ref' and tab.category='tab' and tab.expires>clock_timestamp())))),'[]'::jsonb))
$$;

create or replace function public.drive_owner_apply(p_owner uuid,p_auth_session uuid,p_statement jsonb)
returns jsonb language plpgsql security definer set search_path='' as $$
declare t lemma_life.drive_tasks; r lemma_life.drive_requests_all; actor lemma_life.drive_task_participants;
 phone uuid; act text:=p_statement->>'action'; accepted boolean;
begin
 t:=lemma_life.drive_task_lock(p_owner,p_statement->>'task');
 phone:=lemma_life.drive_require_device(p_owner,p_auth_session,p_statement,true);
 if (p_statement->>'generation')::int is distinct from t.generation then raise exception 'Expired generation'; end if;
 if p_statement->>'domain'='drive-decision-v1' and act in ('approve','deny') then
  select * into r from lemma_life.drive_requests_all where task_id=t.id and ref=p_statement->>'ref' order by revision desc limit 1;
  if (p_statement->>'candidate_digest') is distinct from
    (select x.candidate->>'digest' from lemma_life.workflow_candidates x where x.task_id=t.id
      and x.request_ref=r.ref and x.revision=r.revision and x.digest=r.digest) then
    raise exception 'Candidate confirmation required' using errcode='42501'; end if;
  if p_statement ? 'candidate_digest' and not exists(
    select from lemma_life.workflow_candidates x join lemma_life.workflow_runs w on w.run_id=x.run_id and w.task_id=x.task_id
      join lemma_life.workflow_phone_inputs i on i.run_id=w.run_id
      join lemma_life.workflow_assignments job on job.run_id=w.run_id and job.node_id=x.approval_node
      join lemma_life.workflow_wakes wake on wake.run_id=w.run_id and wake.assignment_id=job.id
      where x.task_id=t.id and x.request_ref=r.ref and x.revision=r.revision and x.digest=r.digest
        and w.state='needs_owner' and w.checkpoint->>'node_id'=x.approval_node and (i.seat->>'device')::uuid=phone
        and job.operation='approval' and job.input_ref=r.ref and wake.state in ('queued','claimed')
        and wake.expires_at>clock_timestamp() and lemma_life.workflow_candidate_live(t,w,x)
        and lemma_life.workflow_phone_grant(t,w,i.browser_session)>clock_timestamp()
        and exists(select from public.settings s where s.user_id=t.user_id and s.flags->'workflows'='true'::jsonb)
  ) then raise exception 'Workflow review unavailable' using errcode='42501'; end if;
  return lemma_life.drive_record_action(t,r,phone,p_statement);
 elsif p_statement->>'domain'='drive-participant-v1' and act in ('confirm','decline','revoke','grant_scope') then
  select * into actor from lemma_life.drive_task_participants where task_id=t.id and ref=p_statement->>'ref';
  if not found or actor.role='security' or actor.epoch is distinct from (p_statement->>'revision')::int
   or p_statement->>'digest' is null or p_statement->>'digest' is distinct from lemma_life.drive_participant_digest(t,actor)
  then raise exception 'Participant scope changed'; end if;
  if act='grant_scope' then return lemma_life.drive_owner_scope(t,actor,phone,p_statement); end if;
  if act='revoke' then accepted:=public.drive_task_revoke(t.user_id,t.ref,actor.ref);
  else accepted:=public.drive_task_confirm_participant(t.user_id,t.ref,actor.ref,act='confirm'); end if;
  return jsonb_build_object('accepted',accepted,'ref',actor.ref);
 end if;
 raise exception 'Operation unavailable' using errcode='42501';
end
$$;

create or replace function public.drive_phone_execution(p_owner uuid,p_auth_session uuid,p_statement jsonb)
returns jsonb language plpgsql security definer set search_path='' as $$
declare t lemma_life.drive_tasks; r lemma_life.drive_requests_all; phone uuid;
begin
 t:=lemma_life.drive_task_lock(p_owner,p_statement->>'task');
 phone:=lemma_life.drive_require_device(p_owner,p_auth_session,p_statement,false);
 if p_statement->>'domain' is distinct from 'lemma.drive-device.v1' or p_statement->>'action' not in ('claim','receipt','reconcile')
 then raise exception 'Execution statement required' using errcode='42501'; end if;
 select * into r from lemma_life.drive_requests_all where task_id=t.id and ref=p_statement->>'ref' order by revision desc limit 1;
 if exists(select from lemma_life.workflow_candidates x where x.task_id=t.id and x.request_ref=r.ref) then
  raise exception 'Workflow lease required' using errcode='42501'; end if;
 if (p_statement->>'action'='claim' or p_statement->>'outcome'='confirmed')
  and lemma_life.drive_execution_live(t,r,phone,p_auth_session) is not true
 then raise exception 'Execution authority expired' using errcode='42501'; end if;
 return lemma_life.drive_record_action(t,r,phone,p_statement);
end
$$;
