-- OS-L6 storage and revocation. These proposed v1 bounds issue no grants on migration.
-- The Data API exposes public, never this private schema.
create schema lemma_life;
grant usage on schema lemma_life to authenticated, service_role;

create function lemma_life.scope_max(p_scope text)
returns interval language sql immutable strict set search_path = '' as $$
  select case p_scope
    when 'life.context.read' then interval '24 hours'
    when 'life.items.read' then interval '24 hours'
    when 'life.propose' then interval '1 hour'
    when 'life.browser' then interval '15 minutes'
    when 'life.watch' then interval '15 minutes'
    when 'life.lookup' then interval '15 minutes'
  end
$$;
revoke all on function lemma_life.scope_max(text) from public, anon, authenticated, service_role;

create table public.life_policy (
  user_id uuid primary key references auth.users(id) on delete cascade,
  enabled boolean not null default false,
  generation bigint not null default 0 check (generation >= 0),
  stopped_at timestamptz check (pg_catalog.isfinite(stopped_at))
);

create table public.life_clients (
  user_id uuid not null references auth.users(id) on delete cascade,
  id uuid not null default gen_random_uuid(),
  oauth_client_id uuid not null,
  label text not null check (pg_catalog.char_length(label) <= 120 and pg_catalog.btrim(label) <> ''),
  status text not null default 'disabled' check (status in ('disabled', 'active')),
  primary key (user_id, id),
  unique (user_id, oauth_client_id)
);

create table public.life_access_requests (
  user_id uuid not null references auth.users(id) on delete cascade,
  id uuid not null default gen_random_uuid(),
  client_id uuid not null,
  scope text not null check (lemma_life.scope_max(scope) is not null),
  requested_seconds integer not null check (
    requested_seconds > 0 and pg_catalog.make_interval(secs => requested_seconds) <= lemma_life.scope_max(scope)
  ),
  generation bigint not null check (generation >= 0),
  created_at timestamptz not null default clock_timestamp(),
  deadline_at timestamptz not null,
  decision text not null default 'pending' check (decision in ('pending', 'approved', 'denied', 'cancelled')),
  decided_at timestamptz,
  primary key (user_id, id),
  unique (user_id, client_id, scope, generation, id),
  foreign key (user_id, client_id) references public.life_clients(user_id, id) deferrable initially deferred,
  check (pg_catalog.isfinite(created_at) and pg_catalog.isfinite(deadline_at) and deadline_at > created_at),
  check ((decision = 'pending' and decided_at is null) or
    (decision <> 'pending' and decided_at is not null and pg_catalog.isfinite(decided_at))),
  -- Cancellation records the Stop instant even if the wall clock moved backward.
  check (decision not in ('approved', 'denied') or (decided_at >= created_at and decided_at < deadline_at))
);
create index life_access_requests_pending on public.life_access_requests(user_id) where decision = 'pending';

create table public.life_grants (
  user_id uuid not null references auth.users(id) on delete cascade,
  id uuid not null default gen_random_uuid(),
  client_id uuid not null,
  request_id uuid not null,
  scope text not null check (lemma_life.scope_max(scope) is not null),
  generation bigint not null check (generation >= 0),
  issued_at timestamptz not null,
  expires_at timestamptz not null,
  revoked_at timestamptz,
  primary key (user_id, id),
  unique (user_id, request_id),
  unique (user_id, client_id, scope, id),
  foreign key (user_id, client_id, scope, generation, request_id)
    references public.life_access_requests(user_id, client_id, scope, generation, id) deferrable initially deferred,
  check (
    pg_catalog.isfinite(issued_at) and pg_catalog.isfinite(expires_at)
    and expires_at > issued_at and expires_at - issued_at <= lemma_life.scope_max(scope)
  ),
  -- Stop records the actual revocation time even if the wall clock moved backward.
  check (revoked_at is null or pg_catalog.isfinite(revoked_at))
);
create index life_grants_unrevoked on public.life_grants(user_id, expires_at) where revoked_at is null;

create table public.life_grant_uses (
  user_id uuid not null references auth.users(id) on delete cascade,
  request_key uuid not null,
  client_id uuid not null,
  grant_id uuid,
  scope text not null check (lemma_life.scope_max(scope) is not null),
  decision text not null check (decision in ('served', 'denied')),
  created_at timestamptz not null default clock_timestamp() check (pg_catalog.isfinite(created_at)),
  primary key (user_id, request_key),
  foreign key (user_id, client_id) references public.life_clients(user_id, id) deferrable initially deferred,
  foreign key (user_id, client_id, scope, grant_id)
    references public.life_grants(user_id, client_id, scope, id) deferrable initially deferred,
  check (decision <> 'served' or grant_id is not null)
);
create index life_grant_uses_client on public.life_grant_uses(user_id, client_id, scope, grant_id);

-- PostgREST supplies verified JWT claims. An OAuth token is denied both by its
-- top-level client claim and by the OAuth association on the matching Auth session.
create function lemma_life.first_party_owner()
returns uuid language plpgsql stable security definer set search_path = '' as $$
declare
  v_claims jsonb;
  v_owner uuid;
  v_session uuid;
begin
  v_claims := nullif(pg_catalog.current_setting('request.jwt.claims', true), '')::jsonb;
  if pg_catalog.jsonb_typeof(v_claims) is distinct from 'object'
     or v_claims ->> 'iss' is distinct from 'https://yemqnhnztlbyxmjxidis.supabase.co/auth/v1'
     or v_claims ->> 'role' is distinct from 'authenticated'
     or v_claims ->> 'aud' is distinct from 'authenticated'
     or v_claims -> 'is_anonymous' is distinct from 'false'::jsonb
     or v_claims ? 'client_id'
     or pg_catalog.jsonb_typeof(v_claims -> 'sub') is distinct from 'string'
     or pg_catalog.jsonb_typeof(v_claims -> 'session_id') is distinct from 'string'
     or not pg_catalog.pg_input_is_valid(v_claims ->> 'sub', 'uuid')
     or not pg_catalog.pg_input_is_valid(v_claims ->> 'session_id', 'uuid') then
    return null;
  end if;
  v_owner := (v_claims ->> 'sub')::uuid;
  v_session := (v_claims ->> 'session_id')::uuid;
  if exists (
    select 1 from auth.sessions as s
    where s.id = v_session and s.user_id = v_owner and s.oauth_client_id is null
      and (s.not_after is null or s.not_after > pg_catalog.statement_timestamp())
  ) then
    return v_owner;
  end if;
  return null;
exception when invalid_text_representation then
  return null;
end;
$$;
revoke all on function lemma_life.first_party_owner() from public, anon, authenticated, service_role;
grant execute on function lemma_life.first_party_owner() to authenticated;

alter table public.life_policy enable row level security;
alter table public.life_clients enable row level security;
alter table public.life_access_requests enable row level security;
alter table public.life_grants enable row level security;
alter table public.life_grant_uses enable row level security;

revoke all on table public.life_policy, public.life_clients, public.life_access_requests,
  public.life_grants, public.life_grant_uses from public, anon, authenticated, service_role;
grant select on table public.life_policy, public.life_clients, public.life_access_requests,
  public.life_grants, public.life_grant_uses to authenticated;
grant select, insert on table public.life_grant_uses to service_role;
grant execute on function lemma_life.scope_max(text) to service_role;

create policy life_policy_owner_read on public.life_policy for select to authenticated
  using (user_id = (select lemma_life.first_party_owner()));
create policy life_clients_owner_read on public.life_clients for select to authenticated
  using (user_id = (select lemma_life.first_party_owner()));
create policy life_access_requests_owner_read on public.life_access_requests for select to authenticated
  using (user_id = (select lemma_life.first_party_owner()));
create policy life_grants_owner_read on public.life_grants for select to authenticated
  using (user_id = (select lemma_life.first_party_owner()));
create policy life_grant_uses_owner_read on public.life_grant_uses for select to authenticated
  using (user_id = (select lemma_life.first_party_owner()));
create policy life_grant_uses_gateway_read on public.life_grant_uses for select to service_role using (true);
create policy life_grant_uses_gateway_append on public.life_grant_uses for insert to service_role with check (true);

create function lemma_life.require_registered_client()
returns trigger language plpgsql security definer set search_path = '' as $$
begin
  if not exists (select 1 from auth.oauth_clients where id = new.oauth_client_id and deleted_at is null) then
    raise exception 'Life client is unavailable' using errcode = '23503';
  end if;
  return new;
end;
$$;
revoke all on function lemma_life.require_registered_client() from public, anon, authenticated, service_role;
create trigger life_client_registered before insert or update of oauth_client_id on public.life_clients
  for each row execute function lemma_life.require_registered_client();

-- Owner consent only. A future ingress must write pending requests under the
-- same owner-policy lock. It cannot decide a request or issue a grant directly.
create function lemma_life.decide_access(p_request uuid, p_approve boolean)
returns uuid language plpgsql security definer set search_path = '' as $$
declare
  v_owner uuid := lemma_life.first_party_owner();
  v_policy public.life_policy%rowtype;
  v_request public.life_access_requests%rowtype;
  v_now timestamptz;
  v_grant uuid;
begin
  if v_owner is null then
    raise exception 'First-party Life owner required' using errcode = '42501';
  end if;
  select * into v_policy from public.life_policy where user_id = v_owner for update;
  select * into v_request from public.life_access_requests where user_id = v_owner and id = p_request;
  v_now := pg_catalog.clock_timestamp();
  if v_request.id is null or p_approve is null or v_request.decision <> 'pending'
     or v_request.created_at > v_now or v_request.deadline_at <= v_now
     or v_request.generation is distinct from v_policy.generation
     or v_policy.enabled is distinct from true then
    raise exception 'Life request is unavailable' using errcode = '42501';
  end if;
  if p_approve and not exists (
    select 1 from public.life_clients as c
    join auth.oauth_clients as app on app.id = c.oauth_client_id and app.deleted_at is null
    where c.user_id = v_owner and c.id = v_request.client_id and c.status = 'active'
  ) then
    raise exception 'Life client is unavailable' using errcode = '42501';
  end if;

  update public.life_access_requests
  set decision = case when p_approve then 'approved' else 'denied' end, decided_at = v_now
  where user_id = v_owner and id = p_request;

  if p_approve then
    insert into public.life_grants(user_id, client_id, request_id, scope, generation, issued_at, expires_at)
    values (v_owner, v_request.client_id, p_request, v_request.scope, v_policy.generation, v_now,
      v_now + pg_catalog.make_interval(secs => v_request.requested_seconds))
    returning id into v_grant;
  end if;
  return v_grant;
end;
$$;
revoke all on function lemma_life.decide_access(uuid, boolean) from public, anon, authenticated, service_role;
grant execute on function lemma_life.decide_access(uuid, boolean) to authenticated;

-- The trusted gateway must derive these OAuth inputs from a validated access
-- token. The internal client and verified OAuth session must agree with that token.
-- A positive decision is usable only while the transaction holds the policy lock.
create function lemma_life.grant_allows(
  p_owner uuid, p_client uuid, p_grant uuid, p_scope text,
  p_verified_oauth_client uuid, p_verified_oauth_session uuid
)
returns boolean language plpgsql security definer set search_path = '' as $$
declare
  v_policy public.life_policy%rowtype;
  v_now timestamptz;
begin
  if lemma_life.scope_max(p_scope) is null
     or p_verified_oauth_client is null or p_verified_oauth_session is null then
    return false;
  end if;
  select * into v_policy from public.life_policy where user_id = p_owner for share;
  if v_policy.enabled is distinct from true then
    return false;
  end if;
  v_now := pg_catalog.clock_timestamp();
  return exists (
    select 1 from public.life_grants as g
    join public.life_clients as c on (c.user_id, c.id) = (g.user_id, g.client_id)
    join public.life_access_requests as r on (r.user_id, r.id) = (g.user_id, g.request_id)
    join auth.oauth_clients as app on app.id = c.oauth_client_id and app.deleted_at is null
    join auth.sessions as s on s.id = p_verified_oauth_session and s.user_id = g.user_id
      and s.oauth_client_id = app.id
    where (g.user_id, g.client_id, g.id, g.scope) = (p_owner, p_client, p_grant, p_scope)
      and app.id = p_verified_oauth_client and (s.not_after is null or s.not_after > v_now)
      and g.generation = v_policy.generation and g.revoked_at is null
      and pg_catalog.tstzrange(g.issued_at, g.expires_at, '[)') @> v_now
      and c.status = 'active' and r.decision = 'approved'
  );
end;
$$;
revoke all on function lemma_life.grant_allows(uuid, uuid, uuid, text, uuid, uuid) from public, anon, authenticated, service_role;
grant execute on function lemma_life.grant_allows(uuid, uuid, uuid, text, uuid, uuid) to service_role;

create function lemma_life.stop_all()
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
  end if;
  return pg_catalog.jsonb_build_object('generation', v_policy.generation, 'stopped_at', v_policy.stopped_at);
end;
$$;
revoke all on function lemma_life.stop_all() from public, anon, authenticated, service_role;
grant execute on function lemma_life.stop_all() to authenticated;

create function public.life_stop_all()
returns jsonb language sql set search_path = '' as $$
  select lemma_life.stop_all()
$$;
revoke all on function public.life_stop_all() from public, anon, authenticated, service_role;
grant execute on function public.life_stop_all() to authenticated;
