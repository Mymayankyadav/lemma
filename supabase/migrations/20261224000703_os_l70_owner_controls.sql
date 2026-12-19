-- OS-L70 owner controls. Preserve the semantic checkpoint while an owner
-- pause fences an old writer. A native pause never has an owner resume state.
alter table lemma_life.workflow_runs add column owner_resume_state text
  check(owner_resume_state in ('running','waiting','pending','needs_owner'));
-- NULL means the wake predates claim tracking. Its state is the only evidence
-- we have. A legacy cancellation cannot rule out a handoff before Stop.
alter table lemma_life.workflow_wakes add column was_claimed boolean;

create function lemma_life.workflow_wake_claimed(marker boolean, prior_state text)
returns boolean language sql immutable set search_path='' as $$
  select coalesce(marker, prior_state in ('claimed','received','cancelled'))
$$;
revoke all on function lemma_life.workflow_wake_claimed(boolean,text) from public,anon,authenticated,service_role;

create function lemma_life.workflow_track_claim()
returns trigger language plpgsql set search_path='' as $$
begin
  new.was_claimed:=new.state in ('claimed','received') or
    (tg_op='UPDATE' and lemma_life.workflow_wake_claimed(old.was_claimed,old.state));
  return new;
end $$;
revoke all on function lemma_life.workflow_track_claim() from public,anon,authenticated,service_role;
create trigger workflow_track_claim before insert or update on lemma_life.workflow_wakes
  for each row execute function lemma_life.workflow_track_claim();

create function lemma_life.workflow_unresolved(p_run uuid)
returns boolean language sql stable security definer set search_path='' as $$
  select exists(select from lemma_life.workflow_assignments a
    join lemma_life.workflow_wakes w on (w.task_id,w.run_id,w.assignment_id)=(a.task_id,a.run_id,a.id)
    where a.run_id=p_run and a.operation in ('stage','write','notify')
      and lemma_life.workflow_wake_claimed(w.was_claimed,w.state)
      and not exists(select from lemma_life.workflow_effect_receipts r where r.assignment_id=a.id))
$$;
revoke all on function lemma_life.workflow_unresolved(uuid) from public,anon,authenticated,service_role;

create function lemma_life.workflow_run_live(t lemma_life.drive_tasks,r lemma_life.workflow_runs)
returns boolean language sql security definer set search_path='' as $$
  select t.id=r.task_id and t.state in ('active','planning') and t.generation=r.generation
    and least(t.retention_until,r.deadline,r.grant_expires)>clock_timestamp()
    and exists(select from lemma_life.drive_task_participants m join public.life_clients c
      on c.oauth_client_id::text=m.principal and c.user_id=t.user_id and c.status='active'
      where m.task_id=t.id and m.id=r.participant_id and m.epoch=r.participant_epoch
        and m.role='main' and m.state='active')
    and not exists(select from public.account_deletion_requests d where d.user_id=t.user_id)
$$;
revoke all on function lemma_life.workflow_run_live(lemma_life.drive_tasks,lemma_life.workflow_runs)
  from public,anon,authenticated,service_role;

create function public.workflow_set_paused(p_task text,p_run uuid,p_epoch integer,p_version integer,p_paused boolean)
returns boolean language plpgsql security definer set search_path='' as $$
declare
  t lemma_life.drive_tasks;
  r lemma_life.workflow_runs;
  action text;
begin
  t:=lemma_life.drive_task_lock(lemma_life.first_party_owner(),p_task);
  select * into r from lemma_life.workflow_runs where task_id=t.id and run_id=p_run for update;
  if not found or p_paused is null or r.epoch is distinct from p_epoch or r.version is distinct from p_version
    or not lemma_life.workflow_run_live(t,r) then return false; end if;
  if p_paused then
    if r.state not in ('running','waiting','pending','needs_owner') or r.owner_resume_state is not null then
      return false;
    end if;
    action:='owner_pause';
  else
    if r.state<>'paused' or r.owner_resume_state is null or lemma_life.workflow_unresolved(p_run)
      or r.owner_resume_state is distinct from (r.checkpoint->>'state')
      or not exists(select from public.settings s where s.user_id=t.user_id and s.flags->'workflows'='true'::jsonb)
      then return false; end if;
    action:='owner_resume';
  end if;
  update lemma_life.workflow_runs set version=version+1,lease_id=null,lease_until=null,
    owner_resume_state=case when p_paused then state end,
    state=case when p_paused then 'paused' else owner_resume_state end
    where run_id=p_run and version=p_version and epoch=p_epoch
      and least(deadline,grant_expires)>clock_timestamp() returning * into r;
  if not found then return false; end if;
  insert into lemma_life.workflow_events(task_id,run_id,version,event_id,epoch,command,receipt)
    values(t.id,r.run_id,r.version,gen_random_uuid(),r.epoch,
      jsonb_build_object('kind',action,'checkpoint',r.checkpoint,'generation',r.generation),
      jsonb_build_object('state',r.state,'version',r.version,'epoch',r.epoch));
  return true;
end $$;
revoke all on function public.workflow_set_paused(text,uuid,integer,integer,boolean) from public,anon,authenticated,service_role;
grant execute on function public.workflow_set_paused(text,uuid,integer,integer,boolean) to authenticated;

-- Only a sequence of owner controls can bridge a native worker's persisted
-- version. The recipient must also compare its full checkpoint and fresh lease.
create function public.workflow_control_receipt(p_task text,p_run uuid,p_from_version integer)
returns jsonb language plpgsql security definer set search_path='' as $$
declare
  t lemma_life.drive_tasks;
  r lemma_life.workflow_runs;
  controls jsonb;
begin
  select * into t from lemma_life.drive_tasks where user_id=lemma_life.first_party_owner() and ref=p_task for share;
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
revoke all on function public.workflow_control_receipt(text,uuid,integer) from public,anon,authenticated,service_role;
grant execute on function public.workflow_control_receipt(text,uuid,integer) to authenticated;

-- Pending approval links must still be offered to this same owner by Drive.
-- Only the durable Personal row qualifies. Never infer a request from a URL.
create function lemma_life.workflow_decision(t lemma_life.drive_tasks,r lemma_life.workflow_runs)
returns jsonb language sql security definer set search_path='' as $$
  select case when count(*)=1 then (jsonb_agg(jsonb_build_object('id',i.ref,'revision',i.revision,'digest',i.digest)))->0 end
    from lemma_life.workflow_assignments a join lemma_life.workflow_wakes w
      on (w.task_id,w.run_id,w.assignment_id)=(a.task_id,a.run_id,a.id)
    join lemma_life.drive_task_requests d on d.task_id=t.id and d.ref=a.input_ref
    join public.drive_inbox_rows() i on (i.task,i.ref,i.revision,i.digest)=(t.ref,d.ref,d.revision,d.digest)
    where a.run_id=r.run_id and a.task_id=t.id and a.operation='approval' and a.node_id=r.checkpoint->>'node_id'
      and to_jsonb(a.loop_path)=r.checkpoint->'loop_path' and w.state in ('queued','claimed')
      and w.due_at<=clock_timestamp() and w.expires_at>clock_timestamp()
      and d.binding->>'profile'='personal' and d.binding->'generation'=to_jsonb(t.generation)
      and d.state='waiting' and d.expires>clock_timestamp() and r.generation=t.generation
      and not exists(select from lemma_life.drive_requests_all other where other.task_id=t.id
        and other.ref=d.ref and other.revision>d.revision)
$$;
revoke all on function lemma_life.workflow_decision(lemma_life.drive_tasks,lemma_life.workflow_runs)
  from public,anon,authenticated,service_role;

create function public.workflow_run_views(p_task text,p_run uuid default null)
returns jsonb language plpgsql security definer set search_path='' as $$
declare
  t lemma_life.drive_tasks;
  r lemma_life.workflow_runs;
  o lemma_life.workflow_occurrences;
  active boolean;
  paused boolean;
  activity jsonb;
  effects jsonb;
  wake timestamptz;
  rows jsonb:='[]';
begin
  select * into t from lemma_life.drive_tasks where user_id=lemma_life.first_party_owner() and ref=p_task for share;
  if not found or exists(select from public.account_deletion_requests where user_id=t.user_id) then return rows; end if;
  for r in select * from lemma_life.workflow_runs x where x.task_id=t.id and (p_run is null or x.run_id=p_run)
    order by x.started_at desc nulls last,x.run_id loop
    select * into strict o from lemma_life.workflow_occurrences where task_id=t.id and run_id=r.run_id;
    active:=lemma_life.workflow_run_live(t,r);
    paused:=r.state='paused' and r.owner_resume_state is not null;
    select coalesce(jsonb_agg(jsonb_build_object('version',e.version,'at',e.created_at,
      'state',case when e.command->>'kind'='stop' then 'stopped'
        else coalesce(e.receipt->>'state',e.command#>>'{checkpoint,state}') end,
      'node_id',coalesce(e.command#>>'{checkpoint,node_id}',r.checkpoint->>'node_id')) order by e.version),'[]')
      into activity from lemma_life.workflow_events e where e.run_id=r.run_id;
    select coalesce(jsonb_agg(jsonb_build_object('node_id',a.node_id,'operation',a.operation,
      'state',case when lemma_life.workflow_wake_claimed(w.was_claimed,w.state)
        and a.operation in ('stage','write','notify') and c.result_ref is null
        then 'uncertain' else w.state end,'result_ref',case when w.state='received' then c.result_ref end)
      order by w.due_at,w.delivery_id),'[]'),
      min(w.due_at) filter(where w.state='queued' and w.expires_at>clock_timestamp())
      into effects,wake from lemma_life.workflow_wakes w join lemma_life.workflow_assignments a
        on (w.task_id,w.run_id,w.assignment_id)=(a.task_id,a.run_id,a.id)
      left join lemma_life.workflow_effect_receipts c
        on (c.task_id,c.run_id,c.assignment_id,c.delivery_id)=(w.task_id,w.run_id,w.assignment_id,w.delivery_id)
      where w.run_id=r.run_id;
    rows:=rows||jsonb_build_array(jsonb_build_object('run_id',r.run_id,'plan_id',o.plan_id,'revision',o.revision,
      'generation',r.generation,'epoch',r.epoch,'version',r.version,'state',r.state,
      'node_id',r.checkpoint->>'node_id','loop_path',r.checkpoint->'loop_path','deadline',r.deadline,
      'next_wake',case when active and r.state in ('running','waiting','pending','needs_owner')
        then case when r.started_at is null then o.due_at else wake end end,
      'stale',not active,'owner_paused',paused,'can_resume',paused and active and not lemma_life.workflow_unresolved(r.run_id)
        and exists(select from public.settings s where s.user_id=t.user_id and s.flags->'workflows'='true'::jsonb),
      'events',activity,'effects',effects,'decision',case when active and r.state in ('pending','needs_owner')
        then lemma_life.workflow_decision(t,r) end));
  end loop;
  return rows;
end $$;
revoke all on function public.workflow_run_views(text,uuid) from public,anon,authenticated,service_role;
grant execute on function public.workflow_run_views(text,uuid) to authenticated;
