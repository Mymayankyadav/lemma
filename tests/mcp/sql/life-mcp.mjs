import {execFileSync} from 'node:child_process';
import {fileURLToPath} from 'node:url';
import {browserSafetyMigrations, securityMigrations} from '../../fixtures/security/migrations.mjs';
import {runLifeSql} from './fixtures/life/runner.mjs';
import {verifyLookupForget} from '../life/lookup-concurrency.mjs';

const gatewayTests = [
  'profile.test.mjs',
  'browser.test.mjs',
  'browser-contracts.test.mjs',
  'cobrowse-contracts.test.mjs',
  'cobrowse-surface.test.mjs',
  'cobrowse.test.mjs',
  'browser-approval.test.mjs',
  'browser-safety-policy.test.mjs',
  'browser-safety-audit.test.mjs',
  'device-result.test.mjs',
  'device-capture.test.mjs',
  'site-access-contract.test.mjs',
  'site-access.test.mjs',
  'os-l60-lease-adversarial.test.mjs',
  'tool-schema.test.mjs',
  'lookup.test.mjs',
  'research.test.mjs',
  'oauth.integration.mjs',
].map(name => fileURLToPath(new URL(`../life/${name}`, import.meta.url)));

execFileSync(process.execPath, ['--import', 'tsx', '--test', ...gatewayTests], {stdio: 'inherit'});

await runLifeSql('postgres:17', [
  ...securityMigrations,
  ...browserSafetyMigrations,
  'supabase/migrations/20261218033800_os_l38_site_access.sql',
  'supabase/migrations/20261218033801_os_l38_site_access_requests.sql',
  'supabase/migrations/20261218033802_os_l38_site_access_owner.sql',
  'supabase/migrations/20261218033803_os_l38_site_access_relay.sql',
  'supabase/migrations/20261218033804_os_l38_site_access_results.sql',
  'supabase/migrations/20261218033805_os_l38_site_access_audit.sql',
  'supabase/migrations/20261223209101_bug2091_scroll_handover.sql',
  'supabase/migrations/20261223208802_life_revoke_reviewed.sql',
  'supabase/migrations/20261223209301_bug2093_site_rule_signing_window.sql',
  'supabase/migrations/20261223209401_bug2094_site_access.sql',
  'supabase/migrations/20261223213301_bug2133_owner_wait_result.sql',
  'tests/mcp/life/profile.sql',
  'tests/fixtures/security/settings.sql',
  'tests/mcp/life/security.sql',
  'tests/fixtures/security/rules.sql',
  'tests/mcp/life/rules.sql',
  'tests/mcp/life/browser.sql',
  'tests/mcp/life/lookup.sql',
  'tests/mcp/life/lookup-concurrency.sql',
  'tests/mcp/sql/os-l28-browser-safety-rules.sql',
  'tests/mcp/sql/os-l28-browser-safety.sql',
  'tests/mcp/life/site-access.sql',
],verifyLookupForget);
