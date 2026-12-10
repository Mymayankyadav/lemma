-- Preserve the recent history used by Money and include every still-active grant for Security.
create or replace function lemma_money.connections(p_owner uuid) returns jsonb
language sql stable set search_path = '' as $$
  with visible_ids as (
    (select g.id from public.money_grants g where g.user_id = p_owner
      order by g.created_at desc, g.id desc limit 50)
    union
    select g.id from public.money_grants g where g.user_id = p_owner
      and g.revoked_at is null and g.expires_at > statement_timestamp()
  )
  select coalesce(jsonb_agg(jsonb_build_object(
    'id',g.id,'version',g.version,'label',g.label,'scopes',g.scopes,'purposes',g.purposes,
    'expiresAt',g.expires_at,'revokedAt',g.revoked_at,'lastUsedAt',g.last_used_at)
    order by g.created_at desc,g.id desc),'[]'::jsonb)
  from public.money_grants g join visible_ids v on v.id = g.id where g.user_id = p_owner;
$$;
