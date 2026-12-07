-- Preserve the existing bounds and align Lookup with the approved window choices.
create or replace function lemma_life.scope_max(p_scope text)
returns interval language sql immutable strict set search_path = '' as $$
  select case p_scope
    when 'life.context.read' then interval '24 hours'
    when 'life.items.read' then interval '24 hours'
    when 'life.propose' then interval '1 hour'
    when 'life.browser' then interval '15 minutes'
    when 'life.watch' then interval '15 minutes'
    when 'life.lookup' then interval '60 minutes'
  end
$$;

-- Existing OAuth consent still offers a 15-minute standing Lookup permission.
-- Only a separately approved MCP window can use the expanded 30/60-minute cap.
create function lemma_life.bound_standing_lookup_grant()
returns trigger language plpgsql security definer set search_path = '' as $$
begin
  if new.scope = 'life.lookup' and new.expires_at is not null and not exists (
    select 1 from lemma_life.mcp_access_details d
      where (d.user_id,d.request_id,d.kind) = (new.user_id,new.request_id,'lookup')
  ) then
    new.expires_at := least(new.expires_at,new.issued_at+interval '15 minutes');
    update public.life_access_requests r set requested_seconds = 900
      where (r.user_id,r.id,r.scope) = (new.user_id,new.request_id,'life.lookup') and r.requested_seconds > 900;
  end if;
  return new;
end
$$;
revoke all on function lemma_life.bound_standing_lookup_grant() from public,anon,authenticated,service_role;
create trigger life_grants_bound_standing_lookup before insert or update of expires_at,issued_at,scope,request_id
  on public.life_grants for each row execute function lemma_life.bound_standing_lookup_grant();

-- Trusted enrollment provides the owner's available read recipes. The gateway
-- accepts only these recipe references and the fixed v1 LookupInput.
set search_path = lemma_life, pg_catalog;
create table lookup_recipes (
  user_id uuid not null,
  source text not null check (source ~ '^[a-z][a-z0-9-]{1,31}$'),
  action text not null check (action ~ '^[a-z][a-z0-9_]{1,31}$'),
  device_id uuid not null,
  site_id uuid not null,
  registration_id uuid not null default gen_random_uuid(),
  recipe_ref text not null check (recipe_ref ~ '^[A-Za-z0-9][A-Za-z0-9_-]{0,63}$'),
  label text not null check (char_length(label) between 1 and 120),
  primary key (user_id,source,action),
  unique (user_id,registration_id),
  foreign key (user_id,device_id) references public.app_devices(user_id,id) on delete cascade,
  foreign key (user_id,site_id) references public.life_sites(user_id,id) on delete cascade
);
-- Approval captures the exact recipes and connection incarnation the owner saw.
-- Keep that record after a disconnect, so reconnecting cannot reuse the window.
create table lookup_approved_recipes (
  user_id uuid not null,
  request_id uuid not null,
  source text not null,
  action text not null,
  device_id uuid not null,
  site_id uuid not null,
  registration_id uuid not null,
  recipe_ref text not null,
  primary key (user_id,request_id,source,action),
  foreign key (user_id,request_id) references public.life_access_requests(user_id,id) on delete cascade
);
create table lookup_tasks (
  user_id uuid not null,
  id uuid not null default gen_random_uuid(),
  client_id uuid not null,
  calling_session uuid not null,
  device_id uuid not null,
  grant_id uuid not null,
  generation bigint not null,
  source text not null,
  action text not null,
  recipe_ref text not null,
  site_id uuid not null,
  registration_id uuid not null,
  created_at timestamptz not null,
  expires_at timestamptz not null,
  completed_at timestamptz,
  cancelled_at timestamptz,
  primary key (user_id,id),
  foreign key (user_id,client_id) references public.life_clients(user_id,id) on delete cascade,
  foreign key (user_id,device_id) references public.app_devices(user_id,id) on delete cascade,
  foreign key (user_id,grant_id) references public.life_grants(user_id,id) on delete cascade
);
create index life_lookup_tasks_by_grant on lookup_tasks(user_id,grant_id);
create index life_lookup_tasks_expiry on lookup_tasks(expires_at);
revoke all on table lookup_recipes,lookup_approved_recipes,lookup_tasks from public,anon,authenticated,service_role;
reset search_path;

create function lemma_life.lookup_recipe_current(job lemma_life.lookup_tasks)
returns boolean language plpgsql set search_path = '' as $$
begin
  -- Forget takes the site lock before cascading to its recipes. Use separate
  -- statements so the query planner cannot reverse that row-lock order.
  perform 1 from public.life_sites s where (s.user_id,s.id) = (job.user_id,job.site_id) for key share;
  if not found then return false; end if;
  return exists (
    select 1 from lemma_life.lookup_recipes r
      join public.life_grants g on (g.user_id,g.id) = (job.user_id,job.grant_id)
      join lemma_life.lookup_approved_recipes a on (a.user_id,a.request_id,a.source,a.action,a.device_id,a.site_id,a.recipe_ref) =
        (g.user_id,g.request_id,r.source,r.action,r.device_id,r.site_id,r.recipe_ref)
        and a.registration_id = r.registration_id
      where (r.user_id,r.source,r.action,r.device_id,r.site_id,r.recipe_ref) =
        (job.user_id,job.source,job.action,job.device_id,job.site_id,job.recipe_ref)
        and r.registration_id = job.registration_id for share of r
  );
end
$$;
revoke all on function lemma_life.lookup_recipe_current(lemma_life.lookup_tasks) from public,anon,authenticated,service_role;

-- A connected phone registers only public source metadata and an opaque recipe reference.
create function public.life_lookup_source_register(p_device uuid,p_source text,p_action text,p_recipe_ref text,p_label text,p_origin text)
returns boolean language plpgsql security definer set search_path = '' as $$
declare
  owner_id uuid := lemma_life.first_party_owner();
  epoch bigint;
  connected_site uuid;
  previous_device uuid;
begin
  if owner_id is null then raise exception 'First-party Life owner required' using errcode = '42501'; end if;
  select generation into epoch from public.life_policy where user_id = owner_id and enabled for update;
  if not found then return false; end if;
  perform lemma_life.require_active_device(owner_id,p_device,epoch);
  select r.device_id into previous_device from lemma_life.lookup_recipes r
    where (r.user_id,r.source,r.action) = (owner_id,p_source,p_action);
  if previous_device is not null and previous_device <> p_device then
    -- Enrollment and revocation lock this row before changing its device keys.
    perform 1 from public.app_devices a where (a.user_id,a.id) = (owner_id,previous_device) for no key update;
    if exists (select 1 from public.life_device_keys d where (d.user_id,d.app_device_id,d.purpose) =
        (owner_id,previous_device,'device') and d.revoked_at is null) then return false; end if;
  end if;
  select s.id into connected_site from public.life_sites s where (s.user_id,s.origin) = (owner_id,p_origin) for key share;
  if not found then return false; end if;
  insert into lemma_life.lookup_recipes(user_id,device_id,site_id,source,action,recipe_ref,label)
    values (owner_id,p_device,connected_site,p_source,p_action,p_recipe_ref,p_label)
    on conflict (user_id,source,action) do update set device_id = excluded.device_id,
      recipe_ref = excluded.recipe_ref,label = excluded.label,site_id = excluded.site_id,
      registration_id = case when (lookup_recipes.device_id,lookup_recipes.recipe_ref,lookup_recipes.site_id)
        is distinct from (excluded.device_id,excluded.recipe_ref,excluded.site_id)
        then gen_random_uuid() else lookup_recipes.registration_id end
      where lookup_recipes.device_id in (excluded.device_id,previous_device);
  return found;
end
$$;
revoke all on function public.life_lookup_source_register(uuid,text,text,text,text,text) from public,anon,authenticated,service_role;
grant execute on function public.life_lookup_source_register(uuid,text,text,text,text,text) to authenticated;

-- An automatic request pins the exact registration selected by Lookup. An
-- explicit source request can be approved by a phone that covers every source.
create function lemma_life.lookup_request_device(p_owner uuid,p_sources jsonb,p_registration uuid,p_device uuid)
returns boolean language sql stable set search_path = '' as $$
  select case when p_registration is not null then exists (
    select 1 from lemma_life.lookup_recipes r
    where (r.user_id,r.registration_id,r.device_id) = (p_owner,p_registration,p_device) and p_sources ? r.source
  ) else not exists (
    select 1 from jsonb_array_elements_text(p_sources) q(source)
    where not exists (select 1 from lemma_life.lookup_recipes r
      where (r.user_id,r.source,r.device_id) = (p_owner,q.source,p_device))
  ) end
$$;
revoke all on function lemma_life.lookup_request_device(uuid,jsonb,uuid,uuid) from public,anon,authenticated,service_role;

create function public.life_push_request(p_owner uuid,p_request uuid)
returns jsonb language sql stable security definer set search_path = '' as $$
  select jsonb_build_object('kind',case d.kind when 'lookup' then 'access_request' else 'drive_request' end,'clientLabel',c.label)
    || case when d.kind = 'lookup' or d.attach_session_id is not null then jsonb_build_object('tokens',coalesce((
      select jsonb_agg(jsonb_build_object('id',t.id,'token',t.token))
      from public.device_push_tokens t join public.app_devices a on (a.user_id,a.device_key) = (t.user_id,t.device_key)
      join public.life_device_keys k on (k.user_id,k.app_device_id,k.purpose) = (a.user_id,a.id,'device')
      where t.user_id = p_owner and k.revoked_at is null
        and case when d.kind = 'lookup'
          then lemma_life.lookup_request_device(p_owner,d.details->'sources',d.lookup_registration_id,a.id)
          else lemma_life.attach_request_device(p_owner,d.attach_session_id,d.attach_version,a.id,statement_timestamp())
        end
    ),'[]'::jsonb)) else '{}'::jsonb end
  from public.life_access_requests r join lemma_life.mcp_access_details d on (d.user_id,d.request_id) = (r.user_id,r.id)
    join public.life_clients c on (c.user_id,c.id) = (r.user_id,r.client_id)
    join public.life_policy p on (p.user_id,p.generation) = (r.user_id,r.generation)
  where (r.user_id,r.id) = (p_owner,p_request) and r.decision = 'pending' and r.deadline_at > statement_timestamp()
    and c.status = 'active' and p.enabled
$$;
revoke all on function public.life_push_request(uuid,uuid) from public,anon,authenticated,service_role;
grant execute on function public.life_push_request(uuid,uuid) to service_role;

create function public.life_mcp_status(p_owner uuid,p_oauth_client uuid,p_auth_session uuid,p_expires_at bigint,p_request_key uuid)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare
  output jsonb := public.life_mcp_call(p_owner,p_oauth_client,p_auth_session,p_expires_at,p_request_key,'access','{"op":"status"}');
  actor public.life_clients;
  lookup_grant uuid;
begin
  if not output ? 'value' then return output; end if;
  select * into actor from lemma_life.mcp_actor(p_owner,p_oauth_client,p_auth_session,p_expires_at);
  lookup_grant := lemma_life.mcp_grant(actor,'life.lookup',p_auth_session);
  output := jsonb_set(output,'{value,sources}',coalesce((
    select jsonb_agg(to_jsonb(s) order by s.source) from (
      select r.source,min(r.label) as label,jsonb_agg(r.action order by r.action) as actions
      from lemma_life.lookup_recipes r join public.life_device_keys d
        on (d.user_id,d.app_device_id,d.purpose) = (r.user_id,r.device_id,'device')
      where r.user_id = p_owner and d.revoked_at is null and lookup_grant is not null group by r.source
    ) s),'[]'::jsonb));
  return jsonb_set(output,'{value,sessions}',coalesce((
    select jsonb_agg(jsonb_build_object('id',s.id,'mode',s.mode,'expiresAt',s.expires_at) order by s.started_at desc)
    from lemma_life.browser_bindings b join public.life_browser_sessions s on (s.user_id,s.id) = (b.user_id,b.session_id)
    join public.life_policy p on (p.user_id,p.generation) = (s.user_id,s.generation)
    join lemma_life.browser_attachment_versions v on (v.user_id,v.session_id,v.version) = (b.user_id,b.session_id,b.attachment_version)
    join public.life_device_keys d on (d.user_id,d.app_device_id,d.id) = (s.user_id,s.device_id,s.device_key_id)
    where (b.user_id,b.client_id) = (p_owner,actor.id) and p.enabled and s.ended_at is null and s.expires_at > clock_timestamp()
      and d.revoked_at is null and lemma_life.grant_allows(p_owner,actor.id,b.grant_id,b.scope,p_oauth_client,p_auth_session)
  ),'[]'::jsonb));
end
$$;
revoke all on function public.life_mcp_status(uuid,uuid,uuid,bigint,uuid) from public,anon,authenticated,service_role;
grant execute on function public.life_mcp_status(uuid,uuid,uuid,bigint,uuid) to service_role;

-- The lookup caller holds the owner policy lock. A short lease throttles
-- repeated tools calls and lets a disconnect retry the same request later.
create function lemma_life.reserve_lookup_notice(p_owner uuid,p_request uuid)
returns boolean language plpgsql set search_path = '' as $$
declare
  now_at timestamptz := clock_timestamp();
begin
  update lemma_life.mcp_access_details d set lookup_notice_attempts = d.lookup_notice_attempts + 1,
    lookup_notice_attempted_at = now_at
    from public.life_access_requests r
    where (d.user_id,d.request_id,d.kind) = (p_owner,p_request,'lookup')
      and (r.user_id,r.id) = (d.user_id,d.request_id) and r.decision = 'pending' and r.deadline_at > now_at
      and d.lookup_notice_attempts < 3 and d.lookup_notice_delivered_at is null
      and (d.lookup_notice_attempted_at is null or d.lookup_notice_attempted_at <= now_at-interval '20 seconds');
  return found;
end
$$;
revoke all on function lemma_life.reserve_lookup_notice(uuid,uuid) from public,anon,authenticated,service_role;

create function public.life_lookup_notice_delivered(p_owner uuid,p_request uuid)
returns jsonb language plpgsql security definer set search_path = '' as $$
begin
  update lemma_life.mcp_access_details set lookup_notice_delivered_at = clock_timestamp()
    where (user_id,request_id,kind) = (p_owner,p_request,'lookup')
      and lookup_notice_attempts > 0 and lookup_notice_delivered_at is null;
  return jsonb_build_object('recorded',found);
end
$$;
revoke all on function public.life_lookup_notice_delivered(uuid,uuid) from public,anon,authenticated,service_role;
grant execute on function public.life_lookup_notice_delivered(uuid,uuid) to service_role;

create function public.life_lookup_begin(p_owner uuid,p_oauth_client uuid,p_auth_session uuid,p_expires_at bigint,
  p_request_key uuid,p_source text,p_action text,p_inputs jsonb)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare
  actor public.life_clients;
  epoch bigint;
  recipe lemma_life.lookup_recipes;
  window_grant_id uuid;
  window_generation bigint;
  window_expires_at timestamptz;
  window_has_budget boolean;
  request public.life_access_requests;
  task_id uuid := p_request_key;
  now_at timestamptz;
  outcome text;
  reason text;
  automatic_request jsonb;
  command_expires timestamptz;
begin
  select generation into epoch from public.life_policy where user_id = p_owner for update;
  select * into actor from lemma_life.mcp_actor(p_owner,p_oauth_client,p_auth_session,p_expires_at);
  if actor.id is null then return '{"code":"denied"}'::jsonb; end if;
  now_at := pg_catalog.clock_timestamp();
  if lemma_life.mcp_grant(actor,'life.lookup',p_auth_session) is null then outcome := 'denied';
  elsif jsonb_typeof(p_inputs) is distinct from 'array' then outcome := 'refused'; reason := 'invalid_arguments';
  else
    select r.* into recipe from lemma_life.lookup_recipes r join public.life_device_keys d
      on (d.user_id,d.app_device_id,d.purpose) = (r.user_id,r.device_id,'device')
      join public.life_sites s on (s.user_id,s.id) = (r.user_id,r.site_id)
    where (r.user_id,r.source,r.action) = (p_owner,p_source,p_action) and d.revoked_at is null for share of d;
    if found then
      -- Device revocation comes first; then follow Forget's site-before-recipe
      -- lock order. Recheck the registration after a concurrent disconnect.
      perform 1 from public.life_sites s where (s.user_id,s.id) = (p_owner,recipe.site_id) for key share;
      if found then
        perform 1 from lemma_life.lookup_recipes r where (r.user_id,r.source,r.action,r.registration_id) =
          (p_owner,p_source,p_action,recipe.registration_id) for share;
      end if;
    end if;
    if not found then outcome := 'refused'; reason := 'unknown_recipe'; end if;
  end if;
  if outcome is null then
    -- The policy lock serializes reservation counts and task inserts for this owner.
    select g.id,g.generation,g.expires_at,budget.available
      into window_grant_id,window_generation,window_expires_at,window_has_budget
      from public.life_grants g
      join lemma_life.mcp_access_details d on (d.user_id,d.request_id) = (g.user_id,g.request_id)
      join lemma_life.mcp_approval_devices approval on (approval.user_id,approval.request_id,approval.device_id)
        = (g.user_id,g.request_id,recipe.device_id)
      join public.life_device_keys approved_key on (approved_key.user_id,approved_key.app_device_id,approved_key.id)
        = (approval.user_id,approval.device_id,approval.device_key_id)
      join lemma_life.lookup_approved_recipes a on (a.user_id,a.request_id,a.source,a.action,a.device_id,a.site_id,a.recipe_ref) =
        (g.user_id,g.request_id,recipe.source,recipe.action,recipe.device_id,recipe.site_id,recipe.recipe_ref)
        and a.registration_id = recipe.registration_id
      cross join lateral (
        select count(*) < 12 as available from lemma_life.lookup_tasks t
        where (t.user_id,t.grant_id) = (g.user_id,g.id)
      ) budget
      where (g.user_id,g.client_id,g.scope) = (p_owner,actor.id,'life.lookup') and d.kind = 'lookup'
        and d.details->'sources' ? p_source
        and approved_key.purpose = 'device' and approved_key.revoked_at is null
        and lemma_life.grant_allows(p_owner,actor.id,g.id,'life.lookup',p_oauth_client,p_auth_session)
      order by budget.available desc,g.expires_at desc,g.id limit 1;
    if not found then
      select r.* into request from public.life_access_requests r
        join lemma_life.mcp_access_details d on (d.user_id,d.request_id) = (r.user_id,r.id)
        where (r.user_id,r.client_id,r.scope) = (p_owner,actor.id,'life.lookup') and d.kind = 'lookup'
          and r.generation = epoch and d.details->'sources' ? p_source
          and (d.lookup_registration_id = recipe.registration_id or (d.lookup_registration_id is null
            and lemma_life.lookup_request_device(p_owner,d.details->'sources',null,recipe.device_id) and not exists (
              select 1 from public.life_device_keys k where k.user_id = p_owner and k.purpose = 'device' and k.revoked_at is null
                and k.app_device_id <> recipe.device_id
                and lemma_life.lookup_request_device(p_owner,d.details->'sources',null,k.app_device_id)
            ))) order by r.created_at desc,r.id limit 1;
      if request.id is null or request.decision in ('approved','cancelled') then
        automatic_request := lemma_life.request_access(p_owner,p_oauth_client,p_auth_session,p_expires_at,p_request_key,
          jsonb_build_object('op','request','kind','lookup','sources',jsonb_build_array(p_source),'minutes',30,'purpose','Read ' || recipe.label),
          p_lookup_registration => recipe.registration_id);
        update lemma_life.mcp_call_details set tool = 'lookup',operation = 'request'
          where (user_id,request_key) = (p_owner,p_request_key);
        if automatic_request ? 'value' then
          return jsonb_build_object('code','waiting_for_owner','details',jsonb_build_object(
            'requestId',automatic_request#>>'{value,requestId}','retryAfterSec',20,
            'notify',lemma_life.reserve_lookup_notice(p_owner,(automatic_request#>>'{value,requestId}')::uuid)));
        end if;
        return automatic_request;
      end if;
      outcome := case when request.decision = 'pending' and request.deadline_at > now_at then 'waiting_for_owner'
        when request.decision = 'pending' then 'expired' else 'denied' end;
    elsif not window_has_budget then
      outcome := 'budget_exceeded';
    end if;
  end if;
  if outcome is not null then
    perform lemma_life.mcp_receipt(actor,p_request_key,'life.lookup',window_grant_id,'lookup',null,outcome);
    return jsonb_build_object('code',outcome,'details',jsonb_strip_nulls(jsonb_build_object('reason',reason,
      'requestId',request.id,'retryAfterSec',case when outcome = 'waiting_for_owner' then 20 end,
      'notify',case when outcome = 'waiting_for_owner' and lemma_life.reserve_lookup_notice(p_owner,request.id) then true end)));
  end if;
  now_at := clock_timestamp();
  command_expires := least(now_at+interval '90 seconds',window_expires_at,to_timestamp(p_expires_at));
  if command_expires <= now_at then
    perform lemma_life.mcp_receipt(actor,p_request_key,'life.lookup',window_grant_id,'lookup',null,'expired');
    return '{"code":"expired"}'::jsonb;
  end if;

  -- Each read uses a short phone session. The owner-approved grant bounds
  -- the longer window and retains the call budget between reads.
  insert into public.life_browser_sessions(user_id,id,device_id,generation,mode,client_id,task,state,started_at,expires_at)
    values (p_owner,task_id,recipe.device_id,window_generation,'lookup',actor.id,'Read a connected source','active',now_at,command_expires);
  insert into public.life_device_commands(user_id,id,device_id,generation,session_id,grant_id,correlation_id,
    protocol_version,kind,args,issued_at,expires_at)
    values (p_owner,task_id,recipe.device_id,window_generation,task_id,window_grant_id,task_id::text,2,'lookup',
      jsonb_build_object('recipe_id',recipe.recipe_ref,'inputs',p_inputs,'task_ref',task_id),now_at,command_expires);
  insert into lemma_life.lookup_tasks(user_id,id,client_id,calling_session,device_id,grant_id,generation,source,action,recipe_ref,site_id,
    registration_id,created_at,expires_at)
    values (p_owner,task_id,actor.id,p_auth_session,recipe.device_id,window_grant_id,window_generation,p_source,p_action,
      recipe.recipe_ref,recipe.site_id,recipe.registration_id,now_at,command_expires);
  return jsonb_build_object('taskId',task_id);
end
$$;
revoke all on function public.life_lookup_begin(uuid,uuid,uuid,bigint,uuid,text,text,jsonb) from public,anon,authenticated,service_role;
grant execute on function public.life_lookup_begin(uuid,uuid,uuid,bigint,uuid,text,text,jsonb) to service_role;

create function public.life_lookup_poll(p_owner uuid,p_oauth_client uuid,p_auth_session uuid,p_expires_at bigint,p_task uuid)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare
  state jsonb;
begin
  perform 1 from public.life_policy where user_id = p_owner for share;
  select case when t.cancelled_at is not null or t.expires_at <= clock_timestamp() then '{"state":"closed"}'::jsonb
      when r.command_id is not null then jsonb_build_object('state','result','result',r.payload)
      else '{"state":"pending"}'::jsonb end into state
    from lemma_life.lookup_tasks t
    join lemma_life.mcp_actor(p_owner,p_oauth_client,p_auth_session,p_expires_at) c on (c.user_id,c.id) = (t.user_id,t.client_id)
    join public.life_device_commands command on (command.user_id,command.id,command.grant_id) = (t.user_id,t.id,t.grant_id)
      and command.session_id = t.id and command.kind = 'lookup' and command.status in ('queued','claimed','done')
    join public.life_browser_sessions s on (s.user_id,s.id,s.device_id,s.device_key_id,s.generation,s.client_id) =
      (t.user_id,command.session_id,t.device_id,command.device_key_id,t.generation,t.client_id)
      and s.mode = 'lookup' and s.state = 'active' and s.ended_at is null and s.expires_at > clock_timestamp()
    left join public.life_device_results r on (r.user_id,r.command_id) = (t.user_id,t.id)
      and command.status = 'done' and r.result_sha256 is not null
    where (t.user_id,t.id) = (p_owner,p_task) and c.status = 'active'
      and lemma_life.grant_allows(p_owner,c.id,t.grant_id,'life.lookup',p_oauth_client,p_auth_session);
  return coalesce(state,'{"state":"closed"}'::jsonb);
end
$$;
revoke all on function public.life_lookup_poll(uuid,uuid,uuid,bigint,uuid) from public,anon,authenticated,service_role;
grant execute on function public.life_lookup_poll(uuid,uuid,uuid,bigint,uuid) to service_role;

create function lemma_life.lookup_task_meta(t lemma_life.lookup_tasks,p_status text)
returns jsonb language sql stable set search_path = '' as $$
  select jsonb_build_object('taskId',t.id,'status',p_status,'createdAt',t.created_at,
    'lastUpdatedAt',coalesce(t.cancelled_at,t.completed_at,t.created_at),
    'ttlMs',floor(extract(epoch from t.expires_at-t.created_at)*1000),'pollIntervalMs',2000)
$$;
revoke all on function lemma_life.lookup_task_meta(lemma_life.lookup_tasks,text) from public,anon,authenticated,service_role;

create function lemma_life.cancel_lookup_task(p_owner uuid,p_task uuid)
returns void language sql set search_path = '' as $$
  with cancelled as (
    update lemma_life.lookup_tasks set cancelled_at = clock_timestamp()
      where (user_id,id) = (p_owner,p_task) and cancelled_at is null and completed_at is null
    returning user_id,id,cancelled_at
  )
  update public.life_device_commands c set cancelled_at = t.cancelled_at from cancelled t
    where (c.user_id,c.id) = (t.user_id,t.id) and c.status in ('queued','claimed')
$$;
revoke all on function lemma_life.cancel_lookup_task(uuid,uuid) from public,anon,authenticated,service_role;

create function public.life_lookup_release(p_owner uuid,p_oauth_client uuid,p_auth_session uuid,p_expires_at bigint,
  p_request_key uuid,p_task uuid,p_observed jsonb,p_result_valid boolean,p_operation text default null)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare
  actor public.life_clients;
  job lemma_life.lookup_tasks;
  wire jsonb;
  allowed boolean;
  session_expires timestamptz;
  outcome text;
  audit_tool text := case when p_operation = 'status' then 'access' else 'lookup' end;
begin
  if p_operation is not null and p_operation not in ('status','task_get','task_update') then
    raise exception 'Invalid Lookup receipt operation' using errcode = '22023';
  end if;
  perform 1 from public.life_policy where user_id = p_owner for share;
  select * into actor from lemma_life.mcp_actor(p_owner,p_oauth_client,p_auth_session,p_expires_at);
  if actor.id is null then
    select c.* into actor from public.life_clients c join lemma_life.lookup_tasks t on (t.user_id,t.client_id) = (c.user_id,c.id)
      where (t.user_id,t.id,t.calling_session,c.oauth_client_id) = (p_owner,p_task,p_auth_session,p_oauth_client);
    if found then
      perform lemma_life.cancel_lookup_task(p_owner,p_task);
      perform lemma_life.mcp_receipt(actor,p_request_key,'life.lookup',null,audit_tool,p_operation,'expired');
    end if;
    return '{"code":"expired"}'::jsonb;
  end if;
  select * into job from lemma_life.lookup_tasks t where (t.user_id,t.id,t.client_id) = (p_owner,p_task,actor.id) for update;
  if p_expires_at <= extract(epoch from pg_catalog.clock_timestamp()) then
    if job.calling_session = p_auth_session then
      perform lemma_life.cancel_lookup_task(p_owner,p_task);
    end if;
    perform lemma_life.mcp_receipt(actor,p_request_key,'life.lookup',null,audit_tool,p_operation,'expired');
    return '{"code":"expired"}'::jsonb;
  end if;
  allowed := actor.status = 'active' and job.id is not null and exists (select 1 from public.life_device_commands c join public.life_device_keys d
    on (d.user_id,d.app_device_id,d.id) = (c.user_id,c.device_id,c.device_key_id)
    where (c.user_id,c.id,c.session_id,c.device_id,c.generation,c.grant_id) =
      (p_owner,job.id,job.id,job.device_id,job.generation,job.grant_id) and d.revoked_at is null for share of d)
    and lemma_life.grant_allows(p_owner,actor.id,job.grant_id,'life.lookup',p_oauth_client,p_auth_session)
    and lemma_life.lookup_recipe_current(job);
  if allowed then
    select s.expires_at into session_expires from public.life_browser_sessions s
      where (s.user_id,s.id,s.device_id,s.generation,s.client_id) = (p_owner,job.id,job.device_id,job.generation,actor.id)
        and s.mode = 'lookup' and s.state = 'active' and s.ended_at is null for share;
    allowed := found;
  end if;
  if allowed then
    select r.payload into wire from public.life_device_results r join public.life_device_commands c
      on (c.user_id,c.id,c.grant_id) = (r.user_id,r.command_id,job.grant_id)
    where (r.user_id,r.command_id) = (p_owner,p_task) and c.status = 'done' and r.result_sha256 is not null;
  end if;
  outcome := case when not allowed then 'denied' when least(job.expires_at,session_expires) <= clock_timestamp() then 'expired'
    when job.cancelled_at is not null then 'cancelled' when wire is null or wire is distinct from p_observed then 'pending'
    when p_result_valid is distinct from true then 'refused'
    when wire->>'outcome' = 'refused' and wire->>'code' = 'owner_required' then 'needs_you'
    when wire->>'outcome' is distinct from 'done' then 'refused' else 'complete' end;
  perform lemma_life.mcp_receipt(actor,p_request_key,'life.lookup',case when allowed then job.grant_id end,audit_tool,p_operation,outcome);
  case outcome
    when 'pending' then
      return jsonb_build_object('value',jsonb_build_object('status',outcome,'handle',job.id,'retryAfterSec',2,
        'task',lemma_life.lookup_task_meta(job,'working')));
    when 'complete' then
      return jsonb_build_object('value',jsonb_build_object('status',outcome,'source',job.source,'wire',wire,
        'task',lemma_life.lookup_task_meta(job,'completed')));
    when 'cancelled' then
      return jsonb_build_object('value',jsonb_build_object('status',outcome,'task',lemma_life.lookup_task_meta(job,'cancelled')));
    when 'refused','needs_you' then
      return jsonb_build_object('code',outcome,'details',jsonb_build_object('task',lemma_life.lookup_task_meta(job,'completed')));
    else return jsonb_build_object('code',outcome);
  end case;
end
$$;
revoke all on function public.life_lookup_release(uuid,uuid,uuid,bigint,uuid,uuid,jsonb,boolean,text) from public,anon,authenticated,service_role;
grant execute on function public.life_lookup_release(uuid,uuid,uuid,bigint,uuid,uuid,jsonb,boolean,text) to service_role;

create function public.life_lookup_cancel(p_owner uuid,p_oauth_client uuid,p_auth_session uuid,p_expires_at bigint,
  p_request_key uuid,p_task uuid,p_task_cancel boolean default false)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare
  actor public.life_clients;
  job lemma_life.lookup_tasks;
  audit_operation text := case when p_task_cancel then 'task_cancel' end;
begin
  perform 1 from public.life_policy where user_id = p_owner for share;
  select * into actor from lemma_life.mcp_actor(p_owner,p_oauth_client,p_auth_session,p_expires_at);
  if actor.id is null then
    select c.* into actor from public.life_clients c join lemma_life.lookup_tasks t on (t.user_id,t.client_id) = (c.user_id,c.id)
      where (t.user_id,t.id,t.calling_session,c.oauth_client_id) = (p_owner,p_task,p_auth_session,p_oauth_client);
    if found then
      perform lemma_life.cancel_lookup_task(p_owner,p_task);
      if not exists (select 1 from public.life_grant_uses where (user_id,request_key) = (p_owner,p_request_key)) then
        perform lemma_life.mcp_receipt(actor,p_request_key,'life.lookup',null,'lookup',audit_operation,'expired');
      end if;
    end if;
    return '{"code":"expired"}'::jsonb;
  end if;
  select * into job from lemma_life.lookup_tasks t where (t.user_id,t.id,t.client_id) = (p_owner,p_task,actor.id) for update;
  if p_expires_at <= extract(epoch from pg_catalog.clock_timestamp()) then
    if job.calling_session = p_auth_session then
      perform lemma_life.cancel_lookup_task(p_owner,p_task);
    end if;
    if not exists (select 1 from public.life_grant_uses where (user_id,request_key) = (p_owner,p_request_key)) then
      perform lemma_life.mcp_receipt(actor,p_request_key,'life.lookup',null,'lookup',audit_operation,'expired');
    end if;
    return '{"code":"expired"}'::jsonb;
  end if;
  if actor.status <> 'active' or job.id is null
    or not lemma_life.grant_allows(p_owner,actor.id,job.grant_id,'life.lookup',p_oauth_client,p_auth_session) then
    if not exists (select 1 from public.life_grant_uses where (user_id,request_key) = (p_owner,p_request_key)) then
      perform lemma_life.mcp_receipt(actor,p_request_key,'life.lookup',null,'lookup',audit_operation,'denied');
    end if;
    return '{"code":"denied"}'::jsonb;
  end if;
  perform lemma_life.cancel_lookup_task(p_owner,p_task);
  if not exists (select 1 from public.life_grant_uses where (user_id,request_key) = (p_owner,p_request_key)) then
    perform lemma_life.mcp_receipt(actor,p_request_key,'life.lookup',job.grant_id,'lookup',audit_operation,'served');
  end if;
  return '{"value":{}}'::jsonb;
end
$$;
revoke all on function public.life_lookup_cancel(uuid,uuid,uuid,bigint,uuid,uuid,boolean) from public,anon,authenticated,service_role;
grant execute on function public.life_lookup_cancel(uuid,uuid,uuid,bigint,uuid,uuid,boolean) to service_role;

set search_path = lemma_life, pg_catalog;
create table mcp_approval_devices (
  user_id uuid not null,
  request_id uuid not null,
  device_id uuid not null,
  device_key_id uuid not null,
  primary key (user_id,request_id),
  foreign key (user_id,request_id) references public.life_access_requests(user_id,id) on delete cascade,
  foreign key (user_id,device_id,device_key_id) references public.life_device_keys(user_id,app_device_id,id) on delete cascade
);
revoke all on table mcp_approval_devices from public,anon,authenticated,service_role;
reset search_path;

-- Only the trusted phone gateway can invoke this after authenticating the
-- device that presented the approval to the owner.
create function public.life_phone_decide_access(p_owner uuid,p_device uuid,p_request uuid,p_allow boolean,p_session uuid)
returns boolean language plpgsql security definer set search_path = '' as $$
declare
  policy public.life_policy;
  request public.life_access_requests;
  metadata lemma_life.mcp_access_details;
  expiry timestamptz;
  decided timestamptz;
  new_grant uuid;
  attachment_version bigint;
  enrolled_key uuid;
  session public.life_browser_sessions;
  connected_sites uuid[];
  registrations uuid[];
  locked_count bigint;
  chat_start boolean;
begin
  select * into policy from public.life_policy where user_id = p_owner and enabled for update;
  if not found then return false; end if;
  enrolled_key := lemma_life.require_active_device(p_owner,p_device,policy.generation);
  select * into request from public.life_access_requests where (user_id,id,generation) = (p_owner,p_request,policy.generation)
    and decision = 'pending' and deadline_at > clock_timestamp() for update;
  if not found or p_allow is null then return false; end if;
  select * into metadata from lemma_life.mcp_access_details where (user_id,request_id) = (p_owner,p_request);
  if not found or not exists (select 1 from public.life_clients
    where (user_id,id) = (p_owner,request.client_id) and status = 'active') then return false; end if;
  decided := clock_timestamp();
  if decided >= request.deadline_at then return false; end if;
  if metadata.kind = 'lookup' and not lemma_life.lookup_request_device(
      p_owner,metadata.details->'sources',metadata.lookup_registration_id,p_device) then return false; end if;
  if metadata.attach_session_id is not null and not lemma_life.attach_request_device(
      p_owner,metadata.attach_session_id,metadata.attach_version,p_device,decided) then return false; end if;
  if not p_allow then
    update public.life_access_requests set decision = 'denied',decided_at = decided where (user_id,id) = (p_owner,p_request);
    return true;
  end if;
  if metadata.kind = 'lookup' then
    if p_session is not null then return false; end if;
    select array_agg(distinct r.site_id),array_agg(r.registration_id) into connected_sites,registrations
      from lemma_life.lookup_recipes r
      where (r.user_id,r.device_id) = (p_owner,p_device) and metadata.details->'sources' ? r.source
        and (metadata.lookup_registration_id is null or r.registration_id = metadata.lookup_registration_id);
    if registrations is null then return false; end if;
    -- Forget takes the site lock before deleting its recipes. Hold the complete
    -- captured set or refuse the approval before writing a grant.
    perform 1 from public.life_sites s where s.user_id = p_owner and s.id = any(connected_sites) order by s.id for key share;
    get diagnostics locked_count = row_count;
    if locked_count <> cardinality(connected_sites) then return false; end if;
    perform 1 from lemma_life.lookup_recipes r where r.user_id = p_owner and r.registration_id = any(registrations)
      order by r.registration_id for share;
    get diagnostics locked_count = row_count;
    if locked_count <> cardinality(registrations) or not lemma_life.lookup_request_device(
        p_owner,metadata.details->'sources',metadata.lookup_registration_id,p_device) then return false; end if;
    decided := clock_timestamp();
    if decided >= request.deadline_at then return false; end if;
    expiry := decided + request.requested_seconds*interval '1 second';
  else
    select s.* into session from public.life_browser_sessions s
      where (s.user_id,s.id,s.device_id,s.generation,s.mode) = (p_owner,p_session,p_device,policy.generation,metadata.kind)
        and s.device_key_id = enrolled_key and s.ended_at is null and s.expires_at > decided
        and (s.client_id is null or s.client_id = request.client_id) for update;
    if not found or (metadata.attach_session_id is not null and metadata.attach_session_id <> p_session) then return false; end if;
    -- A session with a registered attach code still needs signed attach
    -- completion. A fresh session started for a chat request has no code.
    chat_start := metadata.attach_session_id is null and session.state in ('waiting_for_chat','active')
      and session.attach_code_hash is null and not exists (
        select 1 from lemma_life.browser_attachment_versions v where (v.user_id,v.session_id) = (p_owner,p_session)
      );
    if metadata.attach_session_id is null and not chat_start and not exists (
      select 1 from lemma_life.browser_bindings b
      where (b.user_id,b.session_id,b.client_id) = (p_owner,p_session,request.client_id)
    ) then return false; end if;
    expiry := least(session.expires_at,decided+request.requested_seconds*interval '1 second');
  end if;
  update public.life_access_requests set decision = 'approved',decided_at = decided where (user_id,id) = (p_owner,p_request);
  insert into public.life_grants(user_id,request_id,client_id,scope,generation,issued_at,expires_at)
    values (p_owner,p_request,request.client_id,request.scope,policy.generation,decided,expiry) returning id into new_grant;
  if metadata.kind <> 'lookup' and metadata.attach_session_id is null then
    update public.life_browser_sessions set client_id = request.client_id,
      state = case when chat_start then 'active' else state end
      where (user_id,id) = (p_owner,p_session) and (client_id is null or chat_start);
    insert into lemma_life.browser_trusted_clients(user_id,device_key_id,client_id,scope)
      values (p_owner,enrolled_key,request.client_id,request.scope) on conflict do nothing;
    attachment_version := lemma_life.advance_browser_attachment(p_owner,p_session);
    insert into lemma_life.browser_bindings as existing(user_id,session_id,client_id,scope,grant_id,attachment_version,allow_history)
      values (p_owner,p_session,request.client_id,request.scope,new_grant,attachment_version,session.allow_history) on conflict (user_id,session_id)
      do update set client_id = excluded.client_id,scope = excluded.scope,grant_id = excluded.grant_id,
        attachment_version = excluded.attachment_version,snapshot_ref = null,snapshot_targets = '{}'::jsonb,
        allow_history = existing.allow_history and excluded.allow_history;
    if chat_start and not exists (
      select 1 from public.life_browser_events e where (e.user_id,e.session_id,e.kind) = (p_owner,p_session,'started')
    ) then
      insert into public.life_browser_events(user_id,session_id,kind,created_at) values (p_owner,p_session,'started',decided);
    end if;
  end if;
  insert into lemma_life.mcp_approval_devices(user_id,request_id,device_id,device_key_id)
    values (p_owner,p_request,p_device,enrolled_key);
  if metadata.kind = 'lookup' then
    insert into lemma_life.lookup_approved_recipes(user_id,request_id,source,action,device_id,site_id,recipe_ref,registration_id)
      select p_owner,p_request,r.source,r.action,r.device_id,r.site_id,r.recipe_ref,r.registration_id from lemma_life.lookup_recipes r
        where r.user_id = p_owner and r.registration_id = any(registrations);
  end if;
  return true;
end
$$;
revoke all on function public.life_phone_decide_access(uuid,uuid,uuid,boolean,uuid) from public,anon,authenticated,service_role;
grant execute on function public.life_phone_decide_access(uuid,uuid,uuid,boolean,uuid) to service_role;

create function public.life_phone_pending_access(p_device uuid)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare
  owner_id uuid := lemma_life.first_party_owner();
  epoch bigint;
begin
  if owner_id is null then raise exception 'First-party Life owner required' using errcode = '42501'; end if;
  select generation into epoch from public.life_policy where user_id = owner_id and enabled for share;
  if not found then return '[]'::jsonb; end if;
  perform lemma_life.require_active_device(owner_id,p_device,epoch);
  return coalesce((
    select jsonb_agg(jsonb_strip_nulls(jsonb_build_object('id',r.id,'clientId',c.id,'clientLabel',c.label,
      'kind',d.kind,'flow',case when d.kind = 'lookup' then 'lookup' when d.attach_session_id is not null then 'attach' else 'chat_start' end,
      'attachSessionId',d.attach_session_id,'sources',coalesce(d.details->'sources','[]'::jsonb),'task',d.details->>'task',
      'purpose',d.details->>'purpose','minutes',r.requested_seconds/60,'expiresAt',r.deadline_at))
      order by r.created_at,r.id)
    from public.life_access_requests r
    join lemma_life.mcp_access_details d on (d.user_id,d.request_id) = (r.user_id,r.id)
    join public.life_clients c on (c.user_id,c.id) = (r.user_id,r.client_id)
    where (r.user_id,r.generation) = (owner_id,epoch) and c.status = 'active'
      and r.decision = 'pending' and r.deadline_at > clock_timestamp()
      and (d.kind <> 'lookup' or lemma_life.lookup_request_device(owner_id,d.details->'sources',d.lookup_registration_id,p_device))
      and (d.attach_session_id is null or lemma_life.attach_request_device(
        owner_id,d.attach_session_id,d.attach_version,p_device,clock_timestamp()))
  ),'[]'::jsonb);
end
$$;
revoke all on function public.life_phone_pending_access(uuid) from public,anon,authenticated,service_role;
grant execute on function public.life_phone_pending_access(uuid) to authenticated;
-- The Realtime event is a wake-up. The phone checks the current command and
-- grant here before using either a supervised browser session or a lookup.
create function lemma_life.live_phone_command(p_owner uuid,p_command uuid,p_for_result boolean default false)
returns public.life_device_commands language plpgsql set search_path = '' as $$
declare
  command public.life_device_commands;
  binding record;
  session public.life_browser_sessions;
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

  if command.kind = 'lookup' then
    select t.client_id,t.grant_id,t.calling_session,t.id as session_id,'life.lookup' as scope
      into binding from lemma_life.lookup_tasks t where (t.user_id,t.id) = (p_owner,p_command)
        and t.cancelled_at is null and t.recipe_ref = command.args->>'recipe_id'
        and lemma_life.lookup_recipe_current(t);
  else
    select b.client_id,b.grant_id,b.calling_session,b.session_id,b.scope
      into binding from lemma_life.browser_calls b
        join lemma_life.browser_attachment_versions v on (v.user_id,v.session_id,v.version) =
          (b.user_id,b.session_id,b.attachment_version)
      where (b.user_id,b.command_id) = (p_owner,p_command) and b.released_at is null;
  end if;
  if not found or command.grant_id is distinct from binding.grant_id then return null; end if;
  select s.* into session from public.life_browser_sessions s
    where (s.user_id,s.id,s.device_id,s.device_key_id,s.generation) =
      (p_owner,binding.session_id,command.device_id,command.device_key_id,command.generation)
      and (s.client_id = binding.client_id or (command.kind = 'attach' and s.client_id is null))
      and (command.kind <> 'lookup' or (s.mode = 'lookup' and s.state = 'active'))
      and s.ended_at is null and s.expires_at > clock_timestamp() for share;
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
revoke all on function lemma_life.live_phone_command(uuid,uuid,boolean) from public,anon,authenticated,service_role;

create function lemma_life.phone_command_json(c public.life_device_commands)
returns jsonb language sql stable strict set search_path = '' as $$
  select jsonb_strip_nulls(jsonb_build_object('kind',c.kind,'protocol_version',c.protocol_version,'command_id',c.id,
    'device_id',c.device_id,'session_id',c.session_id,'correlation_id',c.correlation_id,'args',c.args,
    'issued_at',to_char(c.issued_at at time zone 'UTC','YYYY-MM-DD"T"HH24:MI:SS"Z"'),
    'expires_at',to_char(c.expires_at at time zone 'UTC','YYYY-MM-DD"T"HH24:MI:SS"Z"')))
$$;
revoke all on function lemma_life.phone_command_json(public.life_device_commands) from public,anon,authenticated,service_role;

create function public.life_phone_command(p_device uuid,p_command uuid,p_expected_version bigint)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare
  owner_id uuid := lemma_life.first_party_owner();
  command public.life_device_commands;
  next_status text := 'claimed';
begin
  if owner_id is null then raise exception 'First-party Life owner required' using errcode = '42501'; end if;
  command := lemma_life.live_phone_command(owner_id,p_command);
  if command.id is null or command.device_id is distinct from p_device then return null; end if;
  update public.life_device_commands set status = next_status
    where (user_id,id,status,version) = (owner_id,p_command,'queued',p_expected_version)
    returning * into command;
  if not found or command.status <> 'claimed' then return null; end if;
  return lemma_life.phone_command_json(command);
end
$$;
revoke all on function public.life_phone_command(uuid,uuid,bigint) from public,anon,authenticated,service_role;
grant execute on function public.life_phone_command(uuid,uuid,bigint) to authenticated;

create function public.life_phone_result_authority(p_owner uuid,p_auth_session uuid,p_command uuid)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare
  command public.life_device_commands;
  enrolled public.life_device_keys;
begin
  if not lemma_life.rule_session(p_owner,p_auth_session) then return null; end if;
  command := lemma_life.live_phone_command(p_owner,p_command,true);
  if command.id is null or command.status not in ('claimed','done') then return null; end if;
  select * into enrolled from public.life_device_keys where (user_id,id) = (p_owner,command.device_key_id);
  return jsonb_build_object('command',lemma_life.phone_command_json(command),'keyId',enrolled.key_id,'version',command.version,
    'publicKey',encode(enrolled.public_key,'hex'));
end
$$;
revoke all on function public.life_phone_result_authority(uuid,uuid,uuid) from public,anon,authenticated,service_role;
grant execute on function public.life_phone_result_authority(uuid,uuid,uuid) to service_role;

create function public.life_record_phone_result(p_owner uuid,p_auth_session uuid,p_command uuid,p_key text,
  p_completed_at timestamptz,p_outcome text,p_payload jsonb,p_version bigint,p_result_sha256 bytea,p_signature bytea)
returns boolean language plpgsql security definer set search_path = '' as $$
declare
  command public.life_device_commands;
  completed timestamptz;
begin
  -- Serialize result writes with Stop, approval changes and device revocation.
  perform 1 from public.life_policy where user_id = p_owner and enabled for update;
  if not found then return false; end if;
  perform 1 from auth.sessions s where (s.user_id,s.id) = (p_owner,p_auth_session)
    and s.oauth_client_id is null and (s.not_after is null or s.not_after > clock_timestamp()) for share;
  if not found then return false; end if;
  command := lemma_life.live_phone_command(p_owner,p_command,true);
  if command.id is null or command.status not in ('claimed','done') or p_completed_at is null or
    octet_length(p_result_sha256) is distinct from 32 or p_signature is null or
    not lemma_life.is_a5_result_signature(p_signature) or
    p_completed_at not between date_trunc('second',command.claimed_at) and date_trunc('second',clock_timestamp())
    or not exists (select 1 from public.life_device_keys d
      where (d.user_id,d.id,d.key_id) = (p_owner,command.device_key_id,p_key) and d.revoked_at is null)
  then return false; end if;
  if command.kind = 'lookup' and (p_outcome is null or p_outcome not in ('pending','done','refused')
    or p_payload->>'outcome' is distinct from p_outcome) then
    return false;
  end if;
  completed := greatest(command.claimed_at,p_completed_at);
  if command.status = 'done' then
    return exists (select 1 from public.life_device_results r where (r.user_id,r.command_id) = (p_owner,p_command)
      and (r.outcome,r.payload,r.completed_at,r.result_sha256,r.signature) =
        (p_outcome,p_payload,completed,p_result_sha256,p_signature));
  end if;
  if command.version is distinct from p_version then return false; end if;
  -- A pending Lookup acknowledges progress on the claim. Only a terminal
  -- result completes the command and is released through the gateway.
  if command.kind = 'lookup' and p_outcome = 'pending' then
    perform lemma_life.record_mcp_phone_activity(p_owner,command.device_key_id,completed);
    return true;
  end if;
  if command.expires_at <= clock_timestamp() then return false; end if;
  insert into public.life_device_results(user_id,command_id,outcome,payload,completed_at,result_sha256,signature)
    values (p_owner,p_command,p_outcome,p_payload,completed,p_result_sha256,p_signature) on conflict do nothing;
  if not found then return false; end if;
  update public.life_device_commands set status = 'done' where (user_id,id) = (p_owner,p_command);
  if command.kind = 'lookup' then
    update lemma_life.lookup_tasks set completed_at = completed where (user_id,id) = (p_owner,p_command);
  end if;
  perform lemma_life.record_mcp_phone_activity(p_owner,command.device_key_id,completed);
  return true;
end
$$;
revoke all on function public.life_record_phone_result(uuid,uuid,uuid,text,timestamptz,text,jsonb,bigint,bytea,bytea)
  from public,anon,authenticated,service_role;
grant execute on function public.life_record_phone_result(uuid,uuid,uuid,text,timestamptz,text,jsonb,bigint,bytea,bytea) to service_role;
