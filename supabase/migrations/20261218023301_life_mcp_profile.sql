-- Life MCP uses service-role RPCs. OAuth callers never receive Data API table access.
set search_path = lemma_life, pg_catalog;
-- Keep caller payloads intact and owner review context outside the public row shape.
create table mcp_proposal_context (
  user_id uuid not null,
  proposal_id uuid not null,
  context jsonb not null check (pg_catalog.jsonb_typeof(context) = 'object'),
  primary key (user_id,proposal_id),
  foreign key (user_id,proposal_id) references public.life_proposals(user_id,id) on delete cascade
);
revoke all on table mcp_proposal_context from public, anon, authenticated, service_role;
create table mcp_call_details (
  user_id uuid not null,
  request_key uuid not null,
  tool text not null,
  operation text,
  outcome text not null,
  session_id uuid,
  primary key (user_id,request_key),
  foreign key (user_id,request_key) references public.life_grant_uses(user_id,request_key) on delete cascade
);
revoke all on table mcp_call_details from public, anon, authenticated, service_role;
create table connection_revocations (
  user_id uuid not null,
  client_id uuid not null,
  revoked_at timestamptz not null,
  reconnected_at timestamptz,
  primary key (user_id,client_id),
  foreign key (user_id,client_id) references public.life_clients(user_id,id) on delete cascade
);
create table mcp_reconnected_sessions (
  user_id uuid not null,
  client_id uuid not null,
  auth_session_id uuid not null,
  revoked_at timestamptz not null,
  primary key (user_id,client_id,auth_session_id),
  foreign key (user_id,client_id) references connection_revocations(user_id,client_id) on delete cascade
);
revoke all on table connection_revocations,mcp_reconnected_sessions from public, anon, authenticated, service_role;
-- Keep the redaction decision when a mail observation loses its credential cue.
create table mcp_mail_redactions (
  user_id uuid not null references auth.users(id) on delete cascade,
  dedupe_key_hash bytea not null,
  primary key (user_id,dedupe_key_hash)
);
revoke all on table mcp_mail_redactions from public, anon, authenticated, service_role;
create table mcp_rate_windows (
  user_id uuid not null,
  client_id uuid not null,
  window_start timestamptz not null,
  calls integer not null check (calls between 1 and 120),
  primary key (user_id,client_id),
  foreign key (user_id,client_id) references public.life_clients(user_id,id) on delete cascade
);
revoke all on table mcp_rate_windows from public, anon, authenticated, service_role;
create table mcp_phone_activity (
  user_id uuid not null,
  device_key_id uuid not null,
  seen_at timestamptz not null check (pg_catalog.isfinite(seen_at)),
  primary key (user_id,device_key_id),
  foreign key (user_id,device_key_id) references public.life_device_keys(user_id,id) on delete cascade
);
revoke all on table mcp_phone_activity from public, anon, authenticated, service_role;
reset search_path;

create function public.life_proposal_context(p_id uuid)
returns jsonb language plpgsql stable security definer set search_path = '' as $$
declare
  owner_id uuid := lemma_life.first_party_owner();
begin
  if owner_id is null then raise exception 'First-party Life owner required' using errcode = '42501'; end if;
  return (select c.context from lemma_life.mcp_proposal_context c
    where (c.user_id,c.proposal_id) = (owner_id,p_id));
end
$$;
revoke all on function public.life_proposal_context(uuid) from public, anon, authenticated, service_role;
grant execute on function public.life_proposal_context(uuid) to authenticated;

create function lemma_life.mcp_actor(p_owner uuid,p_oauth_client uuid,p_auth_session uuid,p_expires_at bigint)
returns public.life_clients language plpgsql security definer set search_path = '' as $$
declare
  actor public.life_clients;
begin
  -- Resolve managed Auth sessions only when the MCP gateway checks a caller.
  select c.user_id,c.id,c.oauth_client_id,c.label,
    case when v.revoked_at is not null and allowed.auth_session_id is null then 'disabled' else c.status end
  into actor
  from public.life_clients c
  join auth.sessions s on (s.user_id,s.oauth_client_id,s.id) = (c.user_id,c.oauth_client_id,p_auth_session)
  join auth.oauth_clients a on a.id = c.oauth_client_id and a.deleted_at is null
  left join lemma_life.connection_revocations v on (v.user_id,v.client_id) = (c.user_id,c.id)
  left join lemma_life.mcp_reconnected_sessions allowed on (allowed.user_id,allowed.client_id,allowed.auth_session_id,allowed.revoked_at)
    = (c.user_id,c.id,s.id,v.revoked_at)
  where (c.user_id,c.oauth_client_id) = (p_owner,p_oauth_client)
    and p_expires_at > extract(epoch from pg_catalog.clock_timestamp())
    and (s.not_after is null or s.not_after > pg_catalog.clock_timestamp())
  for share of c,s,a;
  if not found then return null; end if;
  return actor;
end
$$;
revoke all on function lemma_life.mcp_actor(uuid,uuid,uuid,bigint) from public, anon, authenticated, service_role;

create function lemma_life.mcp_grant(p_actor public.life_clients, p_scope text, p_auth_session uuid)
returns uuid language sql security definer set search_path = '' as $$
  select g.id from public.life_grants g
  join public.life_policy p on p.user_id = g.user_id and p.generation = g.generation
  where (g.user_id,g.client_id,g.scope) = (p_actor.user_id,p_actor.id,p_scope)
    and p_actor.status = 'active'
    and g.revoked_at is null and g.issued_at <= pg_catalog.clock_timestamp() and g.expires_at > pg_catalog.clock_timestamp()
    and lemma_life.grant_allows(p_actor.user_id,p_actor.id,g.id,p_scope,p_actor.oauth_client_id,p_auth_session)
  order by g.expires_at desc,g.id
  limit 1
$$;
revoke all on function lemma_life.mcp_grant(public.life_clients,text,uuid) from public, anon, authenticated, service_role;

create function lemma_life.mcp_receipt(p_actor public.life_clients,p_request uuid,p_scope text,p_grant uuid,
  p_tool text,p_operation text,p_outcome text)
returns void language plpgsql security definer set search_path = '' as $$
begin
  -- The old receipt decision is about whether a scoped grant was exercised. The
  -- companion fields describe the call, including scope-neutral status and Stop.
  insert into public.life_grant_uses(user_id,request_key,client_id,grant_id,scope,decision)
    values (p_actor.user_id,p_request,p_actor.id,p_grant,p_scope,
      case when p_grant is not null then 'served' else 'denied' end);
  insert into lemma_life.mcp_call_details(user_id,request_key,tool,operation,outcome)
    values (p_actor.user_id,p_request,p_tool,p_operation,p_outcome);
end
$$;
revoke all on function lemma_life.mcp_receipt(public.life_clients,uuid,text,uuid,text,text,text)
  from public, anon, authenticated, service_role;

create function public.life_mcp_registered(p_owner uuid,p_oauth_client uuid)
returns jsonb language sql stable security definer set search_path = '' as $$
  select jsonb_build_object('registered',exists (select 1 from public.life_clients c
    where (c.user_id,c.oauth_client_id) = (p_owner,p_oauth_client)))
$$;
revoke all on function public.life_mcp_registered(uuid,uuid) from public, anon, authenticated, service_role;
grant execute on function public.life_mcp_registered(uuid,uuid) to service_role;

create function lemma_life.mcp_tool_scope(p_tool text,p_operation text,p_lookup_status boolean)
returns text language sql immutable set search_path = '' as $$
  select case
    when p_lookup_status is null or (p_lookup_status and (p_tool,p_operation) is distinct from ('access','status')) then null
    when p_operation is not null and not case p_tool
      when 'access' then p_operation in ('status','stop','watch','drive','lookup')
      when 'browser_act' then p_operation = 'act'
      when 'browser_read' then p_operation in ('attach','next','snapshot','tabs','history')
      when 'lookup' then p_operation in ('task_get','task_update','task_cancel')
      else false end then null
    when p_lookup_status or (p_tool,p_operation) = ('access','lookup') then 'life.lookup'
    when (p_tool,p_operation) = ('access','watch') then 'life.watch'
    else case p_tool
    when 'access' then 'life.browser' when 'browser_act' then 'life.browser' when 'browser_read' then 'life.browser'
    when 'life_context' then 'life.context.read' when 'life_get' then 'life.items.read' when 'life_search' then 'life.items.read'
    when 'lookup' then 'life.lookup' when 'propose' then 'life.propose'
    end end
$$;
revoke all on function lemma_life.mcp_tool_scope(text,text,boolean) from public, anon, authenticated, service_role;

-- Admit each tool call once, before any business dispatch or transport polling.
-- The serving transaction still checks the grant and records its own outcome.
create function public.life_mcp_admit(p_owner uuid,p_oauth_client uuid,p_auth_session uuid,p_expires_at bigint,
  p_request_key uuid,p_tool text,p_valid_arguments boolean,p_stop boolean,p_operation text default null,p_lookup_status boolean default false)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare
  actor public.life_clients;
  calls_used integer;
  outcome text := 'allowed';
  scope_name text := lemma_life.mcp_tool_scope(p_tool,p_operation,p_lookup_status);
begin
  if p_request_key is null or p_valid_arguments is null or p_stop is null
    or scope_name is null or (not p_valid_arguments and p_operation is not null)
    or (p_tool = 'lookup' and p_operation is not null)
    or (p_stop and (p_tool <> 'access' or p_operation is distinct from 'stop' or not p_valid_arguments)) then
    raise exception 'Invalid Life admission' using errcode = '22023';
  end if;
  select * into actor from lemma_life.mcp_actor(p_owner,p_oauth_client,p_auth_session,p_expires_at);
  if actor.id is null then return '{"outcome":"denied"}'::jsonb; end if;
  if actor.status <> 'active' then
    outcome := 'denied';
  elsif not p_stop then
    insert into lemma_life.mcp_rate_windows as w(user_id,client_id,window_start,calls)
      values (actor.user_id,actor.id,pg_catalog.date_trunc('minute',pg_catalog.clock_timestamp(),'UTC'),1)
      on conflict (user_id,client_id) do update set
        window_start = greatest(w.window_start,excluded.window_start),
        calls = case when w.window_start < excluded.window_start then 1 else w.calls + 1 end
      where w.window_start < excluded.window_start or w.calls < 120
      returning calls into calls_used;
    if calls_used is null then outcome := 'rate_limited';
    elsif not p_valid_arguments then outcome := 'invalid_arguments';
    end if;
  end if;
  if outcome <> 'allowed' then
    perform lemma_life.mcp_receipt(actor,p_request_key,scope_name,null,p_tool,p_operation,outcome);
  end if;
  return pg_catalog.jsonb_build_object('outcome',outcome);
end
$$;
revoke all on function public.life_mcp_admit(uuid,uuid,uuid,bigint,uuid,text,boolean,boolean,text,boolean)
  from public, anon, authenticated, service_role;
grant execute on function public.life_mcp_admit(uuid,uuid,uuid,bigint,uuid,text,boolean,boolean,text,boolean) to service_role;

-- The gateway calls this only when a verified caller's invocation ended in a denial.
-- A lost session can prevent the serving transaction from resolving an actor.
create function public.life_mcp_record_denial(p_owner uuid,p_oauth_client uuid,p_request_key uuid,
  p_tool text,p_operation text,p_lookup_status boolean,p_outcome text)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare
  audit_client_id uuid;
  scope_name text := lemma_life.mcp_tool_scope(p_tool,p_operation,p_lookup_status);
begin
  if p_request_key is null or scope_name is null or p_outcome is null or p_outcome not in ('denied','expired') then
    raise exception 'Invalid Life terminal denial' using errcode = '22023';
  end if;
  select c.id into audit_client_id from public.life_clients c
    where (c.user_id,c.oauth_client_id) = (p_owner,p_oauth_client) for key share;
  if not found then return '{"recorded":false}'::jsonb; end if;

  -- Preserve any receipt already committed by the serving transaction.
  with appended as (
    insert into public.life_grant_uses(user_id,request_key,client_id,grant_id,scope,decision)
      values (p_owner,p_request_key,audit_client_id,null,scope_name,'denied')
      on conflict (user_id,request_key) do nothing returning user_id,request_key
  )
  insert into lemma_life.mcp_call_details(user_id,request_key,tool,operation,outcome)
    select user_id,request_key,p_tool,p_operation,p_outcome from appended;
  return jsonb_build_object('recorded',found or exists (
    select 1 from public.life_grant_uses u join lemma_life.mcp_call_details d using (user_id,request_key)
    where (u.user_id,u.request_key,u.client_id) = (p_owner,p_request_key,audit_client_id)));
end
$$;
revoke all on function public.life_mcp_record_denial(uuid,uuid,uuid,text,text,boolean,text)
  from public, anon, authenticated, service_role;
grant execute on function public.life_mcp_record_denial(uuid,uuid,uuid,text,text,boolean,text) to service_role;

-- Use the same Vault and pg_net setup as push_kick. PostgreSQL commits the
-- policy change before pg_net can send its queued request.
create function lemma_life.kick_life_stop_push(p_owner uuid,p_epoch bigint)
returns void language plpgsql security definer set search_path = '' as $$
declare
  secret text;
begin
  if to_regprocedure('net.http_post(text,jsonb,jsonb,jsonb,integer)') is null
    or to_regclass('vault.decrypted_secrets') is null then return; end if;
  execute 'select decrypted_secret from vault.decrypted_secrets where name = $1' into secret using 'push_shared_secret';
  if secret is null then return; end if;
  perform net.http_post(url := 'https://yemqnhnztlbyxmjxidis.supabase.co/functions/v1/push',
    headers := jsonb_build_object('Content-Type','application/json','x-push-secret',secret),
    body := jsonb_build_object('lifeStop',jsonb_build_object('owner',p_owner,'epoch',p_epoch::text)),
    timeout_milliseconds := 5000);
exception when others then null;
end
$$;
revoke all on function lemma_life.kick_life_stop_push(uuid,bigint) from public,anon,authenticated,service_role;

create function public.life_push_stop(p_owner uuid,p_epoch text)
returns boolean language sql stable security definer set search_path = '' as $$
  select exists (select 1 from public.life_policy where user_id = p_owner and generation::text = p_epoch
    and not enabled and stopped_at is not null)
$$;
revoke all on function public.life_push_stop(uuid,text) from public,anon,authenticated,service_role;
grant execute on function public.life_push_stop(uuid,text) to service_role;

-- Both the app and the OAuth profile Stop the current policy generation through
-- the same implementation. Callers establish identity before entering it.
create function lemma_life.stop_for_owner(p_owner uuid)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare
  policy public.life_policy;
  stopped timestamptz;
begin
  insert into public.life_policy(user_id) values (p_owner) on conflict (user_id) do nothing;
  select * into strict policy from public.life_policy where user_id = p_owner for update;
  if policy.enabled or policy.stopped_at is null or exists (
    select 1 from public.life_access_requests where user_id = p_owner and decision = 'pending'
  ) then
    stopped := pg_catalog.clock_timestamp();
    update public.life_policy set enabled = false,generation = generation + 1,stopped_at = stopped
      where user_id = p_owner returning * into policy;
    update public.life_grants set revoked_at = stopped
      where user_id = p_owner and revoked_at is null and expires_at > stopped;
    update public.life_access_requests set decision = 'cancelled',decided_at = stopped
      where user_id = p_owner and decision = 'pending';
    with ended as (
      update public.life_browser_sessions set ended_at = stopped,end_reason = 'stopped'
      where user_id = p_owner and ended_at is null returning id
    )
    insert into public.life_browser_events(user_id,session_id,kind,created_at)
      select p_owner,id,'stopped',stopped from ended;
    update public.life_device_commands set cancelled_at = stopped
      where user_id = p_owner and status in ('queued','claimed') and expires_at > stopped
        and not exists (select 1 from public.life_device_results r
          where (r.user_id,r.command_id) = (life_device_commands.user_id,life_device_commands.id));
    perform lemma_life.kick_life_stop_push(p_owner,policy.generation);
  end if;
  return pg_catalog.jsonb_build_object('generation',policy.generation,'stopped_at',policy.stopped_at);
end
$$;
revoke all on function lemma_life.stop_for_owner(uuid) from public, anon, authenticated, service_role;

create or replace function lemma_life.stop_all()
returns jsonb language plpgsql security definer set search_path = '' as $$
declare
  owner_id uuid := lemma_life.first_party_owner();
begin
  if owner_id is null then raise exception 'First-party Life owner required' using errcode = '42501'; end if;
  return lemma_life.stop_for_owner(owner_id);
end
$$;

-- The owner stores the original text. Omit records with credential cues at
-- the MCP boundary, before text is shortened, searched or returned.
create function lemma_life.mcp_sensitive_text(p_text text)
returns boolean language sql immutable strict set search_path = '' as $$
  select content ~* (
    $cue$\m(passwords?|passphrases?|pass[[:space:]-]*codes?|(?:otp|pin)(?:[[:space:]-]*code)?s?|cvv2?s?|cvc2?s?|cids?|$cue$ ||
    $cue$(?:one[[:space:]-]*time|single[[:space:]-]*use)[[:space:]-]*(?:password|code|pin)s?|$cue$ ||
    $cue$(?:verification|authentication|confirmation|security|login|sign[[:space:]-]*in|2fa|mfa)[[:space:]-]*codes?|$cue$ ||
    $cue$codes?[[:space:]-]+(?:to|for)[[:space:]-]+(?:verifying|verify|log[[:space:]-]*in|sign[[:space:]-]*in|$cue$ ||
    $cue$(?:(?:complete|completing|finish|finishing)[[:space:]-]+)?(?:(?:the|your)[[:space:]-]+)?$cue$ ||
    $cue$(?:(?:two|2|multi)[[:space:]-]*factor[[:space:]-]+auth(?:entication)?|2fa|mfa))|$cue$ ||
    $cue$card[[:space:]-]*(?:number|details|expiry|expiration)|card[[:space:]-]*holder[[:space:]-]*name)(?:\M|(?=[0-9]))$cue$
  )
    -- Short values can be credentials when presented as a code, whatever the stated purpose.
    or content ~* (
      $prompt$\m(?:enter|type|input|submit|use|using)[[:space:]:=-]+(?:(?:the|your|this|following)[[:space:]-]+){0,2}$prompt$ ||
      $prompt$(?:(?:codes?|number)[[:space:]:=-]+)?$prompt$ || code_value ||
      $prompt$|\mcodes?\M[^.!?]{0,48}$prompt$ || code_value ||
      '|' || code_value || $prompt$[^.!?]{0,48}\mcodes?\M$prompt$
    )
    -- Match a password in URI userinfo ahead of the host, using the original text.
    or p_text ~* (
      $uri$\m[a-z][a-z0-9+.-]*://[^[:space:][:cntrl:]/?#:@<>"\\]*:$uri$ ||
      $uri$[^[:space:][:cntrl:]/?#@<>"\\]+@[^[:space:][:cntrl:]/?#@<>"\\]$uri$
    )
    -- Credential parameters on authentication URLs and explicitly labeled sign-in links.
    or p_text ~* (
      $link$\mhttps?://[^[:space:][:cntrl:]<>"'\\]+[?&#](?:(?:access|refresh|id|login|signin)[_-]?token|token[_-]?hash|oobcode)=[^&#[:space:]<>"'\\]+$link$ ||
      $link$|\mhttps?://[^/?#[:space:]<>"'\\]+/(?:[^/?#[:space:]<>"'\\]+/){0,6}(?:sign[._-]?in|log[._-]?in|verify|confirm|magic[._-]?link|passwordless)$link$ ||
      $link$(?:[/?#][^[:space:]<>"'\\]{0,240})?[?&#](?:token|code|otp|ticket|hash)=[^&#[:space:]<>"'\\]+$link$
    )
    or content ~* (
      $label$\m(?:(?:one[[:space:]-]*time|single[[:space:]-]*use|magic|passwordless)[[:space:]-]+)?$label$ ||
      $label$(?:(?:sign[[:space:]-]*in|log[[:space:]-]*in)[[:space:]-]+links?|$label$ ||
      $label$(?:one[[:space:]-]*time|single[[:space:]-]*use|magic|passwordless)[[:space:]-]+links?)\M[^.!?]{0,48}\mhttps?://$label$
    )
    or content ~ $card$(^|[^[:alnum:]])(?:[0-9][ -]?){12,18}[0-9]($|[^[:alnum:]])$card$
  from (select pg_catalog.translate(p_text,U&'_\00A0\202F\2010\2011\2012\2013\2014\2212','   ------') as content,
    $value$\m(?:[0-9]{4,8}|[0-9]{3}[ -][0-9]{3}|(?=[a-z0-9]{0,9}[0-9])(?=[a-z0-9]{0,9}[a-z])[a-z0-9]{6,10})\M$value$ as code_value
  ) cues
$$;
revoke all on function lemma_life.mcp_sensitive_text(text) from public, anon, authenticated, service_role;

create function lemma_life.retain_mcp_mail_redaction()
returns trigger language plpgsql security definer set search_path = '' as $$
begin
  if lemma_life.mcp_sensitive_text(pg_catalog.concat_ws(' ',old.subject,old.snippet)) then
    -- An account cascade has already removed the owner when it deletes mail.
    insert into lemma_life.mcp_mail_redactions(user_id,dedupe_key_hash)
      select u.id,pg_catalog.sha256(pg_catalog.convert_to(old.dedupe_key,'UTF8'))
      from auth.users u where u.id = old.user_id
      on conflict do nothing;
  end if;
  return null;
end
$$;
revoke all on function lemma_life.retain_mcp_mail_redaction() from public, anon, authenticated, service_role;
create trigger life_mail_retains_mcp_redaction
  after update of subject,snippet,dedupe_key or delete on public.life_mail_messages
  for each row execute function lemma_life.retain_mcp_mail_redaction();

create function lemma_life.mcp_capture_text(payload jsonb)
returns text language sql immutable strict set search_path = '' as $$
  select case payload->>'type' when 'text' then payload->>'text' when 'url' then payload->>'url' end
$$;
revoke all on function lemma_life.mcp_capture_text(jsonb) from public, anon, authenticated, service_role;

create function lemma_life.mcp_items(p_owner uuid,p_at timestamptz)
returns table(kind text,id uuid,title text,snippet text,at timestamptz,category text,sensitivity text,source text,search_text text)
language sql stable set search_path = '' as $$
  select k.kind,a.id,a.title,left(a.summary,200),a.occurred_at,null::text,'personal',coalesce(s.kind,a.kind),a.summary
  from public.life_activity_items a left join public.life_sources s on (s.user_id,s.id) = (a.user_id,a.source_id)
  cross join (values ('activity'),('page')) k(kind)
  where a.user_id = p_owner and not a.dismissed and a.expires_at > p_at
    and (k.kind = 'activity' or a.kind = 'web')
    and not lemma_life.mcp_sensitive_text(concat_ws(' ',a.title,a.summary))
    -- A mail copy needs a live source with the same subject. Its sensitive
    -- cue may appear only in the mail snippet, even when Activity deduped to another kind.
    and (a.kind <> 'mail' or exists (select 1 from public.life_mail_messages m
      where (m.user_id,m.dedupe_key,m.subject) = (a.user_id,a.dedupe_key,a.title) and m.expires_at > p_at))
    and not exists (select 1 from lemma_life.mcp_mail_redactions r
      where (r.user_id,r.dedupe_key_hash) = (a.user_id,pg_catalog.sha256(pg_catalog.convert_to(a.dedupe_key,'UTF8'))))
    and not exists (select 1 from public.life_mail_messages m
      where (m.user_id,m.dedupe_key) = (a.user_id,a.dedupe_key)
        and lemma_life.mcp_sensitive_text(concat_ws(' ',m.subject,m.snippet)))
  union all
  select 'mail',m.id,m.subject,m.snippet,m.received_at,null::text,'private',coalesce(s.kind,'mail'),m.snippet
  from public.life_mail_messages m left join public.life_sources s on (s.user_id,s.id) = (m.user_id,m.source_id)
  where m.user_id = p_owner and m.expires_at > p_at
    and not lemma_life.mcp_sensitive_text(concat_ws(' ',m.subject,m.snippet))
    and not exists (select 1 from lemma_life.mcp_mail_redactions r
      where (r.user_id,r.dedupe_key_hash) = (m.user_id,pg_catalog.sha256(pg_catalog.convert_to(m.dedupe_key,'UTF8'))))
  union all
  select 'memory',m.id,m.title,left(m.body,200),m.updated_at,c.label,'private','memory',m.body
  from public.memories m join public.memory_categories c on (c.user_id,c.id) = (m.user_id,m.category_id)
  where m.user_id = p_owner and c.chat_readable
    and not lemma_life.mcp_sensitive_text(concat_ws(' ',m.title,m.body,c.label))
  union all
  select 'collection',c.id,c.title,''::text,c.created_at,null::text,'personal','collection',''
  from public.life_collections c where c.user_id = p_owner
    and not lemma_life.mcp_sensitive_text(concat_ws(' ',c.title,c.columns::text))
  union all
  select 'capture',p.id,p.title,coalesce(left(c.body,200),''),p.created_at,null::text,'private','capture',c.body
  from public.life_proposals p cross join lateral (select lemma_life.mcp_capture_text(p.payload) as body) c
  where p.user_id = p_owner and p.kind = 'capture' and p.status <> 'rejected'
    and not lemma_life.mcp_sensitive_text(concat_ws(' ',p.title,c.body))
$$;
revoke all on function lemma_life.mcp_items(uuid,timestamptz) from public, anon, authenticated, service_role;

create function lemma_life.mcp_search(p_owner uuid,p_args jsonb,p_at timestamptz,p_embedding real[])
returns jsonb language plpgsql stable set search_path = '' as $$
declare
  cursor_time timestamptz;
  cursor_handle text;
  cursor_mode text;
  ranking_mode text;
  search_from timestamptz;
  search_until timestamptz;
  since_text text := p_args->>'since';
  until_text text := p_args->>'until';
  finer_than_microsecond constant text := '[.][0-9]{6}[0-9]*[1-9]';
  row_limit integer := coalesce((p_args->>'limit')::integer,20);
  query_text text := pg_catalog.lower(pg_catalog.btrim(p_args->>'query'));
  memory_only boolean := coalesce(p_args->'kinds' = '["memory"]'::jsonb,false);
  vector_available boolean := p_embedding is not null and pg_catalog.to_regtype('extensions.vector') is not null;
  candidate_limit constant integer := 120;
  result jsonb;
begin
  if (p_args ? 'since' and (pg_catalog.jsonb_typeof(p_args->'since') is distinct from 'string'
      or not pg_catalog.pg_input_is_valid(since_text,'timestamp with time zone') or since_text ~ finer_than_microsecond))
    or (p_args ? 'until' and (pg_catalog.jsonb_typeof(p_args->'until') is distinct from 'string'
      or not pg_catalog.pg_input_is_valid(until_text,'timestamp with time zone') or until_text ~ finer_than_microsecond)) then
    return '{"code":"refused"}'::jsonb;
  end if;
  search_from := since_text::timestamptz;
  search_until := until_text::timestamptz;
  if p_args ? 'cursor' then
    cursor_handle := pg_catalog.split_part(p_args->>'cursor','|',2);
    cursor_mode := nullif(pg_catalog.split_part(p_args->>'cursor','|',3),'');
    if cursor_handle !~ '^[a-z]+:[a-f0-9-]{36}$'
      or pg_catalog.regexp_count(p_args->>'cursor','[|]') not between 1 and 2
      or (cursor_mode is not null and (not memory_only or cursor_mode not in ('text','vector')))
      or not pg_catalog.pg_input_is_valid(pg_catalog.split_part(p_args->>'cursor','|',1),'timestamp with time zone')
      then return '{"code":"refused"}'::jsonb; end if;
    cursor_time := pg_catalog.split_part(p_args->>'cursor','|',1)::timestamptz;
  end if;
  if query_text = '' or row_limit not between 1 and 20 then return '{"code":"refused"}'::jsonb; end if;
  if cursor_mode = 'vector' and not vector_available then
    return '{"code":"refused","details":{"reason":"memory_rank_unavailable"}}'::jsonb;
  end if;
  if memory_only then
    ranking_mode := coalesce(cursor_mode,case when vector_available then 'vector' else 'text' end);
  end if;
  -- L23 returns up to sixty candidates from each index. Keep their blended
  -- ordering, then include the literal matches the general search already returns.
  with categories as (
    select c.id from public.memory_categories c where memory_only and p_args ? 'category'
      and c.user_id = p_owner and c.chat_readable and lower(c.label) = lower(p_args->>'category')
    union all select null::uuid where memory_only and not p_args ? 'category'
  ), memory_ranks as materialized (
    select (m.value->>'id')::uuid as id,m.position
    from categories c cross join lateral jsonb_array_elements(
      lemma_life.rank_memories(p_owner,p_args->>'query',c.id,candidate_limit,case when ranking_mode = 'vector' then p_embedding end)
    ) with ordinality as m(value,position)
  ), cursor_rank as (
    select coalesce((select r.position from memory_ranks r where 'memory:' || r.id = cursor_handle),candidate_limit+1) as position
  ), items as (
    select i.kind,i.title,i.snippet,i.at,i.category,i.sensitivity,i.source,
      i.kind || ':' || i.id as handle,coalesce(r.position,candidate_limit+1) as memory_rank
    from lemma_life.mcp_items(p_owner,p_at) i left join memory_ranks r on i.kind = 'memory' and i.id = r.id
    where (not p_args ? 'kinds' or (p_args->'kinds') ? i.kind)
      and (not p_args ? 'category' or lower(i.category) = lower(p_args->>'category'))
      and (search_from is null or i.at >= search_from) and (search_until is null or i.at <= search_until)
      and (r.id is not null or strpos(lower(i.title),query_text) > 0 or strpos(lower(i.search_text),query_text) > 0)
  ), page as (
    select i.* from items i cross join cursor_rank r
    where cursor_time is null or i.memory_rank > r.position or (i.memory_rank = r.position
      and (i.at < cursor_time or (i.at = cursor_time and i.handle collate "C" > cursor_handle collate "C")))
    order by i.memory_rank,i.at desc,i.handle collate "C" limit row_limit + 1
  ), numbered as (
    select p.*,row_number() over (order by p.memory_rank,p.at desc,p.handle collate "C") as pos from page p
  )
  select pg_catalog.jsonb_strip_nulls(pg_catalog.jsonb_build_object('items',coalesce(
    jsonb_agg(to_jsonb(n) - 'pos' - 'memory_rank' order by n.pos) filter (where n.pos <= row_limit),'[]'::jsonb),
    'untrusted',true,'nextCursor',case when count(*) > row_limit then
      max(to_char(n.at at time zone 'UTC','YYYY-MM-DD"T"HH24:MI:SS.US"Z"') || '|' || n.handle || coalesce('|' || ranking_mode,''))
        filter (where n.pos = row_limit) end))
    into result from numbered n;
  return pg_catalog.jsonb_build_object('value',result);
end
$$;
revoke all on function lemma_life.mcp_search(uuid,jsonb,timestamptz,real[]) from public, anon, authenticated, service_role;

create function lemma_life.mcp_get(p_owner uuid,p_args jsonb,p_at timestamptz)
returns jsonb language plpgsql stable set search_path = '' as $$
declare
  item jsonb;
  item_body text;
  item_id uuid;
  item_kind text := pg_catalog.split_part(p_args->>'handle',':',1);
  id_text text := pg_catalog.split_part(p_args->>'handle',':',2);
begin
  if not pg_catalog.pg_input_is_valid(id_text,'uuid') then return '{"code":"refused"}'::jsonb; end if;
  item_id := id_text::uuid;
  select to_jsonb(i) - 'id' - 'search_text' || pg_catalog.jsonb_build_object('handle',i.kind || ':' || i.id),i.search_text
    into item,item_body
    from lemma_life.mcp_items(p_owner,p_at) i where (i.id,i.kind) = (item_id,item_kind);
  if item is null then return '{"code":"refused"}'::jsonb; end if;
  if p_args->>'part' = 'body' then
    if item_kind = 'mail' then return '{"code":"needs_phone"}'::jsonb; end if;
    if item_kind in ('activity','page','memory','capture') and item_body is not null then
      item := item || pg_catalog.jsonb_build_object('body',item_body);
    elsif item_kind = 'collection' then
      item := item || pg_catalog.jsonb_build_object('rows',coalesce((
        select jsonb_agg(to_jsonb(r) - 'user_id' - 'collection_id' order by r.position)
        from (select * from public.life_collection_rows
          where (user_id,collection_id) = (p_owner,item_id)
            and not lemma_life.mcp_sensitive_text(concat_ws(' ',title,url,note,data::text,number_text::text))
          order by position limit 20) r),'[]'::jsonb));
    end if;
  end if;
  return pg_catalog.jsonb_build_object('value',pg_catalog.jsonb_build_object('item',item,'untrusted',true));
end
$$;
revoke all on function lemma_life.mcp_get(uuid,jsonb,timestamptz) from public, anon, authenticated, service_role;

-- Only the signed device-result path records native Life activity.
create function lemma_life.record_mcp_phone_activity(p_owner uuid,p_device_key_id uuid,p_at timestamptz)
returns void language sql set search_path = '' as $$
  insert into lemma_life.mcp_phone_activity as a(user_id,device_key_id,seen_at)
    values (p_owner,p_device_key_id,p_at)
    on conflict (user_id,device_key_id) do update set seen_at = excluded.seen_at
    where a.seen_at < excluded.seen_at
$$;
revoke all on function lemma_life.record_mcp_phone_activity(uuid,uuid,timestamptz) from public, anon, authenticated, service_role;

-- An app heartbeat or a recent signed Life result can establish reachability.
create function lemma_life.reachable_life_phones(p_owner uuid,p_at timestamptz)
returns table(device_id uuid) language sql stable strict set search_path = '' as $$
  select d.id from public.app_devices d join public.life_device_keys k
    on (k.user_id,k.app_device_id) = (d.user_id,d.id)
  left join lemma_life.mcp_phone_activity a on (a.user_id,a.device_key_id) = (k.user_id,k.id)
  where d.user_id = p_owner and d.platform = 'android' and k.purpose = 'device' and k.revoked_at is null
    and (d.last_seen_at between p_at - interval '30 seconds' and p_at
      or a.seen_at between p_at - interval '30 seconds' and p_at)
$$;
revoke all on function lemma_life.reachable_life_phones(uuid,timestamptz) from public, anon, authenticated, service_role;

create function lemma_life.mcp_life_context_value(p_actor public.life_clients,p_auth_session uuid,p_args jsonb,p_at timestamptz)
returns jsonb language plpgsql set search_path = '' as $$
declare
  owner_id uuid := p_actor.user_id;
  zone_name text;
  day date;
  day_start timestamptz;
  day_end timestamptz;
  wanted jsonb := coalesce(p_args->'sections','["today","activity","calendar"]'::jsonb);
  sections jsonb := '{}'::jsonb;
  items jsonb;
  section text;
  browser jsonb;
  output jsonb;
begin
  if p_args ? 'date' and (pg_catalog.jsonb_typeof(p_args->'date') is distinct from 'string'
      or not pg_catalog.pg_input_is_valid(p_args->>'date','date')) then
    return '{"code":"refused"}'::jsonb;
  end if;
  select s.time_zone into zone_name from public.settings s join pg_catalog.pg_timezone_names z on z.name = s.time_zone
    where s.user_id = owner_id;
  zone_name := coalesce(zone_name,'UTC');
  day := coalesce((p_args->>'date')::date,(p_at at time zone zone_name)::date);
  if day not between date '0001-01-01' and date '9999-12-31' then
    return '{"code":"refused"}'::jsonb;
  end if;
  -- Bound candidate times in UTC, then compare their actual local dates.
  -- Converting midnight to an instant can discard the first midnight in a fold.
  day_start := (day - 1)::timestamp at time zone 'UTC';
  day_end := (day + 2)::timestamp at time zone 'UTC';
  for section in select pg_catalog.jsonb_array_elements_text(wanted)
  loop
    case section
      when 'health' then
        select to_jsonb(h) - 'user_id' - 'updated_at' into items from public.life_health_daily h
          where (h.user_id,h.day) = (owner_id,day);
      when 'calendar' then
        select coalesce(jsonb_agg(to_jsonb(b) order by b.starts_at,b.title),'[]'::jsonb) into items
        from (select left(title,120) as title,starts_at,ends_at,kind from public.calendar_blocks
          where user_id = owner_id and status <> 'cancelled' and starts_at < day_end
            and ends_at > day_start and (starts_at at time zone zone_name)::date <= day
            -- Calendar blocks have an exclusive end, including at either midnight in a fold.
            and ((ends_at - interval '1 microsecond') at time zone zone_name)::date >= day
            and not lemma_life.mcp_sensitive_text(title)
          order by starts_at,id limit 10) b;
      when 'money' then
        items := '{"status":"denied"}'::jsonb;
      else
        select coalesce(jsonb_agg(to_jsonb(i) - 'id' - 'category' order by i.at desc,i.id),'[]'::jsonb) into items
        from (select kind,id,title,snippet,at,category,sensitivity,source from lemma_life.mcp_items(owner_id,p_at)
          where kind = (case when section = 'today' then 'activity' else section end)
            and (section = 'memory' or (at >= day_start and at < day_end and (at at time zone zone_name)::date = day))
          order by at desc,id limit 6) i;
    end case;
    sections := sections || pg_catalog.jsonb_build_object(section,items);
  end loop;
  output := pg_catalog.jsonb_build_object('asOf',p_at,'timeZone',zone_name,
    'sections',sections,'phone',pg_catalog.jsonb_build_object('reachable',
      exists (select 1 from lemma_life.reachable_life_phones(owner_id,p_at))),'untrusted',true);
  -- Browser bindings are installed by the relay migration after this profile.
  if pg_catalog.to_regclass('lemma_life.browser_bindings') is not null then
    select pg_catalog.jsonb_build_object('session',s.id,'kind',s.mode,'state',s.state) into browser
    from lemma_life.browser_bindings b join public.life_browser_sessions s on
      (s.user_id,s.id,s.client_id) = (b.user_id,b.session_id,b.client_id)
    join public.life_policy p on (p.user_id,p.generation) = (s.user_id,s.generation)
    join lemma_life.browser_attachment_versions v on (v.user_id,v.session_id,v.version) = (b.user_id,b.session_id,b.attachment_version)
    join public.life_device_keys k on (k.user_id,k.app_device_id,k.id) = (s.user_id,s.device_id,s.device_key_id)
    where (b.user_id,b.client_id) = (owner_id,p_actor.id) and p.enabled and s.ended_at is null and s.expires_at > p_at
      and s.mode in ('watch','drive') and s.state in ('active','paused','handed_over')
      and b.scope = case when s.mode = 'watch' then 'life.watch' else 'life.browser' end
      and k.purpose = 'device' and k.revoked_at is null
      and lemma_life.grant_allows(owner_id,p_actor.id,b.grant_id,b.scope,p_actor.oauth_client_id,p_auth_session)
    order by s.started_at desc,s.id limit 1;
    if browser is not null then output := output || pg_catalog.jsonb_build_object('browser',browser); end if;
  end if;
  return pg_catalog.jsonb_build_object('value',output);
end
$$;
revoke all on function lemma_life.mcp_life_context_value(public.life_clients,uuid,jsonb,timestamptz)
  from public, anon, authenticated, service_role;

create function public.life_mcp_call(p_owner uuid,p_oauth_client uuid,p_auth_session uuid,p_expires_at bigint,
  p_request_key uuid,p_tool text,p_args jsonb,p_embedding real[] default null)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare
  actor public.life_clients;
  policy public.life_policy;
  grant_id uuid;
  operation text := case when p_tool = 'access' then p_args->>'op' end;
  scope_name text;
  outcome jsonb;
  proposal_id uuid;
  proposal_kind text;
  decision_time timestamptz;
  available_grants jsonb;
begin
  if p_request_key is null or jsonb_typeof(p_args) is distinct from 'object'
    or p_tool not in ('access','life_context','life_get','life_search','propose')
    or (p_tool = 'access' and operation not in ('status','stop')) then
    raise exception 'Invalid Life call' using errcode = '22023';
  end if;
  if operation = 'stop' then
    select * into policy from public.life_policy where user_id = p_owner for update;
  else
    select * into policy from public.life_policy where user_id = p_owner for share;
  end if;
  select * into actor from lemma_life.mcp_actor(p_owner,p_oauth_client,p_auth_session,p_expires_at);
  if actor.id is null then return '{"code":"denied"}'::jsonb; end if;
  decision_time := pg_catalog.clock_timestamp();

  scope_name := case p_tool when 'life_context' then 'life.context.read' when 'propose' then 'life.propose'
    when 'access' then 'life.browser' else 'life.items.read' end;
  if actor.status <> 'active' then
    outcome := '{"code":"denied"}'::jsonb;
  elsif p_tool = 'access' then
    if operation = 'stop' then
      select s.scope,g.id into scope_name,grant_id
      from unnest(array['life.browser','life.watch','life.lookup','life.context.read','life.items.read','life.propose'])
        with ordinality as s(scope,priority)
      cross join lateral (select lemma_life.mcp_grant(actor,s.scope,p_auth_session) as id) g
      where g.id is not null order by s.priority limit 1;
      if grant_id is null then
        scope_name := 'life.browser';
        outcome := '{"code":"denied"}'::jsonb;
      else
        perform lemma_life.stop_for_owner(p_owner);
        outcome := '{"value":{"stopped":true}}'::jsonb;
      end if;
    else
      select coalesce(jsonb_agg(pg_catalog.jsonb_build_object('scope',g.scope,'expiresAt',g.expires_at) order by g.scope,g.expires_at),
        '[]'::jsonb) into available_grants from public.life_grants g
      where (g.user_id,g.client_id,g.generation) = (p_owner,actor.id,policy.generation)
        and policy.enabled and g.revoked_at is null and g.issued_at <= decision_time and g.expires_at > decision_time
        and lemma_life.grant_allows(p_owner,actor.id,g.id,g.scope,p_oauth_client,p_auth_session);
      outcome := pg_catalog.jsonb_build_object('value',pg_catalog.jsonb_build_object(
        'state',case when policy.enabled then 'active' when policy.stopped_at is not null then 'stopped' else 'unavailable' end,
        'grants',available_grants,
        'pending',coalesce((
          select jsonb_agg(pg_catalog.jsonb_build_object('requestId',r.id,'scope',r.scope) order by r.created_at)
          from public.life_access_requests r where (r.user_id,r.client_id,r.generation) = (p_owner,actor.id,policy.generation)
            and policy.enabled and r.decision = 'pending' and r.deadline_at > decision_time
        ),'[]'::jsonb),
        'phone',pg_catalog.jsonb_build_object('reachable',available_grants <> '[]'::jsonb
          and exists (select 1 from lemma_life.reachable_life_phones(p_owner,decision_time))),'sources','[]'::jsonb));
    end if;
  else
    grant_id := lemma_life.mcp_grant(actor,scope_name,p_auth_session);
    if grant_id is null then
      outcome := '{"code":"denied"}'::jsonb;
    else
      case p_tool
        when 'life_context' then outcome := lemma_life.mcp_life_context_value(actor,p_auth_session,p_args,decision_time);
        when 'life_search' then outcome := lemma_life.mcp_search(p_owner,p_args,decision_time,p_embedding);
        when 'life_get' then outcome := lemma_life.mcp_get(p_owner,p_args,decision_time);
        when 'propose' then
          proposal_kind := case p_args->>'kind' when 'calendar_block' then 'event' when 'deadline' then 'task'
            when 'source_import' then 'note' else p_args->>'kind' end;
          insert into public.life_proposals(user_id,kind,title,payload)
            values (p_owner,proposal_kind,
              coalesce(nullif(left(btrim(p_args#>>'{payload,title}'),240),''),initcap(replace(p_args->>'kind','_',' '))),
              p_args->'payload')
            returning id into proposal_id;
          insert into lemma_life.mcp_proposal_context(user_id,proposal_id,context)
            values (p_owner,proposal_id,p_args - 'payload');
          outcome := pg_catalog.jsonb_build_object('value',pg_catalog.jsonb_build_object('proposalId',proposal_id,'status','pending'));
      end case;
    end if;
  end if;
  perform lemma_life.mcp_receipt(actor,p_request_key,scope_name,grant_id,p_tool,operation,coalesce(outcome->>'code','served'));
  return outcome;
end
$$;
revoke all on function public.life_mcp_call(uuid,uuid,uuid,bigint,uuid,text,jsonb,real[])
  from public, anon, authenticated, service_role;
grant execute on function public.life_mcp_call(uuid,uuid,uuid,bigint,uuid,text,jsonb,real[]) to service_role;
