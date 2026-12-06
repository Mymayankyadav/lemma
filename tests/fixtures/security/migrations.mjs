export const securityMigrations = [
  'tests/fixtures/security/oauth-schema.sql',
  'tests/fixtures/oauth-consent/provider-schema.sql',
  'supabase/migrations/20261204214257_life_oauth_consent.sql',
  'supabase/migrations/20261218023300_life_mcp_profile.sql',
  'supabase/migrations/20261218023400_life_mcp_security.sql',
  'tests/mcp/life/lookup-push-fixture.sql',
  'supabase/migrations/20261218023500_life_mcp_rules.sql',
  'tests/fixtures/realtime/messages.sql',
  'supabase/migrations/20261218023600_life_mcp_browser.sql',
  'supabase/migrations/20261218023700_life_mcp_lookup.sql',
];
