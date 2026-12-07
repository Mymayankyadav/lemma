set search_path = lemma_life, pg_catalog;
create table mcp_browser_step_receipts (
  user_id uuid not null,
  request_key uuid not null,
  id uuid not null default gen_random_uuid(),
  session_id uuid not null,
  position smallint not null check (position between 1 and 5),
  step_kind text not null check (step_kind in ('navigate','click','fill_text','select','scroll')),
  outcome text not null check (outcome in ('applied','refused','paused','stale_ref','unreported')),
  action_class text check (action_class is null),
  created_at timestamptz not null default clock_timestamp(),
  primary key (user_id,request_key,position),
  foreign key (user_id,request_key) references public.life_grant_uses(user_id,request_key) on delete cascade
);
create index life_mcp_steps_by_age on mcp_browser_step_receipts(created_at);
revoke all on table mcp_browser_step_receipts from public, anon, authenticated, service_role;
reset search_path;

-- Keep the v1 journal on its own retention clock. Browser session cleanup may
-- run before the audit ages out, and v1 results omit the classified rule source.
create function lemma_life.purge_mcp_step_receipts()
returns void language sql set search_path = '' as $$
  delete from lemma_life.mcp_browser_step_receipts where created_at <= statement_timestamp() - interval '180 days'
$$;
revoke all on function lemma_life.purge_mcp_step_receipts() from public, anon, authenticated, service_role;
do $jobs$
begin
  if exists (select 1 from pg_catalog.pg_extension where extname = 'pg_cron') then
    perform cron.schedule('lemma-life-mcp-step-retention','47 3 * * *','select lemma_life.purge_mcp_step_receipts()');
  end if;
end
$jobs$;

create index life_oauth_consent_receipt_owner_revision on lemma_life.oauth_consent_receipts(user_id,revision);

-- A Life revoke preserves the OAuth client registration. Only a fresh Auth
-- authorization processed by the consent transaction can reconnect it.
create function lemma_life.record_connection_reconnect()
returns trigger language plpgsql security definer set search_path = '' as $$
declare
  revocation lemma_life.connection_revocations;
begin
  select v.* into revocation from lemma_life.connection_revocations v
  join public.life_clients c on (c.user_id,c.id) = (v.user_id,v.client_id)
  where (c.user_id,c.oauth_client_id) = (new.user_id,new.oauth_client_id)
  for update of v;
  if not found then return new; end if;
  if not exists (
    select 1 from lemma_life.oauth_consent_receipts r
    join auth.oauth_authorizations a on a.id = r.authorization_id
    where (r.user_id,r.revision,a.user_id,a.client_id) = (new.user_id,new.revision,new.user_id,new.oauth_client_id)
      and a.created_at > revocation.revoked_at
  ) then
    raise exception 'A fresh OAuth authorization is required to reconnect' using errcode = '42501';
  end if;
  if revocation.reconnected_at is null then
    update lemma_life.connection_revocations set reconnected_at = pg_catalog.clock_timestamp()
      where (user_id,client_id) = (revocation.user_id,revocation.client_id);
  end if;
  return new;
end
$$;
revoke all on function lemma_life.record_connection_reconnect() from public, anon, authenticated, service_role;
create trigger life_oauth_connection_reconnect after update of revision on lemma_life.oauth_consent_state
  for each row when (old.revision is distinct from new.revision) execute function lemma_life.record_connection_reconnect();

-- GoTrue creates the session and consumes the authorization in one exchange
-- transaction. The authorization FK cascades to this private receipt. Bind
-- only that transaction's session to the latest recorded consent; timestamps
-- alone cannot distinguish a late exchange of a previously issued code.
create function lemma_life.bind_reconnected_oauth_session()
returns trigger language plpgsql security definer set search_path = '' as $$
begin
  if old.recorded then
    insert into lemma_life.mcp_reconnected_sessions(user_id,client_id,auth_session_id,revoked_at)
    select c.user_id,c.id,s.id,v.revoked_at
    from lemma_life.oauth_consent_state state
    join public.life_clients c on (c.user_id,c.oauth_client_id) = (state.user_id,state.oauth_client_id)
    join lemma_life.connection_revocations v on (v.user_id,v.client_id) = (c.user_id,c.id)
    join auth.sessions s on (s.user_id,s.oauth_client_id) = (c.user_id,c.oauth_client_id)
    where (state.user_id,state.revision) = (old.user_id,old.revision)
      and s.created_at > v.reconnected_at and s.xmin = pg_catalog.pg_current_xact_id()::xid
    on conflict (user_id,client_id,auth_session_id) do nothing;
  end if;
  return null;
end
$$;
revoke all on function lemma_life.bind_reconnected_oauth_session() from public, anon, authenticated, service_role;
create trigger life_oauth_connection_session after delete on lemma_life.oauth_consent_receipts
  for each row execute function lemma_life.bind_reconnected_oauth_session();

create function lemma_life.require_owner(p_expected_owner uuid)
returns uuid language plpgsql stable security definer set search_path = '' as $$
declare
  current_owner uuid := lemma_life.first_party_owner();
begin
  if current_owner is null or current_owner is distinct from p_expected_owner then
    raise exception 'First-party Life owner required' using errcode = '42501';
  end if;
  return current_owner;
end
$$;
revoke all on function lemma_life.require_owner(uuid) from public, anon, authenticated, service_role;

create function public.life_security_stop(p_expected_owner uuid)
returns jsonb language sql security definer set search_path = '' as $$
  select lemma_life.stop_for_owner(lemma_life.require_owner(p_expected_owner))
$$;
revoke all on function public.life_security_stop(uuid) from public, anon, authenticated, service_role;
grant execute on function public.life_security_stop(uuid) to authenticated;

create function public.life_security_connection(p_expected_owner uuid,p_client uuid,p_action text)
returns boolean language plpgsql security definer set search_path = '' as $$
declare
  owner_id uuid := lemma_life.require_owner(p_expected_owner);
  client public.life_clients;
  changed_at timestamptz;
begin
  if p_action is null or p_action not in ('suspend','resume','revoke') then
    raise exception 'Unknown Life connection action' using errcode = '22023';
  end if;
  perform 1 from public.life_policy where user_id = owner_id for update;
  select * into client from public.life_clients where (user_id,id) = (owner_id,p_client) for update;
  if not found then raise exception 'Life connection is unavailable' using errcode = '22023'; end if;
  changed_at := pg_catalog.clock_timestamp();
  if p_action in ('suspend','resume') and exists (
    select 1 from lemma_life.connection_revocations v where (v.user_id,v.client_id) = (owner_id,p_client)
      and v.reconnected_at is null
  ) then raise exception 'Reconnect before changing this Life connection' using errcode = '42501'; end if;

  update public.life_clients set status = case when p_action = 'suspend' then 'disabled' else 'active' end
    where (user_id,id) = (owner_id,p_client);
  if p_action in ('suspend','revoke') then
    update public.life_access_requests set decision = 'cancelled',decided_at = changed_at
      where (user_id,client_id) = (owner_id,p_client) and decision = 'pending';
    update public.life_device_commands c set cancelled_at = changed_at
      from public.life_grants g where (g.user_id,g.client_id) = (owner_id,p_client)
        and (c.user_id,c.grant_id) = (g.user_id,g.id) and c.status in ('queued','claimed') and c.expires_at > changed_at;
    update lemma_life.lookup_tasks t set cancelled_at = changed_at
      where (t.user_id,t.client_id) = (owner_id,p_client) and t.cancelled_at is null and t.completed_at is null;
  end if;
  if p_action = 'revoke' then
    insert into lemma_life.connection_revocations(user_id,client_id,revoked_at) values (owner_id,p_client,changed_at)
      on conflict (user_id,client_id) do update set revoked_at = excluded.revoked_at,reconnected_at = null;
    delete from lemma_life.browser_trusted_clients where (user_id,client_id) = (owner_id,p_client);
    update public.life_grants set revoked_at = changed_at
      where (user_id,client_id) = (owner_id,p_client) and revoked_at is null and expires_at > changed_at;
  end if;
  return true;
end
$$;
revoke all on function public.life_security_connection(uuid,uuid,text) from public, anon, authenticated, service_role;
grant execute on function public.life_security_connection(uuid,uuid,text) to authenticated;

create function public.life_security_overview(p_expected_owner uuid)
returns jsonb language plpgsql stable security definer set search_path = '' as $$
declare
  owner_id uuid := lemma_life.require_owner(p_expected_owner);
begin
  return pg_catalog.jsonb_build_object(
    'stopped',coalesce((select not p.enabled and p.stopped_at is not null from public.life_policy p where p.user_id = owner_id),false),
    'sessions', coalesce((select jsonb_agg(jsonb_build_object('id',s.id,'mode',s.mode,'expiresAt',s.expires_at,
      'deviceId',d.app_device_id,'device',d.label) order by s.started_at desc)
      from public.life_browser_sessions s join public.life_device_keys d
        on (d.user_id,d.app_device_id,d.id) = (s.user_id,s.device_id,s.device_key_id)
      join public.life_policy p on (p.user_id,p.generation) = (s.user_id,s.generation) and p.enabled
      where s.user_id = owner_id and s.ended_at is null and s.expires_at > statement_timestamp()
        and d.revoked_at is null
        and ((s.mode <> 'lookup' and s.client_id is null) or exists (
          select 1 from public.life_grants g
          join public.life_clients c on (c.user_id,c.id) = (g.user_id,g.client_id) and c.status = 'active'
          left join lemma_life.connection_revocations rev on (rev.user_id,rev.client_id) = (c.user_id,c.id)
          where (g.user_id,g.client_id,g.generation) = (s.user_id,s.client_id,s.generation)
            and (rev.revoked_at is null or rev.reconnected_at is not null)
            and g.revoked_at is null and g.issued_at <= statement_timestamp() and g.expires_at > statement_timestamp()
            and ((s.mode = 'lookup' and s.state = 'active' and g.scope = 'life.lookup' and exists (
              select 1 from lemma_life.lookup_tasks t
              where (t.user_id,t.id,t.client_id,t.device_id,t.generation,t.grant_id) =
                (s.user_id,s.id,s.client_id,s.device_id,s.generation,g.id)
                and t.completed_at is null and t.cancelled_at is null and t.expires_at > statement_timestamp()
            )) or (s.mode in ('drive','watch') and g.scope = case s.mode when 'drive' then 'life.browser' else 'life.watch' end
              and exists (
                select 1 from lemma_life.browser_bindings b join lemma_life.browser_attachment_versions v
                  on (v.user_id,v.session_id,v.version) = (b.user_id,b.session_id,b.attachment_version)
                where (b.user_id,b.session_id,b.client_id,b.grant_id,b.scope) = (s.user_id,s.id,s.client_id,g.id,g.scope)
              )))
        ))),'[]'::jsonb),
    'connections',coalesce((
      select jsonb_agg(jsonb_build_object('id',c.id,'label',c.label,'state',
        case when v.revoked_at is not null and v.reconnected_at is null then 'revoked'
          when c.status = 'active' then 'active' else 'suspended' end,
        'lastUse',(select max(a.created_at) from public.life_grant_uses a where (a.user_id,a.client_id) = (c.user_id,c.id)),
        'scopes',coalesce((select jsonb_agg(distinct g.scope order by g.scope)
          from public.life_grants g join public.life_policy p on p.user_id = g.user_id and p.generation = g.generation
          where (g.user_id,g.client_id) = (c.user_id,c.id) and c.status = 'active' and p.enabled
            and (v.revoked_at is null or v.reconnected_at is not null)
            and g.issued_at <= statement_timestamp() and g.expires_at > statement_timestamp() and g.revoked_at is null),'[]'::jsonb))
        order by c.label,c.id)
      from public.life_clients c left join lemma_life.connection_revocations v on (v.user_id,v.client_id) = (c.user_id,c.id)
      where c.user_id = owner_id),'[]'::jsonb),
    'phones',coalesce((select jsonb_agg(jsonb_build_object('id',d.app_device_id,'label',d.label,'createdAt',d.created_at,
      'revokedAt',d.revoked_at,'reachable',r.device_id is not null) order by d.revoked_at nulls first,d.created_at desc,d.id)
      from (select distinct on (k.app_device_id) k.* from public.life_device_keys k
        where k.user_id = owner_id and k.purpose = 'device'
        order by k.app_device_id,k.revoked_at nulls first,k.created_at desc,k.id) d
      left join lemma_life.reachable_life_phones(owner_id,statement_timestamp()) r on r.device_id = d.app_device_id),'[]'::jsonb));
end
$$;
revoke all on function public.life_security_overview(uuid) from public, anon, authenticated, service_role;
grant execute on function public.life_security_overview(uuid) to authenticated;

create index life_grant_uses_owner_audit_time on public.life_grant_uses(user_id,created_at desc,request_key);

create function public.life_security_audit(p_expected_owner uuid,p_day date,p_client uuid,p_kind text,
  p_before_at timestamptz default null,p_before_id uuid default null,p_time_zone text default 'UTC')
returns jsonb language plpgsql stable security definer set search_path = '' as $$
declare
  owner_id uuid := lemma_life.require_owner(p_expected_owner);
  day_start timestamptz := '-infinity';
  day_end timestamptz := 'infinity';
  matching_tools text[] := case p_kind
    when 'life_context' then array['life_context','life.context.read']
    when 'life_items' then array['life_search','life_get','life.items.read']
    when 'propose' then array['propose','life.propose']
    when 'browser' then array['browser_read','browser_act','life.browser','life.watch']
    when 'lookup' then array['lookup','life.lookup']
    else array[p_kind]
  end;
  lines jsonb;
begin
  if (p_before_at is null) <> (p_before_id is null) then
    raise exception 'Both audit cursor fields are required' using errcode = '22023';
  end if;
  if p_time_zone is distinct from 'UTC' and not exists (
    select 1 from pg_catalog.pg_timezone_names tz where tz.name = p_time_zone
  ) then
    raise exception 'Unknown audit time zone' using errcode = '22023';
  end if;
  if p_day between date '0001-01-01' and date '9999-12-31' then
    -- Bound the index scan in UTC. The local-date check also covers a clock
    -- change that repeats midnight, when converting midnight would pick one occurrence.
    day_start := (p_day - 1)::timestamp at time zone 'UTC';
    day_end := (p_day + 2)::timestamp at time zone 'UTC';
  end if;
  with activity as (
    select g.request_key as id,g.created_at as at,g.client_id as client,
      coalesce(d.tool,g.scope) as tool,d.operation,coalesce(d.outcome,g.decision) as outcome,d.session_id as session
    from public.life_grant_uses g left join lemma_life.mcp_call_details d
      on (d.user_id,d.request_key) = (g.user_id,g.request_key) where g.user_id = owner_id
    union all
    select b.id,b.created_at,s.client_id,'browser_act',b.step_kind,b.decision,b.session_id
    from public.life_browser_steps b join public.life_browser_sessions s
      on (s.user_id,s.id) = (b.user_id,b.session_id) where b.user_id = owner_id
    union all
    select b.id,g.created_at,g.client_id,'browser_act',b.step_kind,b.outcome,b.session_id
    from lemma_life.mcp_browser_step_receipts b join public.life_grant_uses g
      on (g.user_id,g.request_key) = (b.user_id,b.request_key) where b.user_id = owner_id
  ), filtered as (
    select a.* from activity a
    where a.at between day_start and day_end
      and (p_day is null or (a.at at time zone p_time_zone)::date = p_day)
      and (p_client is null or p_client = a.client) and (p_kind is null or a.tool = any(matching_tools))
      and (p_before_at is null or a.at < p_before_at or (a.at = p_before_at and a.id > p_before_id))
    order by a.at desc,a.id limit 100
  )
  select coalesce(jsonb_agg(to_jsonb(f) order by f.at desc,f.id),'[]'::jsonb) into lines from filtered f;
  return lines;
end
$$;
revoke all on function public.life_security_audit(uuid,date,uuid,text,timestamptz,uuid,text) from public, anon, authenticated, service_role;
grant execute on function public.life_security_audit(uuid,date,uuid,text,timestamptz,uuid,text) to authenticated;
