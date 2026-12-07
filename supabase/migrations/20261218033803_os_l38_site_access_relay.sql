-- Keep the existing OS-L18 endpoints, transport checks and wire shapes for ordinary commands.
create or replace function lemma_life.live_phone_command(p_owner uuid,p_command uuid,p_for_result boolean default false)
returns public.life_device_commands language plpgsql set search_path = '' as $$
declare
  command public.life_device_commands;
  binding record;
  after_release boolean := false;
  session public.life_browser_sessions;
  site_request lemma_life.site_access_requests;
  revocation lemma_life.site_access_revocations;
  delivery lemma_life.site_access_revoke_deliveries;
  sync lemma_life.site_access_syncs;
  request_client uuid;
  request_binding lemma_life.browser_bindings;
begin
  perform 1 from public.life_policy where user_id = p_owner and enabled for share;
  if not found then return null; end if;
  select c.* into command from public.life_device_commands c
    join public.life_policy p on (p.user_id,p.generation) = (c.user_id,c.generation)
    where (c.user_id,c.id) = (p_owner,p_command) and c.status in ('queued','claimed','done') and c.expires_at > clock_timestamp();
  if not found then return null; end if;
  -- Revoking a device locks its key before cancelling its commands.
  perform 1 from public.life_device_keys d where (d.user_id,d.app_device_id,d.id) =
    (p_owner,command.device_id,command.device_key_id) and d.purpose = 'device' and d.revoked_at is null for share;
  if not found then return null; end if;
  select * into command from public.life_device_commands c
    where (c.user_id,c.id) = (p_owner,p_command) and c.status in ('queued','claimed','done') and c.expires_at > clock_timestamp()
    for no key update;
  if not found then return null; end if;

  if not exists (select 1 from public.app_devices d where (d.user_id,d.id,d.platform) = (p_owner,command.device_id,'android')) then
    return null;
  end if;
  select d.* into delivery from lemma_life.site_access_revoke_deliveries d
    where (d.user_id,d.command_id,d.phone_id) = (p_owner,p_command,command.device_id);
  if found then
    select r.* into revocation from lemma_life.site_access_revocations r where (r.user_id,r.id) = (p_owner,delivery.operation_id);
    if command.kind <> 'attach' or command.grant_id is not null or delivery.device_key_id <> command.device_key_id
      or delivery.retired_at is not null or command.args->>'operation_id' is distinct from revocation.id::text
      or (delivery.confirmed_at is not null and (not p_for_result or command.status <> 'done')) then return null; end if;
    return command;
  end if;
  select s.* into sync from lemma_life.site_access_syncs s where (s.user_id,s.command_id,s.phone_id) = (p_owner,p_command,command.device_id);
  if found then
    if command.kind <> 'attach' or command.grant_id is not null or command.session_id is not null or command.args <> '{}'::jsonb
      or not exists (select 1 from public.life_device_keys r where (r.user_id,r.id,r.purpose) = (p_owner,sync.rules_key_id,'rules')
        and r.revoked_at is null and r.key_id = sync.rules_key_ref and r.installed_defaults_revision = sync.defaults_revision) then return null; end if;
    return command;
  end if;

  -- Each phone waits for its own installed block; retired phones cannot hold
  -- another enrolled phone after that phone has acknowledged its delivery.
  -- Newly enrolled phones must also receive an existing installed block.
  if not p_for_result and exists (select 1 from lemma_life.site_access_revocations r where r.user_id = p_owner and
    ((r.confirmed_at is null and r.grant_id is not null and r.phone_id = command.device_id) or
      (r.grant_id is null and not lemma_life.site_access_restored(p_owner,r.origin,r.revoked_at)
        and not exists (select 1 from lemma_life.site_access_revocations newer where
          (newer.user_id,newer.origin) = (r.user_id,r.origin) and newer.grant_id is null and newer.revoked_at > r.revoked_at)
        and not exists (select 1 from lemma_life.site_access_revoke_deliveries d where
          (d.user_id,d.operation_id,d.device_key_id) = (p_owner,r.id,command.device_key_id) and d.confirmed_at is not null)))) then return null; end if;

  select r.* into site_request from lemma_life.site_access_requests r where (r.user_id,r.command_id) = (p_owner,p_command);
  if found then
    if command.kind <> 'tab' or command.session_id is distinct from site_request.session_id
      or command.args->>'request_id' is distinct from site_request.request_id::text
      or (site_request.answer is not null and (not p_for_result or command.status <> 'done')) then return null; end if;
    select c.oauth_client_id into request_client from public.life_clients c
      where (c.user_id,c.id) = (p_owner,site_request.client_id);
    if (lemma_life.mcp_actor(p_owner,request_client,site_request.auth_session_id,
      ceil(extract(epoch from command.expires_at))::bigint)).status is distinct from 'active' then return null; end if;
    request_binding := lemma_life.site_access_binding(p_owner,site_request.client_id,request_client,site_request.auth_session_id,
      site_request.session_id,p_for_result and command.status in ('claimed','done'));
    if (request_binding.attachment_version,request_binding.grant_id) is distinct from
      (site_request.attachment_version,command.grant_id) then return null; end if;
    return command;
  end if;

  -- The result can arrive between the last poll and HTTP release. Once
  -- its claim deadline has passed, only the signed owner-settlement path is live.
  if p_for_result and command.kind = 'act' and command.status = 'claimed' then
    update lemma_life.browser_owner_waits w set waiting = true from lemma_life.browser_calls b
      where (b.user_id,b.command_id) = (p_owner,p_command) and (w.user_id,w.request_key) = (b.user_id,b.request_key)
        and b.released_at is null and not w.waiting and w.claim_until <= clock_timestamp();
  end if;
  if command.kind = 'lookup' then
    select t.client_id,t.grant_id,t.calling_session,t.id as session_id,'life.lookup' as scope
      into binding from lemma_life.lookup_tasks t where (t.user_id,t.id) = (p_owner,p_command)
        and t.cancelled_at is null and t.recipe_ref = command.args->>'recipe_id'
        and lemma_life.lookup_recipe_current(t);
  else
    select b.client_id,b.grant_id,b.calling_session,b.session_id,b.scope,b.released_at
      into binding from lemma_life.browser_calls b
        join lemma_life.browser_attachment_versions v on (v.user_id,v.session_id,v.version) =
          (b.user_id,b.session_id,b.attachment_version)
        left join lemma_life.browser_owner_waits w on (w.user_id,w.request_key) = (b.user_id,b.request_key)
      where (b.user_id,b.command_id) = (p_owner,p_command) and (
        (b.released_at is null and (w.request_key is null or w.claim_until > clock_timestamp())) or
        (p_for_result and w.waiting and command.status in ('claimed','done')));
    if found then after_release := binding.released_at is not null; end if;
  end if;
  if not found or command.grant_id is distinct from binding.grant_id then return null; end if;
  select s.* into session from public.life_browser_sessions s
    where (s.user_id,s.id,s.device_id,s.device_key_id,s.generation) =
      (p_owner,binding.session_id,command.device_id,command.device_key_id,command.generation)
      and (s.client_id = binding.client_id or (command.kind = 'attach' and s.client_id is null))
      and (command.kind <> 'lookup' or (s.mode = 'lookup' and s.state = 'active'))
      and (not after_release or s.state = 'active') and s.ended_at is null and s.expires_at > clock_timestamp() for share;
  if not found then return null; end if;
  if command.kind = 'act' and command.status in ('claimed','done') and session.state in ('paused','handed_over') then
    -- A takeover can interrupt a batch after a step has run. Preserve the
    -- claim for signed step results and return no work on a repeated claim.
    if not p_for_result then return null; end if;
  elsif command.kind <> 'lookup' and (
    session.state in ('paused','handed_over') or (command.kind <> 'attach' and session.state <> 'active')
    or (command.kind = 'history' and (not session.allow_history or not exists (
      select 1 from lemma_life.browser_bindings b where (b.user_id,b.session_id,b.client_id) =
        (p_owner,session.id,binding.client_id) and b.allow_history)))
  ) then
    update public.life_device_commands set status = 'cancelled'
      where (user_id,id) = (p_owner,p_command) and status in ('queued','claimed');
    return null;
  end if;
  if not exists (select 1 from public.life_clients c where (c.user_id,c.id) = (p_owner,binding.client_id)
    and (lemma_life.mcp_actor(p_owner,c.oauth_client_id,binding.calling_session,ceil(extract(epoch from command.expires_at))::bigint)).status = 'active'
    and lemma_life.grant_allows(p_owner,c.id,binding.grant_id,binding.scope,c.oauth_client_id,binding.calling_session)) then
    return null;
  end if;
  return command;
end
$$;

create or replace function lemma_life.phone_command_json(c public.life_device_commands)
returns jsonb language sql stable strict set search_path = '' as $$
  select jsonb_strip_nulls(jsonb_build_object('kind',wire.kind,
    'protocol_version',c.protocol_version,
    'command_id',c.id,'device_id',c.device_id,'session_id',c.session_id,'correlation_id',c.correlation_id,'args',c.args,
    'issued_at',to_char(c.issued_at at time zone 'UTC','YYYY-MM-DD"T"HH24:MI:SS"Z"'),
    'expires_at',to_char(c.expires_at at time zone 'UTC','YYYY-MM-DD"T"HH24:MI:SS"Z"')))
  from (select case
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
  return result;
end
$$;
