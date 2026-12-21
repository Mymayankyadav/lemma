-- Run under authenticated roles with the same two-owner fixture as the RPC checks.
select
  (select relrowsecurity from pg_class where oid='public.money_terms_versions'::regclass) as protected,
  not exists (
    select 1 from unnest(array['anon','authenticated']) as r(role_name)
    cross join unnest(array['INSERT','UPDATE','DELETE','TRUNCATE']) as p(privilege_name)
    where has_table_privilege(r.role_name,'public.money_terms_versions',p.privilege_name)
  ) as immutable,
  not exists (select 1 from public.money_terms_versions where user_id<>auth.uid()) as isolated,
  (select count(*)::integer from public.money_terms_versions) as visible;
