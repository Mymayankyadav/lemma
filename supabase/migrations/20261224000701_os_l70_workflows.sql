-- OS-L70. All durable rows descend from a Drive task. The existing, secured
-- account purge removes the graph when it deletes that owner's task root.
create table lemma_life.workflow_plans (
  task_id uuid not null references lemma_life.drive_tasks(id) on delete cascade,
  plan_id text not null check (plan_id ~ '^[A-Za-z][A-Za-z0-9_.-]{0,63}$'),
  revision integer not null check (revision > 0),
  body jsonb not null check (jsonb_typeof(body) = 'object'),
  primary key (task_id, plan_id, revision)
);

-- Enabling or pausing a schedule never mutates a published revision.
create table lemma_life.workflow_schedules (
  task_id uuid not null,
  plan_id text not null,
  revision integer not null,
  primary key (task_id,plan_id),
  foreign key (task_id,plan_id,revision) references lemma_life.workflow_plans on delete cascade
);

create table lemma_life.workflow_occurrences (
  task_id uuid not null,
  plan_id text not null,
  revision integer not null,
  scheduled boolean not null,
  slot text not null check (slot ~ '^[A-Za-z0-9_.:-]{1,128}$'),
  due_at timestamptz not null check (isfinite(due_at)),
  run_id uuid not null default gen_random_uuid(),
  primary key (task_id, plan_id, revision, slot),
  unique (task_id, run_id),
  foreign key (task_id, plan_id, revision) references lemma_life.workflow_plans on delete cascade
);

-- The first-party start explicitly grants one participant a workflow binding.
-- A binding conveys no permission to read a site, a device or a Drive file.
create table lemma_life.workflow_runs (
  task_id uuid not null,
  run_id uuid primary key,
  generation integer not null,
  participant_id uuid not null,
  participant_epoch integer not null,
  binding_id text not null check (binding_id ~ '^[A-Za-z0-9_-]{8,96}$'),
  grant_expires timestamptz not null check (isfinite(grant_expires)),
  deadline timestamptz not null check (isfinite(deadline)),
  epoch integer not null default 0 check (epoch >= 0),
  version integer not null default 0 check (version >= 0),
  state text not null check (state in ('running','waiting','pending','paused','needs_owner',
    'needs_reconciliation','done','failed','stopped','expired')),
  checkpoint jsonb not null check (jsonb_typeof(checkpoint) = 'object'),
  started_at timestamptz,
  lease_id uuid,
  lease_until timestamptz,
  unique (task_id, run_id),
  foreign key (task_id, run_id) references lemma_life.workflow_occurrences(task_id,run_id) on delete cascade,
  check ((lease_id is null) = (lease_until is null)),
  check (lease_until <= least(grant_expires, deadline))
);

create table lemma_life.workflow_events (
  task_id uuid not null,
  run_id uuid not null,
  version integer not null,
  event_id uuid not null,
  epoch integer not null,
  command jsonb not null,
  receipt jsonb not null,
  created_at timestamptz not null default clock_timestamp(),
  primary key (run_id, version),
  unique (run_id, event_id),
  foreign key (task_id, run_id) references lemma_life.workflow_runs(task_id,run_id) on delete cascade
);

create table lemma_life.workflow_assignments (
  task_id uuid not null,
  run_id uuid not null,
  id uuid not null default gen_random_uuid(),
  node_id text not null check (node_id ~ '^[A-Za-z][A-Za-z0-9_.-]{0,63}$'),
  loop_path integer[] not null check (cardinality(loop_path) <= 12 and 0 <= all(loop_path) and 11 >= all(loop_path)),
  ordinal integer not null check (ordinal between 0 and 3),
  operation text not null check (operation in ('read','capture','consult','stage','write','approval','notify','transform','wait')),
  input_ref text not null check (input_ref ~ '^[A-Za-z0-9_-]{8,96}$'),
  primary key (run_id, node_id, loop_path, ordinal),
  unique (task_id, run_id, id),
  foreign key (task_id, run_id) references lemma_life.workflow_runs(task_id,run_id) on delete cascade
);

create table lemma_life.workflow_wakes (
  task_id uuid not null,
  run_id uuid not null,
  assignment_id uuid not null,
  delivery_id uuid primary key default gen_random_uuid(),
  attempt integer not null check (attempt between 0 and 2),
  due_at timestamptz not null,
  expires_at timestamptz not null check (expires_at > due_at and isfinite(expires_at)),
  state text not null default 'queued' check (state in ('queued','claimed','replaced','received','cancelled')),
  unique (assignment_id, attempt),
  unique (task_id,run_id,assignment_id,delivery_id),
  foreign key (task_id,run_id,assignment_id) references lemma_life.workflow_assignments(task_id,run_id,id) on delete cascade
);
create index workflow_due_wakes on lemma_life.workflow_wakes(run_id,due_at) where state='queued';

create table lemma_life.workflow_effect_receipts (
  task_id uuid not null,
  run_id uuid not null,
  assignment_id uuid primary key,
  delivery_id uuid not null unique,
  result_ref text not null check (result_ref ~ '^[A-Za-z0-9_-]{8,96}$'),
  observed_at timestamptz not null default clock_timestamp(),
  foreign key (task_id,run_id,assignment_id,delivery_id)
    references lemma_life.workflow_wakes(task_id,run_id,assignment_id,delivery_id) on delete cascade
);

do $policies$
declare tbl text;
begin
  foreach tbl in array array['workflow_plans','workflow_schedules','workflow_occurrences','workflow_runs','workflow_events',
    'workflow_assignments','workflow_wakes','workflow_effect_receipts'] loop
    execute format('alter table lemma_life.%I enable row level security',tbl);
    execute format('revoke all on table lemma_life.%I from public,anon,authenticated,service_role',tbl);
    execute format('grant select on table lemma_life.%I to authenticated',tbl);
    execute format('create policy workflow_owner on lemma_life.%I for select to authenticated using
      (exists (select 1 from lemma_life.drive_tasks t where t.id=task_id
        and t.user_id=(select lemma_life.first_party_owner())))',tbl);
  end loop;
end $policies$;

create function public.workflow_publish(p_task text,p_plan jsonb)
returns integer language plpgsql security definer set search_path='' as $$
declare
  t lemma_life.drive_tasks;
  rev integer := (p_plan->>'revision')::integer;
begin
  t := lemma_life.drive_task_lock(lemma_life.first_party_owner(),p_task);
  if (p_plan @> '{"protocol_version":3,"plan_version":1}') is not true
    or pg_column_size(p_plan)>262144
    or (p_plan#>>'{root,nodes,0,kind}') is distinct from 'start'
    or jsonb_typeof(p_plan->'permitted_operations') is distinct from 'array'
    or (p_plan#>>'{budgets,deadline_ms}')::integer is null
    or (p_plan#>>'{budgets,deadline_ms}')::integer < 1
    or ((p_plan#>>'{budgets,steps}')::integer between 2 and 100) is not true
    or p_plan - array['protocol_version','plan_version','plan_id','revision','input_schema','trigger',
      'resources','root','permitted_operations','output_schema','budgets','on_missing','on_failure'] <> '{}' then
    raise exception 'Invalid workflow revision' using errcode='22023';
  end if;
  insert into lemma_life.workflow_plans(task_id,plan_id,revision,body)
    values (t.id,p_plan->>'plan_id',rev,p_plan) on conflict do nothing;
  if not found and not exists(select 1 from lemma_life.workflow_plans
      where task_id=t.id and plan_id=p_plan->>'plan_id' and revision=rev and body=p_plan) then
    raise exception 'Workflow revision already published' using errcode='23505';
  end if;
  return rev;
end $$;
revoke all on function public.workflow_publish(text,jsonb) from public,anon,authenticated,service_role;
grant execute on function public.workflow_publish(text,jsonb) to authenticated;

create function public.workflow_saved(p_task text,p_plan text default null,p_revision integer default null)
returns jsonb language plpgsql security definer set search_path='' as $$
declare
  t lemma_life.drive_tasks;
begin
  t := lemma_life.drive_task_lock(lemma_life.first_party_owner(),p_task);
  return (select coalesce(jsonb_agg(jsonb_build_object('plan',p.body,'enabled',s.revision is not null)
    order by p.plan_id,p.revision desc),'[]') from lemma_life.workflow_plans p
    left join lemma_life.workflow_schedules s using(task_id,plan_id,revision)
    where p.task_id=t.id and (p_plan is null or p.plan_id=p_plan) and (p_revision is null or p.revision=p_revision));
end $$;
revoke all on function public.workflow_saved(text,text,integer) from public,anon,authenticated,service_role;
grant execute on function public.workflow_saved(text,text,integer) to authenticated;

create function public.workflow_set_enabled(p_task text,p_plan text,p_revision integer,p_enabled boolean)
returns boolean language plpgsql security definer set search_path='' as $$
declare t lemma_life.drive_tasks;
begin
  t := lemma_life.drive_task_lock(lemma_life.first_party_owner(),p_task);
  if p_enabled then
    if not exists(select from lemma_life.workflow_plans where task_id=t.id and plan_id=p_plan and revision=p_revision
      and body#>>'{trigger,kind}' in ('calendar','goal','approved_event')) then
      raise exception 'Unknown schedule' using errcode='22023';
    end if;
    insert into lemma_life.workflow_schedules values(t.id,p_plan,p_revision)
      on conflict (task_id,plan_id) do update set revision=excluded.revision;
  else
    delete from lemma_life.workflow_schedules where task_id=t.id and plan_id=p_plan and revision=p_revision;
  end if;
  return p_enabled;
end $$;
revoke all on function public.workflow_set_enabled(text,text,integer,boolean) from public,anon,authenticated,service_role;
grant execute on function public.workflow_set_enabled(text,text,integer,boolean) to authenticated;

create function public.workflow_start(p_task text,p_plan text,p_revision integer,p_slot text,
  p_due timestamptz,p_participant text,p_binding text,p_grant_expires timestamptz,p_input_ref text,p_scheduled boolean default false)
returns uuid language plpgsql security definer set search_path='' as $$
declare
  t lemma_life.drive_tasks;
  actor lemma_life.drive_task_participants;
  plan jsonb;
  run uuid;
  until_at timestamptz;
begin
  t := lemma_life.drive_task_lock(lemma_life.first_party_owner(),p_task);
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
revoke all on function public.workflow_start(text,text,integer,text,timestamptz,text,text,timestamptz,text,boolean)
  from public,anon,authenticated,service_role;
grant execute on function public.workflow_start(text,text,integer,text,timestamptz,text,text,timestamptz,text,boolean)
  to authenticated;

-- Always take the task lock before the run lock. Stop and deletion use the
-- same order. Refresh membership and grant expiry after waiting for a writer.
create function lemma_life.workflow_locked(p_owner uuid,p_task text,p_client uuid,p_run uuid,p_binding text,p_epoch integer)
returns lemma_life.workflow_runs language plpgsql security definer set search_path='' as $$
declare
  t lemma_life.drive_tasks;
  actor lemma_life.drive_task_participants;
  r lemma_life.workflow_runs;
begin
  t := lemma_life.drive_task_lock(p_owner,p_task);
  actor := lemma_life.drive_task_actor(t.id,p_client);
  perform 1 from public.life_clients where user_id=p_owner and oauth_client_id=p_client and status='active' for share;
  if not found then raise exception 'Workflow unavailable' using errcode='42501'; end if;
  select * into r from lemma_life.workflow_runs where run_id=p_run and task_id=t.id for update;
  if not found or t.state='paused' or actor.role<>'main' or r.generation<>t.generation
    or r.participant_id<>actor.id or actor.epoch<>r.participant_epoch or r.binding_id is distinct from p_binding
    or r.epoch is distinct from p_epoch or r.grant_expires<=clock_timestamp() or r.state='stopped' then
    raise exception 'Workflow unavailable' using errcode='42501';
  end if;
  return r;
end $$;
revoke all on function lemma_life.workflow_locked(uuid,text,uuid,uuid,text,integer)
  from public,anon,authenticated,service_role;

create function public.workflow_claim(p_owner uuid,p_task text,p_client uuid,p_run uuid,p_binding text,p_epoch integer)
returns jsonb language plpgsql security definer set search_path='' as $$
declare
  r lemma_life.workflow_runs;
  o lemma_life.workflow_occurrences;
  instant timestamptz;
  pending jsonb;
begin
  r := lemma_life.workflow_locked(p_owner,p_task,p_client,p_run,p_binding,p_epoch);
  select * into strict o from lemma_life.workflow_occurrences where task_id=r.task_id and run_id=r.run_id;
  if o.scheduled and r.started_at is null and not exists(select from lemma_life.workflow_schedules
    where task_id=o.task_id and plan_id=o.plan_id and revision=o.revision) then return null; end if;
  instant := clock_timestamp();
  if r.state in ('done','failed','paused','expired') or r.deadline<=instant or r.lease_until>instant
    or o.due_at>instant or r.grant_expires<=instant then return null; end if;
  select coalesce(jsonb_agg(jsonb_build_object('delivery_id',w.delivery_id,'assignment_id',w.assignment_id,
      'attempt',w.attempt,'node_id',a.node_id,'loop_path',a.loop_path,'ordinal',a.ordinal,
      'operation',a.operation,'input_ref',a.input_ref,'expires_at',w.expires_at) order by w.due_at,w.delivery_id),'[]')
    into pending from lemma_life.workflow_wakes w join lemma_life.workflow_assignments a
      on (a.task_id,a.run_id,a.id)=(w.task_id,w.run_id,w.assignment_id)
    where w.run_id=r.run_id and w.state='queued' and w.due_at<=instant and w.expires_at>instant;
  -- Never dispatch the same delivery twice on lease turnover. A subsequent
  -- holder may reconcile an outstanding receipt using its original identity.
  update lemma_life.workflow_wakes set state='claimed' where run_id=r.run_id
    and state='queued' and due_at<=instant and expires_at>instant;
  update lemma_life.workflow_runs set started_at=coalesce(started_at,instant),lease_id=gen_random_uuid(),
    lease_until=least(instant+interval '60 seconds',grant_expires,deadline)
    where run_id=r.run_id returning * into r;
  return jsonb_build_object('run_id',r.run_id,'plan_id',o.plan_id,'revision',o.revision,'binding_id',r.binding_id,
    'lease_id',r.lease_id,'lease_until',r.lease_until,'epoch',r.epoch,'version',r.version,
    'deadline',r.deadline,'checkpoint',r.checkpoint,'pending',pending);
end $$;
revoke all on function public.workflow_claim(uuid,text,uuid,uuid,text,integer) from public,anon,authenticated,service_role;
grant execute on function public.workflow_claim(uuid,text,uuid,uuid,text,integer) to service_role;

create function lemma_life.workflow_enqueue(r lemma_life.workflow_runs,plan jsonb,job jsonb)
returns uuid language plpgsql security definer set search_path='' as $$
declare
  a lemma_life.workflow_assignments;
  path integer[];
  number integer := (job->>'attempt')::integer;
  action text := job->>'operation';
  due timestamptz;
  expiry timestamptz;
  delivery uuid;
begin
  if jsonb_typeof(job->'loop_path') is distinct from 'array'
    or not (job ?& array['node_id','loop_path','ordinal','attempt','operation','input_ref','delay_ms','ttl_ms'])
    or job - array['node_id','loop_path','ordinal','attempt','operation','input_ref','delay_ms','ttl_ms'] <> '{}'
    or (action not in ('transform','wait') and (plan->'permitted_operations' ? action) is not true)
    or ((job->>'delay_ms')::integer >=0 and (job->>'ttl_ms')::integer>0) is not true then
    raise exception 'Invalid workflow work' using errcode='22023';
  end if;
  if not exists(
    select 1 from jsonb_path_query(plan,'$.root.**.nodes[*]') n
    where n->>'node_id'=job->>'node_id'
      and (case when n->>'kind'='transform' then 'transform' else n->>'effect' end)=action
      and (job->>'ordinal')::integer < case when n->>'kind'='parallel'
        then jsonb_array_length(n->'assignments') else 1 end
      and (number=0 or (n->>'retries')::integer>=number)
  ) then raise exception 'Undeclared node effect' using errcode='42501'; end if;
  path := array(select v::integer from jsonb_array_elements_text(job->'loop_path') v);
  if array_position(path,null) is not null then raise exception 'Invalid loop path' using errcode='22023'; end if;
  due := clock_timestamp()+(job->>'delay_ms')::integer * interval '1 millisecond';
  expiry := least(due+(job->>'ttl_ms')::integer * interval '1 millisecond',r.grant_expires,r.deadline);
  if number=0 then
    insert into lemma_life.workflow_assignments(task_id,run_id,node_id,loop_path,ordinal,operation,input_ref)
      values(r.task_id,r.run_id,job->>'node_id',path,(job->>'ordinal')::integer,action,job->>'input_ref')
      returning * into a;
  else
    select * into a from lemma_life.workflow_assignments where run_id=r.run_id and node_id=job->>'node_id'
      and loop_path=path and ordinal=(job->>'ordinal')::integer and operation='read' and input_ref=job->>'input_ref';
    if not found or action is distinct from 'read'
      or (select count(*) from lemma_life.workflow_wakes where run_id=r.run_id and attempt>0)
         >= (plan#>>'{budgets,read_retries}')::integer then
      raise exception 'Retry refused' using errcode='42501';
    end if;
    update lemma_life.workflow_wakes set state='replaced'
      where assignment_id=a.id and attempt=number-1 and state='claimed' and due_at<=clock_timestamp();
    if not found then raise exception 'Stale retry' using errcode='42501'; end if;
  end if;
  insert into lemma_life.workflow_wakes(task_id,run_id,assignment_id,attempt,due_at,expires_at)
    values(r.task_id,r.run_id,a.id,number,due,expiry) returning delivery_id into delivery;
  return delivery;
end $$;
revoke all on function lemma_life.workflow_enqueue(lemma_life.workflow_runs,jsonb,jsonb)
  from public,anon,authenticated,service_role;

create function public.workflow_advance(p_owner uuid,p_task text,p_client uuid,p_batch jsonb)
returns jsonb language plpgsql security definer set search_path='' as $$
declare
  r lemma_life.workflow_runs;
  prior lemma_life.workflow_events;
  evt uuid := (p_batch->>'event_id')::uuid;
  snap jsonb := p_batch->'checkpoint';
  outcome text := snap->>'state';
  plan jsonb;
  item jsonb;
  wake lemma_life.workflow_wakes;
  deliveries uuid[] := '{}';
  response jsonb;
begin
  r := lemma_life.workflow_locked(p_owner,p_task,p_client,(p_batch->>'run_id')::uuid,
    p_batch->>'binding_id',(p_batch->>'epoch')::integer);
  select * into prior from lemma_life.workflow_events where run_id=r.run_id and event_id=evt;
  if found then
    if prior.command is distinct from p_batch then raise exception 'Event conflict' using errcode='23505'; end if;
    return prior.receipt;
  end if;
  select p.body into strict plan from lemma_life.workflow_occurrences o join lemma_life.workflow_plans p
    using(task_id,plan_id,revision) where o.run_id=r.run_id and o.task_id=r.task_id;
  if r.lease_id is null or r.lease_id is distinct from (p_batch->>'lease_id')::uuid
    or r.lease_until<=clock_timestamp() or r.deadline<=clock_timestamp()
    or r.version is distinct from (p_batch->>'expected_version')::integer
    or p_batch->'revision' is distinct from plan->'revision' then
    raise exception 'Workflow lease refused' using errcode='42501';
  end if;
  if p_batch->'protocol_version' is distinct from '3'::jsonb or evt is null
    or p_batch - array['protocol_version','run_id','binding_id','revision','epoch','expected_version',
      'lease_id','event_id','checkpoint','requests','receipts'] <> '{}'
    or jsonb_typeof(p_batch->'requests') is distinct from 'array' or jsonb_array_length(p_batch->'requests')>4
    or jsonb_typeof(p_batch->'receipts') is distinct from 'array' or jsonb_array_length(p_batch->'receipts')>4
    or snap - array['state','node_id','loop_path','steps','value_ref'] <> '{}'
    or (snap->>'value_ref' ~ '^[A-Za-z0-9_-]{8,96}$') is not true
    or (snap->>'node_id' ~ '^[A-Za-z][A-Za-z0-9_.-]{0,63}$') is not true
    or jsonb_typeof(snap->'loop_path') is distinct from 'array' or jsonb_array_length(snap->'loop_path')>12
    or exists(select from jsonb_array_elements(snap->'loop_path') v where v::text !~ '^([0-9]|1[01])$')
    or ((snap->>'steps')::integer between (r.checkpoint->>'steps')::integer and (plan#>>'{budgets,steps}')::integer) is not true
    or outcome='stopped' or (outcome in ('done','failed','expired','paused','needs_reconciliation')
      and jsonb_array_length(p_batch->'requests')>0) then
    raise exception 'Invalid workflow transition' using errcode='22023';
  end if;
  if not exists(select 1 from jsonb_path_query(plan,'$.root.**.nodes[*]') n
      where n->>'node_id'=snap->>'node_id') then
    raise exception 'Unknown checkpoint node' using errcode='22023';
  end if;
  for item in select value from jsonb_array_elements(p_batch->'receipts') loop
    if item - array['delivery_id','result_ref'] <> '{}' then raise exception 'Invalid receipt' using errcode='22023'; end if;
    update lemma_life.workflow_wakes set state='received'
      where run_id=r.run_id and delivery_id=(item->>'delivery_id')::uuid and state='claimed'
        and due_at<=clock_timestamp() and expires_at>clock_timestamp() returning * into wake;
    if not found then raise exception 'Unknown or stale delivery' using errcode='42501'; end if;
    insert into lemma_life.workflow_effect_receipts(task_id,run_id,assignment_id,delivery_id,result_ref)
      values(r.task_id,r.run_id,wake.assignment_id,wake.delivery_id,item->>'result_ref');
  end loop;
  for item in select value from jsonb_array_elements(p_batch->'requests') loop
    deliveries := array_append(deliveries,lemma_life.workflow_enqueue(r,plan,item));
  end loop;
  if outcome='done' and exists(select from lemma_life.workflow_wakes where run_id=r.run_id and state in ('queued','claimed')) then
    raise exception 'Pending effect' using errcode='42501';
  end if;
  if outcome in ('failed','expired') then
    update lemma_life.workflow_wakes set state='cancelled' where run_id=r.run_id and state in ('queued','claimed');
  end if;
  -- This final comparison fences an expiry while processing the batch. Any
  -- exception rolls the entire event, receipt and outbox transaction back.
  update lemma_life.workflow_runs set version=version+1,state=outcome,checkpoint=snap,lease_id=null,lease_until=null
    where run_id=r.run_id and version=r.version and epoch=r.epoch and lease_id=r.lease_id
      and lease_until>clock_timestamp() returning version into r.version;
  if not found then raise exception 'Workflow lease expired' using errcode='42501'; end if;
  response := jsonb_build_object('run_id',r.run_id,'version',r.version,'epoch',r.epoch,
    'event_id',evt,'deliveries',deliveries);
  insert into lemma_life.workflow_events(task_id,run_id,version,event_id,epoch,command,receipt)
    values(r.task_id,r.run_id,r.version,evt,r.epoch,p_batch,response);
  return response;
end $$;
revoke all on function public.workflow_advance(uuid,text,uuid,jsonb) from public,anon,authenticated,service_role;
grant execute on function public.workflow_advance(uuid,text,uuid,jsonb) to service_role;

create function public.workflow_stop(p_task text,p_run uuid)
returns integer language plpgsql security definer set search_path='' as $$
declare
  actor uuid := lemma_life.first_party_owner();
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
revoke all on function public.workflow_stop(text,uuid) from public,anon,authenticated,service_role;
grant execute on function public.workflow_stop(text,uuid) to authenticated;
