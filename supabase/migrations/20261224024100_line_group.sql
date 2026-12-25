-- OS-L116. One signed Start authorizes one read of an ordered Personal
-- selection. Only a digest of fresh per-position nonces leaves the request.
-- There are no page identifiers, addresses, page text or cookies in this table.
create table lemma_life.workflow_group_reads (
  run_id uuid not null,
  delivery_id uuid primary key references lemma_life.workflow_wakes(delivery_id) on delete cascade,
  start_event uuid not null,
  auth_session uuid not null,
  proof bytea not null check (octet_length(proof)=32),
  page_count integer not null check (page_count between 1 and 5),
  last_seen timestamptz not null,
  finish_event uuid,
  completed integer check (completed between 0 and page_count),
  unique(run_id,start_event),
  unique(run_id,finish_event),
  check ((finish_event is null)=(completed is null)),
  foreign key (run_id) references lemma_life.workflow_runs(run_id) on delete cascade
);
create unique index workflow_group_one_open on lemma_life.workflow_group_reads(run_id) where finish_event is null;
alter table lemma_life.workflow_group_reads enable row level security;
revoke all on table lemma_life.workflow_group_reads from public,anon,authenticated,service_role;

create function lemma_life.workflow_uses_group(plan jsonb)
returns boolean language sql immutable set search_path='' as $$
  select jsonb_path_exists(plan,'$.resources[*] ? (@.kind == "tab_group")')
    or jsonb_path_exists(plan,'$.root.**.nodes[*] ? (@.kind == "group")')
$$;
revoke all on function lemma_life.workflow_uses_group(jsonb) from public,anon,authenticated,service_role;

-- A reminder can invite the Owner to start. It cannot create a scheduled
-- occurrence capable of reading. This also covers direct scheduler callers.
create function lemma_life.workflow_group_schedule()
returns trigger language plpgsql security definer set search_path='' as $$
begin
  if exists(select from lemma_life.workflow_plans p
    where (p.task_id,p.plan_id,p.revision)=(new.task_id,new.plan_id,new.revision)
      and lemma_life.workflow_uses_group(p.body)) then
    raise exception 'A group needs an attended start' using errcode='42501';
  end if;
  return new;
end $$;
revoke all on function lemma_life.workflow_group_schedule() from public,anon,authenticated,service_role;
create trigger workflow_group_schedule before insert on lemma_life.workflow_occurrences
  for each row when (new.scheduled) execute function lemma_life.workflow_group_schedule();

-- The program's grant is a group alias, never a site, file, form or write.
create function lemma_life.workflow_group_versions(plan jsonb)
returns jsonb language plpgsql immutable set search_path='' as $$
declare
  versions jsonb:='{}';
  resource jsonb;
  node jsonb;
begin
  for resource in select value from jsonb_array_elements(plan->'resources') where value->>'kind'='tab_group' loop
    if (resource->>'alias' ~ '^g_[A-Za-z0-9_.-]{1,62}$' and resource->'alias'=resource->'grant_ref'
        and resource->'ports'='[{"name":"pages","value_type":"table","unit":"none"}]'::jsonb
        and jsonb_typeof(resource->'version')='number' and resource->>'version' ~ '^[1-9][0-9]{0,8}$'
        and resource-array['alias','kind','version','grant_ref','ports']='{}'::jsonb
        and (select count(*) from jsonb_array_elements(plan->'resources') z where z->'alias'=resource->'alias')=1)
      is not true then raise exception 'Invalid group resource' using errcode='42501'; end if;
    versions:=versions||jsonb_build_object(resource->>'alias',resource->'version');
  end loop;
  if versions='{}' or (plan->'permitted_operations' ? 'read') is not true
    or ((plan#>>'{budgets,reads}')::integer>=5) is not true then
    raise exception 'Group read not granted' using errcode='42501';
  end if;
  for node in select n from jsonb_path_query(plan,'$.root.**.nodes[*]') n where n->>'kind'='group' loop
    if (node-array['node_id','kind','effect','alias','what','word','changed_only','until','if_missing','afterwards']='{}'::jsonb
      and node->>'effect'='read' and versions ? (node->>'alias') and node->>'what' in ('date','price','word','changes')
      and ((node->>'what'='word' and jsonb_typeof(node->'word')='string' and length(btrim(node->>'word')) between 1 and 64
        and node->>'word' !~ '[[:cntrl:]]') or (node->>'what'<>'word' and not node ? 'word'))
      and jsonb_typeof(node->'changed_only')='boolean' and node->>'until' in ('all','changed')
      and node->>'if_missing' in ('skip','stop') and node->>'afterwards' in ('close','keep')) is not true
      then raise exception 'Invalid group step' using errcode='42501'; end if;
  end loop;
  return versions;
end $$;
revoke all on function lemma_life.workflow_group_versions(jsonb) from public,anon,authenticated,service_role;

create function lemma_life.workflow_group_proof(evidence jsonb,versions jsonb)
returns bytea language plpgsql immutable set search_path='' as $$
declare pages jsonb:=evidence->'pages';
begin
  if (jsonb_typeof(evidence)='object' and jsonb_typeof(pages)='array'
      and evidence-array['phase','alias','source_version','visible','cookies','pages','completed']='{}'::jsonb
      and evidence->>'phase' in ('start','present','finish')
      and evidence->'visible'='true'::jsonb and evidence->'cookies'='false'::jsonb
      and versions->(evidence->>'alias')=evidence->'source_version') is not true then
    raise exception 'Missing group presence' using errcode='42501';
  end if;
  if jsonb_array_length(pages) not between 1 and 5
    or exists(select from jsonb_array_elements(pages) p where
      (jsonb_typeof(p)='object' and p-array['ref','private']='{}'::jsonb and p->'private'='false'::jsonb
        and p->>'ref' ~ '^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$') is not true)
    or (select count(distinct p->>'ref') from jsonb_array_elements(pages) p)<>jsonb_array_length(pages)
    or (case when evidence->>'phase'='finish' then jsonb_typeof(evidence->'completed')='number'
      and evidence->>'completed' ~ '^[0-5]$' and (evidence->>'completed')::integer<=jsonb_array_length(pages)
      else not evidence ? 'completed' end) is not true then
    raise exception 'Invalid group selection' using errcode='42501';
  end if;
  return sha256(convert_to((evidence-array['phase','completed'])::text,'UTF8'));
end $$;
revoke all on function lemma_life.workflow_group_proof(jsonb,jsonb) from public,anon,authenticated,service_role;

-- Expire on the first signed contact after ten minutes without presence.
-- The same task lock fences Stop, expiry, new work and receipts. Previously
-- admitted results remain. The browser alone holds the partially read rows.
create function lemma_life.workflow_expire_groups(task uuid,browser uuid,target uuid)
returns boolean language plpgsql security definer set search_path='' as $$
declare
  row_data lemma_life.workflow_runs;
  expired boolean:=false;
begin
  for row_data in select r.* from lemma_life.workflow_runs r
    join lemma_life.workflow_group_reads g using(run_id)
    join lemma_life.workflow_phone_inputs i using(task_id,run_id)
    join lemma_life.workflow_wakes w on w.run_id=g.run_id and w.delivery_id=g.delivery_id
    where r.task_id=task and i.browser_session=browser and g.finish_event is null
      and r.state in ('pending','paused') and (g.last_seen<=clock_timestamp()-interval '10 minutes'
        or least(w.expires_at,r.deadline,r.grant_expires)<=clock_timestamp()) for update of r
  loop
    update lemma_life.workflow_runs set lease_id=null,lease_until=null,state='expired',
      version=version+1,checkpoint=checkpoint||'{"state":"expired"}',owner_resume_state=null
      where run_id=row_data.run_id returning * into row_data;
    update lemma_life.workflow_wakes set state='cancelled'
      where run_id=row_data.run_id and state in ('queued','claimed');
    insert into lemma_life.workflow_events(task_id,run_id,version,event_id,epoch,command,receipt)
      values(task,row_data.run_id,row_data.version,gen_random_uuid(),row_data.epoch,
        jsonb_build_object('kind','group_timeout','checkpoint',row_data.checkpoint),'{"state":"expired"}');
    if row_data.run_id=target then expired:=true; end if;
  end loop;
  return expired;
end $$;
revoke all on function lemma_life.workflow_expire_groups(uuid,uuid,uuid) from public,anon,authenticated,service_role;

-- Keep the original worker transactions (including locks, idempotency,
-- write and lease fences). Only the verified device dispatcher may use
-- them on an attended plan. The public worker RPCs keep their old signatures.

create function lemma_life.workflow_bound_claim(p_owner uuid,p_task text,p_client uuid,p_run uuid,p_binding text,p_epoch integer,p_phone boolean)
returns jsonb language plpgsql security definer set search_path='' as $$
declare
  r lemma_life.workflow_runs;
  o lemma_life.workflow_occurrences;
  instant timestamptz;
  pending jsonb;
begin
  r := lemma_life.workflow_locked(p_owner,p_task,p_client,p_run,p_binding,p_epoch);
  if p_phone is not true and exists(select from lemma_life.workflow_occurrences occ
    join lemma_life.workflow_plans p using(task_id,plan_id,revision)
    where occ.run_id=r.run_id and lemma_life.workflow_uses_group(p.body)) then
    raise exception 'Signed phone required' using errcode='42501';
  end if;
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
revoke all on function lemma_life.workflow_bound_claim(uuid,text,uuid,uuid,text,integer,boolean) from public,anon,authenticated,service_role;

create or replace function public.workflow_claim(p_owner uuid,p_task text,p_client uuid,p_run uuid,p_binding text,p_epoch integer)
returns jsonb language sql security definer set search_path='' as $$
  select lemma_life.workflow_bound_claim(p_owner,p_task,p_client,p_run,p_binding,p_epoch,false)
$$;

create function lemma_life.workflow_bound_advance(p_owner uuid,p_task text,p_client uuid,p_batch jsonb,p_phone boolean)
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
  if p_phone is not true and exists(select from lemma_life.workflow_occurrences occ
    join lemma_life.workflow_plans p using(task_id,plan_id,revision)
    where occ.run_id=r.run_id and lemma_life.workflow_uses_group(p.body)) then
    raise exception 'Signed phone required' using errcode='42501';
  end if;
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
revoke all on function lemma_life.workflow_bound_advance(uuid,text,uuid,jsonb,boolean) from public,anon,authenticated,service_role;

create or replace function public.workflow_advance(p_owner uuid,p_task text,p_client uuid,p_batch jsonb)
returns jsonb language sql security definer set search_path='' as $$
  select lemma_life.workflow_bound_advance(p_owner,p_task,p_client,p_batch,false)
$$;

-- The original signed seat, policy, candidate, approval and write checks stay in force.
create or replace function public.workflow_phone_action(p_owner uuid,p_auth_session uuid,p_statement jsonb)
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
  aliases jsonb:='{}';
  bound_evidence bytea;
  phase text:=a#>>'{group,phase}';
  active_group lemma_life.workflow_group_reads;
  proof_event uuid;
  replay boolean:=false;
  step jsonb;
  read_job jsonb;
begin
  if p_statement->>'domain' is distinct from 'lemma.drive-device.v1' or op is null or op not in
    ('workflow_list','workflow_context','workflow_claim','workflow_advance','workflow_stop','workflow_control_receipt','workflow_effect','workflow_reconcile',
     'workflow_due','workflow_schedule_start')
    then raise exception 'Invalid channel' using errcode='42501'; end if;
  phone:=lemma_life.drive_require_device(p_owner,p_auth_session,p_statement,false);
  if a ? 'group' and op not in ('workflow_claim','workflow_advance') then
    raise exception 'Unexpected group evidence' using errcode='42501';
  end if;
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
  if op in ('workflow_list','workflow_context','workflow_claim','workflow_advance')
    and lemma_life.workflow_expire_groups(t.id,b.id,(cmd->>'run_id')::uuid) then return null; end if;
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
  if lemma_life.workflow_uses_group(plan) then
    if o.scheduled or not lemma_life.line_on(t.user_id) then
      raise exception 'Attended group unavailable' using errcode='42501';
    end if;
    aliases:=lemma_life.workflow_group_versions(plan);
    versions:=versions||aliases;
    capabilities:=capabilities||'["group"]'::jsonb;
  end if;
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
  if a ? 'group' then
    bound_evidence:=lemma_life.workflow_group_proof(a->'group',aliases);
    if op='workflow_advance' then proof_event:=(cmd->>'event_id')::uuid; end if;
  end if;
  select * into active_group from lemma_life.workflow_group_reads g
    where g.run_id=r.run_id and g.finish_event is null for update;

  -- A signed visible claim is required for dispatch and for a renewal.
  -- The first claim takes the wake. Later claims never dispatch it again.
  if op='workflow_claim' then
    if active_group.run_id is not null then
      if phase is distinct from 'present' or bound_evidence is distinct from active_group.proof
        or active_group.auth_session<>p_auth_session or r.state<>'pending'
        or not exists(select from lemma_life.workflow_wakes w where w.delivery_id=active_group.delivery_id
          and w.run_id=r.run_id and w.state in ('queued','claimed') and w.expires_at>clock_timestamp())
        then raise exception 'Group presence required' using errcode='42501'; end if;
      if r.lease_until>clock_timestamp()+interval '15 seconds' then return null; end if;
      update lemma_life.workflow_runs set lease_id=null,lease_until=null where run_id=r.run_id;
    elsif bound_evidence is not null or exists(select from lemma_life.workflow_wakes w
      join lemma_life.workflow_assignments z on z.run_id=w.run_id and z.id=w.assignment_id
      where w.run_id=r.run_id and z.operation='read' and w.state in ('queued','claimed') and aliases<>'{}') then
      raise exception 'No group was started' using errcode='42501';
    end if;
    result:=lemma_life.workflow_bound_claim(t.user_id,t.ref,principal,r.run_id,r.binding_id,r.epoch,true);
    if result is null then return null; end if;
    if active_group.run_id is not null then
      if exists(select from jsonb_array_elements(result->'pending') pending
        where pending->>'operation'<>'read' or pending->>'delivery_id'<>active_group.delivery_id::text) then
        raise exception 'Unexpected delivery' using errcode='42501';
      end if;
      -- On renewal attest the already issued assignment, without requeueing
      -- it. The same native reader checks all fields and never dispatches twice.
      if result->'pending'='[]' then
        select result||jsonb_build_object('pending',jsonb_build_array(jsonb_build_object(
          'delivery_id',w.delivery_id,'assignment_id',z.id,'attempt',w.attempt,
          'node_id',z.node_id,'loop_path',z.loop_path,'ordinal',z.ordinal,'operation',z.operation,
          'input_ref',z.input_ref,'expires_at',w.expires_at))) into strict result
          from lemma_life.workflow_wakes w join lemma_life.workflow_assignments z
            on z.run_id=w.run_id and z.id=w.assignment_id
          where w.delivery_id=active_group.delivery_id and w.run_id=r.run_id and w.state='claimed'
            and z.operation='read' and w.expires_at>clock_timestamp();
      end if;
      update lemma_life.workflow_group_reads set last_seen=clock_timestamp() where delivery_id=active_group.delivery_id;
    end if;
    update lemma_life.workflow_runs set lease_until=least(lease_until,usable) where run_id=r.run_id returning * into r;
    update lemma_life.workflow_phone_inputs set seat=bound_seat,lease_id=r.lease_id where run_id=r.run_id;
    return result||jsonb_build_object('lease_until',r.lease_until,'inputs',coalesce(i.inputs,'{}'));
  end if;
  if i.lease_id is null or i.lease_id is distinct from (cmd->>'lease_id')::uuid or i.seat is distinct from bound_seat
    then raise exception 'Unverified native handoff' using errcode='42501'; end if;
  if op in ('workflow_effect','workflow_reconcile') then
    if active_group.run_id is not null then raise exception 'Group read only' using errcode='42501'; end if;
    if r.lease_id is distinct from i.lease_id or r.lease_until<=clock_timestamp() then
      raise exception 'Lease expired' using errcode='42501'; end if;
    if op='workflow_effect' and d.completed then raise exception 'Reconcile only' using errcode='42501'; end if;
    return lemma_life.workflow_phone_effect(t,r,tab,phone,p_auth_session,principal,(cmd->>'delivery_id')::uuid,
      op='workflow_reconcile');
  end if;
  if aliases<>'{}' then
    replay:=exists(select from lemma_life.workflow_events e where e.run_id=r.run_id and e.command=cmd);
    if replay then
      if exists(select from lemma_life.workflow_group_reads g where g.run_id=r.run_id
          and (cmd->>'event_id')::uuid in (g.start_event,g.finish_event)) or a ? 'group' then
        if not exists(select from lemma_life.workflow_group_reads g where g.run_id=r.run_id
          and g.auth_session=p_auth_session and g.proof=bound_evidence and (
            (phase='start' and g.start_event=proof_event and g.finish_event is null)
            or (phase='finish' and g.finish_event=proof_event and g.completed=(a#>>'{group,completed}')::integer)))
          then raise exception 'Different group replay' using errcode='42501'; end if;
      end if;
    elsif phase='start' then
      read_job:=cmd#>'{requests,0}';
      -- The interpreter reached this exact group's waiting checkpoint. The
      -- owner must choose Start for this revision, iteration and selection.
      select n into step from jsonb_path_query(plan,'$.root.**.nodes[*]') n
        where n->>'node_id'=r.checkpoint->>'node_id' and n->>'kind'='group';
      if (r.state='waiting' and active_group.run_id is null and step->'alias'=a#>'{group,alias}'
        and r.checkpoint->>'state'='waiting' and cmd#>>'{checkpoint,state}'='pending'
        and cmd#>'{checkpoint,node_id}'=r.checkpoint->'node_id'
        and cmd#>'{checkpoint,loop_path}'=r.checkpoint->'loop_path'
        and cmd#>'{checkpoint,steps}'=r.checkpoint->'steps'
        and jsonb_array_length(cmd->'requests')=1 and cmd->'receipts'='[]'::jsonb
        and read_job->>'operation'='read' and read_job->'node_id'=step->'node_id' and read_job->'loop_path'=r.checkpoint->'loop_path'
        and read_job @> '{"ordinal":0,"attempt":0,"delay_ms":0}' and read_job->>'input_ref' ~ '^[0-9a-f]{64}$'
        and 5*(1+(select count(*) from lemma_life.workflow_group_reads g where g.run_id=r.run_id))
            <=(plan#>>'{budgets,reads}')::integer) is not true then
        raise exception 'Group start refused' using errcode='42501';
      end if;
    elsif phase='finish' then
      if (r.state='pending' and active_group.proof=bound_evidence and active_group.auth_session=p_auth_session
        and cmd->'requests'='[]'::jsonb and jsonb_array_length(cmd->'receipts')=1
        and cmd#>>'{receipts,0,delivery_id}'=active_group.delivery_id::text
        and cmd#>>'{receipts,0,result_ref}' ~ '^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$'
        and active_group.last_seen>clock_timestamp()-interval '10 minutes'
        and cmd#>>'{checkpoint,state}' in ('running','failed','expired','paused','done')) is not true then
        raise exception 'Group receipt refused' using errcode='42501';
      end if;
    elsif active_group.run_id is not null or bound_evidence is not null
      or (r.state='waiting' and exists(select from jsonb_path_query(plan,'$.root.**.nodes[*]') n
        where n->>'node_id'=r.checkpoint->>'node_id' and n->>'kind'='group')
        and cmd#>>'{checkpoint,state}' not in ('failed','expired','paused')) then
      raise exception 'Group start or receipt required' using errcode='42501';
    end if;
  end if;
  -- Only the first native submission needs effects checked. An exact replay
  -- returns its already committed receipt via the original event guard.
  if not exists(select from lemma_life.workflow_events e where e.run_id=r.run_id and e.command=cmd) then
    if (d.completed and jsonb_array_length(cmd->'requests')>0)
      or exists(select from jsonb_array_elements(cmd->'requests') job where
        (case job->>'operation'
          when 'read' then phase='start' and bound_evidence is not null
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
          when 'read' then phase='finish' and bound_evidence is not null and w.delivery_id=active_group.delivery_id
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
  result:=lemma_life.workflow_bound_advance(p_owner,t.ref,principal,cmd,true);
  if not replay and phase='start' then
    insert into lemma_life.workflow_group_reads(run_id,delivery_id,start_event,auth_session,proof,page_count,last_seen)
      values(r.run_id,(result#>>'{deliveries,0}')::uuid,proof_event,p_auth_session,bound_evidence,
        jsonb_array_length(a#>'{group,pages}'),clock_timestamp());
  elsif not replay and phase='finish' then
    update lemma_life.workflow_group_reads set finish_event=proof_event,completed=(a#>>'{group,completed}')::integer
      where delivery_id=active_group.delivery_id;
  end if;
  return result;
end $$;
