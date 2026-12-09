-- One request owns the fresh read and dispatch when the Settings document cannot stay alive.
create function public.life_security_revoke_reviewed(p_expected_owner uuid, p_client uuid, p_review jsonb)
returns boolean language plpgsql security definer set search_path = '' as $$
declare
  owner_id uuid := lemma_life.require_owner(p_expected_owner);
  policy_generation bigint;
  connection jsonb;
  grant_digest text;
begin
  -- Take the existing connection command's locks in its order, before reading the reviewed state.
  select case when p.enabled then p.generation end into policy_generation
    from public.life_policy p where p.user_id = owner_id for update;
  perform 1 from public.life_clients where (user_id,id) = (owner_id,p_client) for update;
  if not found then return false; end if;
  select c into connection from jsonb_array_elements(public.life_security_overview(owner_id)->'connections') c
    where c->>'id' = p_client::text;
  if connection is null or connection->>'state' = 'revoked' then return false; end if;

  -- IDs and enumerated scopes contain no spaces or newlines. The UTC representation
  -- preserves the database's microseconds, including when PostgREST uses a different offset.
  select encode(sha256(convert_to(coalesce(string_agg(g.id::text || ' ' || g.scope || ' ' ||
    to_char(g.expires_at at time zone 'UTC','YYYY-MM-DD"T"HH24:MI:SS.US"Z"'), E'\n' order by g.id),''),'UTF8')),'hex')
    into grant_digest from public.life_grants g
    where (g.user_id,g.client_id,g.generation) = (owner_id,p_client,policy_generation)
      and g.revoked_at is null and g.issued_at <= clock_timestamp() and g.expires_at > clock_timestamp();
  if p_review->0 is distinct from to_jsonb(p_client) or p_review->1 is distinct from connection->'state'
     or p_review->2 is distinct from connection->'scopes'
     or p_review->3 is distinct from coalesce(to_jsonb(policy_generation),'null'::jsonb)
     or p_review->>4 is distinct from grant_digest then
    return false;
  end if;
  return public.life_security_connection(owner_id,p_client,'revoke');
end
$$;
revoke all on function public.life_security_revoke_reviewed(uuid,uuid,jsonb) from public, anon, authenticated, service_role;
grant execute on function public.life_security_revoke_reviewed(uuid,uuid,jsonb) to authenticated;
