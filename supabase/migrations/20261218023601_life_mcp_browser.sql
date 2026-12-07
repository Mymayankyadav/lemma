set search_path = lemma_life, pg_catalog;
create table browser_attachment_versions (
  user_id uuid not null,
  session_id uuid not null,
  version bigint not null,
  primary key (user_id,session_id),
  foreign key (user_id,session_id) references public.life_browser_sessions(user_id,id) on delete cascade
);
create table browser_trusted_clients (
  user_id uuid not null,
  device_key_id uuid not null,
  client_id uuid not null,
  scope text not null check (scope in ('life.browser','life.watch')),
  primary key (user_id,device_key_id,client_id,scope),
  foreign key (user_id,device_key_id) references public.life_device_keys(user_id,id) on delete cascade,
  foreign key (user_id,client_id) references public.life_clients(user_id,id) on delete cascade
);
create table browser_attach_codes (
  user_id uuid not null,
  digest bytea not null,
  session_id uuid not null,
  attach_ref text not null,
  attachment_version bigint not null,
  expires_at timestamptz not null,
  consumed_at timestamptz,
  client_id uuid,
  grant_id uuid,
  allow_history boolean not null default false,
  primary key (user_id,digest),
  foreign key (user_id,session_id) references public.life_browser_sessions(user_id,id) on delete cascade,
  foreign key (user_id,client_id) references public.life_clients(user_id,id) on delete cascade,
  foreign key (user_id,grant_id) references public.life_grants(user_id,id) on delete cascade,
  check ((client_id is null) = (grant_id is null) and (client_id is null or consumed_at is not null))
);
create table browser_bindings (
  user_id uuid not null,
  session_id uuid not null,
  client_id uuid not null,
  scope text not null,
  grant_id uuid not null,
  attachment_version bigint not null,
  snapshot_ref text,
  snapshot_targets jsonb not null default '{}'::jsonb,
  command_generation bigint not null default 0 check (command_generation >= 0),
  snapshot_generation bigint not null default 0 check (snapshot_generation >= 0),
  next_target_ref integer not null default 1 check (next_target_ref between 1 and 100000),
  last_event_seq bigint not null default 0 check (last_event_seq >= 0),
  allow_history boolean not null default false,
  primary key (user_id,session_id),
  foreign key (user_id,session_id) references public.life_browser_sessions(user_id,id) on delete cascade,
  foreign key (user_id,client_id) references public.life_clients(user_id,id) on delete cascade
);
create table browser_calls (
  user_id uuid not null,
  request_key uuid not null,
  command_id uuid not null,
  session_id uuid not null,
  client_id uuid not null,
  calling_session uuid not null,
  scope text not null,
  grant_id uuid not null,
  attachment_version bigint not null,
  command_generation bigint not null default 0 check (command_generation >= 0),
  tool text not null,
  operation text not null,
  step_kinds text[] not null default '{}' check (cardinality(step_kinds) <= 5
    and step_kinds <@ array['navigate','click','fill_text','select','scroll']),
  allow_history boolean not null default false,
  history_limit integer check (history_limit between 1 and 20),
  released_at timestamptz,
  primary key (user_id,request_key),
  foreign key (user_id,session_id) references public.life_browser_sessions(user_id,id) on delete cascade,
  foreign key (user_id,client_id) references public.life_clients(user_id,id) on delete cascade
);
create table mcp_access_details (
  user_id uuid not null,
  request_id uuid not null,
  kind text not null check (kind in ('drive','watch','lookup')),
  details jsonb not null,
  attach_session_id uuid check (attach_session_id is null or kind in ('drive','watch')),
  attach_version bigint check ((attach_version is null) = (attach_session_id is null)),
  lookup_registration_id uuid check (lookup_registration_id is null or kind = 'lookup'),
  lookup_notice_attempts smallint not null default 0 check (lookup_notice_attempts between 0 and 3),
  lookup_notice_attempted_at timestamptz,
  lookup_notice_delivered_at timestamptz,
  primary key (user_id,request_id),
  foreign key (user_id,request_id) references public.life_access_requests(user_id,id) on delete cascade
);
revoke all on table browser_attachment_versions,browser_trusted_clients,browser_attach_codes,browser_bindings,browser_calls,mcp_access_details
  from public,anon,authenticated,service_role;
reset search_path;

-- The caller holds the owner policy lock. Advancing the attachment revokes
-- every outstanding command and attach code from the previous attachment.
create function lemma_life.advance_browser_attachment(p_owner uuid,p_session uuid)
returns bigint language plpgsql security definer set search_path = '' as $$
declare
  new_version bigint;
  changed_at timestamptz := pg_catalog.clock_timestamp();
begin
  insert into lemma_life.browser_attachment_versions as v(user_id,session_id,version)
    values (p_owner,p_session,1) on conflict (user_id,session_id) do update set version = v.version + 1
    returning version into new_version;
  update lemma_life.browser_attach_codes set consumed_at = changed_at
    where (user_id,session_id) = (p_owner,p_session) and consumed_at is null;
  update public.life_device_commands c set cancelled_at = changed_at
    where c.user_id = p_owner and c.status in ('queued','claimed') and c.expires_at > changed_at and exists (
      select 1 from lemma_life.browser_calls b where (b.user_id,b.command_id,b.session_id) = (p_owner,c.id,p_session)
        and b.attachment_version <> new_version and b.released_at is null);
  return new_version;
end
$$;
revoke all on function lemma_life.advance_browser_attachment(uuid,uuid) from public,anon,authenticated,service_role;

create function public.life_register_browser_attach(p_owner uuid,p_device uuid,p_session uuid,p_code text,p_ref text,p_history boolean)
returns boolean language plpgsql security definer set search_path = '' as $$
declare
  session public.life_browser_sessions;
  t timestamptz;
  epoch bigint;
  enrolled_key uuid;
  attachment_version bigint;
  code_digest bytea;
begin
  if p_code !~ '^[A-Z0-9]{3}-[A-Z0-9]{3}$' or p_ref !~ '^[A-Za-z0-9][A-Za-z0-9_-]{0,63}$' then
    raise exception 'Invalid attach reference' using errcode = '22023';
  end if;
  select generation into epoch from public.life_policy where user_id = p_owner and enabled for update;
  if not found then return false; end if;
  enrolled_key := lemma_life.require_active_device(p_owner,p_device,epoch);
  t := pg_catalog.clock_timestamp();
  select * into session from public.life_browser_sessions s
    where (s.user_id,s.id,s.device_id,s.generation,s.device_key_id) = (p_owner,p_session,p_device,epoch,enrolled_key)
      and s.mode in ('drive','watch') and s.ended_at is null and s.expires_at > t for share;
  if not found then return false; end if;
  code_digest := pg_catalog.sha256(pg_catalog.convert_to(p_code,'UTF8'));
  if exists (select 1 from lemma_life.browser_attach_codes c where (c.user_id,c.digest) = (p_owner,code_digest)) then
    return false;
  end if;
  attachment_version := lemma_life.advance_browser_attachment(p_owner,p_session);
  insert into lemma_life.browser_attach_codes(user_id,digest,session_id,attach_ref,attachment_version,expires_at,allow_history)
    values (p_owner,code_digest,p_session,p_ref,attachment_version,
      least(t+interval '5 minutes',session.expires_at),session.allow_history and p_history)
    on conflict do nothing;
  return found;
end
$$;
revoke all on function public.life_register_browser_attach(uuid,uuid,uuid,text,text,boolean) from public,anon,authenticated,service_role;
grant execute on function public.life_register_browser_attach(uuid,uuid,uuid,text,text,boolean) to service_role;

create function lemma_life.attach_request_device(p_owner uuid,p_session uuid,p_version bigint,p_device uuid,p_now timestamptz)
returns boolean language sql stable set search_path = '' as $$
  select exists (
    select 1 from public.life_browser_sessions s join lemma_life.browser_attachment_versions v
      on (v.user_id,v.session_id) = (s.user_id,s.id)
    join lemma_life.browser_attach_codes c on (c.user_id,c.session_id,c.attachment_version) = (v.user_id,v.session_id,v.version)
    join public.life_device_keys k on (k.user_id,k.app_device_id,k.id) = (s.user_id,s.device_id,s.device_key_id)
    where (s.user_id,s.id,s.device_id,v.version) = (p_owner,p_session,p_device,p_version)
      and k.revoked_at is null and s.ended_at is null and s.expires_at > p_now and c.consumed_at is null and c.expires_at > p_now
  )
$$;
revoke all on function lemma_life.attach_request_device(uuid,uuid,bigint,uuid,timestamptz)
  from public,anon,authenticated,service_role;

create function lemma_life.request_access(p_owner uuid,p_oauth_client uuid,p_auth_session uuid,p_expires_at bigint,
  p_request_key uuid,p_args jsonb,p_attach_session uuid default null,p_attach_version bigint default null,
  p_lookup_registration uuid default null)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare
  actor public.life_clients;
  policy public.life_policy;
  requested_kind text := p_args->>'kind';
  scope_name text := case p_args->>'kind' when 'drive' then 'life.browser' when 'watch' then 'life.watch' else 'life.lookup' end;
  duration integer := coalesce((p_args->>'minutes')::integer,case when requested_kind = 'lookup' then 30 else 15 end);
  request_id uuid;
  grant_id uuid;
  now_at timestamptz;
  outcome text;
begin
  select * into policy from public.life_policy where user_id = p_owner for update;
  select * into actor from lemma_life.mcp_actor(p_owner,p_oauth_client,p_auth_session,p_expires_at);
  if actor.id is null then return '{"code":"denied"}'::jsonb; end if;
  now_at := pg_catalog.clock_timestamp();
  if not coalesce(policy.enabled,false) or actor.status <> 'active' then outcome := 'denied';
  elsif requested_kind is null or requested_kind not in ('watch','drive','lookup')
    or (case when requested_kind = 'lookup' then duration not in (15,30,60) else duration <> 15 end) then outcome := 'refused';
  else
    grant_id := lemma_life.mcp_grant(actor,scope_name,p_auth_session);
    if grant_id is null then outcome := 'denied';
    elsif requested_kind = 'lookup' then
      if jsonb_typeof(p_args->'sources') is distinct from 'array' then outcome := 'refused';
      -- Approval binds the grant to one phone. Keep an eligible key active
      -- through the request write by taking a share lock on it.
      elsif jsonb_array_length(p_args->'sources') = 0 or not exists (
        select 1 from public.life_device_keys d
        where d.user_id = p_owner and d.purpose = 'device' and d.revoked_at is null
          and lemma_life.lookup_request_device(p_owner,p_args->'sources',p_lookup_registration,d.app_device_id)
          for share of d
      ) then outcome := 'refused'; end if;
    end if;
  end if;
  if outcome is null then
    select r.id into request_id from public.life_access_requests r join lemma_life.mcp_access_details d
      on (d.user_id,d.request_id) = (r.user_id,r.id)
    where (r.user_id,r.client_id,r.generation,d.kind) = (p_owner,actor.id,policy.generation,requested_kind)
      and r.decision = 'pending' and r.deadline_at > now_at and d.details = p_args
      and d.attach_session_id is not distinct from p_attach_session and d.attach_version is not distinct from p_attach_version
      and d.lookup_registration_id is not distinct from p_lookup_registration
    order by r.created_at desc limit 1;
    if request_id is null and (select count(*) from lemma_life.mcp_access_details d
      join public.life_access_requests r on (r.user_id,r.id) = (d.user_id,d.request_id)
      where (r.user_id,r.client_id) = (p_owner,actor.id) and r.created_at >= now_at-interval '10 minutes') >= 3 then
      outcome := 'budget_exceeded';
    elsif request_id is null then
      insert into public.life_access_requests(user_id,client_id,scope,requested_seconds,generation,created_at,deadline_at)
        values (p_owner,actor.id,scope_name,duration*60,policy.generation,now_at,now_at+interval '10 minutes') returning id into request_id;
      insert into lemma_life.mcp_access_details(user_id,request_id,kind,details,attach_session_id,attach_version,lookup_registration_id)
        values (p_owner,request_id,requested_kind,p_args,p_attach_session,p_attach_version,p_lookup_registration);
    end if;
  end if;
  perform lemma_life.mcp_receipt(actor,p_request_key,scope_name,grant_id,'access',requested_kind,coalesce(outcome,'waiting_for_owner'));
  if outcome is not null then return jsonb_build_object('code',outcome); end if;
  return jsonb_build_object('value',jsonb_build_object('requestId',request_id,'status','pending'));
end
$$;
revoke all on function lemma_life.request_access(uuid,uuid,uuid,bigint,uuid,jsonb,uuid,bigint,uuid)
  from public,anon,authenticated,service_role;

create function public.life_mcp_request_access(p_owner uuid,p_oauth_client uuid,p_auth_session uuid,p_expires_at bigint,
  p_request_key uuid,p_args jsonb)
returns jsonb language sql security definer set search_path = '' as $$
  select lemma_life.request_access(p_owner,p_oauth_client,p_auth_session,p_expires_at,p_request_key,p_args)
$$;
revoke all on function public.life_mcp_request_access(uuid,uuid,uuid,bigint,uuid,jsonb) from public,anon,authenticated,service_role;
grant execute on function public.life_mcp_request_access(uuid,uuid,uuid,bigint,uuid,jsonb) to service_role;

create function public.life_browser_begin(p_owner uuid,p_oauth_client uuid,p_auth_session uuid,p_expires_at bigint,
  p_request_key uuid,p_tool text,p_op text,p_session uuid,p_args jsonb,p_wait_ms integer)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare
  actor public.life_clients;
  policy public.life_policy;
  session public.life_browser_sessions;
  code lemma_life.browser_attach_codes;
  binding lemma_life.browser_bindings;
  command public.life_device_commands;
  chosen_session uuid := p_session;
  outcome text;
  checked_grant uuid;
  scope_name text := 'life.browser';
  call_attachment_version bigint;
  args jsonb := p_args;
  launched_at timestamptz;
  grant_expires timestamptz;
  command_expires timestamptz;
  steps integer;
  phone_steps jsonb;
  approval jsonb;
  attach_decision text;
  approved_attach_grant uuid;
  started_seq bigint;
  call_generation bigint := 0;
begin
  if p_op not in ('attach','next','snapshot','tabs','history','act') or p_wait_ms not between 1000 and 25000
    or p_tool is distinct from (case when p_op = 'act' then 'browser_act' else 'browser_read' end) then
    raise exception 'Invalid browser call' using errcode = '22023';
  end if;
  select * into policy from public.life_policy where user_id = p_owner for update;
  select * into actor from lemma_life.mcp_actor(p_owner,p_oauth_client,p_auth_session,p_expires_at);
  if actor.id is null then return '{"code":"denied"}'::jsonb; end if;
  if actor.status <> 'active' then
    perform lemma_life.mcp_receipt(actor,p_request_key,scope_name,null,p_tool,p_op,'denied');
    return '{"code":"denied"}'::jsonb;
  end if;
  if p_op = 'attach' then
    checked_grant := lemma_life.mcp_grant(actor,scope_name,p_auth_session);
    if checked_grant is null then
      scope_name := 'life.watch';
      checked_grant := lemma_life.mcp_grant(actor,scope_name,p_auth_session);
    end if;
  else
    select b.* into binding from lemma_life.browser_bindings b join lemma_life.browser_attachment_versions v
      on (v.user_id,v.session_id,v.version) = (b.user_id,b.session_id,b.attachment_version)
    where (b.user_id,b.session_id,b.client_id) = (p_owner,chosen_session,actor.id);
    if found and lemma_life.grant_allows(p_owner,actor.id,binding.grant_id,binding.scope,p_oauth_client,p_auth_session) then
      scope_name := binding.scope;
      checked_grant := binding.grant_id;
      call_attachment_version := binding.attachment_version;
    end if;
  end if;
  launched_at := pg_catalog.clock_timestamp();
  if checked_grant is null then outcome := 'denied';
  elsif args is null then outcome := 'refused';
  elsif p_op = 'attach' then
    select * into code from lemma_life.browser_attach_codes c where c.user_id = p_owner
      and c.digest = pg_catalog.sha256(pg_catalog.convert_to(args->>'attach_ref','UTF8'));
    if not found or code.consumed_at is not null then outcome := 'refused';
    elsif code.expires_at <= launched_at then outcome := 'expired';
    elsif not exists (select 1 from lemma_life.browser_attachment_versions v
      where (v.user_id,v.session_id,v.version) = (p_owner,code.session_id,code.attachment_version)) then outcome := 'expired';
    else
      chosen_session := code.session_id;
      call_attachment_version := code.attachment_version;
      args := jsonb_build_object('attach_ref',code.attach_ref);
    end if;
  end if;

  if outcome is null then
    select s.* into session from public.life_browser_sessions s
      join public.life_device_keys d on (d.user_id,d.app_device_id,d.id) = (s.user_id,s.device_id,s.device_key_id)
    where (s.user_id,s.id,s.generation) = (p_owner,chosen_session,policy.generation)
      and d.revoked_at is null and s.ended_at is null and s.expires_at > launched_at and s.mode in ('drive','watch')
    for share of d;
    -- A native pause can update the session without taking the owner policy lock.
    -- Pin the current state and budget after the device key, in revocation order.
    if found then
      select s.* into session from public.life_browser_sessions s
      where (s.user_id,s.id,s.device_key_id,s.generation) = (p_owner,chosen_session,session.device_key_id,policy.generation)
        and s.ended_at is null and s.expires_at > clock_timestamp() for no key update;
    end if;
    if not found then outcome := 'expired';
    elsif session.client_id is not null and session.client_id <> actor.id then outcome := 'denied';
    elsif session.state in ('paused','handed_over') then outcome := session.state;
    elsif p_op = 'attach' then
      scope_name := case when session.mode = 'watch' then 'life.watch' else 'life.browser' end;
      -- An owner denial for this code takes precedence over approval or trust from another session.
      select r.decision into attach_decision
        from lemma_life.mcp_access_details d join public.life_access_requests r
          on (r.user_id,r.id) = (d.user_id,d.request_id)
        where (d.user_id,d.attach_session_id,d.attach_version,r.client_id,r.generation) =
          (p_owner,session.id,code.attachment_version,actor.id,policy.generation)
          and (r.decision = 'denied' or (r.decision = 'pending' and r.deadline_at > launched_at))
        order by (r.decision = 'denied') desc limit 1;
      select * into binding from lemma_life.browser_bindings b
        where (b.user_id,b.session_id) = (p_owner,session.id);
      select g.id into approved_attach_grant from public.life_grants g
        join lemma_life.mcp_access_details d on (d.user_id,d.request_id) = (g.user_id,g.request_id)
        join lemma_life.mcp_approval_devices a on (a.user_id,a.request_id) = (d.user_id,d.request_id)
        where (g.user_id,g.client_id,g.scope,d.attach_session_id,d.attach_version,a.device_key_id) =
          (p_owner,actor.id,scope_name,session.id,code.attachment_version,session.device_key_id)
          and lemma_life.grant_allows(p_owner,actor.id,g.id,scope_name,p_oauth_client,p_auth_session)
        order by g.expires_at desc,g.id limit 1;
      checked_grant := coalesce(approved_attach_grant,case when binding.client_id = actor.id and binding.scope = scope_name and
        lemma_life.grant_allows(p_owner,actor.id,binding.grant_id,scope_name,p_oauth_client,p_auth_session)
        then binding.grant_id else lemma_life.mcp_grant(actor,scope_name,p_auth_session) end);
      if attach_decision = 'denied' then
        checked_grant := null;
        outcome := 'denied';
      elsif checked_grant is null then outcome := 'denied';
      elsif binding.client_id is not null and binding.client_id <> actor.id then outcome := 'denied';
      elsif approved_attach_grant is null and (attach_decision = 'pending' or not exists (
        select 1 from lemma_life.browser_trusted_clients t
        where (t.user_id,t.device_key_id,t.client_id,t.scope) = (p_owner,session.device_key_id,actor.id,scope_name)
      )) then outcome := 'waiting_for_owner'; end if;
    elsif session.state = 'waiting_for_chat' or session.client_id is null then outcome := 'denied';
    else
      if p_op = 'history' and not (binding.allow_history and session.allow_history) then outcome := 'denied';
      elsif p_op = 'act' then
        steps := jsonb_array_length(args->'steps');
        if session.mode <> 'drive' then outcome := 'denied';
        elsif binding.snapshot_ref is null then outcome := 'stale_ref';
        elsif steps is null or steps not between 1 and 5 then outcome := 'refused';
        elsif session.steps_used + steps > least(60,session.step_budget) then outcome := 'budget_exceeded';
        elsif exists (
          select 1 from jsonb_array_elements(args->'steps') as s(step)
          where step ? 'target_ref' and (binding.snapshot_targets->(step->>'target_ref')) is null
        ) then outcome := 'stale_ref';
        else
          select jsonb_agg(case when step ? 'target_ref'
            then jsonb_set(step,'{target_ref}',binding.snapshot_targets->(step->>'target_ref')) else step end order by position)
          into phone_steps from jsonb_array_elements(args->'steps') with ordinality as s(step,position);
          args := jsonb_build_object('snapshot_ref',binding.snapshot_ref,'steps',phone_steps);
        end if;
      end if;
    end if;
  end if;
  if outcome is null and p_op in ('snapshot','next') and exists (
    select 1 from lemma_life.browser_calls b join public.life_device_commands c
      on (c.user_id,c.id) = (b.user_id,b.command_id)
    where (b.user_id,b.session_id,b.attachment_version) = (p_owner,chosen_session,call_attachment_version)
      and b.operation in ('snapshot','next') and b.released_at is null
      and c.status in ('queued','claimed') and c.expires_at > clock_timestamp()
  ) then
    -- The phone finishes one snapshot-producing read before the next is queued.
    -- HTTP release may still overlap; its generation is checked separately.
    outcome := 'refused';
  end if;
  if outcome is null then
    select expires_at into grant_expires from public.life_grants where (user_id,id) = (p_owner,checked_grant);
    command_expires := least(session.expires_at,grant_expires,launched_at+p_wait_ms*interval '1 ms',
      to_timestamp(p_expires_at),session.attach_expires_at,code.expires_at);
    if command_expires <= pg_catalog.clock_timestamp() then outcome := 'expired'; end if;
  end if;
  if outcome is not null then
    if outcome = 'waiting_for_owner' and p_op = 'attach' then
      approval := lemma_life.request_access(p_owner,p_oauth_client,p_auth_session,p_expires_at,p_request_key,
        jsonb_build_object('op','request','kind',session.mode,'task',session.task),chosen_session,call_attachment_version);
      -- Keep the approval and the one browser-call receipt in this transaction.
      update lemma_life.mcp_call_details set tool = p_tool,operation = p_op,session_id = chosen_session
        where (user_id,request_key) = (p_owner,p_request_key);
      if approval ? 'code' then return approval; end if;
      return jsonb_build_object('code','waiting_for_owner','requestId',approval#>'{value,requestId}');
    end if;
    perform lemma_life.mcp_receipt(actor,p_request_key,scope_name,checked_grant,p_tool,p_op,outcome);
    return jsonb_build_object('code',outcome);
  end if;
  if p_op = 'next' then
    select e.seq into started_seq from public.life_browser_events e
      where (e.user_id,e.session_id,e.kind) = (p_owner,chosen_session,'started') and e.seq > binding.last_event_seq
      order by e.seq limit 1;
    if found then
      update lemma_life.browser_bindings b set last_event_seq = started_seq
        where (b.user_id,b.session_id,b.client_id,b.grant_id,b.attachment_version) =
          (p_owner,chosen_session,actor.id,checked_grant,binding.attachment_version);
      perform lemma_life.mcp_receipt(actor,p_request_key,scope_name,checked_grant,p_tool,p_op,'done');
      update lemma_life.mcp_call_details set session_id = chosen_session where (user_id,request_key) = (p_owner,p_request_key);
      return jsonb_build_object('value',jsonb_build_object('status','done',
        'session',jsonb_build_object('id',chosen_session,'state',session.state),
        'events',jsonb_build_array(jsonb_build_object('seq',started_seq,'kind','started'))));
    end if;
  end if;
  if p_op in ('snapshot','next','act') then
    update lemma_life.browser_bindings b set command_generation = b.command_generation + 1
      where (b.user_id,b.session_id) = (p_owner,chosen_session)
      returning b.command_generation into strict call_generation;
  end if;
  if p_op = 'attach' then
    update lemma_life.browser_attach_codes set consumed_at = launched_at,client_id = actor.id,grant_id = checked_grant
      where (user_id,digest) = (p_owner,code.digest);
  elsif p_op = 'act' then
    update public.life_browser_sessions set steps_used = steps_used + steps where (user_id,id) = (p_owner,chosen_session);
    update lemma_life.browser_bindings set snapshot_ref = null,snapshot_targets = '{}'::jsonb,
      snapshot_generation = call_generation
      where (user_id,session_id) = (p_owner,chosen_session);
  end if;
  if p_op = 'history' then args := jsonb_build_object('limit',coalesce(args->'limit','20'::jsonb)); end if;
  insert into public.life_device_commands(user_id,device_id,generation,session_id,grant_id,correlation_id,
    protocol_version,kind,args,issued_at,expires_at)
    values (p_owner,session.device_id,policy.generation,case when p_op <> 'attach' then chosen_session end,
      checked_grant,p_request_key::text,1,p_op,args,launched_at,command_expires) returning * into command;
  insert into lemma_life.browser_calls(user_id,request_key,command_id,session_id,client_id,calling_session,scope,grant_id,
    attachment_version,command_generation,tool,operation,allow_history,step_kinds,history_limit)
    values (p_owner,p_request_key,command.id,chosen_session,actor.id,p_auth_session,scope_name,checked_grant,call_attachment_version,call_generation,
      p_tool,p_op,coalesce(code.allow_history,false) and session.allow_history,case when p_op = 'act' then array(
        select wire->>'kind' from jsonb_array_elements(args->'steps') with ordinality as step(wire,position) order by position
      ) else '{}'::text[] end,case when p_op = 'history' then (args->>'limit')::integer end);
  return jsonb_build_object('command',jsonb_strip_nulls(jsonb_build_object('kind',p_op,'command_id',command.id,
    'device_id',command.device_id,'correlation_id',command.correlation_id,'session_id',command.session_id,
    'issued_at',to_char(command.issued_at at time zone 'UTC','YYYY-MM-DD"T"HH24:MI:SS"Z"'),
    'expires_at',to_char(command.expires_at at time zone 'UTC','YYYY-MM-DD"T"HH24:MI:SS"Z"'),'protocol_version',1,'args',args)));
end
$$;
revoke all on function public.life_browser_begin(uuid,uuid,uuid,bigint,uuid,text,text,uuid,jsonb,integer)
  from public,anon,authenticated,service_role;
grant execute on function public.life_browser_begin(uuid,uuid,uuid,bigint,uuid,text,text,uuid,jsonb,integer) to service_role;

create function public.life_browser_poll(p_owner uuid,p_request_key uuid)
returns jsonb language sql stable security definer set search_path = '' as $$
  select coalesce((
    select case when r.command_id is not null then
      jsonb_build_object('state','result','result',jsonb_build_object('outcome',r.outcome,'protocol_version',1,
        'command_id',r.command_id,'completed_at',to_char(r.completed_at at time zone 'UTC','YYYY-MM-DD"T"HH24:MI:SS"Z"'),'payload',r.payload))
      else '{"state":"pending"}'::jsonb end
    from lemma_life.browser_calls b join public.life_device_commands c on (c.user_id,c.id) = (b.user_id,b.command_id)
    join public.life_browser_sessions s on (s.user_id,s.id) = (b.user_id,b.session_id)
    join public.life_policy p on (p.user_id,p.generation) = (c.user_id,c.generation)
    left join public.life_device_results r on (r.user_id,r.command_id) = (c.user_id,c.id)
      and c.status = 'done' and r.result_sha256 is not null
    where (b.user_id,b.request_key) = (p_owner,p_request_key) and p.enabled
      and b.released_at is null and c.status in ('queued','claimed','done') and s.ended_at is null
      and (s.state not in ('paused','handed_over') or (c.kind = 'act' and c.status in ('claimed','done')))
      and (r.command_id is not null or c.expires_at > statement_timestamp())
  ),'{"state":"closed"}'::jsonb)
$$;
revoke all on function public.life_browser_poll(uuid,uuid) from public,anon,authenticated,service_role;
grant execute on function public.life_browser_poll(uuid,uuid) to service_role;

create function public.life_browser_release(p_owner uuid,p_oauth_client uuid,p_auth_session uuid,p_expires_at bigint,
  p_request_key uuid,p_completed_at timestamptz,p_valid boolean)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare
  actor public.life_clients;
  policy public.life_policy;
  call lemma_life.browser_calls;
  device_result public.life_device_results;
  grant_id uuid;
  outcome text;
  t timestamptz;
  targets jsonb;
  aliases jsonb;
  next_ref integer;
  target_count integer;
  accepted_generation bigint;
  session public.life_browser_sessions;
begin
  select * into policy from public.life_policy where user_id = p_owner for update;
  select * into call from lemma_life.browser_calls b
    where (b.user_id,b.request_key,b.calling_session) = (p_owner,p_request_key,p_auth_session)
      and b.released_at is null for update;
  if not found then return '{"code":"expired"}'::jsonb; end if;
  select * into actor from public.life_clients where (user_id,id,oauth_client_id) = (p_owner,call.client_id,p_oauth_client);
  if not found then return '{"code":"denied"}'::jsonb; end if;
  if (lemma_life.mcp_actor(p_owner,p_oauth_client,p_auth_session,p_expires_at)).status = 'active' and
    lemma_life.grant_allows(p_owner,actor.id,call.grant_id,call.scope,p_oauth_client,p_auth_session) then
    grant_id := call.grant_id;
  end if;
  t := pg_catalog.clock_timestamp();
  select s.* into session from public.life_browser_sessions s join public.life_device_keys d
    on (d.user_id,d.app_device_id,d.id) = (s.user_id,s.device_id,s.device_key_id)
    where (s.user_id,s.id,s.generation) = (p_owner,call.session_id,policy.generation)
      and s.ended_at is null and s.expires_at > t and d.revoked_at is null for share of d;
  if found then
    select s.* into session from public.life_browser_sessions s
      where (s.user_id,s.id,s.device_key_id,s.generation) = (p_owner,call.session_id,session.device_key_id,policy.generation)
        and s.ended_at is null and s.expires_at > clock_timestamp() for no key update;
  end if;
  if grant_id is null then outcome := 'expired';
  elsif p_valid is distinct from true then outcome := 'refused';
  elsif session.id is null then outcome := 'expired';
  -- A verified act completion carries step outcomes only. Keep checking its
  -- attachment and signed result during a pause or handover.
  elsif session.state in ('paused','handed_over') and (call.operation <> 'act' or p_completed_at is null)
    then outcome := session.state;
  elsif call.operation = 'history' and not session.allow_history then outcome := 'denied';
  elsif not exists (select 1 from lemma_life.browser_attachment_versions v
    where (v.user_id,v.session_id,v.version) = (p_owner,call.session_id,call.attachment_version)) then outcome := 'expired';
  elsif call.operation <> 'attach' and not exists (select 1 from lemma_life.browser_bindings b
    where (b.user_id,b.session_id,b.client_id) = (p_owner,call.session_id,actor.id)) then outcome := 'denied';
  elsif p_completed_at is null then outcome := 'needs_phone';
  else
    select r.* into device_result from public.life_device_results r
      join public.life_device_commands c on (c.user_id,c.id) = (r.user_id,r.command_id)
    where (r.user_id,r.command_id,c.grant_id) = (p_owner,call.command_id,call.grant_id) and c.status = 'done'
      and r.result_sha256 is not null
      and r.completed_at between c.issued_at and c.expires_at
      and date_trunc('second',r.completed_at) = p_completed_at;
    if not found then
      outcome := case when session.state in ('paused','handed_over') then session.state else 'expired' end;
    elsif device_result.outcome = 'done' and call.operation = 'history' then
      -- Keep the requested bound even after expired command arguments are scrubbed.
      if call.history_limit is null or device_result.payload->>'kind' is distinct from 'history'
        or jsonb_typeof(device_result.payload->'items') is distinct from 'array' then outcome := 'refused';
      elsif jsonb_array_length(device_result.payload->'items') > call.history_limit then outcome := 'refused'; end if;
    elsif device_result.outcome = 'done' and call.operation = 'attach' then
      if device_result.payload->>'session_id' is distinct from call.session_id::text then outcome := 'refused';
      elsif exists (select 1 from public.life_browser_sessions s where (s.user_id,s.id) = (p_owner,call.session_id)
        and ((s.client_id is not null and s.client_id <> actor.id) or s.attach_expires_at <= t)) then outcome := 'expired';
      else
        update public.life_browser_sessions set client_id = actor.id,
          state = case when state = 'waiting_for_chat' then 'active' else state end,
          attach_code_hash = null,attach_expires_at = null
          where (user_id,id) = (p_owner,call.session_id);
        insert into lemma_life.browser_bindings(user_id,session_id,client_id,scope,grant_id,attachment_version,allow_history)
          values (p_owner,call.session_id,actor.id,call.scope,call.grant_id,call.attachment_version,call.allow_history and session.allow_history)
          on conflict (user_id,session_id) do update set client_id = excluded.client_id,
            scope = excluded.scope,grant_id = excluded.grant_id,attachment_version = excluded.attachment_version,
            allow_history = excluded.allow_history,snapshot_ref = null,snapshot_targets = '{}'::jsonb;
        insert into lemma_life.browser_trusted_clients(user_id,device_key_id,client_id,scope)
          values (p_owner,session.device_key_id,actor.id,call.scope) on conflict do nothing;
      end if;
    elsif device_result.outcome = 'done' and call.operation in ('snapshot','next') and device_result.payload->>'kind' = 'snapshot' then
      if device_result.payload#>>'{document,session_id}' is distinct from call.session_id::text then outcome := 'refused';
      else
        targets := device_result.payload#>'{document,targets}';
        target_count := jsonb_array_length(targets);
        select next_target_ref,snapshot_generation into strict next_ref,accepted_generation from lemma_life.browser_bindings
          where (user_id,session_id) = (p_owner,call.session_id);
        if call.command_generation < accepted_generation then
          outcome := 'stale_ref';
        elsif next_ref + target_count > 100000 then
          outcome := 'budget_exceeded';
          update lemma_life.browser_bindings set snapshot_ref = null,snapshot_targets = '{}'::jsonb,
            snapshot_generation = call.command_generation
            where (user_id,session_id) = (p_owner,call.session_id);
        else
          -- Chat references never repeat in one session. A late action from a
          -- previous snapshot must be refused rather than resolve to a new target.
          select coalesce(jsonb_object_agg(alias,target->'target_ref'),'{}'::jsonb),
            coalesce(jsonb_agg(jsonb_set(target,'{target_ref}',to_jsonb(alias)) order by position),'[]'::jsonb)
          into aliases,targets
          from (select target,position,'e' || (next_ref + position - 1) as alias
            from jsonb_array_elements(targets) with ordinality as s(target,position)) projected;
          update lemma_life.browser_bindings set snapshot_ref = device_result.payload#>>'{document,snapshot_ref}',
            snapshot_targets = aliases,next_target_ref = next_ref + target_count,snapshot_generation = call.command_generation
            where (user_id,session_id) = (p_owner,call.session_id);
          device_result.payload := jsonb_set(device_result.payload,'{document,targets}',targets);
        end if;
      end if;
    end if;
  end if;
  outcome := coalesce(outcome,device_result.outcome,'expired');
  update lemma_life.browser_calls set released_at = t where (user_id,request_key) = (p_owner,p_request_key);
  if p_completed_at is null or outcome in ('paused','handed_over') then
    update public.life_device_commands set cancelled_at = t
      where (user_id,id) = (p_owner,call.command_id) and status in ('queued','claimed');
  end if;
  perform lemma_life.mcp_receipt(actor,p_request_key,call.scope,grant_id,call.tool,call.operation,outcome);
  update lemma_life.mcp_call_details set session_id = call.session_id where (user_id,request_key) = (p_owner,p_request_key);
  if call.operation = 'act' then
    insert into lemma_life.mcp_browser_step_receipts(user_id,request_key,session_id,position,step_kind,outcome)
      select p_owner,p_request_key,call.session_id,step.position,step.kind,
        coalesce(device_result.payload->'results'->((step.position-1)::integer)->>'outcome','unreported')
      from unnest(call.step_kinds) with ordinality as step(kind,position);
  end if;
  if outcome <> 'done' then
    return jsonb_build_object('code',outcome) || case when device_result.outcome = outcome then
      jsonb_build_object('details',jsonb_build_object('session',call.session_id,'payload',device_result.payload,'untrusted',true))
      else '{}'::jsonb end;
  end if;
  return jsonb_build_object('value',jsonb_build_object('status',outcome,'session',call.session_id,'payload',device_result.payload));
end
$$;
revoke all on function public.life_browser_release(uuid,uuid,uuid,bigint,uuid,timestamptz,boolean)
  from public,anon,authenticated,service_role;
grant execute on function public.life_browser_release(uuid,uuid,uuid,bigint,uuid,timestamptz,boolean) to service_role;

create function lemma_life.life_command_topic(p_owner uuid,p_device_key uuid)
returns text language sql immutable strict set search_path = '' as $$
  select 'life-command:' || p_owner::text || ':' || p_device_key::text
$$;
revoke all on function lemma_life.life_command_topic(uuid,uuid) from public,anon,authenticated,service_role;

create function lemma_life.can_read_life_command_topic(p_topic text)
returns boolean language sql stable security definer set search_path = '' as $$
  select exists (
    select 1 from public.life_device_keys k join public.life_policy p on p.user_id = k.user_id
    where k.user_id = (select lemma_life.first_party_owner()) and p.enabled
      and k.purpose = 'device' and k.revoked_at is null
      and p_topic = lemma_life.life_command_topic(k.user_id,k.id)
  )
$$;
revoke all on function lemma_life.can_read_life_command_topic(text) from public,anon,authenticated,service_role;
grant execute on function lemma_life.can_read_life_command_topic(text) to anon,authenticated;

create function lemma_life.wake_life_command()
returns trigger language plpgsql security definer set search_path = '' as $$
begin
  perform realtime.send(jsonb_build_object('id',new.id,'version',new.version),'command_pending',
    lemma_life.life_command_topic(new.user_id,new.device_key_id),true);
  return null;
end
$$;
revoke all on function lemma_life.wake_life_command() from public,anon,authenticated,service_role;

do $$
begin
  -- Postgres Changes cannot apply row authorization to DELETE events.
  if exists (
    select 1 from pg_catalog.pg_publication_tables where pubname = 'supabase_realtime'
      and schemaname = 'public' and tablename = 'life_device_commands'
  ) then
    raise exception 'Life device commands must be outside the supabase_realtime publication';
  end if;
  -- Standalone PostgreSQL consumers can run without the Supabase Realtime service.
  if to_regclass('realtime.messages') is null then return; end if;

  create policy life_command_wake_receive on realtime.messages for select to authenticated
    using (extension = 'broadcast' and topic = (select realtime.topic())
      and (select lemma_life.can_read_life_command_topic(realtime.topic())));

  -- A permissive provider policy for another channel must not open this namespace.
  create policy life_command_wake_receive_guard on realtime.messages as restrictive for select to anon,authenticated
    using (case when starts_with(topic,'life-command:') or starts_with((select realtime.topic()),'life-command:')
      then extension = 'broadcast' and topic = (select realtime.topic())
        and (select lemma_life.can_read_life_command_topic(realtime.topic()))
      else true end);
  create policy life_command_wake_send_guard on realtime.messages as restrictive for insert to anon,authenticated
    with check (not starts_with(topic,'life-command:')
      and not starts_with(coalesce((select realtime.topic()),''),'life-command:'));

  create trigger life_device_commands_wake after insert on public.life_device_commands
    for each row when (new.status = 'queued') execute function lemma_life.wake_life_command();
end
$$;
