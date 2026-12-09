-- Research uses the Life caller, grants, rate window and audit journal. Its
-- network requests always run in a separate read-only public profile.
create function lemma_life.research_external_operation(p_operation text)
returns boolean language sql immutable set search_path = '' as $$
  select coalesce(p_operation in ('start','plan','status','add_source','note','report','finish','stop'),false)
$$;
revoke all on function lemma_life.research_external_operation(text) from public, anon, authenticated, service_role;

create function public.life_research_record_denial(p_owner uuid,p_oauth_client uuid,p_request_key uuid,
  p_operation text,p_outcome text)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare
  audit_client_id uuid;
  scope_name text := case p_operation when 'report' then 'life.propose' else 'life.lookup' end;
begin
  if current_setting('role',true) is distinct from 'service_role' then
    raise exception 'Research gateway required' using errcode = '42501';
  end if;
  if p_request_key is null or (p_operation is not null and not lemma_life.research_external_operation(p_operation))
    or coalesce(p_outcome,'') not in ('denied','expired','invalid_arguments','refused','failed') then
    raise exception 'Invalid Research audit outcome' using errcode = '22023';
  end if;
  select c.id into audit_client_id from public.life_clients c
    where (c.user_id,c.oauth_client_id) = (p_owner,p_oauth_client) for key share;
  if not found then return '{"recorded":false}'; end if;

  with appended as (
    insert into public.life_grant_uses(user_id,request_key,client_id,grant_id,scope,decision)
      values (p_owner,p_request_key,audit_client_id,null,scope_name,'denied')
      on conflict (user_id,request_key) do nothing returning user_id,request_key
  ) insert into lemma_life.mcp_call_details(user_id,request_key,tool,operation,outcome)
    select user_id,request_key,'research',p_operation,p_outcome from appended;
  return jsonb_build_object('recorded',found or exists (
    select 1 from public.life_grant_uses u join lemma_life.mcp_call_details d using (user_id,request_key)
    where (u.user_id,u.request_key,u.client_id) = (p_owner,p_request_key,audit_client_id) and d.tool = 'research'));
end
$$;

create function public.life_research_admit(p_owner uuid,p_oauth_client uuid,p_auth_session uuid,p_expires_at bigint,
  p_request_key uuid,p_operation text,p_valid_arguments boolean)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare
  actor public.life_clients;
  calls_used integer;
  outcome text := 'allowed';
  scope_name text := case p_operation when 'report' then 'life.propose' else 'life.lookup' end;
begin
  if current_setting('role',true) is distinct from 'service_role' then
    raise exception 'Research gateway required' using errcode = '42501';
  end if;
  if p_request_key is null or p_valid_arguments is null or (p_valid_arguments and not lemma_life.research_external_operation(p_operation))
    or (p_operation is not null and not lemma_life.research_external_operation(p_operation)) then
    raise exception 'Invalid Research admission' using errcode = '22023';
  end if;
  perform 1 from public.life_policy p where p.user_id = p_owner for share;
  select * into actor from lemma_life.mcp_actor(p_owner,p_oauth_client,p_auth_session,p_expires_at);
  if actor.status is distinct from 'active' or not lemma_life.research_enabled(p_owner)
    or (p_valid_arguments and p_operation <> 'stop' and (
      lemma_life.mcp_grant(actor,'life.lookup',p_auth_session) is null
      or (p_operation = 'report' and lemma_life.mcp_grant(actor,'life.propose',p_auth_session) is null))) then
    outcome := 'denied';
  elsif not (p_valid_arguments and p_operation = 'stop') then
    insert into lemma_life.mcp_rate_windows as w(user_id,client_id,window_start,calls)
      values (actor.user_id,actor.id,date_trunc('minute',clock_timestamp(),'UTC'),1)
      on conflict (user_id,client_id) do update set window_start = greatest(w.window_start,excluded.window_start),
        calls = case when w.window_start < excluded.window_start then 1 else w.calls + 1 end
      where w.window_start < excluded.window_start or w.calls < 120
      returning calls into calls_used;
    if calls_used is null then outcome := 'rate_limited';
    elsif not p_valid_arguments then outcome := 'invalid_arguments'; end if;
  end if;
  if outcome <> 'allowed' then
    if actor.id is null then
      perform public.life_research_record_denial(p_owner,p_oauth_client,p_request_key,p_operation,'denied');
    else
      perform lemma_life.mcp_receipt(actor,p_request_key,scope_name,null,'research',p_operation,outcome);
    end if;
  end if;
  return jsonb_build_object('outcome',outcome);
end
$$;

create function public.life_research_mcp(p_owner uuid,p_oauth_client uuid,p_auth_session uuid,p_expires_at bigint,
  p_request_key uuid,p_operation text,p_args jsonb)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare
  actor public.life_clients;
  policy_enabled boolean;
  result jsonb;
  audit_operation text := case when p_operation = 'reserve_source' then 'add_source' else p_operation end;
  write_operation boolean := p_operation in ('report','report_context');
  lookup_grant uuid;
  propose_grant uuid;
  grant_expiry timestamptz;
  audit_outcome text;
begin
  if current_setting('role',true) is distinct from 'service_role' then
    raise exception 'Research gateway required' using errcode = '42501';
  end if;
  if not lemma_life.research_external_operation(p_operation)
    and coalesce(p_operation,'') not in ('reserve_source','observe_source','report_context') then
    raise exception 'Invalid Research operation' using errcode = '22023';
  end if;
  if p_operation in ('observe_source','report_context') then
    if p_request_key is not null then raise exception 'Research internal operation' using errcode = '22023'; end if;
  elsif p_request_key is null then
    raise exception 'Research request key required' using errcode = '22023';
  else
    perform pg_advisory_xact_lock(hashtextextended('research-request:' || p_owner::text || ':' || p_request_key::text,0));
    if exists (select 1 from public.life_grant_uses u where (u.user_id,u.request_key) = (p_owner,p_request_key)) then
      return '{"ok":false,"code":"closed"}';
    end if;
  end if;

  -- Global Stop and connection suspension take the policy row first. Each
  -- database stage shares that lock briefly, never across an HTTP request.
  select p.enabled into policy_enabled from public.life_policy p where p.user_id = p_owner for share;
  select * into actor from lemma_life.mcp_actor(p_owner,p_oauth_client,p_auth_session,p_expires_at);
  lookup_grant := lemma_life.mcp_grant(actor,'life.lookup',p_auth_session);
  if write_operation then propose_grant := lemma_life.mcp_grant(actor,'life.propose',p_auth_session); end if;
  if actor.status is distinct from 'active' or policy_enabled is distinct from true
    or not lemma_life.research_enabled(p_owner)
    or (p_operation <> 'stop' and lookup_grant is null) or (write_operation and propose_grant is null) then
    if p_request_key is not null then
      perform public.life_research_record_denial(p_owner,p_oauth_client,p_request_key,audit_operation,'denied');
    end if;
    return '{"ok":false,"code":"denied"}';
  end if;
  perform set_config('lemma.source','claude',true);
  perform set_config('lemma.tool','research',true);
  perform set_config('lemma.summary',case p_operation when 'report' then 'Save a research report in the Reader'
    when 'report_context' then 'Validate research evidence' else 'Research ' || p_operation end,true);

  if p_operation = 'reserve_source' then
    select g.expires_at into grant_expiry from public.life_grants g where (g.user_id,g.id) = (p_owner,lookup_grant);
    p_args := p_args || jsonb_build_object('lease_deadline_at',least(grant_expiry,to_timestamp(p_expires_at)));
  end if;
  result := public.life_research_command(p_owner,p_operation,p_args);
  -- The chat may see working records only while the run is active. This also
  -- covers status, Finish, and refused operations after a terminal transition.
  -- First-party controls and owner RLS reads retain the owner's full record.
  if result ? 'run' and (p_operation = 'stop' or result#>>'{run,state}' not in ('planned','running')) then
    result := (result - array['run','source','reservation']) || jsonb_strip_nulls(jsonb_build_object(
      'run_id',result#>'{run,run_id}','state',result#>'{run,state}','stop_reason',result#>'{run,stop_reason}'
    ));
  end if;
  if p_request_key is not null and not (p_operation = 'reserve_source' and result ? 'reservation') then
    audit_outcome := case when result->>'ok' = 'true' then 'served'
      when result->>'code' = 'invalid_arguments' then 'invalid_arguments'
      when result->>'code' = 'time_budget' then 'expired'
      when result->>'code' in ('denied','not_found') then 'denied' else 'refused' end;
    perform lemma_life.mcp_receipt(actor,p_request_key,
      case when write_operation then 'life.propose' else 'life.lookup' end,
      case when result->>'ok' = 'true' then coalesce(propose_grant,lookup_grant) end,
      'research',audit_operation,audit_outcome);
  end if;
  return result;
end
$$;

-- The first-party Research controls use their verified app session instead of
-- the connector identity. Service-role execution alone is not an owner session.
create function public.life_research_control(p_owner uuid,p_auth_session uuid,p_run_id uuid,p_operation text)
returns jsonb language plpgsql security definer set search_path = '' as $$
begin
  if current_setting('role',true) is distinct from 'service_role' then
    raise exception 'Research gateway required' using errcode = '42501';
  end if;
  if p_run_id is null or coalesce(p_operation,'') not in ('pause','resume','stop','delete') then
    return '{"ok":false,"code":"invalid_arguments"}';
  end if;
  perform 1 from auth.sessions s where (s.user_id,s.id) = (p_owner,p_auth_session)
    and s.oauth_client_id is null and (s.not_after is null or s.not_after > clock_timestamp()) for share;
  if not found then return '{"ok":false,"code":"denied"}'; end if;
  perform set_config('lemma.source','app',true);
  perform set_config('lemma.tool','research',true);
  perform set_config('lemma.summary','Research ' || p_operation,true);
  return public.life_research_command(p_owner,p_operation,jsonb_build_object('run_id',p_run_id));
end
$$;
revoke all on function public.life_research_record_denial(uuid,uuid,uuid,text,text),
  public.life_research_admit(uuid,uuid,uuid,bigint,uuid,text,boolean),
  public.life_research_mcp(uuid,uuid,uuid,bigint,uuid,text,jsonb),public.life_research_control(uuid,uuid,uuid,text)
  from public, anon, authenticated, service_role;
grant execute on function public.life_research_record_denial(uuid,uuid,uuid,text,text),
  public.life_research_admit(uuid,uuid,uuid,bigint,uuid,text,boolean),
  public.life_research_mcp(uuid,uuid,uuid,bigint,uuid,text,jsonb),public.life_research_control(uuid,uuid,uuid,text) to service_role;
