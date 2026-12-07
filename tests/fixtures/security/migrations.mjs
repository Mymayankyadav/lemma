export const securityMigrations = [
  'tests/fixtures/security/oauth-schema.sql',
  'tests/fixtures/oauth-consent/provider-schema.sql',
  'supabase/migrations/20261204214257_life_oauth_consent.sql',
  'supabase/migrations/20261218023301_life_mcp_profile.sql',
  'supabase/migrations/20261218023401_life_mcp_security.sql',
  'tests/mcp/life/lookup-push-fixture.sql',
  'supabase/migrations/20261218023501_life_mcp_rules.sql',
  'tests/fixtures/realtime/messages.sql',
  'supabase/migrations/20261218023601_life_mcp_browser.sql',
  'supabase/migrations/20261218023700_life_mcp_lookup.sql',
];
