-- OS-L71. The task owns the binding. A separate, expiring synthetic request
-- tests an installation before it can see even a workflow input reference.
create table lemma_life.workflow_hosts (
  binding_id uuid primary key default gen_random_uuid(),
  task_id uuid not null references lemma_life.drive_tasks on delete cascade,
  generation integer not null,
  participant_id uuid not null,
  participant_epoch integer not null,
  provider text not null check(provider in ('claude_code','codex')),
  installation_ref text not null check(installation_ref ~ '^[A-Za-z0-9_-]{8,96}$'),
  workspace_ref text not null check(workspace_ref ~ '^[A-Za-z0-9_-]{8,96}$'),
  host_task_ref text not null check(host_task_ref ~ '^[A-Za-z0-9_-]{8,96}$'),
  -- No provider here exposes an authenticated event ingress.
  mode text not null check(mode in ('pull','manual')),
  expires_at timestamptz not null,
  verified_at timestamptz,
  revoked_at timestamptz,
  retry_at timestamptz,
  last_pickup timestamptz,
  last_success timestamptz
);
create index workflow_hosts_task on lemma_life.workflow_hosts(task_id);

create table lemma_life.workflow_host_requests (
  request_id uuid primary key default gen_random_uuid(),
  binding_id uuid not null references lemma_life.workflow_hosts on delete cascade,
  kind text not null check(kind in ('probe','start','phone_pending','consult')),
  run_id uuid references lemma_life.workflow_runs on delete cascade,
  delivery_id uuid unique references lemma_life.workflow_wakes on delete cascade,
  revision integer not null,
  epoch integer not null,
  input_ref text not null check(input_ref ~ '^[A-Za-z0-9_-]{8,96}$'),
  due_at timestamptz not null,
  expires_at timestamptz not null,
  lease_id uuid,
  run_fence uuid,
  lease_until timestamptz,
  result_ref text check(result_ref ~ '^[A-Za-z0-9_-]{8,96}$'),
  receipt_id uuid unique,
  check ((kind='probe')=(run_id is null) and (kind='consult')=(delivery_id is not null)),
  check ((result_ref is null)=(receipt_id is null))
);
create unique index workflow_host_start on lemma_life.workflow_host_requests(run_id) where delivery_id is null;
create index workflow_host_next on lemma_life.workflow_host_requests(binding_id,due_at);

create table lemma_life.workflow_host_audit (
  user_id uuid not null references auth.users on delete cascade,
  request_key uuid not null,
  oauth_client uuid not null,
  tool text not null check(tool in ('workflow.claim','workflow.report')),
  outcome text not null check(outcome in ('allowed','invalid_arguments','rate_limited','denied','expired','done')),
  created_at timestamptz not null default clock_timestamp(),
  primary key(user_id,request_key)
);
alter table lemma_life.workflow_hosts enable row level security;
alter table lemma_life.workflow_host_requests enable row level security;
alter table lemma_life.workflow_host_audit enable row level security;
revoke all on lemma_life.workflow_hosts,lemma_life.workflow_host_requests,lemma_life.workflow_host_audit
  from public,anon,authenticated,service_role;

-- This owner-only chooser also serves ordinary publishing, independently of
-- the host feature. A context with no Main can publish but cannot attach.
create function public.workflow_task_contexts()
returns jsonb language sql security definer set search_path='' as $$
  select coalesce(jsonb_agg(jsonb_build_object('task_ref',t.ref,'title',t.title,
    'participant_ref',m.ref,'retention_until',t.retention_until) order by t.title,t.ref),'[]')
  from lemma_life.drive_tasks t left join lemma_life.drive_task_participants m
    on m.task_id=t.id and m.role='main' and m.state='active'
  where t.user_id=lemma_life.first_party_owner() and t.state in ('active','planning')
    and t.retention_until>clock_timestamp()
    and not exists(select from public.account_deletion_requests d where d.user_id=t.user_id)
$$;
revoke all on function public.workflow_task_contexts() from public,anon,authenticated,service_role;
grant execute on function public.workflow_task_contexts() to authenticated;

create function lemma_life.workflow_host_enabled(p_owner uuid)
returns boolean language sql stable security definer set search_path='' as $$
  select lemma_life.drive_chat_enabled(p_owner) and exists(select from public.settings s
    where s.user_id=p_owner and s.flags @> '{"workflowHosts":true,"workflows":true}')
$$;
revoke all on function lemma_life.workflow_host_enabled(uuid) from public,anon,authenticated,service_role;

create function public.workflow_host_test(p_task text,p_provider text,p_installation text,p_workspace text,
  p_host_task text,p_mode text)
returns uuid language plpgsql security definer set search_path='' as $$
declare
  t lemma_life.drive_tasks;
  m lemma_life.drive_task_participants;
  b lemma_life.workflow_hosts;
begin
  t:=lemma_life.drive_task_lock(lemma_life.first_party_owner(),p_task);
  select * into m from lemma_life.drive_task_participants where task_id=t.id and role='main' and state='active';
  if not found or not lemma_life.workflow_host_enabled(t.user_id) or t.state not in ('planning','active')
    or p_mode not in ('pull','manual') or not exists(select from public.life_clients c
      where c.user_id=t.user_id and c.oauth_client_id::text=m.principal and c.status='active') then
    raise exception 'Workspace unavailable' using errcode='42501';
  end if;
  insert into lemma_life.workflow_hosts(task_id,generation,participant_id,participant_epoch,provider,
    installation_ref,workspace_ref,host_task_ref,mode,expires_at)
    values(t.id,t.generation,m.id,m.epoch,p_provider,p_installation,p_workspace,p_host_task,p_mode,
      least(t.retention_until,clock_timestamp()+interval '24 hours')) returning * into b;
  insert into lemma_life.workflow_host_requests(binding_id,kind,revision,epoch,input_ref,due_at,expires_at)
    values(b.binding_id,'probe',0,0,gen_random_uuid()::text,clock_timestamp(),
      least(b.expires_at,clock_timestamp()+interval '10 minutes'));
  return b.binding_id;
end $$;
revoke all on function public.workflow_host_test(text,text,text,text,text,text) from public,anon,authenticated,service_role;
grant execute on function public.workflow_host_test(text,text,text,text,text,text) to authenticated;

-- The owner matches the one-use response shown in the actual scheduled task.
-- A successful OAuth call by itself cannot turn a mode on.
create function public.workflow_host_confirm(p_binding uuid,p_receipt uuid)
returns boolean language plpgsql security definer set search_path='' as $$
declare
  t lemma_life.drive_tasks;
  owner_id uuid:=lemma_life.first_party_owner();
begin
  select d.* into t from lemma_life.drive_tasks d join lemma_life.workflow_hosts h on h.task_id=d.id
    where h.binding_id=p_binding and d.user_id=owner_id for update of d;
  if not found or not lemma_life.workflow_host_enabled(owner_id) or t.state not in ('planning','active')
    or t.retention_until<=clock_timestamp() then return false; end if;
  update lemma_life.workflow_hosts h set verified_at=clock_timestamp() from lemma_life.workflow_host_requests r
    where h.binding_id=p_binding and r.binding_id=p_binding and r.kind='probe' and r.receipt_id=p_receipt
      and h.generation=t.generation and h.verified_at is null and h.revoked_at is null and r.expires_at>clock_timestamp()
      and exists(select from lemma_life.drive_task_participants m join public.life_clients c
        on c.user_id=owner_id and c.oauth_client_id::text=m.principal and c.status='active'
        where m.id=h.participant_id and m.epoch=h.participant_epoch and m.state='active' and m.role='main');
  return found;
end $$;
revoke all on function public.workflow_host_confirm(uuid,uuid) from public,anon,authenticated,service_role;
grant execute on function public.workflow_host_confirm(uuid,uuid) to authenticated;

-- Revoke and visibility survive disabling Life. Serialize on the task just as
-- Stop and claims do. Outstanding requests remain visible until task deletion.
create function public.workflow_host_revoke(p_binding uuid)
returns boolean language plpgsql security definer set search_path='' as $$
begin
  perform 1 from lemma_life.drive_tasks t join lemma_life.workflow_hosts h on h.task_id=t.id
    where h.binding_id=p_binding and t.user_id=lemma_life.first_party_owner() for update of t;
  if not found then return false; end if;
  update lemma_life.workflow_hosts set revoked_at=coalesce(revoked_at,clock_timestamp()) where binding_id=p_binding;
  return found;
end $$;
revoke all on function public.workflow_host_revoke(uuid) from public,anon,authenticated,service_role;
grant execute on function public.workflow_host_revoke(uuid) to authenticated;

create function public.workflow_host_status()
returns jsonb language sql security definer set search_path='' as $$
  select coalesce(jsonb_agg(jsonb_build_object('binding_id',b.binding_id,'task_ref',t.ref,
    'provider',b.provider,'mode',b.mode,'workspace_ref',b.workspace_ref,'installation_ref',b.installation_ref,
    'host_task_ref',b.host_task_ref,'last_pickup',b.last_pickup,'last_success',b.last_success,
    'retry_at',b.retry_at,'expires_at',case when b.verified_at is null then probe.expires_at else b.expires_at end,
    'state',case when b.revoked_at is not null then 'revoked'
      when b.expires_at<=clock_timestamp() or (b.verified_at is null and probe.expires_at<=clock_timestamp()) then 'expired'
      when not lemma_life.workflow_host_enabled(t.user_id) or t.generation<>b.generation or t.state not in ('active','planning')
        or not exists(select from lemma_life.drive_task_participants m join public.life_clients c
          on c.user_id=t.user_id and c.oauth_client_id::text=m.principal and c.status='active'
          where m.id=b.participant_id and m.epoch=b.participant_epoch and m.state='active' and m.role='main') then 'unavailable'
      when b.verified_at is not null then 'verified' when probe.receipt_id is not null then 'confirm' else 'testing' end,
    'pending',summary.pending,'phone_pending',summary.phone_pending,'deadline',summary.deadline)
    order by b.expires_at desc,b.binding_id),'[]')
  from lemma_life.workflow_hosts b join lemma_life.drive_tasks t on t.id=b.task_id
  join lemma_life.workflow_host_requests probe on probe.binding_id=b.binding_id and probe.kind='probe'
  cross join lateral (select count(*) pending,count(*) filter(where r.kind='phone_pending') phone_pending,
    min(r.expires_at) deadline from lemma_life.workflow_host_requests r join lemma_life.workflow_runs w using(run_id)
    where r.binding_id=b.binding_id and r.receipt_id is null and r.epoch=w.epoch and r.expires_at>clock_timestamp()
      and w.state in ('running','waiting','pending') and (r.kind<>'phone_pending' or w.started_at is null)) summary
  where t.user_id=lemma_life.first_party_owner()
$$;
revoke all on function public.workflow_host_status() from public,anon,authenticated,service_role;
grant execute on function public.workflow_host_status() to authenticated;

-- Keep only reference handoffs. The phone/owner revalidates the run before
-- appending any transition through OS-L70. Never execute a plan from a reply.
create function public.workflow_host_results(p_task text,p_run uuid)
returns jsonb language plpgsql security definer set search_path='' as $$
declare t lemma_life.drive_tasks;
begin
  t:=lemma_life.drive_task_lock(lemma_life.first_party_owner(),p_task);
  return (select coalesce(jsonb_agg(jsonb_build_object('receipt_id',r.receipt_id,'delivery_id',r.delivery_id,
      'kind',r.kind,'revision',r.revision,'epoch',r.epoch,'result_ref',r.result_ref)),'[]')
    from lemma_life.workflow_host_requests r join lemma_life.workflow_runs w using(run_id)
    where w.task_id=t.id and w.run_id=p_run and r.epoch=w.epoch and r.receipt_id is not null);
end $$;
revoke all on function public.workflow_host_results(text,uuid) from public,anon,authenticated,service_role;
grant execute on function public.workflow_host_results(text,uuid) to authenticated;

create function public.workflow_host_admit(p_owner uuid,p_oauth_client uuid,p_auth_session uuid,p_expires_at bigint,
  p_request_key uuid,p_tool text,p_valid boolean)
returns text language plpgsql security definer set search_path='' as $$
declare
  actor public.life_clients;
  outcome text;
  used integer;
begin
  actor:=lemma_life.mcp_actor(p_owner,p_oauth_client,p_auth_session,p_expires_at);
  if actor.status is distinct from 'active' or not lemma_life.workflow_host_enabled(p_owner) then outcome:='denied';
  else
    insert into lemma_life.mcp_rate_windows as w(user_id,client_id,window_start,calls)
      values(p_owner,actor.id,date_trunc('minute',clock_timestamp(),'UTC'),1)
      on conflict(user_id,client_id) do update set window_start=greatest(w.window_start,excluded.window_start),
        calls=case when w.window_start<excluded.window_start then 1 else w.calls+1 end
      where w.window_start<excluded.window_start or w.calls<120 returning calls into used;
    outcome:=case when used is null then 'rate_limited' when p_valid is not true then 'invalid_arguments' else 'allowed' end;
  end if;
  insert into lemma_life.workflow_host_audit(user_id,request_key,oauth_client,tool,outcome)
    values(p_owner,p_request_key,p_oauth_client,p_tool,outcome);
  return outcome;
end $$;
revoke all on function public.workflow_host_admit(uuid,uuid,uuid,bigint,uuid,text,boolean) from public,anon,authenticated;
grant execute on function public.workflow_host_admit(uuid,uuid,uuid,bigint,uuid,text,boolean) to service_role;

-- Under the task lock, materialize only eligible starts and consult deliveries.
-- A start with any preceding step (including a phone read) stays on the device.
create function lemma_life.workflow_host_pickup(b lemma_life.workflow_hosts)
returns jsonb language plpgsql security definer set search_path='' as $$
declare
  instant timestamptz:=clock_timestamp();
  job lemma_life.workflow_host_requests;
begin
  if b.retry_at>instant then return jsonb_build_object('status','backoff','retry_at',b.retry_at); end if;
  if b.verified_at is not null then
    insert into lemma_life.workflow_host_requests(binding_id,kind,run_id,revision,epoch,input_ref,due_at,expires_at)
      select b.binding_id,case when p.body#>>'{root,nodes,1,kind}'='consult' and p.body->'permitted_operations' ? 'consult'
        then 'start' else 'phone_pending' end,w.run_id,o.revision,w.epoch,w.checkpoint->>'value_ref',
        o.due_at,least(w.deadline,w.grant_expires,b.expires_at)
      from lemma_life.workflow_runs w join lemma_life.workflow_occurrences o using(task_id,run_id)
        join lemma_life.workflow_schedules s using(task_id,plan_id,revision)
        join lemma_life.workflow_plans p using(task_id,plan_id,revision)
      where w.task_id=b.task_id and w.binding_id=b.binding_id::text and w.generation=b.generation
        and (w.participant_id,w.participant_epoch)=(b.participant_id,b.participant_epoch)
        and o.scheduled and o.due_at<=instant and w.started_at is null and w.state='running'
        and least(w.grant_expires,w.deadline)>instant on conflict do nothing;

    insert into lemma_life.workflow_host_requests(binding_id,kind,run_id,delivery_id,revision,epoch,input_ref,due_at,expires_at)
      select b.binding_id,'consult',w.run_id,d.delivery_id,o.revision,w.epoch,a.input_ref,d.due_at,
        least(d.expires_at,w.deadline,w.grant_expires,b.expires_at)
      from lemma_life.workflow_runs w join lemma_life.workflow_occurrences o using(task_id,run_id)
        join lemma_life.workflow_wakes d using(task_id,run_id)
        join lemma_life.workflow_assignments a on (a.task_id,a.run_id,a.id)=(d.task_id,d.run_id,d.assignment_id)
      where w.task_id=b.task_id and w.binding_id=b.binding_id::text and w.generation=b.generation
        and (w.participant_id,w.participant_epoch)=(b.participant_id,b.participant_epoch)
        and w.state in ('running','pending','waiting') and a.operation='consult'
        and d.state='queued' and d.due_at<=instant and least(d.expires_at,w.grant_expires,w.deadline)>instant
      on conflict do nothing;
  end if;

  select r.* into job from lemma_life.workflow_host_requests r
    left join lemma_life.workflow_runs w using(run_id)
    left join lemma_life.workflow_wakes d on d.delivery_id=r.delivery_id
    where r.binding_id=b.binding_id and r.receipt_id is null and r.expires_at>instant
      and (r.lease_until is null or r.lease_until<=instant)
      and ((b.verified_at is null and r.kind='probe') or
        (b.verified_at is not null and w.epoch=r.epoch and w.state in ('running','pending','waiting') and
          ((r.kind='start' and w.version=0 and (w.lease_until is null or w.lease_until<=instant)
            and ((w.started_at is not null and r.lease_id is not null)
            or (w.started_at is null and exists(select from lemma_life.workflow_occurrences o
              join lemma_life.workflow_schedules s using(task_id,plan_id,revision) where o.run_id=w.run_id))))
          or (r.kind='consult' and ((d.state='queued' and r.lease_id is null) or (d.state='claimed' and r.lease_id is not null))))))
    order by r.due_at,r.request_id limit 1 for update of r;
  if not found then
    return jsonb_build_object('status',case when b.verified_at is null then 'unverified'
      when exists(select from lemma_life.workflow_host_requests r join lemma_life.workflow_runs w using(run_id)
        where r.binding_id=b.binding_id and r.kind='phone_pending' and r.epoch=w.epoch and w.started_at is null
          and r.expires_at>instant) then 'phone_pending' else 'idle' end);
  end if;
  if job.kind='consult' then
    update lemma_life.workflow_wakes set state='claimed' where delivery_id=job.delivery_id;
  end if;
  update lemma_life.workflow_host_requests set lease_id=gen_random_uuid(),
    run_fence=case when kind='start' then gen_random_uuid() end,
    lease_until=least(instant+interval '60 seconds',expires_at) where request_id=job.request_id returning * into job;
  if job.kind='start' then
    -- Reserve the start against a simultaneous runner claim without handing
    -- its checkpoint lease to the workspace. Only the report key leaves here.
    update lemma_life.workflow_runs set started_at=coalesce(started_at,instant),
      lease_id=job.run_fence,lease_until=job.lease_until where run_id=job.run_id;
  end if;
  update lemma_life.workflow_hosts set last_pickup=instant,retry_at=null where binding_id=b.binding_id;
  return jsonb_build_object('status','claimed','kind',job.kind,'lease_id',job.lease_id,'request_id',job.request_id,
    'revision',job.revision,'epoch',job.epoch,'input_ref',job.input_ref,'lease_until',job.lease_until,
    'deadline',job.expires_at,'reply_schema',case when job.kind='probe' then 'echo_ref' else 'result_ref' end);
end $$;
revoke all on function lemma_life.workflow_host_pickup(lemma_life.workflow_hosts) from public,anon,authenticated,service_role;

create function lemma_life.workflow_host_report(b lemma_life.workflow_hosts,p_args jsonb)
returns jsonb language plpgsql security definer set search_path='' as $$
declare
  job lemma_life.workflow_host_requests;
  answer text:=p_args->>'result_ref';
  instant timestamptz:=clock_timestamp();
begin
  select * into job from lemma_life.workflow_host_requests r where r.binding_id=b.binding_id
    and r.request_id=(p_args->>'request_id')::uuid and r.lease_id=(p_args->>'lease_id')::uuid
    and to_jsonb(r.epoch)=p_args->'epoch' and to_jsonb(r.revision)=p_args->'revision' for update;
  if not found then return null; end if;
  if job.receipt_id is not null then
    if job.result_ref is distinct from answer then return null; end if;
    return jsonb_build_object('status','reported','receipt_id',job.receipt_id);
  end if;
  if job.lease_until<=instant or job.expires_at<=instant or (job.kind='probe')<>(b.verified_at is null) then return null; end if;
  if job.run_id is not null and not exists(select from lemma_life.workflow_runs w
    where w.run_id=job.run_id and w.epoch=job.epoch and w.binding_id=b.binding_id::text
    and w.state in ('running','waiting','pending') and least(w.grant_expires,w.deadline)>instant
    and ((job.kind='start' and w.version=0 and w.lease_id=job.run_fence) or (job.kind='consult' and exists(
      select from lemma_life.workflow_wakes d where d.delivery_id=job.delivery_id and d.state='claimed'
        and d.expires_at>instant)))) then return null; end if;
  if p_args->>'outcome'='quota' and answer is null then
    update lemma_life.workflow_runs set lease_id=null,lease_until=null
      where run_id=job.run_id and lease_id=job.run_fence;
    update lemma_life.workflow_hosts set retry_at=instant+interval '60 seconds' where binding_id=b.binding_id;
    update lemma_life.workflow_host_requests set lease_until=instant where request_id=job.request_id;
    return jsonb_build_object('status','backoff','retry_at',instant+interval '60 seconds');
  end if;
  if p_args->>'outcome' is distinct from 'ok' or (answer ~ '^[A-Za-z0-9_-]{8,96}$') is not true
    or (job.kind='probe' and job.input_ref is distinct from answer) then return null; end if;
  update lemma_life.workflow_host_requests set result_ref=answer,receipt_id=gen_random_uuid()
    where request_id=job.request_id and lease_until>clock_timestamp() returning * into job;
  if not found then return null; end if;
  update lemma_life.workflow_runs set lease_id=null,lease_until=null
    where run_id=job.run_id and lease_id=job.run_fence;
  update lemma_life.workflow_hosts set last_success=instant,retry_at=null where binding_id=b.binding_id;
  return jsonb_build_object('status','reported','receipt_id',job.receipt_id);
end $$;
revoke all on function lemma_life.workflow_host_report(lemma_life.workflow_hosts,jsonb) from public,anon,authenticated,service_role;

create function public.workflow_host_call(p_owner uuid,p_oauth_client uuid,p_auth_session uuid,p_expires_at bigint,
  p_request_key uuid,p_tool text,p_args jsonb)
returns jsonb language plpgsql security definer set search_path='' as $$
declare
  t lemma_life.drive_tasks;
  b lemma_life.workflow_hosts;
  result jsonb;
begin
  perform 1 from lemma_life.workflow_host_audit a where (a.user_id,a.oauth_client,a.request_key,a.tool,a.outcome)=
    (p_owner,p_oauth_client,p_request_key,p_tool,'allowed') for update;
  if not found then return null; end if;
  select d.* into t from lemma_life.drive_tasks d join lemma_life.workflow_hosts h on h.task_id=d.id
    where d.user_id=p_owner and h.binding_id=(p_args->>'binding_id')::uuid for update of d;
  if found and t.state in ('planning','active') and t.retention_until>clock_timestamp()
    and (lemma_life.mcp_actor(p_owner,p_oauth_client,p_auth_session,p_expires_at)).status='active'
    and lemma_life.workflow_host_enabled(p_owner) then
    select h.* into b from lemma_life.workflow_hosts h join lemma_life.drive_task_participants m
      on m.task_id=h.task_id and m.id=h.participant_id and m.epoch=h.participant_epoch
      where h.binding_id=(p_args->>'binding_id')::uuid and h.task_id=t.id and t.generation=h.generation
        and m.principal=p_oauth_client::text and m.role='main' and m.state='active'
        and h.provider=p_args->>'provider' and h.mode=p_args->>'mode' and h.installation_ref=p_args->>'installation_ref'
        and h.workspace_ref=p_args->>'workspace_ref' and h.host_task_ref=p_args->>'host_task_ref'
        and h.expires_at>clock_timestamp() and h.revoked_at is null for update of h;
    if found then
      if p_tool='workflow.claim' then result:=lemma_life.workflow_host_pickup(b);
      elsif p_tool='workflow.report' then result:=lemma_life.workflow_host_report(b,p_args); end if;
    end if;
  end if;
  update lemma_life.workflow_host_audit set outcome=case when result is null then 'denied' else 'done' end
    where user_id=p_owner and request_key=p_request_key;
  return result;
end $$;
revoke all on function public.workflow_host_call(uuid,uuid,uuid,bigint,uuid,text,jsonb) from public,anon,authenticated;
grant execute on function public.workflow_host_call(uuid,uuid,uuid,bigint,uuid,text,jsonb) to service_role;

create function public.workflow_host_denial(p_owner uuid,p_oauth_client uuid,p_request_key uuid,p_outcome text)
returns boolean language plpgsql security definer set search_path='' as $$
begin
  if p_outcome not in ('expired','denied') then return false; end if;
  update lemma_life.workflow_host_audit set outcome=p_outcome where user_id=p_owner and oauth_client=p_oauth_client
    and request_key=p_request_key and outcome in ('allowed',p_outcome);
  return found;
end $$;
revoke all on function public.workflow_host_denial(uuid,uuid,uuid,text) from public,anon,authenticated;
grant execute on function public.workflow_host_denial(uuid,uuid,uuid,text) to service_role;
