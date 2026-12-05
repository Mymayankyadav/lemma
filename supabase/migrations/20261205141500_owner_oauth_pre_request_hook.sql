-- Owner rules: PR (5 Dec 2026). Registers OS-L15b's PostgREST pre-request hook, so the Data API refuses any
-- authenticated request whose token carries an OAuth `client_id` (third-party clients go through the MCP gateway).
-- lemma_oauth.check_data_request() was created by 20261205105822_oauth_client_token_boundary.sql; it returns at once
-- for anon, service_role and ordinary browser sessions. No hook was registered before this migration.
-- Incident #1997 (Owner rules: PR): PostgREST's `authenticator` role exists only on Supabase, so the hook is set only
-- where that role exists. The isolated PostgreSQL and PGlite test databases have no such role and skip it. Production
-- applied the unguarded statement on 5 Dec 2026; this guarded form does the same there and is not re-applied.
do $$
begin
  if exists (select 1 from pg_roles where rolname = 'authenticator') then
    alter role authenticator set pgrst.db_pre_request = 'lemma_oauth.check_data_request';
  end if;
end
$$;
notify pgrst, 'reload config';
