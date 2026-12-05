create table public.life_site_groups (
  user_id uuid not null references auth.users(id) on delete cascade,
  id uuid not null default gen_random_uuid(),
  label text not null check (char_length(btrim(label)) between 1 and 120),
  created_at timestamptz not null default statement_timestamp(),
  primary key (user_id,id),
  unique (user_id,label)
);

create table public.life_site_rules (
  user_id uuid not null references auth.users(id) on delete cascade,
  group_id uuid not null,
  site_id uuid,
  origin text not null,
  action_class text not null check (action_class in ('sensitive.input','send','account.create','order',
    'payment','navigate','read','download','field.edit','form.submit','upload','account.sign_in')),
  decision text not null default 'blocked' check (decision in ('blocked','ask-every-time','session-only','allow')),
  signed_by_key_id uuid,
  updated_at timestamptz not null default statement_timestamp(),
  primary key (user_id,group_id,origin,action_class),
  foreign key (user_id,group_id) references public.life_site_groups(user_id,id) deferrable initially deferred,
  foreign key (user_id,site_id,origin) references public.life_sites(user_id,id,origin)
    on delete set null (site_id) deferrable initially deferred,
  foreign key (user_id,signed_by_key_id) references public.life_device_keys(user_id,id) deferrable initially deferred,
  check (decision = 'blocked' or (signed_by_key_id is not null
    and action_class not in ('sensitive.input','send','account.create','order','payment')))
);
create index life_site_rules_site on public.life_site_rules(user_id,origin,site_id);
create index life_site_rules_device on public.life_site_rules(user_id,signed_by_key_id);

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
  started_at timestamptz not null default statement_timestamp(),
  expires_at timestamptz not null,
  ended_at timestamptz,
  end_reason text check (end_reason in ('stopped','expired','owner','handed_over','refused','done')),
  primary key (user_id,id),
  unique (user_id,device_id,device_key_id,generation,id),
  foreign key (user_id,device_id,device_key_id) references public.life_device_keys(user_id,app_device_id,id) on delete cascade,
  check (isfinite(started_at) and isfinite(expires_at)
    and expires_at > started_at and expires_at - started_at <= interval '15 minutes'),
  check ((ended_at is null) = (end_reason is null) and (ended_at is null or isfinite(ended_at)))
);
create index life_browser_sessions_open on public.life_browser_sessions(user_id, expires_at) where ended_at is null;
create index life_browser_sessions_expiry on public.life_browser_sessions(expires_at);
alter table public.life_device_commands
  add constraint life_device_commands_session_owner foreign key (user_id,device_id,device_key_id,generation,session_id)
  references public.life_browser_sessions(user_id,device_id,device_key_id,generation,id) on delete cascade;

create table public.life_browser_events (
  user_id uuid not null references auth.users(id) on delete cascade,
  session_id uuid not null,
  id uuid not null default gen_random_uuid(),
  kind text not null check (kind in ('started','snapshot','waiting_for_owner','paused','handed_over','stopped','ended')),
  created_at timestamptz not null default statement_timestamp(),
  primary key (user_id,session_id,id),
  foreign key (user_id,session_id) references public.life_browser_sessions(user_id,id) on delete cascade
);
create index life_browser_events_created_at on public.life_browser_events(created_at);

create table public.life_browser_steps (
  user_id uuid not null references auth.users(id) on delete cascade,
  session_id uuid not null,
  id uuid not null default gen_random_uuid(),
  command_id uuid not null,
  position smallint not null check (position between 1 and 5),
  action_class text not null check (action_class in ('sensitive.input','send','account.create','order',
    'payment','navigate','read','download','field.edit','form.submit','upload','account.sign_in')),
  decision text not null check (decision in ('allowed','blocked','handed_over','waiting_for_owner')),
  created_at timestamptz not null default statement_timestamp(),
  primary key (user_id,session_id,id),
  unique (user_id,session_id,command_id,position),
  foreign key (user_id,session_id) references public.life_browser_sessions(user_id,id) on delete cascade,
  constraint life_browser_steps_fixed_blocked check (
    action_class not in ('sensitive.input','send','account.create','order','payment') or decision <> 'allowed')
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
grant insert (user_id,label), update (label) on public.life_site_groups to authenticated;
grant select, insert on table public.life_browser_sessions, public.life_browser_events, public.life_browser_steps to service_role;
grant update (ended_at,end_reason) on public.life_browser_sessions to service_role;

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

-- Only the first-party owner can tighten a rule. A phone-signed loosening path
-- requires a separate verifier. A public-key row alone carries no rule authority.
create function lemma_life.block_site_rule(p_group uuid,p_site uuid,p_action text)
returns void language plpgsql security definer set search_path = '' as $$
declare
  owner_id uuid := lemma_life.first_party_owner();
  site_origin text;
begin
  if owner_id is null then raise exception 'First-party Life owner required' using errcode = '42501'; end if;
  select origin into site_origin from public.life_sites where (user_id,id) = (owner_id,p_site) for share;
  if not found or not exists (select 1 from public.life_site_groups where (user_id,id) = (owner_id,p_group)) then
    raise exception 'Unknown site or rule group' using errcode = '22023';
  end if;
  insert into public.life_site_rules(user_id,group_id,site_id,origin,action_class)
    values (owner_id,p_group,p_site,site_origin,p_action)
    on conflict (user_id,group_id,origin,action_class) do update
    set site_id = excluded.site_id, decision = 'blocked', signed_by_key_id = null,
      updated_at = pg_catalog.statement_timestamp();
end
$$;
revoke all on function lemma_life.block_site_rule(uuid,uuid,text) from public, anon, authenticated, service_role;
grant execute on function lemma_life.block_site_rule(uuid,uuid,text) to authenticated;
create function public.life_block_site_rule(p_group uuid,p_site uuid,p_action text)
returns void language sql set search_path = '' as $$
  select lemma_life.block_site_rule(p_group,p_site,p_action)
$$;
revoke all on function public.life_block_site_rule(uuid,uuid,text) from public, anon, authenticated, service_role;
grant execute on function public.life_block_site_rule(uuid,uuid,text) to authenticated;

create function lemma_life.check_browser_session()
returns trigger language plpgsql security definer set search_path = '' as $$
begin
  if tg_op = 'UPDATE' then
    if old.ended_at is not null and (new.ended_at,new.end_reason) is distinct from (old.ended_at,old.end_reason) then
      raise exception 'An ended Life session cannot be changed' using errcode = '42501';
    end if;
  elsif new.ended_at is null then
    new.device_key_id := lemma_life.require_active_device(new.user_id,new.device_id,new.generation);
    if new.expires_at <= pg_catalog.clock_timestamp() then
      raise exception 'Life session has expired' using errcode = '22023';
    end if;
  end if;
  return new;
end
$$;
revoke all on function lemma_life.check_browser_session() from public, anon, authenticated, service_role;
create trigger life_browser_sessions_check_active before insert or update on public.life_browser_sessions
  for each row execute function lemma_life.check_browser_session();

create function lemma_life.check_command_session()
returns trigger language plpgsql security definer set search_path = '' as $$
begin
  if new.session_id is not null then
    -- check_active has already pinned the command to the current device key.
    perform 1 from public.life_browser_sessions
      where (user_id,device_id,device_key_id,generation,id) =
        (new.user_id,new.device_id,new.device_key_id,new.generation,new.session_id)
      and ended_at is null and expires_at > pg_catalog.clock_timestamp()
      and expires_at >= new.expires_at for share;
    if not found then raise exception 'Life session is unavailable' using errcode = '42501'; end if;
  end if;
  return new;
end
$$;
revoke all on function lemma_life.check_command_session() from public, anon, authenticated, service_role;
create trigger life_device_commands_check_session before insert on public.life_device_commands
  for each row execute function lemma_life.check_command_session();

create function public.life_revoke_device_keys(p_device_id uuid)
returns void language plpgsql security definer set search_path = '' as $$
declare
  owner_id uuid := lemma_life.first_party_owner();
  revoked_at_time timestamptz;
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

  with ended as (
    update public.life_browser_sessions set ended_at = revoked_at_time, end_reason = 'owner'
      where (user_id, device_id) = (owner_id, p_device_id) and ended_at is null returning id
  )
  insert into public.life_browser_events(user_id,session_id,kind,created_at)
    select owner_id,id,'ended',revoked_at_time from ended;

  update public.life_device_commands as c set cancelled_at = revoked_at_time
    where (c.user_id, c.device_id) = (owner_id, p_device_id) and c.cancelled_at is null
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

    with ended as (
      update public.life_browser_sessions set ended_at = v_stop, end_reason = 'stopped'
      where user_id = v_owner and ended_at is null returning id
    )
    insert into public.life_browser_events(user_id,session_id,kind,created_at)
      select v_owner,id,'stopped',v_stop from ended;

    update public.life_device_commands set cancelled_at = v_stop
      where user_id = v_owner and cancelled_at is null and expires_at > v_stop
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

  -- Check for surviving children after locking the parent. A writer holding the
  -- foreign key lock keeps that session out of this pass.
  for old_session in
    select s.user_id,s.id from public.life_browser_sessions s
    where s.ended_at is not null and s.expires_at <= purge_at - interval '30 days'
    for update skip locked
  loop
    delete from public.life_browser_sessions s
      where (s.user_id,s.id) = (old_session.user_id,old_session.id)
      and not exists (select 1 from public.life_browser_events e where (e.user_id,e.session_id) = (s.user_id,s.id))
      and not exists (select 1 from public.life_browser_steps a where (a.user_id,a.session_id) = (s.user_id,s.id));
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
