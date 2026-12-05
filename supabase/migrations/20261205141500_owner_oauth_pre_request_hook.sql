-- Owner rules: PR (5 Dec 2026). Registers OS-L15b's PostgREST pre-request hook, so the Data API refuses any
-- authenticated request whose token carries an OAuth `client_id` (third-party clients go through the MCP gateway).
-- lemma_oauth.check_data_request() was created by 20261205105822_oauth_client_token_boundary.sql; it returns at once
-- for anon, service_role and ordinary browser sessions. No hook was registered before this migration.
alter role authenticator set pgrst.db_pre_request = 'lemma_oauth.check_data_request';
notify pgrst, 'reload config';
