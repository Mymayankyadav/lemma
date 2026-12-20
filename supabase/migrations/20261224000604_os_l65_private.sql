-- On profile-aware devices every queued v3 command starts Private. The
-- device alone may identify a Personal result. Keep page text, typed values
-- and image metadata in an unlogged handoff until release. Image bytes
-- themselves never enter PostgreSQL.
alter table lemma_life.browser_v3_commands add column tab_profiles boolean not null default false,
 add column private_step boolean not null default false;
create unlogged table lemma_life.drive_browser_handoff (
 user_id uuid not null, command_id uuid not null,
 args jsonb not null check(jsonb_typeof(args)='object' and octet_length(args::text)<=131072),
 payload jsonb check(jsonb_typeof(payload)='object' and octet_length(payload::text)<=2097152),
 created_at timestamptz not null default clock_timestamp(),
 primary key(user_id,command_id),
 foreign key(user_id,command_id) references public.life_device_commands(user_id,id) on delete cascade
);
revoke insert, update, delete, truncate on lemma_life.drive_browser_handoff from anon, authenticated;
alter table lemma_life.drive_browser_handoff enable row level security;
create index drive_browser_handoff_age on lemma_life.drive_browser_handoff(created_at);

create function lemma_life.drive_browser_handoff_write() returns trigger
language plpgsql security definer set search_path='' as $$
begin
 if tg_op='INSERT' then
  new.tab_profiles:=exists(select 1 from public.life_device_commands c join lemma_life.drive_device_capabilities d
    on (c.user_id,c.device_id,c.device_key_id)=(d.user_id,d.device_id,d.device_key_id)
    where (c.user_id,c.id)=(new.user_id,new.command_id) and d.capabilities @> array['tab_profiles_v1']);
  if new.tab_profiles then
   new.private_step:=true;
   insert into lemma_life.drive_browser_handoff(user_id,command_id,args) values(new.user_id,new.command_id,new.args);
   new.args:=null;
  end if;
 elsif old.tab_profiles then
  if exists(select 1 from lemma_life.browser_calls b where (b.user_id,b.request_key)=(old.user_id,old.request_key)
      and b.released_at is not null) then
   delete from lemma_life.drive_browser_handoff where (user_id,command_id)=(old.user_id,old.command_id);
  elsif new.payload is not null then
   update lemma_life.drive_browser_handoff set payload=new.payload
    where (user_id,command_id)=(old.user_id,old.command_id) and (payload is null or payload=new.payload);
   if not found then raise exception 'Handoff unavailable' using errcode='42501'; end if;
   -- A terminal page describes only that page. An action may switch
   -- profiles even in a one-step batch. Until the phone attests the
   -- source of each step, minimize every profile-aware action.
   new.private_step:=not exists(select 1 from lemma_life.browser_calls b
    where (b.user_id,b.request_key)=(old.user_id,old.request_key)
     and b.operation in ('snapshot','screenshot') and b.operation=new.payload->>'kind'
     and new.payload#>>'{page,profile}'='personal');
   new.payload:=null;
  end if;
 end if;
 return new;
end
$$;
revoke all on function lemma_life.drive_browser_handoff_write() from public,anon,authenticated,service_role;
create trigger drive_browser_handoff_write before insert or update on lemma_life.browser_v3_commands
 for each row execute function lemma_life.drive_browser_handoff_write();

-- Keep the action receipt useful without retaining origins, paths, text,
-- control values or an image. No kit field currently attests an eTLD+1.
alter table lemma_life.browser_step_details add column outcome text,add column domain text;
create function lemma_life.drive_private_step_detail() returns trigger
language plpgsql security definer set search_path='' as $$
begin
 if exists(select 1 from lemma_life.browser_v3_commands v
    where (v.user_id,v.request_key)=(new.user_id,new.request_key) and v.private_step) then
  new.detail:='{}';
  new.domain:=null;
  new.screenshot_path:=null;
  select r.outcome into new.outcome from lemma_life.mcp_browser_step_receipts r
   where (r.user_id,r.request_key,r.position)=(new.user_id,new.request_key,new.position);
 end if;
 return new;
end
$$;
revoke all on function lemma_life.drive_private_step_detail() from public,anon,authenticated,service_role;
create trigger drive_private_step_detail before insert on lemma_life.browser_step_details
 for each row execute function lemma_life.drive_private_step_detail();


create or replace function lemma_life.phone_command_json(c public.life_device_commands)
returns jsonb language sql stable strict set search_path = '' as $$
  select case when c.args->'drive_protocol' = '3' then (
    select jsonb_build_object('kind',b.operation,'protocol_version',3,'command_id',c.id,
      'device_id',c.device_id,'session_id',c.session_id,'correlation_id',c.correlation_id,'args',coalesce(h.args,v.args),
      'issued_at',to_char(c.issued_at at time zone 'UTC','YYYY-MM-DD"T"HH24:MI:SS"Z"'),
      'expires_at',to_char(c.expires_at at time zone 'UTC','YYYY-MM-DD"T"HH24:MI:SS"Z"'))
    from lemma_life.browser_v3_commands v left join lemma_life.drive_browser_handoff h using(user_id,command_id) join lemma_life.browser_calls b using(user_id,request_key)
    where (v.user_id,v.command_id,b.command_id) = (c.user_id,c.id,c.id)
      and coalesce(h.args,v.args) is not null and b.operation = c.args->>'drive_kind'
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

create or replace function public.life_phone_result_authority(p_owner uuid,p_auth_session uuid,p_command uuid)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare
  command public.life_device_commands;
  enrolled public.life_device_keys;
  result jsonb;
begin
  if not lemma_life.rule_session(p_owner,p_auth_session) then return null; end if;
  command := lemma_life.live_phone_command(p_owner,p_command,true);
  if command.id is null or command.status not in ('claimed','done') then return null; end if;
  select * into enrolled from public.life_device_keys where (user_id,id) = (p_owner,command.device_key_id);
  result := jsonb_build_object('command',lemma_life.phone_command_json(command),'keyId',enrolled.key_id,'version',command.version,
    'publicKey',encode(enrolled.public_key,'hex'));
  if exists (select 1 from lemma_life.site_access_syncs s where (s.user_id,s.command_id) = (p_owner,p_command)) then
    result := result || (select jsonb_build_object('siteInventory',jsonb_build_object('rulesKeyId',s.rules_key_ref,
      'defaultsRevision',s.defaults_revision)) from lemma_life.site_access_syncs s where (s.user_id,s.command_id) = (p_owner,p_command));
  end if;
  if exists (select 1 from lemma_life.site_access_requests r where (r.user_id,r.command_id) = (p_owner,p_command))
    or exists (select 1 from lemma_life.site_access_syncs s where (s.user_id,s.command_id) = (p_owner,p_command)) then
    result := result || jsonb_build_object('siteGrant',lemma_life.site_access_grant_authority(p_owner,command.device_id));
  end if;
  if exists(select 1 from lemma_life.browser_v3_commands v where (v.user_id,v.command_id)=(p_owner,p_command)
      and v.tab_profiles) then
    if not exists(select 1 from lemma_life.drive_browser_handoff h where (h.user_id,h.command_id)=(p_owner,p_command)
      and h.payload is null) then return null; end if;
    result:=result || '{"tab_profiles":true}'::jsonb;
  end if;
  return result;
end
$$;

create or replace function public.life_browser_poll(p_owner uuid,p_request_key uuid)
returns jsonb language sql stable security definer set search_path = '' as $$
  select coalesce((
    select case when r.command_id is not null then
      (case when v.tab_profiles then '{"tab_profiles":true}'::jsonb else '{}'::jsonb end) ||
      (case when v.private_step then '{"private_step":true}'::jsonb else '{}'::jsonb end) ||
      jsonb_build_object('state','result','result',jsonb_build_object('outcome',r.outcome,'protocol_version',case when v.command_id is null then 1 else 3 end,
        'command_id',r.command_id,'completed_at',to_char(r.completed_at at time zone 'UTC','YYYY-MM-DD"T"HH24:MI:SS"Z"'),'payload',coalesce(h.payload,v.payload,r.payload)))
      else '{"state":"pending"}'::jsonb end
    from lemma_life.browser_calls b join public.life_device_commands c on (c.user_id,c.id) = (b.user_id,b.command_id)
    join public.life_browser_sessions s on (s.user_id,s.id) = (b.user_id,b.session_id)
    join public.life_policy p on (p.user_id,p.generation) = (c.user_id,c.generation)
    left join lemma_life.browser_v3_commands v on (v.user_id,v.command_id) = (c.user_id,c.id)
    left join lemma_life.drive_browser_handoff h on (h.user_id,h.command_id)=(c.user_id,c.id)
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
  if wire.tab_profiles then
    select h.payload into wire.payload from lemma_life.drive_browser_handoff h
      where (h.user_id,h.command_id)=(p_owner,wire.command_id);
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
      if wire.private_step or exists(select 1 from lemma_life.browser_v3_commands s
          where (s.user_id,s.command_id)=(p_owner,wire.screenshot_command) and s.private_step) then
        record_steps := jsonb_build_object('record_steps',true,'private_step',true);
      else
        record_steps := jsonb_build_object('record_steps',true,'screenshot_path',
        'browser-screens/' || p_owner::text || '/' || call.session_id::text || '/' || wire.screenshot_command::text || '.jpg');
      end if;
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

create or replace function public.life_security_browser_details(p_expected_owner uuid,p_ids uuid[])
returns jsonb language plpgsql stable security definer set search_path = '' as $$
declare
  owner_id uuid := lemma_life.require_owner(p_expected_owner);
  rows jsonb;
begin
  if p_ids is null or pg_catalog.cardinality(p_ids) > 100 then
    raise exception 'Invalid audit page' using errcode = '22023';
  end if;
  with receipts as (
    select r.id,r.request_key,r.position from lemma_life.mcp_browser_step_receipts r
      where r.user_id = owner_id and r.id = any(p_ids)
    union all
    select r.id,r.request_key,r.position from lemma_life.mcp_browser_safety_receipts r
      where r.user_id = owner_id and r.id = any(p_ids) and r.event is null
  ), details as (
    select r.id,d.kind,d.detail,d.screenshot_path from receipts r
      join lemma_life.browser_step_details d
        on (d.user_id,d.request_key,d.position) = (owner_id,r.request_key,r.position)
    union all
    select b.request_key,'screenshot','{}'::jsonb,
      'browser-screens/' || owner_id::text || '/' || b.session_id::text || '/' || b.command_id::text || '.jpg'
      from lemma_life.browser_calls b
      join public.life_device_results r on (r.user_id,r.command_id) = (b.user_id,b.command_id)
      join public.life_grant_uses g on (g.user_id,g.request_key) = (b.user_id,b.request_key)
      join lemma_life.mcp_call_details a on (a.user_id,a.request_key) = (b.user_id,b.request_key)
      where b.user_id = owner_id and b.request_key = any(p_ids)
        and not exists(select 1 from lemma_life.browser_v3_commands v
          where (v.user_id,v.command_id)=(b.user_id,b.command_id) and v.private_step)
        and b.operation = 'screenshot' and b.released_at is not null
        and a.outcome = 'done' and r.outcome = 'done' and r.payload->>'kind' = 'screenshot'
  )
  select coalesce(pg_catalog.jsonb_agg(pg_catalog.to_jsonb(d)),'[]'::jsonb) into rows from details d;
  return rows;
end
$$;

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
  delete from lemma_life.drive_browser_bindings where created_at<=now_at-interval '3 minutes';
  delete from lemma_life.drive_browser_handoff where created_at<=now_at-interval '3 minutes';
  if p_finish is true or to_regclass('storage.objects') is null then return jsonb_build_object('paths',paths); end if;
  for candidate in select o.name from storage.objects o left join public.life_owner_captures c on c.image_path = o.name
    where o.bucket_id = 'owner-captures'
      and ((o.name ~ '^[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}/[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}$'
      and ((not c.pinned and c.expires_at <= now_at) or (c.id is null and o.created_at <= now_at - interval '1 hour'))
      ) or (o.name ~ '^browser-screens/[0-9a-f-]{36}/[0-9a-f-]{36}/[0-9a-f-]{36}\.jpg$'
        and o.created_at <= now_at - interval '24 hours')
       or (o.name ~ '^browser-private/[0-9a-f-]{36}/[0-9a-f-]{36}/[0-9a-f-]{36}\.jpg$'
        and o.created_at <= now_at - interval '3 minutes'))
    order by (o.name like 'browser-private/%') desc,o.created_at,o.name limit 100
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

-- Reuse the existing secret-authenticated worker and Storage API. A
-- three-minute threshold allows a scheduling interval and request time.
do $jobs$
begin
 if to_regnamespace('cron') is not null then
  perform cron.schedule('lemma-drive-private-cleanup','* * * * *','select lemma_life.kick_cobrowse_cleanup()');
 end if;
end
$jobs$;
