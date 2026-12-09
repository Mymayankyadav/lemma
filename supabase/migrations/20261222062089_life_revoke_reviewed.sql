-- One request owns the fresh read and dispatch when the Settings document cannot stay alive.
create function public.life_security_revoke_reviewed(p_expected_owner uuid, p_client uuid, p_review jsonb)
returns boolean language plpgsql security definer set search_path = '' as $$
declare
  owner_id uuid := lemma_life.require_owner(p_expected_owner);
  policy_generation bigint;
  connection jsonb;
  grants jsonb;
  reviewed_grants jsonb;
begin
  -- Take the existing connection command's locks in its order, before reading the reviewed state.
  select case when p.enabled then p.generation end into policy_generation
    from public.life_policy p where p.user_id = owner_id for update;
  perform 1 from public.life_clients where (user_id,id) = (owner_id,p_client) for update;
  if not found then return false; end if;
  select c into connection from jsonb_array_elements(public.life_security_overview(owner_id)->'connections') c
    where c->>'id' = p_client::text;
  if connection is null or connection->>'state' = 'revoked' then return false; end if;

  select coalesce(jsonb_agg(jsonb_build_array(g.id,g.scope,g.expires_at) order by g.id),'[]'::jsonb)
    into grants from public.life_grants g
    where (g.user_id,g.client_id,g.generation) = (owner_id,p_client,policy_generation)
      and g.revoked_at is null and g.issued_at <= clock_timestamp() and g.expires_at > clock_timestamp();
  if jsonb_typeof(p_review) is distinct from 'array' or jsonb_typeof(p_review->4) is distinct from 'array' then
    return false;
  end if;
  -- Normalize timestamp offsets from PostgREST before comparing the exact grant IDs, scopes and expiries.
  select coalesce(jsonb_agg(jsonb_build_array(g->0,g->1,(g->>2)::timestamptz) order by g->>0),'[]'::jsonb)
    into reviewed_grants from jsonb_array_elements(p_review->4) g;
  if p_review->0 is distinct from to_jsonb(p_client) or p_review->1 is distinct from connection->'state'
     or p_review->2 is distinct from connection->'scopes'
     or p_review->3 is distinct from coalesce(to_jsonb(policy_generation),'null'::jsonb)
     or reviewed_grants <> grants then
    return false;
  end if;
  return public.life_security_connection(owner_id,p_client,'revoke');
end
$$;
revoke all on function public.life_security_revoke_reviewed(uuid,uuid,jsonb) from public, anon, authenticated, service_role;
grant execute on function public.life_security_revoke_reviewed(uuid,uuid,jsonb) to authenticated;
