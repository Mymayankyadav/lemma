create or replace function lemma_life.mcp_tool_scope(p_tool text,p_operation text,p_lookup_status boolean)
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
    when 'browser_request_site' then 'life.browser'
    when 'life_context' then 'life.context.read' when 'life_get' then 'life.items.read' when 'life_search' then 'life.items.read'
    when 'lookup' then 'life.lookup' when 'propose' then 'life.propose'
    end end
$$;

create function lemma_life.site_access_binding(p_owner uuid,p_client uuid,p_oauth uuid,p_auth_session uuid,p_session uuid,p_allow_paused boolean default false)
returns lemma_life.browser_bindings language sql set search_path = '' as $$
  select b from lemma_life.browser_bindings b
  join lemma_life.browser_attachment_versions v on (v.user_id,v.session_id,v.version) = (b.user_id,b.session_id,b.attachment_version)
  join public.life_browser_sessions s on (s.user_id,s.id,s.client_id) = (b.user_id,b.session_id,b.client_id)
  join public.life_policy p on (p.user_id,p.generation) = (s.user_id,s.generation) and p.enabled
  join public.life_device_keys k on (k.user_id,k.app_device_id,k.id) = (s.user_id,s.device_id,s.device_key_id)
  join public.app_devices d on (d.user_id,d.id) = (s.user_id,s.device_id) and d.platform = 'android'
  where (b.user_id,b.client_id,b.session_id) = (p_owner,p_client,p_session) and k.purpose = 'device' and k.revoked_at is null
    and b.scope = case s.mode when 'drive' then 'life.browser' when 'watch' then 'life.watch' end
    and (s.state = 'active' or (p_allow_paused and s.state in ('paused','handed_over')))
    and s.ended_at is null and s.expires_at > clock_timestamp()
    and lemma_life.grant_allows(p_owner,p_client,b.grant_id,b.scope,p_oauth,p_auth_session)
  for share of k,s
$$;
revoke all on function lemma_life.site_access_binding(uuid,uuid,uuid,uuid,uuid,boolean) from public, anon, authenticated, service_role;

create function lemma_life.expire_site_access_requests(p_owner uuid)
returns void language sql set search_path = '' as $$
  with expired as (
    update lemma_life.site_access_requests r set answer = jsonb_build_object('request_id',r.request_id,
      'status','refused','reason','timeout'),answered_at = clock_timestamp()
    where r.user_id = p_owner and r.deadline_at <= clock_timestamp() and r.answer is null
    returning r.user_id,r.client_id,r.session_id,r.origin
  )
  insert into lemma_life.site_access_audit(user_id,client_id,session_id,operation,outcome,origin,source,tool,summary)
    select user_id,client_id,session_id,'refusal','expired',origin,'phone','browser_request_site','Site access request timed out'
    from expired
$$;
revoke all on function lemma_life.expire_site_access_requests(uuid) from public, anon, authenticated, service_role;

create function public.life_site_access_request(p_owner uuid,p_oauth_client uuid,p_auth_session uuid,p_expires_at bigint,
  p_session uuid,p_request_key uuid,p_request_id uuid,p_args jsonb)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare
  actor public.life_clients;
  binding lemma_life.browser_bindings;
  session public.life_browser_sessions;
  request lemma_life.site_access_requests;
  command_id uuid := gen_random_uuid();
  request_digest bytea := sha256(convert_to(p_args::text,'UTF8'));
  now_at timestamptz;
  deadline timestamptz;
  invalid jsonb := jsonb_build_object('request_id',p_request_id,'status','refused','reason','invalid');
  response jsonb;
  pending jsonb := jsonb_build_object('request_id',p_request_id,'status','pending');
begin
  -- Serialize with Stop, device revocation and attachment replacement.
  perform 1 from public.life_policy where user_id = p_owner for update;
  actor := lemma_life.mcp_actor(p_owner,p_oauth_client,p_auth_session,p_expires_at);
  if actor.status is distinct from 'active' then return '{"code":"denied"}'; end if;
  binding := lemma_life.site_access_binding(p_owner,actor.id,p_oauth_client,p_auth_session,p_session,true);
  if binding.session_id is null then return '{"code":"denied"}'; end if;
  if p_request_id is null or p_request_key is null then raise exception 'Site access request IDs required' using errcode = '22023'; end if;
  if jsonb_typeof(p_args) is distinct from 'object'
    or p_args - array['origin','level','reason'] <> '{}'::jsonb
    or jsonb_typeof(p_args->'origin') is distinct from 'string'
    or lemma_life.site_access_exact_origin(p_args->>'origin') is not true
    or (p_args->>'level' in ('read-only','everyday')) is not true
    or jsonb_typeof(p_args->'reason') is distinct from 'string'
    or char_length(p_args->>'reason') not between 1 and 280 then
    perform lemma_life.mcp_receipt(actor,p_request_key,binding.scope,null,'browser_request_site','request','refused');
    return jsonb_build_object('value',invalid);
  end if;

  perform lemma_life.expire_site_access_requests(p_owner);
  select r.* into request from lemma_life.site_access_requests r
    where (r.user_id,r.client_id,r.request_id) = (p_owner,actor.id,p_request_id);
  if found then
    response := case when (request.auth_session_id,request.session_id,request.attachment_version,request.args_digest) is distinct from
      (p_auth_session,p_session,binding.attachment_version,request_digest) then invalid else coalesce(request.answer,pending) end;
    if not exists (select 1 from public.life_grant_uses u where (u.user_id,u.request_key) = (p_owner,p_request_key)) then
      perform lemma_life.mcp_receipt(actor,p_request_key,binding.scope,binding.grant_id,'browser_request_site','repeat',
        case response->>'status' when 'granted' then 'allowed' else response->>'status' end);
      update lemma_life.mcp_call_details set session_id = p_session where (user_id,request_key) = (p_owner,p_request_key);
    end if;
    return jsonb_build_object('value',response);
  end if;

  select s.* into strict session from public.life_browser_sessions s where (s.user_id,s.id) = (p_owner,p_session);
  -- Reading an existing answer is safe while paused; queuing new work is not.
  if session.state <> 'active' then
    perform lemma_life.mcp_receipt(actor,p_request_key,binding.scope,binding.grant_id,'browser_request_site','request',session.state);
    return jsonb_build_object('code',session.state);
  end if;
  now_at := clock_timestamp();
  select least(session.expires_at,g.expires_at,to_timestamp(p_expires_at),now_at + interval '2 minutes') into deadline
    from public.life_grants g where (g.user_id,g.id) = (p_owner,binding.grant_id);
  if deadline is null or deadline <= clock_timestamp() then return '{"code":"expired"}'; end if;
  insert into lemma_life.site_access_requests(user_id,client_id,request_id,request_key,command_id,session_id,auth_session_id,
    attachment_version,origin,args_digest,requested_at,deadline_at)
    values (p_owner,actor.id,p_request_id,p_request_key,command_id,p_session,p_auth_session,binding.attachment_version,
      p_args->>'origin',request_digest,now_at,deadline);
  -- 'tab' is the storage carrier permitted by the existing v2 check. The
  -- private request row authorizes projection as site-access-request on the wire.
  insert into public.life_device_commands(user_id,id,device_id,generation,session_id,grant_id,correlation_id,
    protocol_version,kind,args,issued_at,expires_at)
    values (p_owner,command_id,session.device_id,session.generation,p_session,binding.grant_id,p_request_id::text,
      2,'tab',p_args || jsonb_build_object('request_id',p_request_id),now_at,deadline);
  perform lemma_life.mcp_receipt(actor,p_request_key,binding.scope,binding.grant_id,'browser_request_site','request','pending');
  update lemma_life.mcp_call_details set session_id = p_session where (user_id,request_key) = (p_owner,p_request_key);
  insert into lemma_life.site_access_audit(user_id,id,client_id,session_id,operation,outcome,origin,source,tool,summary,level)
    values (p_owner,p_request_key,actor.id,p_session,'request','pending',p_args->>'origin','mcp','browser_request_site',
      'Requested site access',p_args->>'level');
  return jsonb_build_object('value',pending);
end
$$;
revoke all on function public.life_site_access_request(uuid,uuid,uuid,bigint,uuid,uuid,uuid,jsonb) from public, anon, authenticated, service_role;
grant execute on function public.life_site_access_request(uuid,uuid,uuid,bigint,uuid,uuid,uuid,jsonb) to service_role;

create function public.life_site_access_answers(p_owner uuid,p_oauth_client uuid,p_auth_session uuid,p_expires_at bigint,p_session uuid)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare
  actor public.life_clients;
  binding lemma_life.browser_bindings;
  answers jsonb;
begin
  perform 1 from public.life_policy where user_id = p_owner for update;
  actor := lemma_life.mcp_actor(p_owner,p_oauth_client,p_auth_session,p_expires_at);
  if actor.status is distinct from 'active' then return '{"answers":[]}'; end if;
  binding := lemma_life.site_access_binding(p_owner,actor.id,p_oauth_client,p_auth_session,p_session,true);
  if binding.session_id is null then return '{"answers":[]}'; end if;
  perform lemma_life.expire_site_access_requests(p_owner);
  with next_answers as (
    select r.request_id from lemma_life.site_access_requests r
    where (r.user_id,r.client_id,r.session_id,r.auth_session_id,r.attachment_version) =
      (p_owner,actor.id,p_session,p_auth_session,binding.attachment_version)
      and r.answer is not null and r.delivered_at is null
    order by r.answered_at,r.request_id limit 20
  ), delivered as (
    update lemma_life.site_access_requests r set delivered_at = clock_timestamp() from next_answers a
    where (r.user_id,r.client_id,r.request_id) = (p_owner,actor.id,a.request_id)
    returning r.answer,r.answered_at,r.request_id
  )
  select coalesce(jsonb_agg(d.answer order by d.answered_at,d.request_id),'[]'::jsonb) into answers from delivered d;
  return jsonb_build_object('answers',answers);
end
$$;
revoke all on function public.life_site_access_answers(uuid,uuid,uuid,bigint,uuid) from public, anon, authenticated, service_role;
grant execute on function public.life_site_access_answers(uuid,uuid,uuid,bigint,uuid) to service_role;
