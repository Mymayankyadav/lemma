create table public.life_site_groups (
  user_id uuid not null references auth.users(id) on delete cascade,
  id uuid not null default gen_random_uuid(),
  label text not null check (char_length(btrim(label)) between 1 and 120),
  -- Membership follows canonical origins, including sites with no override or lookup connection.
  sites text[] not null default '{}' check (cardinality(sites) <= 500),
  created_at timestamptz not null default statement_timestamp(),
  primary key (user_id,id),
  unique (user_id,label)
);

create table public.life_site_rules (
  user_id uuid not null references auth.users(id) on delete cascade,
  id uuid not null default gen_random_uuid(),
  group_id uuid not null,
  site_id uuid,
  -- A null origin is group-wide; a disconnected site keeps its origin.
  origin text,
  action_class text not null check (action_class in ('sensitive.input','send','account.create','order',
    'payment','navigate','read','download','field.edit','form.submit','upload','account.sign_in')),
  decision text not null default 'blocked' check (decision in ('blocked','ask-every-time','session-only','allow')),
  scope text not null default 'all' check (scope in ('all','session')),
  session_id uuid,
  made_on text not null default 'web' check (made_on in ('web','phone')),
  signed_by_key_id uuid,
  signed_statement text check (octet_length(signed_statement) between 1 and 4096),
  device_signature bytea check (octet_length(device_signature) between 8 and 72),
  version integer not null default 1 check (version > 0),
  updated_at timestamptz not null default statement_timestamp(),
  primary key (user_id,id),
  unique nulls not distinct (user_id,group_id,origin,action_class,session_id),
  foreign key (user_id,group_id) references public.life_site_groups(user_id,id) deferrable initially deferred,
  foreign key (user_id,site_id,origin) references public.life_sites(user_id,id,origin)
    on delete set null (site_id) deferrable initially deferred,
  foreign key (user_id,signed_by_key_id) references public.life_device_keys(user_id,id) deferrable initially deferred,
  check (site_id is null or origin is not null),
  check ((scope = 'session') = (session_id is not null)),
  check ((made_on = 'web' and signed_by_key_id is null and signed_statement is null and device_signature is null)
    or (made_on = 'phone' and signed_by_key_id is not null and signed_statement is not null and device_signature is not null)),
  check (decision = 'blocked' or (made_on = 'phone'
    and action_class not in ('sensitive.input','send','account.create','order','payment')))
);
create index life_site_rules_site on public.life_site_rules(user_id,origin,site_id);
create index life_site_rules_device on public.life_site_rules(user_id,signed_by_key_id);
create index life_site_rules_session on public.life_site_rules(user_id,session_id) where session_id is not null;

-- A lookup connection can be forgotten independently of the browser policy.
-- Reconnecting restores the association without changing the retained decision.
create function lemma_life.link_site_rules()
returns trigger language plpgsql security definer set search_path = '' as $$
begin
  update public.life_site_rules set site_id = new.id
    where (user_id,origin) = (new.user_id,new.origin) and site_id is null;
  return null;
end
$$;
revoke all on function lemma_life.link_site_rules() from public, anon, authenticated, service_role;
create trigger life_sites_link_rules after insert on public.life_sites
  for each row execute function lemma_life.link_site_rules();

create table public.life_browser_sessions (
  user_id uuid not null references auth.users(id) on delete cascade,
  id uuid not null default gen_random_uuid(),
  device_id uuid not null,
  device_key_id uuid not null,
  generation bigint not null check (generation >= 0),
  mode text not null check (mode in ('watch','drive','lookup')),
  client_id uuid,
  attach_code_hash bytea check (octet_length(attach_code_hash) = 32),
  attach_expires_at timestamptz,
  task text not null check (char_length(btrim(task)) between 1 and 200),
  preset text not null default 'research' check (preset in ('research','shopping','errands','custom')),
  overrides jsonb not null default '{}' check (jsonb_typeof(overrides) = 'object' and pg_column_size(overrides) <= 4096),
  allow_history boolean not null default false,
  tabs_max integer not null default 8 check (tabs_max between 1 and 8),
  step_budget integer not null default 300 check (step_budget between 1 and 1000),
  steps_used integer not null default 0 check (steps_used between 0 and step_budget),
  state text not null default 'waiting_for_chat' check (state in ('waiting_for_chat','active','paused','handed_over','ended')),
  pause_reason text check (pause_reason in ('owner_touch','left_browser','locked','approval','hand_over','idle','stop','expired')),
  last_event_seq bigint not null default 0 check (last_event_seq >= 0),
  started_at timestamptz not null default statement_timestamp(),
  expires_at timestamptz not null,
  ended_at timestamptz,
  end_reason text check (end_reason in ('stopped','expired','owner','handed_over','refused','done')),
  primary key (user_id,id),
  unique (user_id,device_id,device_key_id,generation,id),
  foreign key (user_id,device_id,device_key_id) references public.life_device_keys(user_id,app_device_id,id) on delete cascade,
  foreign key (user_id,client_id) references public.life_clients(user_id,id),
  check (isfinite(started_at) and isfinite(expires_at)
    and expires_at > started_at and (mode = 'watch' or expires_at - started_at <= interval '60 minutes')),
  check ((ended_at is null) = (end_reason is null) and (ended_at is null or isfinite(ended_at))),
  check ((state = 'ended') = (ended_at is not null)),
  check ((attach_code_hash is null) = (attach_expires_at is null)),
  check (attach_expires_at is null or (client_id is not null and state = 'waiting_for_chat'
    and attach_expires_at > started_at and attach_expires_at <= expires_at
    and attach_expires_at - started_at <= interval '5 minutes'))
);
create index life_browser_sessions_open on public.life_browser_sessions(user_id, expires_at) where ended_at is null;
create index life_browser_sessions_expiry on public.life_browser_sessions(expires_at);
alter table public.life_site_rules add constraint life_site_rules_session_owner
  foreign key (user_id,session_id) references public.life_browser_sessions(user_id,id) on delete cascade;
alter table public.life_device_commands
  add constraint life_device_commands_session_owner foreign key (user_id,device_id,device_key_id,generation,session_id)
  references public.life_browser_sessions(user_id,device_id,device_key_id,generation,id) on delete cascade;

create table public.life_browser_events (
  user_id uuid not null references auth.users(id) on delete cascade,
  session_id uuid not null,
  id uuid not null default gen_random_uuid(),
  seq bigint not null check (seq > 0),
  kind text not null check (kind in ('started','page','owner_message','approval','handover_done','paused','resumed',
    'ended','snapshot','waiting_for_owner','handed_over','stopped')),
  payload jsonb not null default '{}' check (jsonb_typeof(payload) = 'object' and pg_column_size(payload) <= 8192),
  created_at timestamptz not null default statement_timestamp(),
  primary key (user_id,session_id,id),
  unique (user_id,session_id,seq),
  foreign key (user_id,session_id) references public.life_browser_sessions(user_id,id) on delete cascade
);
create index life_browser_events_created_at on public.life_browser_events(created_at);

create table public.life_browser_steps (
  user_id uuid not null references auth.users(id) on delete cascade,
  session_id uuid not null,
  id uuid not null default gen_random_uuid(),
  command_id uuid not null,
  position smallint not null check (position between 1 and 5),
  step_kind text not null check (step_kind in ('click','fill_text','select','navigate','scroll')),
  step jsonb not null,
  action_class text check (action_class in ('sensitive.input','send','account.create','order',
    'payment','navigate','read','download','field.edit','form.submit','upload','account.sign_in')),
  decision text not null check (decision in ('allowed','blocked','handed_over','waiting_for_owner','applied','refused','paused','stale_ref')),
  rule_source text not null check (rule_source in ('session','site','group','default','fixed')),
  requests_held integer not null default 0 check (requests_held >= 0),
  requests_blocked integer not null default 0 check (requests_blocked >= 0),
  created_at timestamptz not null default statement_timestamp(),
  primary key (user_id,session_id,id),
  unique (user_id,session_id,command_id,position),
  foreign key (user_id,session_id) references public.life_browser_sessions(user_id,id) on delete cascade,
  -- The journal keeps the operation after the command expires. Its description
  -- accepts a kind and safe scroll parameters, with no field text or page data.
  constraint life_browser_steps_redacted check ((
    step = jsonb_build_object('kind',step_kind) or (step_kind = 'scroll'
      and step->'direction' in ('"up"'::jsonb,'"down"'::jsonb)
      and step->'viewport_steps' in ('1'::jsonb,'2'::jsonb,'3'::jsonb)
      and (step - array['direction','viewport_steps']) = jsonb_build_object('kind',step_kind))
  ) is true),
  constraint life_browser_steps_fixed_blocked check (
    action_class is null or action_class not in ('sensitive.input','send','account.create','order','payment')
    or decision not in ('allowed','applied'))
);
create index life_browser_steps_created_at on public.life_browser_steps(created_at);

alter table public.life_site_groups enable row level security;
alter table public.life_site_rules enable row level security;
alter table public.life_browser_sessions enable row level security;
alter table public.life_browser_events enable row level security;
alter table public.life_browser_steps enable row level security;
revoke all on table public.life_site_groups, public.life_site_rules, public.life_browser_sessions,
  public.life_browser_events, public.life_browser_steps from public, anon, authenticated, service_role;
grant select on table public.life_site_groups, public.life_site_rules, public.life_browser_sessions,
  public.life_browser_events, public.life_browser_steps to authenticated;
grant insert (user_id,label,sites), update (label,sites) on public.life_site_groups to authenticated;
grant select, insert on table public.life_browser_sessions, public.life_browser_events, public.life_browser_steps to service_role;
grant update (client_id,attach_code_hash,attach_expires_at,state,pause_reason,steps_used,ended_at,end_reason)
  on public.life_browser_sessions to service_role;

create policy life_site_groups_owner_read on public.life_site_groups for select to authenticated
  using (user_id = (select lemma_life.first_party_owner()));
create policy life_site_groups_owner_insert on public.life_site_groups for insert to authenticated
  with check (user_id = (select lemma_life.first_party_owner()));
create policy life_site_groups_owner_update on public.life_site_groups for update to authenticated
  using (user_id = (select lemma_life.first_party_owner()))
  with check (user_id = (select lemma_life.first_party_owner()));
create policy life_site_rules_owner_read on public.life_site_rules for select to authenticated
  using (user_id = (select lemma_life.first_party_owner()));
create policy life_browser_sessions_owner_read on public.life_browser_sessions for select to authenticated
  using (user_id = (select lemma_life.first_party_owner()));
create policy life_browser_events_owner_read on public.life_browser_events for select to authenticated
  using (user_id = (select lemma_life.first_party_owner()));
create policy life_browser_steps_owner_read on public.life_browser_steps for select to authenticated
  using (user_id = (select lemma_life.first_party_owner()));

create function lemma_life.check_site_group_membership()
returns trigger language plpgsql security definer set search_path = '' as $$
declare
  adds_sites boolean;
  removes_sites boolean;
begin
  if coalesce(pg_catalog.array_ndims(new.sites),1) <> 1 or pg_catalog.cardinality(new.sites) > 500 then
    raise exception 'A Life site group can hold up to 500 origins' using errcode = '23514';
  end if;
  -- Match the ExactOrigin check used by life_sites, even for an origin without a lookup.
  if exists (select 1 from pg_catalog.unnest(new.sites) member(origin)
    where member.origin is null or member.origin !~
    '^https://(?=[a-z0-9.-]{1,253}(?::|$))(?:[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?\.)+[a-z](?:[a-z0-9-]{0,61}[a-z0-9])?(?::(?:[1-9][0-9]{0,3}|[1-5][0-9]{4}|6[0-4][0-9]{3}|65[0-4][0-9]{2}|655[0-2][0-9]|6553[0-5]))?$'
    or member.origin ~ ':443$') or pg_catalog.cardinality(new.sites) <> (
      select count(distinct member.origin) from pg_catalog.unnest(new.sites) member(origin)
    ) then
    raise exception 'Life group membership requires distinct canonical HTTPS origins' using errcode = '23514';
  end if;

  if tg_op = 'UPDATE' and pg_catalog.current_setting('role',true) = 'authenticated' then
    adds_sites := not (old.sites @> new.sites);
    removes_sites := not (new.sites @> old.sites);
    -- A web edit can add a block or remove an allowance, while preserving stricter inherited rules.
    if (adds_sites or removes_sites) and exists (
      select 1 from public.life_site_rules r
      where (r.user_id,r.group_id) = (old.user_id,old.id) and r.origin is null
        and ((removes_sites and r.decision <> 'allow') or (adds_sites and r.decision <> 'blocked'))
        and (r.session_id is null or exists (
          select 1 from public.life_browser_sessions s where (s.user_id,s.id) = (r.user_id,r.session_id)
            and s.ended_at is null and s.expires_at > pg_catalog.clock_timestamp()
        ))
    ) then
      raise exception 'Loosening Life group membership requires phone approval' using errcode = '42501';
    end if;
  end if;
  return new;
end
$$;
revoke all on function lemma_life.check_site_group_membership() from public, anon, authenticated, service_role;
create trigger life_site_groups_check_membership before insert or update of sites on public.life_site_groups
  for each row execute function lemma_life.check_site_group_membership();

-- Only the first-party owner can tighten a rule. A phone-signed loosening path
-- requires a separate verifier. A public-key row alone carries no rule authority.
create function lemma_life.block_site_rule(p_group uuid,p_site uuid,p_action text,p_session uuid)
returns void language plpgsql security definer set search_path = '' as $$
declare
  owner_id uuid := lemma_life.first_party_owner();
  site_origin text;
begin
  if owner_id is null then raise exception 'First-party Life owner required' using errcode = '42501'; end if;
  -- Group rules and owner membership edits serialize on the group row.
  perform 1 from public.life_site_groups where (user_id,id) = (owner_id,p_group) for share;
  if not found then raise exception 'Unknown rule group' using errcode = '22023'; end if;
  if p_site is not null then
    select origin into site_origin from public.life_sites where (user_id,id) = (owner_id,p_site) for share;
    if not found then raise exception 'Unknown site' using errcode = '22023'; end if;
  end if;
  if p_session is not null then
    perform 1 from public.life_browser_sessions where (user_id,id) = (owner_id,p_session)
      and ended_at is null and expires_at > pg_catalog.clock_timestamp() for share;
    if not found then raise exception 'Life session is unavailable' using errcode = '42501'; end if;
  end if;
  insert into public.life_site_rules(user_id,group_id,site_id,origin,action_class,scope,session_id)
    values (owner_id,p_group,p_site,site_origin,p_action,case when p_session is null then 'all' else 'session' end,p_session)
    on conflict (user_id,group_id,origin,action_class,session_id) do update
    set site_id = excluded.site_id, decision = 'blocked', made_on = 'web',
      signed_by_key_id = null, signed_statement = null, device_signature = null,
      version = life_site_rules.version + 1, updated_at = pg_catalog.statement_timestamp();
end
$$;
revoke all on function lemma_life.block_site_rule(uuid,uuid,text,uuid) from public, anon, authenticated, service_role;
grant execute on function lemma_life.block_site_rule(uuid,uuid,text,uuid) to authenticated;
create function public.life_block_site_rule(p_group uuid,p_site uuid,p_action text,p_session uuid default null)
returns void language sql set search_path = '' as $$
  select lemma_life.block_site_rule(p_group,p_site,p_action,p_session)
$$;
revoke all on function public.life_block_site_rule(uuid,uuid,text,uuid) from public, anon, authenticated, service_role;
grant execute on function public.life_block_site_rule(uuid,uuid,text,uuid) to authenticated;

create function lemma_life.check_site_rule_signer()
returns trigger language plpgsql security definer set search_path = '' as $$
declare
  signing_device uuid;
begin
  if new.origin is null then
    perform 1 from public.life_site_groups where (user_id,id) = (new.user_id,new.group_id) for share;
    if not found then raise exception 'Unknown rule group' using errcode = '23503'; end if;
  end if;
  select app_device_id into signing_device from public.life_device_keys
    where (user_id,id) = (new.user_id,new.signed_by_key_id) and purpose = 'rules' and revoked_at is null for share;
  if not found or (new.session_id is not null and not exists (
    select 1 from public.life_browser_sessions where (user_id,id,device_id) = (new.user_id,new.session_id,signing_device)
  )) then
    raise exception 'Life rules signing key is unavailable for this target' using errcode = '42501';
  end if;
  return new;
end
$$;
revoke all on function lemma_life.check_site_rule_signer() from public, anon, authenticated, service_role;
create trigger life_site_rules_check_signer before insert or update of signed_by_key_id,signed_statement,device_signature,session_id
  on public.life_site_rules for each row when (new.signed_by_key_id is not null)
  execute function lemma_life.check_site_rule_signer();

create function lemma_life.check_browser_session()
returns trigger language plpgsql security definer set search_path = '' as $$
begin
  if tg_op = 'UPDATE' then
    if old.ended_at is not null
       and (new.ended_at,new.end_reason,new.state) is distinct from (old.ended_at,old.end_reason,old.state) then
      raise exception 'An ended Life session cannot be changed' using errcode = '42501';
    end if;
    if old.client_id is not null and new.client_id is distinct from old.client_id then
      raise exception 'A Life session cannot change clients' using errcode = '42501';
    end if;
    if old.state <> 'waiting_for_chat' and new.state = 'waiting_for_chat' then
      raise exception 'Life session attach state cannot reopen' using errcode = '42501';
    end if;
    if old.state = 'waiting_for_chat' and new.state = 'active'
       and old.attach_expires_at <= pg_catalog.clock_timestamp() then
      raise exception 'Life session attach code has expired' using errcode = '42501';
    end if;
  else
    new.last_event_seq := 0;
    if new.ended_at is null then
      new.device_key_id := lemma_life.require_active_device(new.user_id,new.device_id,new.generation);
      if new.expires_at <= pg_catalog.clock_timestamp() then
        raise exception 'Life session has expired' using errcode = '22023';
      end if;
    end if;
  end if;
  if new.ended_at is not null then new.state := 'ended'; end if;
  if tg_op = 'UPDATE' and old.state = 'waiting_for_chat' and new.state <> 'waiting_for_chat' then
    new.attach_code_hash := null;
    new.attach_expires_at := null;
  end if;
  return new;
end
$$;
revoke all on function lemma_life.check_browser_session() from public, anon, authenticated, service_role;
create trigger life_browser_sessions_check_active before insert or update on public.life_browser_sessions
  for each row execute function lemma_life.check_browser_session();

-- The session owns the cursor, so expired queue rows never allow a sequence to be reused.
create function lemma_life.sequence_browser_event()
returns trigger language plpgsql security definer set search_path = '' as $$
declare
  next_seq bigint;
begin
  update public.life_browser_sessions set last_event_seq = last_event_seq + 1
    where (user_id,id) = (new.user_id,new.session_id) returning last_event_seq into next_seq;
  if not found then raise exception 'Life session is unavailable' using errcode = '23503'; end if;
  if new.seq is not null and new.seq <> next_seq then
    raise exception 'Life browser event sequence is out of order' using errcode = '22023';
  end if;
  new.seq := next_seq;
  return new;
end
$$;
revoke all on function lemma_life.sequence_browser_event() from public, anon, authenticated, service_role;
create trigger life_browser_events_sequence before insert on public.life_browser_events
  for each row execute function lemma_life.sequence_browser_event();

create function lemma_life.check_command_session()
returns trigger language plpgsql security definer set search_path = '' as $$
begin
  if new.session_id is null then return new; end if;
  if tg_op = 'INSERT' then
    -- check_active has already pinned the command to the current device key.
    perform 1 from public.life_browser_sessions s
      where (s.user_id,s.device_id,s.device_key_id,s.generation,s.id) =
        (new.user_id,new.device_id,new.device_key_id,new.generation,new.session_id)
      and s.ended_at is null and s.expires_at > pg_catalog.clock_timestamp()
      and s.expires_at >= new.expires_at
      and (s.mode = 'lookup') = (new.kind = 'lookup')
      and (new.kind <> 'lookup' or s.state = 'active')
      and (new.grant_id is null or exists (
        select 1 from public.life_grants g where (g.user_id,g.id,g.client_id) = (s.user_id,new.grant_id,s.client_id)
          and g.scope = case s.mode when 'watch' then 'life.watch' when 'drive' then 'life.browser' else 'life.lookup' end
      )) for share;
  else
    -- A claim holds the command row. Stop takes the session lock before the command lock.
    perform 1 from public.life_browser_sessions s
      where (s.user_id,s.id) = (new.user_id,new.session_id)
        and s.ended_at is null and s.expires_at > pg_catalog.clock_timestamp()
        and (new.kind <> 'lookup' or s.state = 'active');
  end if;
  if not found then raise exception 'Life session is unavailable' using errcode = '42501'; end if;
  return new;
end
$$;
revoke all on function lemma_life.check_command_session() from public, anon, authenticated, service_role;
create trigger life_device_commands_check_session before insert on public.life_device_commands
  for each row execute function lemma_life.check_command_session();
create trigger life_device_commands_check_claim_session before update of status on public.life_device_commands
  for each row when (old.status = 'queued' and new.status = 'claimed')
  execute function lemma_life.check_command_session();

create function public.life_revoke_device_keys(p_device_id uuid)
returns void language plpgsql security definer set search_path = '' as $$
declare
  owner_id uuid := lemma_life.first_party_owner();
  revoked_at_time timestamptz;
  ended_session_id uuid;
begin
  if owner_id is null then raise exception 'First-party Life owner required' using errcode = '42501'; end if;
  perform 1 from public.app_devices where (user_id, id) = (owner_id, p_device_id) for no key update;
  if not found then raise exception 'Life app device is unavailable' using errcode = '42501'; end if;
  perform 1 from public.life_device_keys
    where (user_id, app_device_id) = (owner_id, p_device_id) and revoked_at is null for update;
  if not found then return; end if;
  revoked_at_time := pg_catalog.clock_timestamp();
  update public.life_device_keys set revoked_at = revoked_at_time
    where (user_id, app_device_id) = (owner_id, p_device_id) and revoked_at is null;

  for ended_session_id in
    update public.life_browser_sessions set ended_at = revoked_at_time, end_reason = 'owner'
      where (user_id, device_id) = (owner_id, p_device_id) and ended_at is null returning id
  loop
    insert into public.life_browser_events(user_id,session_id,kind,created_at)
      values (owner_id,ended_session_id,'ended',revoked_at_time);
  end loop;

  update public.life_device_commands as c set cancelled_at = revoked_at_time
    where (c.user_id, c.device_id) = (owner_id, p_device_id) and c.cancelled_at is null
      and c.status in ('queued','claimed')
      and c.expires_at > revoked_at_time
      and not exists (select 1 from public.life_device_results r where (r.user_id, r.command_id) = (c.user_id, c.id));
end
$$;
revoke all on function public.life_revoke_device_keys(uuid) from public, anon, authenticated, service_role;
grant execute on function public.life_revoke_device_keys(uuid) to authenticated;

-- Preserve L1's owner check, policy lock, grant/request changes and receipt.
create or replace function lemma_life.stop_all()
returns jsonb language plpgsql security definer set search_path = '' as $$
declare
  v_owner uuid := lemma_life.first_party_owner();
  v_policy public.life_policy%rowtype;
  v_stop timestamptz;
  ended_session_id uuid;
begin
  if v_owner is null then
    raise exception 'First-party Life owner required' using errcode = '42501';
  end if;
  insert into public.life_policy(user_id) values (v_owner) on conflict (user_id) do nothing;
  select * into strict v_policy from public.life_policy where user_id = v_owner for update;
  if v_policy.enabled or v_policy.stopped_at is null or exists (
    select 1 from public.life_access_requests where user_id = v_owner and decision = 'pending'
  ) then
    v_stop := pg_catalog.clock_timestamp();
    update public.life_policy
    set enabled = false, generation = generation + 1, stopped_at = v_stop
    where user_id = v_owner returning * into v_policy;

    update public.life_grants
    set revoked_at = v_stop
    where user_id = v_owner and revoked_at is null and expires_at > v_stop;

    update public.life_access_requests
    set decision = 'cancelled', decided_at = v_stop
    where user_id = v_owner and decision = 'pending';

    for ended_session_id in
      update public.life_browser_sessions set ended_at = v_stop, end_reason = 'stopped'
      where user_id = v_owner and ended_at is null returning id
    loop
      insert into public.life_browser_events(user_id,session_id,kind,created_at)
        values (v_owner,ended_session_id,'stopped',v_stop);
    end loop;

    update public.life_device_commands set cancelled_at = v_stop
      where user_id = v_owner and cancelled_at is null and status in ('queued','claimed') and expires_at > v_stop
        and not exists (select 1 from public.life_device_results r
          where (r.user_id,r.command_id) = (life_device_commands.user_id,life_device_commands.id));
  end if;
  return pg_catalog.jsonb_build_object('generation', v_policy.generation, 'stopped_at', v_policy.stopped_at);
end
$$;

create function lemma_life.purge_browser_history()
returns void language plpgsql set search_path = '' as $$
declare
  purge_at timestamptz := pg_catalog.statement_timestamp();
  old_session record;
begin
  update public.life_browser_sessions set ended_at = expires_at,end_reason = 'expired'
    where ended_at is null and expires_at <= purge_at;
  delete from public.life_browser_events where created_at <= purge_at - interval '1 day';
  delete from public.life_browser_steps where created_at <= purge_at - interval '180 days';

  -- Keep audit and queue parents until their independent retention windows end.
  -- The command janitor preserves a command while it still has a result.
  for old_session in
    select s.user_id,s.id from public.life_browser_sessions s
    where s.ended_at is not null and s.expires_at <= purge_at - interval '30 days'
    for update skip locked
  loop
    delete from public.life_browser_sessions s
      where (s.user_id,s.id) = (old_session.user_id,old_session.id)
      and not exists (select 1 from public.life_browser_events e where (e.user_id,e.session_id) = (s.user_id,s.id))
      and not exists (select 1 from public.life_browser_steps a where (a.user_id,a.session_id) = (s.user_id,s.id))
      and not exists (select 1 from public.life_device_commands c where (c.user_id,c.session_id) = (s.user_id,s.id));
  end loop;
end
$$;
revoke all on function lemma_life.purge_browser_history() from public, anon, authenticated, service_role;

do $jobs$
begin
  if exists (select 1 from pg_catalog.pg_available_extensions where name = 'pg_cron') then
    create extension if not exists pg_cron;
    perform cron.schedule('lemma-life-device-expiry','* * * * *','select lemma_life.purge_device_commands()');
    perform cron.schedule('lemma-life-history-retention','37 3 * * *',
      'select lemma_life.purge_browser_history(), lemma_life.purge_expired_data()');
  end if;
end
$jobs$;
