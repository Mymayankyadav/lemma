-- OS-L62. The v1 queue remains the sole path to a claim. As in co-browse,
-- a marker distinguishes the v3 command from its constrained queue carrier.
-- Only the service sees the actual arguments and the signed page projection.
create table lemma_life.browser_v3_commands (
  user_id uuid not null,
  command_id uuid not null,
  request_key uuid not null,
  args jsonb check (jsonb_typeof(args) = 'object' and octet_length(args::text) <= 131072),
  payload jsonb check (jsonb_typeof(payload) = 'object' and octet_length(payload::text) <= 2097152),
  screenshot_command uuid,
  snapshot_tab text,
  primary key (user_id,command_id),
  unique (user_id,request_key),
  foreign key (user_id,command_id) references public.life_device_commands(user_id,id) on delete cascade,
  foreign key (user_id,request_key) references lemma_life.browser_calls(user_id,request_key) on delete cascade
);
revoke insert, update, delete, truncate on lemma_life.browser_v3_commands from anon, authenticated;
alter table lemma_life.browser_v3_commands enable row level security;

-- Replace only the tool vocabulary. A screenshot is a supervised browser read.
create or replace function lemma_life.mcp_tool_scope(p_tool text,p_operation text,p_lookup_status boolean)
returns text language sql immutable set search_path = '' as $$
  select case
    when p_lookup_status is null or (p_lookup_status and (p_tool,p_operation) is distinct from ('access','status')) then null
    when p_operation is not null and not case p_tool
      when 'access' then p_operation in ('status','stop','watch','drive','lookup')
      when 'browser_act' then p_operation = 'act'
      when 'browser_read' then p_operation in ('attach','next','snapshot','screenshot','tabs','history','capture','captures','turn','media_info')
      when 'lookup' then p_operation in ('task_get','task_update','task_cancel')
      else false end then null
    when p_lookup_status or (p_tool,p_operation) = ('access','lookup') then 'life.lookup'
    when (p_tool,p_operation) = ('access','watch') then 'life.watch'
    else case p_tool
    when 'access' then 'life.browser' when 'browser_act' then 'life.browser' when 'browser_read' then 'life.browser'
    when 'browser_request_site' then 'life.browser'
    when 'life_context' then 'life.context.read' when 'life_get' then 'life.items.read' when 'life_search' then 'life.items.read'
    when 'lookup' then 'life.lookup' when 'propose' then 'life.propose'
    end end
$$;

create or replace function lemma_life.phone_command_json(c public.life_device_commands)
returns jsonb language sql stable strict set search_path = '' as $$
  select case when c.args->'drive_protocol' = '3' then (
    select jsonb_build_object('kind',b.operation,'protocol_version',3,'command_id',c.id,
      'device_id',c.device_id,'session_id',c.session_id,'correlation_id',c.correlation_id,'args',v.args,
      'issued_at',to_char(c.issued_at at time zone 'UTC','YYYY-MM-DD"T"HH24:MI:SS"Z"'),
      'expires_at',to_char(c.expires_at at time zone 'UTC','YYYY-MM-DD"T"HH24:MI:SS"Z"'))
    from lemma_life.browser_v3_commands v join lemma_life.browser_calls b using(user_id,request_key)
    where (v.user_id,v.command_id,b.command_id) = (c.user_id,c.id,c.id)
      and v.args is not null and b.operation = c.args->>'drive_kind'
  ) else jsonb_strip_nulls(jsonb_build_object('kind',wire.kind,
    'protocol_version',c.protocol_version,
    'command_id',c.id,'device_id',c.device_id,'session_id',c.session_id,'correlation_id',c.correlation_id,
    'args',case when c.kind <> 'act' then c.args else coalesce((
      select v.args from lemma_life.browser_calls b join lemma_life.cobrowse_call_steps v using (user_id,request_key)
      where (b.user_id,b.command_id,b.operation) = (c.user_id,c.id,'cobrowse_act')
    ),c.args) end,
    'issued_at',to_char(c.issued_at at time zone 'UTC','YYYY-MM-DD"T"HH24:MI:SS"Z"'),
    'expires_at',to_char(c.expires_at at time zone 'UTC','YYYY-MM-DD"T"HH24:MI:SS"Z"')))
  end from (select case
    when c.kind = 'tab' and exists (select 1 from lemma_life.browser_calls r
      where (r.user_id,r.command_id) = (c.user_id,c.id) and r.operation = 'media_info') then 'media_info'
    when c.kind = 'tab' and exists (select 1 from lemma_life.site_access_requests r
      where (r.user_id,r.command_id) = (c.user_id,c.id)) then 'site-access-request'
    when c.kind = 'attach' and exists (select 1 from lemma_life.site_access_revoke_deliveries r
      where (r.user_id,r.command_id) = (c.user_id,c.id)) then 'site-access-revoke'
    when c.kind = 'attach' and exists (select 1 from lemma_life.site_access_syncs s
      where (s.user_id,s.command_id) = (c.user_id,c.id)) then 'site-access-list'
    else c.kind end as kind) wire
$$;


-- Keep the original digest, signature, live-device check, owner claim, and
-- single-result semantics. The carrier's 384 KiB limit must not truncate a
-- signed full-page map. The transient result is read only by poll/release.
create function public.life_record_browser_v3_result(p_owner uuid,p_auth_session uuid,p_command uuid,p_key text,
  p_completed_at timestamptz,p_outcome text,p_payload jsonb,p_version bigint,p_result_sha256 bytea,p_signature bytea)
returns boolean language plpgsql security definer set search_path = '' as $$
declare
  reduced jsonb;
begin
  if not exists (select 1 from lemma_life.browser_v3_commands v
    where (v.user_id,v.command_id) = (p_owner,p_command)) then return false; end if;
  reduced := case p_payload->>'kind'
    when 'screenshot' then jsonb_build_object('kind','screenshot','screenshot',
      jsonb_build_object('id',p_payload#>'{screenshot,id}'))
    when 'steps' then jsonb_build_object('kind','steps','results',(select jsonb_agg(
      jsonb_build_object('step_index',s->'step_index','outcome',s->'outcome') order by n)
      from jsonb_array_elements(p_payload->'results') with ordinality a(s,n)))
    else jsonb_build_object('kind',p_payload->'kind') end;
  if public.life_record_phone_result(p_owner,p_auth_session,p_command,p_key,p_completed_at,p_outcome,
      reduced,p_version,p_result_sha256,p_signature) is not true then return false; end if;
  update lemma_life.browser_v3_commands v set payload = p_payload
    where (v.user_id,v.command_id) = (p_owner,p_command) and v.payload is null and exists (
      select 1 from lemma_life.browser_calls b where (b.user_id,b.request_key) = (v.user_id,v.request_key)
        and b.released_at is null);
  return found or exists (select 1 from lemma_life.browser_v3_commands v
    where (v.user_id,v.command_id) = (p_owner,p_command) and v.payload = p_payload);
end
$$;
revoke all on function public.life_record_browser_v3_result(uuid,uuid,uuid,text,timestamptz,text,jsonb,bigint,bytea,bytea)
  from public,anon,authenticated,service_role;
grant execute on function public.life_record_browser_v3_result(uuid,uuid,uuid,text,timestamptz,text,jsonb,bigint,bytea,bytea)
  to service_role;

-- Extend the latest site-access-aware begin function in place. Do not build
-- a parallel, less restrictive grant, budget or attachment check for v3.
create or replace function public.life_browser_begin(p_owner uuid,p_oauth_client uuid,p_auth_session uuid,p_expires_at bigint,
  p_request_key uuid,p_tool text,p_op text,p_session uuid,p_args jsonb,p_wait_ms integer)
returns jsonb language plpgsql security definer set search_path = '' as $$
<<browser_begin>>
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
  v3 boolean := coalesce(p_args->'protocol_version' = '3'::jsonb,false);
  args jsonb := case when v3 then p_args - array['protocol_version','_families'] else p_args end;
  shot record;
  screenshot_id uuid;
  point jsonb;
  launched_at timestamptz;
  grant_expires timestamptz;
  command_expires timestamptz;
  act_wait_ms integer;
  steps integer;
  phone_steps jsonb;
  approval jsonb;
  attach_decision text;
  approved_attach_grant uuid;
  started_seq bigint;
  call_generation bigint := 0;
  step_kinds text[];
  fill_kinds text[];
  owner_window interval;
  waiting_result record;
  projected jsonb;
begin
  if (v3 and p_op not in ('act','snapshot','screenshot')) or (not v3 and p_op = 'screenshot')
    or p_op not in ('attach','next','snapshot','screenshot','tabs','history','act') or p_wait_ms is null
    or p_wait_ms not between 1000 and (case when v3 and p_op='act' then 85000 else 25000 end)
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
    elsif v3 and session.mode <> 'drive' then outcome := 'denied';
    elsif v3 and lemma_life.cobrowse_owner_wait(p_owner,chosen_session,call_attachment_version) is not null
      then outcome := lemma_life.cobrowse_owner_wait(p_owner,chosen_session,call_attachment_version);
    elsif session.client_id is not null and session.client_id <> actor.id then outcome := 'denied';
    elsif session.state in ('paused','handed_over') then outcome := session.state;
    elsif exists (
      select 1 from lemma_life.browser_payment_handovers h join lemma_life.browser_calls b using (user_id,request_key)
      where (b.user_id,b.session_id,b.attachment_version) = (p_owner,session.id,call_attachment_version)
        and h.completed_at is null
    ) then outcome := 'handed_over';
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
        elsif v3 and exists (select 1 from jsonb_array_elements(args->'steps') a(step)
          where step->>'kind' = 'secure_fill') then outcome := 'refused';
        elsif exists (select 1 from lemma_life.browser_owner_waits w join lemma_life.browser_calls b using (user_id,request_key)
          left join lemma_life.browser_call_steps v2 using (user_id,request_key)
          join public.life_device_commands c on (c.user_id,c.id) = (b.user_id,b.command_id)
          where (b.user_id,b.session_id,b.client_id,b.attachment_version) = (p_owner,chosen_session,actor.id,call_attachment_version)
            and w.waiting and (w.progress_at is not null or v2.request_key is not null)
            and c.status = 'claimed' and c.expires_at > clock_timestamp()) then outcome := 'waiting_for_owner';
        elsif binding.snapshot_ref is null and (not v3 or exists (
          select 1 from jsonb_array_elements(args->'steps') a(step) where step ? 'target_ref'
        )) then outcome := 'stale_ref';
        elsif steps is null or steps not between 1 and 5 then outcome := 'refused';
        elsif exists (select 1 from jsonb_array_elements(args->'steps') as s(step) where step->>'kind' = 'secure_fill'
          and not lemma_life.browser_secure_fill_enabled(p_owner,step->>'fill_kind')) then outcome := 'refused';
        elsif session.steps_used + steps > least(60,session.step_budget) then outcome := 'budget_exceeded';
        elsif exists (
          select 1 from jsonb_array_elements(args->'steps') as s(step)
          where step ? 'target_ref' and (binding.snapshot_targets->(step->>'target_ref')) is null
        ) then outcome := 'stale_ref';
        else
          select jsonb_agg(case when step ? 'target_ref'
            then jsonb_set(step,'{target_ref}',binding.snapshot_targets->(step->>'target_ref')) else step end order by position)
          into phone_steps from jsonb_array_elements(args->'steps') with ordinality as s(step,position);
          args := jsonb_set(args,'{steps}',phone_steps);
          if binding.snapshot_ref is not null then
            args := args || jsonb_build_object('snapshot_ref',binding.snapshot_ref);
          end if;
          if v3 then
            select step into point from jsonb_array_elements(phone_steps) a(step)
              where step->>'kind' in ('tap','drag','scroll_at') limit 1;
            if point is not null then
              select b.command_id,v.payload->'screenshot' as image into shot
                from lemma_life.browser_calls b join lemma_life.browser_v3_commands v using (user_id,request_key)
                join lemma_life.mcp_call_details d using (user_id,request_key)
                where (b.user_id,b.session_id,b.client_id,b.attachment_version) =
                  (p_owner,chosen_session,actor.id,call_attachment_version)
                  and b.operation = 'screenshot' and b.released_at is not null and d.outcome = 'done'
                order by b.command_generation desc limit 1;
              if not found or shot.image->>'id' is distinct from point->>'screenshot' or exists (
                select 1 from jsonb_each_text(point) coord
                where (coord.key in ('x','from_x','to_x') and coord.value::integer >= (shot.image->>'width')::integer)
                   or (coord.key in ('y','from_y','to_y') and coord.value::integer >= (shot.image->>'height')::integer)
              ) then outcome := 'stale_ref';
              else screenshot_id := shot.command_id; end if;
            end if;
          end if;
        end if;
      end if;
    end if;
  end if;
  -- Collect the pending decision without dispatching another command. A
  -- signed payment handover is still deliverable while the owner has control.
  if p_op = 'next' and (outcome is null or outcome in ('paused','handed_over')) then
    select w.request_key,case when c.status = 'done' then 'done' when w.owner_until <= clock_timestamp()
        then 'expired' else c.status end as status,r.outcome,r.payload,w.progress_payload into waiting_result
      from lemma_life.browser_owner_waits w join lemma_life.browser_calls b using (user_id,request_key)
      left join lemma_life.browser_call_steps v2 using (user_id,request_key)
      left join public.life_device_commands c on (c.user_id,c.id) = (b.user_id,b.command_id)
      left join public.life_device_results r on (r.user_id,r.command_id) = (c.user_id,c.id)
      where (b.user_id,b.session_id,b.client_id,b.grant_id,b.attachment_version) =
        (p_owner,chosen_session,actor.id,checked_grant,call_attachment_version)
        and w.delivered_at is null and
        ((browser_begin.outcome is null and w.waiting and
          (w.progress_at is not null or v2.request_key is not null or c.status = 'done')) or
          (r.outcome = 'handed_over' and r.payload ? 'payment')) and
        ((c.status = 'claimed' and c.expires_at > clock_timestamp()) or
         (b.released_at is not null and c.status = 'done' and r.result_sha256 is not null) or
         (b.released_at is not null and w.owner_until <= clock_timestamp() and (c.id is null or c.status in ('claimed','expired'))))
      order by w.claim_until limit 1 for update of w;
    if found and waiting_result.status = 'claimed' then outcome := 'waiting_for_owner';
    elsif found and waiting_result.status = 'expired' then
      -- The owner deadline can elapse without another phone receipt. This
      -- closes the wait without creating evidence of a fill or approval.
      update lemma_life.browser_owner_waits set delivered_at = clock_timestamp()
        where (user_id,request_key) = (p_owner,waiting_result.request_key);
      if waiting_result.progress_payload is null then outcome := 'expired';
      else
        select jsonb_build_object('kind','steps','results',jsonb_agg(jsonb_build_object('step_index',n-1,'outcome',
          case when n = jsonb_array_length(waiting_result.progress_payload->'results') then 'expired' else step->>'outcome' end)
          order by n)) into projected from jsonb_array_elements(waiting_result.progress_payload->'results') with ordinality as a(step,n);
        perform lemma_life.mcp_receipt(actor,p_request_key,scope_name,checked_grant,p_tool,p_op,'expired');
        update lemma_life.mcp_call_details set session_id = chosen_session where (user_id,request_key) = (p_owner,p_request_key);
        return jsonb_build_object('code','expired','details',jsonb_build_object('session',chosen_session,'untrusted',true,'payload',projected));
      end if;
    elsif found then
      update lemma_life.browser_owner_waits set delivered_at = clock_timestamp()
        where (user_id,request_key) = (p_owner,waiting_result.request_key);
      if not lemma_life.browser_safety_recorded(p_owner,waiting_result.request_key,waiting_result.payload) or
        exists (select 1 from lemma_life.mcp_browser_safety_receipts r
        where (r.user_id,r.request_key) = (p_owner,waiting_result.request_key) and r.event in ('code_filled','password_filled')
          and (not lemma_life.browser_secure_fill_enabled(p_owner,split_part(r.event,'_',1)) or
            lemma_life.rule_choice(p_owner,'site',r.origin,'secret.fill.' || split_part(r.event,'_',1),chosen_session)->>'decision' = 'blocked'))
      then outcome := 'refused';
      else
        select jsonb_build_object('kind','steps','results',jsonb_agg(jsonb_build_object('step_index',n-1,
          'outcome',step->'outcome') order by n)) into projected
          from jsonb_array_elements(waiting_result.payload->'results') with ordinality as a(step,n);
        if waiting_result.payload ? 'site_refusal' then
          projected := projected || jsonb_build_object('site_refusal',waiting_result.payload->'site_refusal');
        end if;
        perform lemma_life.mcp_receipt(actor,p_request_key,scope_name,checked_grant,p_tool,p_op,waiting_result.outcome);
        update lemma_life.mcp_call_details set session_id = chosen_session where (user_id,request_key) = (p_owner,p_request_key);
        projected := jsonb_build_object('session',chosen_session,'untrusted',true,'payload',projected);
        return case when waiting_result.outcome = 'done' then jsonb_build_object('value',projected || '{"status":"done"}'::jsonb)
          else jsonb_build_object('code',waiting_result.outcome,'details',projected) end;
      end if;
    end if;
  end if;
  if outcome is null and p_op in ('snapshot','screenshot','next') and exists (
    select 1 from lemma_life.browser_calls b join public.life_device_commands c
      on (c.user_id,c.id) = (b.user_id,b.command_id)
    where (b.user_id,b.session_id,b.attachment_version) = (p_owner,chosen_session,call_attachment_version)
      and b.operation in ('snapshot','screenshot','next') and b.released_at is null
      and c.status in ('queued','claimed') and c.expires_at > clock_timestamp()
  ) then
    -- The phone finishes one snapshot-producing read before the next is queued.
    -- HTTP release may still overlap; its generation is checked separately.
    outcome := 'refused';
  end if;
  if outcome is null then
    select expires_at into grant_expires from public.life_grants where (user_id,id) = (p_owner,checked_grant);
    -- A targetless scroll can also encounter a payment handover. The original
    -- claim deadline below still bounds dispatch on the phone.
    if p_op = 'act' and exists (select 1 from jsonb_array_elements(args->'steps') a(step)
      where step ? 'target_ref' or step->>'kind' = 'scroll') then
      owner_window := case when exists (select 1 from jsonb_array_elements(args->'steps') a(step)
        where step->>'kind' = 'secure_fill' and step->>'fill_kind' = 'code') then interval '5 minutes' else interval '2 minutes' end;
    end if;
    -- Match relayBrowser for a validated v3 batch. Every step can spend
    -- eight seconds settling in addition to its explicit sleep. Never
    -- extend a session, grant, attachment, OAuth token or owner window.
    if v3 and p_op='act' then
      if exists (select 1 from jsonb_array_elements(args->'steps') a(step)
        where step->>'kind'='wait' and (jsonb_typeof(step->'ms')='number'
          and step->>'ms' ~ '^[0-9]{3,4}$' and (step->>'ms')::numeric between 100 and 5000) is not true)
      then raise exception 'Invalid v3 wait' using errcode='22023'; end if;
      select 20000 + 8000 * steps + coalesce(sum((step->>'ms')::integer),0) into act_wait_ms
        from jsonb_array_elements(args->'steps') a(step) where step->>'kind'='wait';
      if p_wait_ms > act_wait_ms then raise exception 'Invalid v3 deadline' using errcode='22023'; end if;
      p_wait_ms := act_wait_ms;
    end if;
    command_expires := least(session.expires_at,grant_expires,launched_at+coalesce(owner_window,p_wait_ms*interval '1 ms'),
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
  if p_op in ('snapshot','screenshot','next','act') then
    update lemma_life.browser_bindings b set command_generation = b.command_generation + 1
      where (b.user_id,b.session_id) = (p_owner,chosen_session)
      returning b.command_generation into strict call_generation;
  end if;
  if p_op = 'attach' then
    update lemma_life.browser_attach_codes set consumed_at = launched_at,client_id = actor.id,grant_id = checked_grant
      where (user_id,digest) = (p_owner,code.digest);
  elsif p_op = 'act' then
    -- A timed-out ordinary act can still report a signed safety result. A
    -- replacement act supersedes its claim if no owner wait was reported.
    update public.life_device_commands c set cancelled_at = launched_at
      from lemma_life.browser_calls b join lemma_life.browser_owner_waits w using (user_id,request_key)
      left join lemma_life.browser_call_steps v2 using (user_id,request_key)
      where (c.user_id,c.id) = (b.user_id,b.command_id) and c.status = 'claimed' and c.expires_at > launched_at
        and (b.user_id,b.session_id,b.client_id,b.attachment_version) = (p_owner,chosen_session,actor.id,call_attachment_version)
        and (b.released_at is not null or w.claim_until <= launched_at) and w.progress_at is null and v2.request_key is null;
    update public.life_browser_sessions set steps_used = steps_used + steps where (user_id,id) = (p_owner,chosen_session);
    -- Keep a v3 map live across both legacy ref acts and v3 acts. The
    -- device rejects a different document epoch via its snapshot_ref.
    if not exists (select 1 from lemma_life.browser_calls b
      join lemma_life.browser_v3_commands v using (user_id,request_key)
      where (b.user_id,b.session_id,b.attachment_version,b.command_generation) =
        (p_owner,chosen_session,call_attachment_version,binding.snapshot_generation)
        and b.operation = 'snapshot' and b.released_at is not null) then
      update lemma_life.browser_bindings set snapshot_ref = null,snapshot_targets = '{}'::jsonb,
        snapshot_generation = call_generation
        where (user_id,session_id) = (p_owner,chosen_session);
    end if;
  end if;
  if p_op = 'history' then args := jsonb_build_object('limit',coalesce(args->'limit','20'::jsonb)); end if;
  if p_op = 'act' then
    select array_agg(wire->>'kind' order by position),
      array_agg(case when wire->>'kind' = 'secure_fill' then wire->>'fill_kind' end order by position)
    into step_kinds,fill_kinds
    from jsonb_array_elements(args->'steps') with ordinality as step(wire,position);
  end if;
  if v3 and p_op = 'act' then
    if 'secure_fill' = any(step_kinds) or jsonb_typeof(p_args->'_families') is distinct from 'array'
       or jsonb_array_length(p_args->'_families') <> steps then raise exception 'Invalid v3 receipt'; end if;
    select array_agg(kind order by n) into step_kinds
      from jsonb_array_elements_text(p_args->'_families') with ordinality a(kind,n);
  end if;
  insert into public.life_device_commands(user_id,device_id,generation,session_id,grant_id,correlation_id,
    protocol_version,kind,args,issued_at,expires_at)
    values (p_owner,session.device_id,policy.generation,case when p_op <> 'attach' then chosen_session end,
      checked_grant,p_request_key::text,1,case when p_op = 'screenshot' then 'snapshot' else p_op end,
      case when v3 then jsonb_build_object('drive_protocol',3,'drive_kind',p_op) else args end,launched_at,command_expires) returning * into command;
  insert into lemma_life.browser_calls(user_id,request_key,command_id,session_id,client_id,calling_session,scope,grant_id,
    attachment_version,command_generation,tool,operation,allow_history,step_kinds,history_limit)
    values (p_owner,p_request_key,command.id,chosen_session,actor.id,p_auth_session,scope_name,checked_grant,call_attachment_version,call_generation,
      p_tool,p_op,coalesce(code.allow_history,false) and session.allow_history,
      case when 'secure_fill' = any(step_kinds) then '{}'::text[] else coalesce(step_kinds,'{}'::text[]) end,
      case when p_op = 'history' then (args->>'limit')::integer end);
  if p_op = 'act' then
    insert into lemma_life.browser_owner_waits(user_id,request_key,claim_until,owner_until) values
      (p_owner,p_request_key,least(command_expires,launched_at+p_wait_ms*interval '1 ms'),command_expires);
  end if;
  if 'secure_fill' = any(step_kinds) then
    insert into lemma_life.browser_call_steps(user_id,request_key,step_kinds,fill_kinds)
      values (p_owner,p_request_key,step_kinds,fill_kinds);
  end if;
  if v3 then
    insert into lemma_life.browser_v3_commands(user_id,command_id,request_key,args,screenshot_command)
      values (p_owner,command.id,p_request_key,args,screenshot_id);
    return jsonb_build_object('command',lemma_life.phone_command_json(command));
  end if;
  return jsonb_build_object('command',jsonb_strip_nulls(jsonb_build_object('kind',p_op,'command_id',command.id,
    'device_id',command.device_id,'correlation_id',command.correlation_id,'session_id',command.session_id,
    'issued_at',to_char(command.issued_at at time zone 'UTC','YYYY-MM-DD"T"HH24:MI:SS"Z"'),
    'expires_at',to_char(command.expires_at at time zone 'UTC','YYYY-MM-DD"T"HH24:MI:SS"Z"'),'protocol_version',1,'args',args)));
end
$$;


-- Distinct RPC avoids overload ambiguity in PostgREST. The service
-- derives the six receipt families. Verify their correspondence here before
-- invoking the common supervised path, without substituting device steps.
create function public.life_browser_begin_v3(p_owner uuid,p_oauth_client uuid,p_auth_session uuid,p_expires_at bigint,
  p_request_key uuid,p_tool text,p_op text,p_session uuid,p_args jsonb,p_wait_ms integer,p_families text[])
returns jsonb language plpgsql security definer set search_path = '' as $$
declare expected text[];
begin
  if p_tool is distinct from 'browser_act' or p_op is distinct from 'act'
    or p_args->'protocol_version' is distinct from '3'::jsonb or jsonb_typeof(p_args->'steps') is distinct from 'array'
    then raise exception 'Invalid v3 batch' using errcode='22023'; end if;
  select array_agg(case
    when step->>'kind' in ('navigate','go','back','forward','reload','tab_open','tab_switch','tab_close') then 'navigate'
    when step->>'kind' in ('click','tap','drag','check') then 'click'
    when step->>'kind' in ('fill_text','type_focused','key') then 'fill_text'
    when step->>'kind' in ('scroll','scroll_at','wait') then 'scroll'
    when step->>'kind'='select' then 'select' end order by n)
    into expected from jsonb_array_elements(p_args->'steps') with ordinality a(step,n);
  if expected is null or array_position(expected,null) is not null or p_families is distinct from expected
    then raise exception 'Invalid receipt family' using errcode='22023'; end if;
  return public.life_browser_begin(p_owner,p_oauth_client,p_auth_session,p_expires_at,p_request_key,p_tool,p_op,
    p_session,p_args || jsonb_build_object('_families',p_families),p_wait_ms);
end
$$;
revoke all on function public.life_browser_begin_v3(uuid,uuid,uuid,bigint,uuid,text,text,uuid,jsonb,integer,text[])
  from public,anon,authenticated,service_role;
grant execute on function public.life_browser_begin_v3(uuid,uuid,uuid,bigint,uuid,text,text,uuid,jsonb,integer,text[]) to service_role;

create or replace function public.life_browser_poll(p_owner uuid,p_request_key uuid)
returns jsonb language sql stable security definer set search_path = '' as $$
  select coalesce((
    select case when r.command_id is not null then
      jsonb_build_object('state','result','result',jsonb_build_object('outcome',r.outcome,'protocol_version',case when v.command_id is null then 1 else 3 end,
        'command_id',r.command_id,'completed_at',to_char(r.completed_at at time zone 'UTC','YYYY-MM-DD"T"HH24:MI:SS"Z"'),'payload',coalesce(v.payload,r.payload)))
      else '{"state":"pending"}'::jsonb end
    from lemma_life.browser_calls b join public.life_device_commands c on (c.user_id,c.id) = (b.user_id,b.command_id)
    join public.life_browser_sessions s on (s.user_id,s.id) = (b.user_id,b.session_id)
    join public.life_policy p on (p.user_id,p.generation) = (c.user_id,c.generation)
    left join lemma_life.browser_v3_commands v on (v.user_id,v.command_id) = (c.user_id,c.id)
    left join lateral (
      select c.id as command_id,'waiting_for_owner' as outcome,w.progress_at as completed_at,w.progress_payload as payload,0 as priority
        from lemma_life.browser_owner_waits w where (w.user_id,w.request_key) = (b.user_id,b.request_key) and w.progress_at is not null
      union all select d.command_id,d.outcome,d.completed_at,d.payload,1 from public.life_device_results d
        where (d.user_id,d.command_id) = (c.user_id,c.id) and c.status = 'done' and d.result_sha256 is not null
      order by priority limit 1
    ) r on true
    where (b.user_id,b.request_key) = (p_owner,p_request_key) and p.enabled
      and b.released_at is null and c.status in ('queued','claimed','done') and s.ended_at is null
      and (s.state not in ('paused','handed_over') or (c.kind = 'act' and c.status in ('claimed','done')))
      and (r.command_id is not null or c.expires_at > statement_timestamp())
  ),'{"state":"closed"}'::jsonb)
$$;

create or replace function public.life_browser_release(p_owner uuid,p_oauth_client uuid,p_auth_session uuid,p_expires_at bigint,
  p_request_key uuid,p_completed_at timestamptz,p_valid boolean)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare
  actor public.life_clients;
  wire lemma_life.browser_v3_commands;
  record_steps jsonb := '{}'::jsonb;
  prior_aliases jsonb := '{}'::jsonb;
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
  v2_steps lemma_life.browser_call_steps;
  kinds text[];
  suppressed boolean := false;
  progress_at timestamptz;
  projected_progress jsonb;
  progress_receipt boolean := false;
  keep_claim boolean := false;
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
  select * into wire from lemma_life.browser_v3_commands v
    where (v.user_id,v.request_key) = (p_owner,p_request_key);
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
    if wire.command_id is not null then
      if wire.payload is null then device_result.command_id := null;
      else device_result.payload := wire.payload; end if;
    end if;
    select w.progress_at,w.progress_payload into progress_at,projected_progress from lemma_life.browser_owner_waits w
      where (w.user_id,w.request_key) = (p_owner,p_request_key) and date_trunc('second',w.progress_at) = p_completed_at;
    if found then
      device_result.command_id := call.command_id;
      device_result.outcome := 'waiting_for_owner';
      device_result.payload := projected_progress;
      device_result.completed_at := progress_at;
      progress_receipt := true;
    end if;
    if device_result.command_id is null then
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
        if wire.command_id is not null then
          select coalesce((select b.snapshot_targets from lemma_life.browser_bindings b
            where (b.user_id,b.session_id,b.snapshot_ref) =
              (p_owner,call.session_id,device_result.payload#>>'{document,snapshot_ref}')),'{}'::jsonb)
            into prior_aliases;
        end if;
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
            snapshot_targets = prior_aliases || aliases,next_target_ref = next_ref + target_count,snapshot_generation = call.command_generation
            where (user_id,session_id) = (p_owner,call.session_id);
          device_result.payload := jsonb_set(device_result.payload,'{document,targets}',targets);
        end if;
      end if;
    end if;
  end if;
  select * into v2_steps from lemma_life.browser_call_steps s where (s.user_id,s.request_key) = (p_owner,p_request_key);
  kinds := coalesce(v2_steps.step_kinds,call.step_kinds);
  if outcome is null and device_result.command_id is not null and call.operation = 'act' then
    if not progress_receipt and not lemma_life.browser_safety_recorded(p_owner,p_request_key,device_result.payload) then
      device_result.payload := null;
      outcome := 'refused';
      suppressed := true;
    elsif exists (
      select 1 from unnest(v2_steps.fill_kinds) s(kind)
      where s.kind is not null and not lemma_life.browser_secure_fill_enabled(p_owner,s.kind)
    ) or exists (
      select 1 from lemma_life.mcp_browser_safety_receipts r
      where (r.user_id,r.request_key) = (p_owner,p_request_key) and r.event in ('code_filled','password_filled')
        and lemma_life.rule_choice(p_owner,'site',r.origin,
          'secret.fill.' || v2_steps.fill_kinds[r.position],call.session_id)->>'decision' = 'blocked'
    ) then
      -- Keep the owner's completed-fill evidence when the chat can no longer see the result.
      outcome := 'refused';
      suppressed := true;
    end if;
  end if;
  if p_completed_at is null and p_valid and outcome = 'needs_phone' then
    -- An unclaimed command still dies with the HTTP call. Only the original
    -- device claim can later submit an owner-approved terminal receipt.
    update lemma_life.browser_owner_waits w set waiting = true from public.life_device_commands c
      where (w.user_id,w.request_key) = (p_owner,p_request_key) and (c.user_id,c.id) = (p_owner,call.command_id)
        and c.expires_at > t and (c.status = 'claimed' or (c.status = 'done' and exists (
          select 1 from public.life_device_results r where (r.user_id,r.command_id) = (c.user_id,c.id) and r.result_sha256 is not null
            and r.payload->>'kind' = 'steps' and (r.payload ? 'audit' or r.payload->'results'->-1->>'outcome' in ('declined','expired')))));
    keep_claim := found;
    if keep_claim and v2_steps.request_key is not null then outcome := 'waiting_for_owner'; end if;
  elsif device_result.command_id is not null and not progress_receipt then
    update lemma_life.browser_owner_waits set delivered_at = t where (user_id,request_key) = (p_owner,p_request_key);
  end if;
  outcome := coalesce(outcome,device_result.outcome,'expired');
  update lemma_life.browser_calls set released_at = t where (user_id,request_key) = (p_owner,p_request_key);
  if (p_completed_at is null and not keep_claim) or outcome in ('paused','handed_over') then
    update public.life_device_commands set cancelled_at = t
      where (user_id,id) = (p_owner,call.command_id) and status in ('queued','claimed');
  end if;
  perform lemma_life.mcp_receipt(actor,p_request_key,call.scope,grant_id,call.tool,call.operation,outcome);
  update lemma_life.mcp_call_details set session_id = call.session_id where (user_id,request_key) = (p_owner,p_request_key);
  if call.operation = 'act' then
    insert into lemma_life.mcp_browser_step_receipts(user_id,request_key,session_id,position,step_kind,outcome)
      select p_owner,p_request_key,call.session_id,step.ordinal,step.kind,step.outcome
      from lemma_life.browser_step_outcomes(kinds,device_result.payload) step
      where step.kind <> 'secure_fill' and step.outcome in ('applied','refused','paused','stale_ref','unreported');
    insert into lemma_life.mcp_browser_safety_receipts(user_id,request_key,client_id,session_id,position,step_kind,outcome)
      select p_owner,p_request_key,call.client_id,call.session_id,step.ordinal,step.kind,step.outcome
      from lemma_life.browser_step_outcomes(kinds,device_result.payload) step
      where step.kind = 'secure_fill' or step.outcome not in ('applied','refused','paused','stale_ref','unreported')
      on conflict do nothing;
    device_result.payload := device_result.payload - array['audit','payment'];
  end if;
  if wire.command_id is not null then
    if call.operation = 'act' then
      record_steps := jsonb_build_object('record_steps',true,'screenshot_path',
        'browser-screens/' || p_owner::text || '/' || call.session_id::text || '/' || wire.screenshot_command::text || '.jpg');
    elsif call.operation = 'screenshot' and outcome = 'done' then
      -- A mark number identifies pixels on the image. Translate its raw
      -- device ref only through the currently bound map for the same tab.
      select jsonb_build_object('mark_aliases',coalesce(jsonb_object_agg(ref.value,ref.key order by length(ref.key),ref.key),'{}'))
        into record_steps
        from lemma_life.browser_bindings b
        join lemma_life.browser_calls snap on (snap.user_id,snap.session_id,snap.attachment_version,snap.command_generation) =
          (b.user_id,b.session_id,b.attachment_version,b.snapshot_generation)
        join lemma_life.browser_v3_commands v on (v.user_id,v.request_key) = (snap.user_id,snap.request_key)
        cross join lateral jsonb_each_text(b.snapshot_targets) ref
        where (b.user_id,b.session_id,b.attachment_version) = (p_owner,call.session_id,call.attachment_version)
          and snap.operation = 'snapshot' and v.snapshot_tab = wire.payload#>>'{screenshot,tab}'
          and exists (select from jsonb_array_elements(wire.payload#>'{screenshot,marks}') m where m->>'target_ref' = ref.value);
    end if;
    -- Retain the screenshot binding for point checks, never the page map,
    -- typed text, title or URL in this transport row after delivery.
    update lemma_life.browser_v3_commands set args = null,
      snapshot_tab = case when call.operation = 'snapshot' and outcome = 'done' then wire.payload#>>'{document,tab}' end,
      payload =
      case when call.operation = 'screenshot' and outcome = 'done' then jsonb_build_object('screenshot',
        jsonb_build_object('id',wire.payload#>'{screenshot,id}','width',wire.payload#>'{screenshot,width}',
          'height',wire.payload#>'{screenshot,height}','tab',wire.payload#>'{screenshot,tab}')) end
      where (user_id,request_key) = (p_owner,p_request_key);
  end if;
  if outcome <> 'done' then
    return record_steps || jsonb_build_object('code',outcome) || case when device_result.outcome = outcome and not suppressed then
      jsonb_build_object('details',jsonb_build_object('session',call.session_id,'payload',device_result.payload,'untrusted',true))
      else '{}'::jsonb end;
  end if;
  return record_steps || jsonb_build_object('value',jsonb_build_object('status',outcome,'session',call.session_id,'payload',device_result.payload));
end
$$;

-- Sweep browser objects on the same 24-hour window as device results.
create or replace function public.life_cobrowse_cleanup(p_secret text,p_finish boolean default false)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare
  now_at timestamptz := clock_timestamp();
  paths jsonb := '[]'::jsonb;
  candidate text;
begin
  if current_setting('role',true) is distinct from 'service_role' or not exists (
    select 1 from lemma_life.cobrowse_cleanup_secret k where k.secret = p_secret
  ) then return null; end if;
  perform lemma_life.purge_cobrowse_rows(now_at);
  if p_finish is true or to_regclass('storage.objects') is null then return jsonb_build_object('paths',paths); end if;
  for candidate in select o.name from storage.objects o left join public.life_owner_captures c on c.image_path = o.name
    where o.bucket_id = 'owner-captures'
      and ((o.name ~ '^[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}/[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}$'
      and ((not c.pinned and c.expires_at <= now_at) or (c.id is null and o.created_at <= now_at - interval '1 hour'))
      ) or (o.name ~ '^browser-screens/[0-9a-f-]{36}/[0-9a-f-]{36}/[0-9a-f-]{36}\.jpg$'
        and o.created_at <= now_at - interval '24 hours'))
    order by o.created_at,o.name limit 100
  loop
    -- Pair this with the writer's path lock and recheck after acquiring it.
    -- A known old orphan cannot be attached to new metadata by a late retry.
    if pg_try_advisory_xact_lock(hashtextextended('lemma:owner-capture:' || candidate,0))
      and not exists (select 1 from public.life_owner_captures c where c.image_path = candidate
        and (c.pinned or c.expires_at > now_at)) then
      paths := paths || to_jsonb(candidate);
    end if;
  end loop;
  return jsonb_build_object('paths',paths);
end
$$;
