-- The portable plan contains no user text. Only an explicit Send creates
-- a short-lived task payload. The normal OS-L71 lease controls access.
create table lemma_life.bar_requests (
  id uuid primary key references lemma_life.workflow_host_requests(request_id) on delete cascade,
  task_id uuid not null references lemma_life.drive_tasks(id) on delete cascade,
  run_id uuid not null unique references lemma_life.workflow_runs(run_id) on delete cascade,
  binding_id uuid not null references lemma_life.workflow_hosts(binding_id) on delete cascade,
  purpose text not null check(purpose in ('plan','view','probe')),
  revision integer not null check(revision>0),
  epoch integer not null,
  candidate uuid not null unique,
  approved_text text check(length(approved_text) between 1 and 800),
  deadline timestamptz not null,
  reply jsonb,
  cancelled integer,
  reason text,
  late boolean not null default false
);
alter table lemma_life.bar_requests enable row level security;
revoke insert,update,delete,truncate on lemma_life.bar_requests from anon,authenticated;
create index bar_request_task on lemma_life.bar_requests(task_id,deadline);

create table lemma_life.bar_proofs (
  binding_id uuid primary key references lemma_life.workflow_hosts(binding_id) on delete cascade,
  request_id uuid not null references lemma_life.bar_requests(id) on delete cascade,
  receipt_id uuid not null,
  cancelled_epoch integer not null check(cancelled_epoch>0),
  verified_at timestamptz not null default clock_timestamp()
);
alter table lemma_life.bar_proofs enable row level security;
revoke insert,update,delete,truncate on lemma_life.bar_proofs from anon,authenticated;

create function lemma_life.bar_enabled(p_owner uuid)
returns boolean language sql stable security definer set search_path='' as $$
  select lemma_life.workflow_host_enabled(p_owner) and exists(select from public.settings s where s.user_id=p_owner
    and s.flags @> '{"actionBarAgents":true,"actionBar":true,"universalSearch":true}')
$$;
revoke all on function lemma_life.bar_enabled(uuid) from public,anon,authenticated,service_role;

create function lemma_life.bar_sweep()
returns void language sql security definer set search_path='' as $$
  update lemma_life.bar_requests set approved_text=null,reply=null
    where deadline<=clock_timestamp() and (approved_text is not null or reply is not null)
$$;
revoke all on function lemma_life.bar_sweep() from public,anon,authenticated,service_role;
do $sweep$
begin
  if to_regclass('cron.job') is not null then
    perform cron.schedule('lemma-bar-payloads','* * * * *','select lemma_life.bar_sweep()');
  end if;
end $sweep$;

create function public.action_bar_hosts()
returns jsonb language sql stable security definer set search_path='' as $$
  select coalesce(jsonb_agg(jsonb_build_object('binding',h.binding_id,'task',t.ref,'provider',h.provider,
    'installation',h.installation_ref,'workspace',h.workspace_ref,'expires',h.expires_at,
    'verified',p.verified_at,'lastPickup',h.last_pickup) order by h.provider,h.binding_id),'[]')
    from lemma_life.workflow_hosts h join lemma_life.drive_tasks t on t.id=h.task_id and t.generation=h.generation
    join lemma_life.drive_task_participants m on m.task_id=t.id and m.id=h.participant_id and m.epoch=h.participant_epoch
    join public.life_clients c on c.user_id=t.user_id and c.oauth_client_id::text=m.principal and c.status='active'
    left join lemma_life.bar_proofs p on p.binding_id=h.binding_id
    where t.user_id=lemma_life.first_party_owner() and lemma_life.bar_enabled(t.user_id)
      and t.state in ('planning','active') and t.retention_until>clock_timestamp() and m.state='active' and m.role='main'
      and h.verified_at is not null and h.revoked_at is null and h.expires_at>clock_timestamp()
$$;
revoke all on function public.action_bar_hosts() from public,anon,authenticated,service_role;
grant execute on function public.action_bar_hosts() to authenticated;

create function public.action_bar_send(p_binding uuid,p_id uuid,p_revision integer,p_purpose text,p_text text)
returns uuid language plpgsql security definer set search_path='' as $$
declare
  uid uuid:=lemma_life.first_party_owner();
  t lemma_life.drive_tasks;
  h lemma_life.workflow_hosts;
  r lemma_life.workflow_runs;
  existing lemma_life.bar_requests;
  member text;
  delivery uuid;
  run uuid;
  until_at timestamptz;
  candidate_id uuid:=gen_random_uuid();
  plan jsonb:='{
    "protocol_version":3,"plan_version":1,"plan_id":"BarConsultation","revision":1,"trigger":{"kind":"manual"},
    "input_schema":[{"name":"request_ref","value_type":"text","unit":"none"}],"output_schema":[],"on_missing":"pause","on_failure":"pause","permitted_operations":["consult"],
    "resources":[{"alias":"agent","kind":"agent","version":1,"grant_ref":"request_only","ports":[]}],
    "budgets":{"steps":3,"loop_passes":0,"agent_calls":1,"read_retries":0,"repairs_per_failure":0,
      "reads":0,"captures":0,"approvals":0,"writes":0,"notifications":0,"deadline_ms":600000},
    "root":{"nodes":[{"kind":"start","node_id":"start","effect":"none"},
      {"kind":"consult","node_id":"advise","effect":"consult","alias":"agent",
        "inputs":[{"name":"request_ref","value_type":"text","unit":"none","source":{"kind":"input","port":"request_ref"}}],
        "outputs":[{"name":"result_ref","value_type":"text","unit":"none"}],
        "timeout_ms":30000,"on_timeout":"pause"},{"kind":"end","node_id":"end","effect":"none","outputs":[]}]}}';
begin
  perform pg_advisory_xact_lock(hashtextextended('bar:'||uid,0));
  if p_purpose is null or p_purpose not in ('plan','view','probe') or p_revision is null or p_revision<1
    or p_id is null or p_text is null or length(btrim(p_text))=0 or length(p_text)>800
    or p_purpose='probe' and p_text<>'Test this connection only.'
    or p_purpose='view' and p_text not in ('Suggest a daily cap view.','Suggest a stock goal view.',
      'Suggest an account terms view.','Suggest a spending view.','Suggest a balance view.',
      'Suggest a goal view.','Suggest a view.')
    or not exists(select from jsonb_array_elements(public.action_bar_hosts()) item
      where (item->>'binding')::uuid=p_binding and (p_purpose='probe' or item->>'verified' is not null))
    then raise exception 'Workspace review unavailable' using errcode='42501'; end if;
  select d.* into strict t from lemma_life.drive_tasks d join lemma_life.workflow_hosts b on b.task_id=d.id
    where b.binding_id=p_binding and d.user_id=uid for update of d;
  select * into strict h from lemma_life.workflow_hosts where binding_id=p_binding and task_id=t.id
    and revoked_at is null and verified_at is not null and generation=t.generation for update;
  select ref into strict member from lemma_life.drive_task_participants where task_id=t.id and id=h.participant_id
    and epoch=h.participant_epoch and role='main' and state='active';
  select * into existing from lemma_life.bar_requests where id=p_id;
  if found then
    if existing.binding_id=p_binding and existing.revision=p_revision and existing.purpose=p_purpose
      and existing.approved_text=p_text and existing.deadline>clock_timestamp() then return p_id; end if;
    raise exception 'Request changed' using errcode='42501';
  end if;
  if exists(select from lemma_life.bar_requests x join lemma_life.drive_tasks d on d.id=x.task_id
    where d.user_id=uid and x.cancelled is null and x.deadline>clock_timestamp() and x.reply is null) then
    raise exception 'One request at a time' using errcode='55000';
  end if;
  until_at:=least(clock_timestamp()+interval '10 minutes',h.expires_at,t.retention_until);
  perform public.workflow_publish(t.ref,plan);
  run:=public.workflow_start(t.ref,'BarConsultation',1,p_id::text,clock_timestamp(),member,p_binding::text,
    until_at,p_id::text,false);
  select * into strict r from lemma_life.workflow_runs where task_id=t.id and run_id=run and binding_id=p_binding::text
    and checkpoint->>'value_ref'=p_id::text and state='running' and version=0 for update;
  delivery:=lemma_life.workflow_enqueue(r,plan,jsonb_build_object('node_id','advise','operation','consult',
    'attempt',0,'ordinal',0,'loop_path','[]'::jsonb,'input_ref',p_id::text,'delay_ms',0,'ttl_ms',600000));
  insert into lemma_life.workflow_host_requests(request_id,binding_id,kind,run_id,delivery_id,revision,epoch,input_ref,due_at,expires_at)
    values(p_id,p_binding,'consult',run,delivery,1,r.epoch,p_id::text,clock_timestamp(),until_at);
  insert into lemma_life.bar_requests(id,task_id,run_id,binding_id,purpose,revision,epoch,candidate,approved_text,deadline)
    values(p_id,t.id,run,p_binding,p_purpose,p_revision,r.epoch,candidate_id,p_text,until_at);
  return p_id;
end $$;
revoke all on function public.action_bar_send(uuid,uuid,integer,text,text) from public,anon,authenticated,service_role;
grant execute on function public.action_bar_send(uuid,uuid,integer,text,text) to authenticated;

create function public.action_bar_receipt(p_id uuid default null,p_cancel boolean default false)
returns jsonb language plpgsql security definer set search_path='' as $$
declare
  uid uuid:=lemma_life.first_party_owner();
  x lemma_life.bar_requests;
  h lemma_life.workflow_host_requests;
  task text;
  next_epoch integer;
  state text;
  active boolean;
begin
  if p_cancel and p_id is null then raise exception 'Choose a request' using errcode='22023'; end if;
  select b.* into x from lemma_life.bar_requests b join lemma_life.drive_tasks d on d.id=b.task_id where d.user_id=uid
    and (b.id=p_id or p_id is null and (b.deadline>clock_timestamp() or b.late))
    order by (b.cancelled is null and b.deadline>clock_timestamp()) desc,b.deadline desc limit 1 for update of d;
  if not found then return null; end if;
  select * into strict x from lemma_life.bar_requests where id=x.id for update;
  select * into strict h from lemma_life.workflow_host_requests where request_id=x.id;
  select ref into strict task from lemma_life.drive_tasks where id=x.task_id;
  active:=exists(select from jsonb_array_elements(public.action_bar_hosts()) item where item->>'binding'=x.binding_id::text)
    and exists(select from lemma_life.workflow_runs r where r.run_id=x.run_id and r.epoch=x.epoch
      and r.state in ('running','waiting','pending'));
  if p_cancel and x.cancelled is null then
    next_epoch:=public.workflow_stop(task,x.run_id);
    if active and x.purpose='probe' and x.deadline>clock_timestamp() and x.reply is not null
      and h.receipt_id is not null and next_epoch>x.epoch then
      insert into lemma_life.bar_proofs(binding_id,request_id,receipt_id,cancelled_epoch)
        values(x.binding_id,x.id,h.receipt_id,next_epoch)
        on conflict(binding_id) do update set request_id=excluded.request_id,receipt_id=excluded.receipt_id,
          cancelled_epoch=excluded.cancelled_epoch,verified_at=clock_timestamp();
    end if;
    update lemma_life.bar_requests set cancelled=next_epoch,approved_text=null,reply=null where id=x.id returning * into x;
  end if;
  state:=case when x.cancelled is not null then 'Cancelled'
    when not active or x.deadline<=clock_timestamp() then 'Expired'
    when x.reply is not null and h.receipt_id is not null then 'Reply ready'
    when h.lease_id is not null then 'Picked up' else 'Queued' end;
  if state='Expired' then
    update lemma_life.bar_requests set approved_text=null,reply=null where id=x.id;
  end if;
  return jsonb_build_object('id',x.id,'binding',x.binding_id,'provider',(select provider from lemma_life.workflow_hosts
      where binding_id=x.binding_id),'task',task,'revision',x.revision,'epoch',coalesce(x.cancelled,x.epoch),
    'expires',x.deadline,'status',state,'late',x.late,'purpose',x.purpose,'reason',x.reason,
    'candidate',x.candidate,'text',case when state not in ('Expired','Cancelled') then x.approved_text end,
    'reply',case when state='Reply ready' then x.reply end);
end $$;
revoke all on function public.action_bar_receipt(uuid,boolean) from public,anon,authenticated,service_role;
grant execute on function public.action_bar_receipt(uuid,boolean) to authenticated;

-- The edge can resolve only the consultation it just leased. Never expose
-- the rest of a task's queue, the owner ID or any unsubmitted bar text.
create function public.action_bar_payload(p_owner uuid,p_oauth_client uuid,p_auth_session uuid,p_expires_at bigint,
  p_request_key uuid,p_binding uuid,p_id uuid,p_lease uuid)
returns jsonb language sql security definer set search_path='' as $$
  select jsonb_build_object('request_id',x.id,'revision',x.revision,'epoch',x.epoch,'purpose',x.purpose,
    'candidate_ref',x.candidate,'text',x.approved_text,'expires',x.deadline)
  from lemma_life.bar_requests x join lemma_life.workflow_host_requests j on j.request_id=x.id
  join lemma_life.workflow_hosts b on b.binding_id=x.binding_id
  join lemma_life.workflow_runs w on w.run_id=x.run_id and w.epoch=x.epoch and w.state in ('running','pending','waiting')
  join lemma_life.drive_tasks t on t.id=x.task_id and t.generation=b.generation
  join lemma_life.drive_task_participants m on m.id=b.participant_id and m.task_id=t.id and m.epoch=b.participant_epoch
  where t.user_id=p_owner and t.state in ('planning','active') and t.retention_until>clock_timestamp()
    and x.id=p_id and x.binding_id=p_binding and x.approved_text is not null and x.cancelled is null
    and x.deadline>clock_timestamp() and j.lease_id=p_lease and j.lease_until>clock_timestamp() and j.receipt_id is null
    and m.principal=p_oauth_client::text and m.role='main' and m.state='active'
    and b.verified_at is not null and b.revoked_at is null and b.expires_at>clock_timestamp()
    and (lemma_life.mcp_actor(p_owner,p_oauth_client,p_auth_session,p_expires_at)).status='active'
    and lemma_life.bar_enabled(p_owner) and exists(select from lemma_life.workflow_host_audit a
      where a.user_id=p_owner and a.request_key=p_request_key and a.oauth_client=p_oauth_client
        and a.tool='workflow.claim' and a.outcome='done')
$$;
revoke all on function public.action_bar_payload(uuid,uuid,uuid,bigint,uuid,uuid,uuid,uuid) from public,anon,authenticated;
grant execute on function public.action_bar_payload(uuid,uuid,uuid,bigint,uuid,uuid,uuid,uuid) to service_role;

create function public.action_bar_report(p_owner uuid,p_oauth_client uuid,p_auth_session uuid,p_expires_at bigint,
  p_request_key uuid,p_args jsonb,p_reply jsonb,p_reason text)
returns jsonb language plpgsql security definer set search_path='' as $$
declare
  x lemma_life.bar_requests;
  j lemma_life.workflow_host_requests;
  proposal jsonb:=p_reply->'envelope';
  reason_code text;
  receipt jsonb;
begin
  perform 1 from lemma_life.workflow_host_audit a where (a.user_id,a.oauth_client,a.request_key,a.tool,a.outcome)=
    (p_owner,p_oauth_client,p_request_key,'workflow.report','allowed') for update;
  if not found or not lemma_life.bar_enabled(p_owner)
    or (lemma_life.mcp_actor(p_owner,p_oauth_client,p_auth_session,p_expires_at)).status is distinct from 'active'
    then return null; end if;
  select q.* into x from lemma_life.bar_requests q
    join lemma_life.workflow_hosts b on b.binding_id=q.binding_id
    join lemma_life.drive_tasks t on t.id=q.task_id and t.generation=b.generation
    join lemma_life.drive_task_participants m on m.id=b.participant_id and m.task_id=t.id and m.epoch=b.participant_epoch
    where t.user_id=p_owner and q.id=(p_args->>'request_id')::uuid and m.principal=p_oauth_client::text
      and m.role='main' and m.state='active' and b.binding_id=(p_args->>'binding_id')::uuid
      and b.provider=p_args->>'provider' and b.mode=p_args->>'mode' and b.workspace_ref=p_args->>'workspace_ref'
      and b.host_task_ref=p_args->>'host_task_ref' and b.installation_ref=p_args->>'installation_ref'
      and b.verified_at is not null and b.revoked_at is null and b.expires_at>clock_timestamp()
      for update of t,q;
  if not found then return null; end if;
  select * into strict j from lemma_life.workflow_host_requests where request_id=x.id for update;
  reason_code:=case
    when j.lease_id is distinct from (p_args->>'lease_id')::uuid or j.lease_id is null then 'wrong_lease'
    when x.cancelled is not null or x.deadline<=clock_timestamp() then 'late'
    when p_reason is not null or proposal is null or octet_length(p_reply::text)>65536 then 'malformed'
    when proposal->>'request_id' is distinct from x.id::text or proposal->>'candidate_ref' is distinct from x.candidate::text
      or proposal->>'result_ref' is distinct from p_args->>'result_ref' then 'wrong_reference'
    when proposal->'revision' is distinct from to_jsonb(x.revision) or proposal->'epoch' is distinct from to_jsonb(x.epoch)
      or p_args->'epoch' is distinct from to_jsonb(x.epoch) then 'stale'
    when proposal->'protocol_version' is distinct from '3'::jsonb or p_reply#>>'{result,kind}' is distinct from proposal->>'kind'
      or p_reply#>'{result,schemaVersion}' is distinct from '1'::jsonb
      or (proposal->>'kind' in ('Clarify','Unavailable') or x.purpose='plan' and proposal->>'kind'='Workflow'
        or x.purpose='view' and proposal->>'kind'='View') is not true
      or x.purpose='probe' and proposal->>'kind'<>'Unavailable' then 'wrong_schema'
    when x.reply is not null and x.reply is distinct from p_reply then 'changed_reply'
    end;
  if reason_code is not null then
    update lemma_life.bar_requests set reason=reason_code,late=late or reason_code='late' where id=x.id;
    update lemma_life.workflow_host_audit set outcome='denied' where user_id=p_owner and request_key=p_request_key;
    return null;
  end if;
  receipt:=public.workflow_host_call(p_owner,p_oauth_client,p_auth_session,p_expires_at,p_request_key,'workflow.report',p_args);
  if receipt->>'status'='reported' then
    update lemma_life.bar_requests set reply=p_reply,reason=null where id=x.id and reply is null;
  end if;
  return receipt;
end $$;
revoke all on function public.action_bar_report(uuid,uuid,uuid,bigint,uuid,jsonb,jsonb,text) from public,anon,authenticated;
grant execute on function public.action_bar_report(uuid,uuid,uuid,bigint,uuid,jsonb,jsonb,text) to service_role;

create function public.action_bar_export()
returns jsonb language sql security definer set search_path='' as $$
  select coalesce(jsonb_agg(jsonb_build_object('id',x.id,'task',t.ref,'binding',x.binding_id,
    'revision',x.revision,'epoch',coalesce(x.cancelled,x.epoch),'expires',x.deadline,'reason',x.reason,
    'receipt',j.receipt_id,'result',j.result_ref) order by x.deadline,x.id),'[]')
  from lemma_life.bar_requests x join lemma_life.drive_tasks t on x.task_id=t.id
  join lemma_life.workflow_host_requests j on j.request_id=x.id where t.user_id=lemma_life.first_party_owner()
$$;
revoke all on function public.action_bar_export() from public,anon,authenticated,service_role;
grant execute on function public.action_bar_export() to authenticated;
