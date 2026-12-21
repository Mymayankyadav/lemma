-- A row is an attempt, never evidence until the tested lease produced a
-- report and the owner stopped that probe through action_bar_receipt.
create table lemma_life.bar_pickups (
  request_id uuid not null references lemma_life.bar_requests(id) on delete cascade,
  binding_id uuid not null references lemma_life.workflow_hosts(binding_id) on delete cascade,
  pickup text not null check(pickup in ('manual','scheduled','active')),
  started_at timestamptz not null default clock_timestamp(),
  attempts integer not null default 1 check(attempts between 1 and 3),
  lease_id uuid,
  heartbeat_until timestamptz,
  next_at timestamptz,
  receipt_id uuid unique,
  cancelled_epoch integer check(cancelled_epoch>0),
  verified_at timestamptz,
  expires_at timestamptz,
  primary key (request_id,pickup),
  check((verified_at is null)=(receipt_id is null) and
    (verified_at is null)=(cancelled_epoch is null) and (verified_at is null)=(expires_at is null))
);
alter table lemma_life.bar_pickups enable row level security;
revoke all on lemma_life.bar_pickups from public,anon,authenticated;
revoke insert,update,delete,truncate on lemma_life.bar_pickups from anon,authenticated;
create index bar_pickup_binding on lemma_life.bar_pickups(binding_id,pickup,verified_at desc);

-- The L89 proof is inserted only after the owner has stopped the exact
-- reported probe. A synthetic L71 echo has no bar request and cannot qualify.
create function lemma_life.bar_pickup_proof()
returns trigger language plpgsql security definer set search_path='' as $$
declare
  host lemma_life.workflow_hosts;
  job lemma_life.workflow_host_requests;
begin
  select * into strict host from lemma_life.workflow_hosts where binding_id=new.binding_id;
  select * into strict job from lemma_life.workflow_host_requests where request_id=new.request_id;
  if job.receipt_id is distinct from new.receipt_id or job.binding_id<>new.binding_id or
    job.kind<>'consult' or job.lease_id is null or new.cancelled_epoch<=job.epoch then return new; end if;
  -- Preserve the ordinary manual workflow on existing manual installations.
  if host.mode='manual' then
    insert into lemma_life.bar_pickups(request_id,binding_id,pickup,lease_id)
      values(new.request_id,new.binding_id,'manual',job.lease_id)
      on conflict(request_id,pickup) do update set lease_id=excluded.lease_id;
  end if;
  update lemma_life.bar_pickups set receipt_id=new.receipt_id,cancelled_epoch=new.cancelled_epoch,
    verified_at=new.verified_at,expires_at=least(host.expires_at,new.verified_at+interval '24 hours')
    where request_id=new.request_id and binding_id=new.binding_id and lease_id=job.lease_id
      and (pickup<>'active' or heartbeat_until>clock_timestamp());
  return new;
end $$;
revoke all on function lemma_life.bar_pickup_proof() from public,anon,authenticated,service_role;
create trigger bar_record_pickup after insert or update on lemma_life.bar_proofs
  for each row execute function lemma_life.bar_pickup_proof();

-- The edge supplies its authenticated caller and one-use workflow.claim
-- admission. A cadence request has no owner, payload, run or permission fields.
create function public.action_bar_pickup_claim(p_owner uuid,p_oauth_client uuid,p_auth_session uuid,p_expires_at bigint,
  p_request_key uuid,p_args jsonb)
returns jsonb language plpgsql security definer set search_path='' as $$
declare
  scope jsonb:=p_args->'pickup';
  requested uuid:=(scope->>'request_id')::uuid;
  cadence text:=scope->>'mode';
  next_run timestamptz:=(scope->>'next_at')::timestamptz;
  b lemma_life.workflow_hosts;
  x lemma_life.bar_requests;
  attempt lemma_life.bar_pickups;
  instant timestamptz;
  result jsonb;
begin
  perform 1 from lemma_life.workflow_host_audit a where (a.user_id,a.oauth_client,a.request_key,a.tool,a.outcome)=
    (p_owner,p_oauth_client,p_request_key,'workflow.claim','allowed') for update;
  if not found then return null; end if;
  if requested is null or scope->'protocol_version' is distinct from '3'::jsonb or
    cadence is null or cadence not in ('manual','active','scheduled') or
    (scope-array['protocol_version','mode','request_id','next_at'])<>'{}'::jsonb or
    (cadence='scheduled')<>(next_run is not null) or
    (lemma_life.mcp_actor(p_owner,p_oauth_client,p_auth_session,p_expires_at)).status is distinct from 'active'
    or not lemma_life.bar_enabled(p_owner) then return null; end if;
  -- Serialize with Stop, a suspension or revoke before touching the queue.
  select h.* into b from lemma_life.workflow_hosts h
    join lemma_life.drive_tasks t on t.id=h.task_id and t.generation=h.generation
    join lemma_life.drive_task_participants m on m.task_id=t.id and m.id=h.participant_id and m.epoch=h.participant_epoch
    where h.binding_id=(p_args->>'binding_id')::uuid and t.user_id=p_owner and t.state in ('planning','active')
    and t.retention_until>clock_timestamp() and m.principal=p_oauth_client::text and m.role='main' and m.state='active'
    and h.verified_at is not null and h.revoked_at is null and h.expires_at>clock_timestamp()
    and h.provider=p_args->>'provider' and h.mode=p_args->>'mode' and (h.mode='pull' or cadence='manual')
    and h.installation_ref=p_args->>'installation_ref' and h.workspace_ref=p_args->>'workspace_ref'
    and h.host_task_ref=p_args->>'host_task_ref' for update of t,h;
  if not found then return null; end if;
  instant:=clock_timestamp();
  if next_run is not null and (next_run<=instant or next_run>=b.expires_at) then return null; end if;
  select q.* into x from lemma_life.bar_requests q join lemma_life.workflow_runs r
    on r.run_id=q.run_id and r.epoch=q.epoch and r.state in ('running','waiting','pending')
    where q.id=requested and q.binding_id=b.binding_id and q.task_id=b.task_id and q.cancelled is null
    and least(r.grant_expires,r.deadline,q.deadline)>instant and q.reply is null and q.approved_text is not null;
  if not found then return null; end if;
  if x.purpose<>'probe' and not exists(select from lemma_life.bar_pickups p
    where p.binding_id=b.binding_id and p.pickup=cadence and p.verified_at<=instant and p.expires_at>instant
      and (cadence<>'active' or p.heartbeat_until>instant)) then return null; end if;
  insert into lemma_life.bar_pickups as p(request_id,binding_id,pickup,started_at)
    values(requested,b.binding_id,cadence,instant)
    on conflict(request_id,pickup) do update set attempts=p.attempts+1
      where p.attempts<3 and p.lease_id is null and p.started_at+interval '30 seconds'>instant
    returning * into attempt;
  if not found then
    update lemma_life.workflow_host_audit set outcome='done' where user_id=p_owner and request_key=p_request_key;
    return jsonb_build_object('status','idle');
  end if;
  -- The ordinary lease allocator may find an older, unrelated scheduled job.
  -- Roll its entire selection back inside this savepoint before disclosing a
  -- lease or payload. Never cover that job with this request's authorization.
  begin
    result:=public.workflow_host_call(p_owner,p_oauth_client,p_auth_session,p_expires_at,
      p_request_key,'workflow.claim',p_args-'pickup');
    if result->>'status'='claimed' and (result->>'kind' is distinct from 'consult'
        or result->>'request_id' is distinct from requested::text or result->>'input_ref' is distinct from requested::text)
      then raise exception 'Out of scope' using errcode='L9201'; end if;
  exception when sqlstate 'L9201' then
    update lemma_life.workflow_host_audit set outcome='done' where user_id=p_owner and request_key=p_request_key;
    return jsonb_build_object('status','idle');
  end;
  if result->>'status'='claimed' then
    update lemma_life.bar_pickups set lease_id=(result->>'lease_id')::uuid,next_at=next_run,
      heartbeat_until=case when cadence='active' then least(attempt.started_at+interval '30 seconds',
        (result->>'lease_until')::timestamptz,b.expires_at) end
      where request_id=requested and pickup=cadence;
    if x.purpose<>'probe' then
      update lemma_life.bar_pickups set next_at=next_run,
        heartbeat_until=case when cadence='active' then least(attempt.started_at+interval '30 seconds',
          (result->>'lease_until')::timestamptz,expires_at) end
        where binding_id=b.binding_id and pickup=cadence and expires_at>instant;
    end if;
  end if;
  return result;
end $$;
revoke all on function public.action_bar_pickup_claim(uuid,uuid,uuid,bigint,uuid,jsonb) from public,anon,authenticated;
grant execute on function public.action_bar_pickup_claim(uuid,uuid,uuid,bigint,uuid,jsonb) to service_role;

-- Only the owner sees proof dates. These joins revalidate the installed
-- participant, task, flags and grant even after a page was left open.
create function public.action_bar_pickup_status()
returns jsonb language sql stable security definer set search_path='' as $$
  select coalesce(jsonb_agg(jsonb_build_object(
    'owner',t.user_id,'provider',h.provider,'binding_id',h.binding_id,'installation_ref',h.installation_ref,
    'workspace_ref',h.workspace_ref,'host_task_ref',h.host_task_ref,'wire_mode',h.mode,'task_ref',t.ref,
    'generation',h.generation,'participant_epoch',h.participant_epoch,'pickup',p.pickup,
    'request_id',p.request_id,'receipt_id',p.receipt_id,'cancelled_epoch',p.cancelled_epoch,
    'verified_at',p.verified_at,'expires_at',least(p.expires_at,h.expires_at,t.retention_until),
    'last_pickup',h.last_pickup,'heartbeat_until',p.heartbeat_until,'next_at',p.next_at,
    'binding_expires',h.expires_at,'paused',coalesce(h.retry_at>clock_timestamp(),false))
    order by h.binding_id,p.pickup),'[]'::jsonb)
  from jsonb_array_elements(public.action_bar_hosts()) a
    join lemma_life.workflow_hosts h on h.binding_id=(a->>'binding')::uuid
    join lemma_life.drive_tasks t on t.id=h.task_id
    join lateral (select distinct on (v.pickup) v.* from lemma_life.bar_pickups v
      join lemma_life.workflow_host_requests j on j.request_id=v.request_id and j.receipt_id=v.receipt_id
      join lemma_life.bar_requests x on x.id=v.request_id and x.cancelled=v.cancelled_epoch
      where v.binding_id=h.binding_id and v.verified_at is not null and x.purpose='probe'
        and v.expires_at>clock_timestamp()
      order by v.pickup,v.verified_at desc) p on true
$$;
revoke all on function public.action_bar_pickup_status() from public,anon,authenticated,service_role;
grant execute on function public.action_bar_pickup_status() to authenticated;

-- Stop is an owner control even when flags have changed. It never submits,
-- resends or cancels the pending request.
create function public.action_bar_pickup_stop(p_binding uuid)
returns boolean language plpgsql security definer set search_path='' as $$
begin
  perform 1 from lemma_life.workflow_hosts h join lemma_life.drive_tasks t on t.id=h.task_id
    where t.user_id=lemma_life.first_party_owner() and h.binding_id=p_binding for update of t,h;
  if not found then return false; end if;
  update lemma_life.bar_pickups set heartbeat_until=clock_timestamp()
    where binding_id=p_binding and pickup='active' and heartbeat_until>clock_timestamp();
  return true;
end $$;
revoke all on function public.action_bar_pickup_stop(uuid) from public,anon,authenticated,service_role;
grant execute on function public.action_bar_pickup_stop(uuid) to authenticated;

create function public.action_bar_pickup_export()
returns jsonb language sql stable security definer set search_path='' as $$
  select coalesce(jsonb_agg(to_jsonb(p)-'lease_id' order by p.started_at),'[]'::jsonb)
    from lemma_life.bar_pickups p join lemma_life.workflow_hosts h on h.binding_id=p.binding_id
    join lemma_life.drive_tasks t on t.id=h.task_id where t.user_id=lemma_life.first_party_owner()
$$;
revoke all on function public.action_bar_pickup_export() from public,anon,authenticated,service_role;
grant execute on function public.action_bar_pickup_export() to authenticated;
