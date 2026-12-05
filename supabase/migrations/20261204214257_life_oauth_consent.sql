-- The browser prepares an immutable selection and holds the Auth redirect
-- until the grants commit. The receipt also covers an interrupted response.
create sequence lemma_life.oauth_consent_revision;
create table lemma_life.oauth_consent_receipts (
  authorization_id uuid primary key references auth.oauth_authorizations(id) on delete cascade,
  user_id uuid not null references auth.users(id) on delete cascade,
  scopes text[] not null,
  generation bigint not null,
  revision bigint not null default pg_catalog.nextval('lemma_life.oauth_consent_revision'),
  recorded boolean not null default false
);
alter table lemma_life.oauth_consent_receipts enable row level security;

-- Persist independently of Auth's request cleanup so the next consent can
-- replace precisely its predecessor's grants, preserving other owner decisions.
create table lemma_life.oauth_consent_state (
  user_id uuid not null references auth.users(id) on delete cascade,
  oauth_client_id uuid not null references auth.oauth_clients(id) on delete cascade,
  revision bigint not null default 0,
  grant_ids uuid[] not null default '{}',
  primary key (user_id, oauth_client_id)
);
alter table lemma_life.oauth_consent_state enable row level security;

create function lemma_life.write_oauth_consent(p_authorization_id text, p_oauth_client_id uuid, p_scopes text[], p_finish boolean)
returns void language plpgsql security definer set search_path = '' as $$
declare
  v_owner uuid := lemma_life.first_party_owner();
  v_authorization uuid;
  v_created_at timestamptz;
  v_expires_at timestamptz;
  v_policy public.life_policy%rowtype;
  v_generation bigint;
  v_receipt lemma_life.oauth_consent_receipts%rowtype;
  v_standing lemma_life.oauth_consent_state%rowtype;
  v_label text;
  v_client uuid;
  v_scopes text[];
  v_scope text;
  v_request uuid;
  v_grants uuid[] := '{}';
  v_now timestamptz;
begin
  if v_owner is null then
    raise exception 'First-party Life owner required' using errcode = '42501';
  end if;
  if p_scopes is null or coalesce(pg_catalog.array_ndims(p_scopes), 1) <> 1
     or pg_catalog.cardinality(p_scopes) > 6 or exists (
       select from pg_catalog.unnest(p_scopes) as chosen(scope) where lemma_life.scope_max(chosen.scope) is null
     ) then
    raise exception 'Invalid Life standing scopes' using errcode = '22023';
  end if;
  v_scopes := array(select distinct scope from pg_catalog.unnest(p_scopes) as chosen(scope) order by scope);
  if pg_catalog.cardinality(v_scopes) <> pg_catalog.cardinality(p_scopes) then
    raise exception 'Duplicate Life standing scopes' using errcode = '22023';
  end if;

  -- Supabase owns the authorization and its client metadata. Browser input
  -- identifies the exact request reviewed on screen and carries only the choices.
  select a.id, a.created_at, a.expires_at,
    coalesce(nullif(pg_catalog.btrim(pg_catalog.regexp_replace(c.client_name, '[[:cntrl:]]', '', 'g')), ''), 'OAuth client')
  into v_authorization, v_created_at, v_expires_at, v_label
  from auth.oauth_authorizations as a
  join auth.oauth_clients as c on c.id = a.client_id and c.deleted_at is null
  where a.authorization_id = p_authorization_id and a.client_id = p_oauth_client_id and a.user_id = v_owner
    and ((not p_finish and a.status = 'pending') or (a.status = 'approved' and a.authorization_code is not null))
    and a.code_challenge_method = 's256'
  for share of a, c;
  if not found then
    raise exception 'OAuth request is unavailable' using errcode = '42501';
  end if;

  insert into lemma_life.oauth_consent_state(user_id, oauth_client_id) values (v_owner, p_oauth_client_id)
  on conflict (user_id, oauth_client_id) do nothing;
  select * into strict v_standing from lemma_life.oauth_consent_state
  where user_id = v_owner and oauth_client_id = p_oauth_client_id for update;

  -- The first explicit consent opts in. A pre-existing disabled policy remains
  -- authoritative. This takes the same owner lock as Stop and grant decisions.
  if p_finish then
    insert into public.life_policy(user_id, enabled) values (v_owner, true) on conflict (user_id) do nothing;
  end if;
  select * into v_policy from public.life_policy where user_id = v_owner for update;
  v_generation := coalesce(v_policy.generation, 0);
  v_now := pg_catalog.clock_timestamp();
  if v_policy.enabled is false or v_expires_at <= v_now or v_created_at > v_now
     or v_policy.stopped_at >= v_created_at then
    raise exception 'Life policy or OAuth request is unavailable' using errcode = '42501';
  end if;

  if not p_finish then
    insert into lemma_life.oauth_consent_receipts(authorization_id, user_id, scopes, generation)
    values (v_authorization, v_owner, v_scopes, v_generation)
    on conflict (authorization_id) do nothing;
  end if;
  select * into v_receipt from lemma_life.oauth_consent_receipts where authorization_id = v_authorization for update;
  if v_receipt.user_id is distinct from v_owner or v_receipt.generation is distinct from v_generation then
    raise exception 'Prepared consent is unavailable' using errcode = '42501';
  end if;
  if v_receipt.scopes is distinct from v_scopes then
    raise exception 'OAuth request already prepared with different scopes' using errcode = '22023';
  end if;
  if v_receipt.revision < v_standing.revision then
    raise exception 'OAuth approval was replaced' using errcode = '42501';
  end if;
  if not p_finish then return; end if;

  perform 1 from auth.oauth_consents where user_id = v_owner and client_id = p_oauth_client_id and revoked_at is null for share;
  if not found then
    raise exception 'OAuth approval is no longer active' using errcode = '42501';
  end if;
  if v_receipt.recorded then return; end if;

  insert into public.life_clients(user_id, oauth_client_id, label, status)
  values (v_owner, p_oauth_client_id, pg_catalog.left(v_label, 120), 'active')
  on conflict (user_id, oauth_client_id) do nothing;
  select id into v_client from public.life_clients
  where user_id = v_owner and oauth_client_id = p_oauth_client_id and status = 'active';
  if not found then
    raise exception 'Life client is disabled' using errcode = '42501';
  end if;

  update public.life_grants set revoked_at = v_now
  where user_id = v_owner and client_id = v_client and id = any(v_standing.grant_ids)
    and revoked_at is null;
  foreach v_scope in array v_receipt.scopes loop
    insert into public.life_access_requests(user_id, client_id, scope, requested_seconds, generation, created_at, deadline_at)
    values (v_owner, v_client, v_scope, extract(epoch from lemma_life.scope_max(v_scope))::integer,
      v_generation, v_now, v_expires_at)
    returning id into v_request;
    v_grants := pg_catalog.array_append(v_grants, lemma_life.decide_access(v_request, true));
  end loop;
  update lemma_life.oauth_consent_state set revision = v_receipt.revision, grant_ids = v_grants
  where user_id = v_owner and oauth_client_id = p_oauth_client_id;
  update lemma_life.oauth_consent_receipts set recorded = true where authorization_id = v_authorization;
end;
$$;
revoke all on function lemma_life.write_oauth_consent(text, uuid, text[], boolean) from public, anon, authenticated, service_role;
grant execute on function lemma_life.write_oauth_consent(text, uuid, text[], boolean) to authenticated;

create function public.life_prepare_oauth_consent(p_authorization_id text, p_oauth_client_id uuid, p_scopes text[])
returns void language sql set search_path = '' as $$
  select lemma_life.write_oauth_consent(p_authorization_id, p_oauth_client_id, p_scopes, false)
$$;
revoke all on function public.life_prepare_oauth_consent(text, uuid, text[]) from public, anon, authenticated, service_role;
grant execute on function public.life_prepare_oauth_consent(text, uuid, text[]) to authenticated;

create function public.life_record_oauth_consent(p_authorization_id text, p_oauth_client_id uuid, p_scopes text[])
returns void language sql set search_path = '' as $$
  select lemma_life.write_oauth_consent(p_authorization_id, p_oauth_client_id, p_scopes, true)
$$;
revoke all on function public.life_record_oauth_consent(text, uuid, text[]) from public, anon, authenticated, service_role;
grant execute on function public.life_record_oauth_consent(text, uuid, text[]) to authenticated;

-- GoTrue's already-approved response contains a redirect only. The owner
-- reads the matching request details here to review standing Life grants.
create function lemma_life.oauth_preapproved_details(p_authorization_id text)
returns jsonb language sql stable security definer set search_path = '' as $$
  select pg_catalog.jsonb_build_object('clientId', c.id, 'clientName', pg_catalog.left(c.client_name, 120),
    'ownerId', a.user_id, 'redirectUri', a.redirect_uri, 'scope', a.scope)
  from auth.oauth_authorizations as a
  join auth.oauth_clients as c on c.id = a.client_id and c.deleted_at is null
  join auth.oauth_consents as consent on consent.user_id = a.user_id and consent.client_id = c.id and consent.revoked_at is null
  where a.authorization_id = p_authorization_id and a.user_id = lemma_life.first_party_owner()
    and a.status = 'approved' and a.authorization_code is not null and a.code_challenge_method = 's256'
    and a.expires_at > pg_catalog.statement_timestamp()
$$;
revoke all on function lemma_life.oauth_preapproved_details(text) from public, anon, authenticated, service_role;
grant execute on function lemma_life.oauth_preapproved_details(text) to authenticated;

create function public.life_oauth_preapproved_details(p_authorization_id text)
returns jsonb language sql stable set search_path = '' as $$
  select lemma_life.oauth_preapproved_details(p_authorization_id)
$$;
revoke all on function public.life_oauth_preapproved_details(text) from public, anon, authenticated, service_role;
grant execute on function public.life_oauth_preapproved_details(text) to authenticated;
