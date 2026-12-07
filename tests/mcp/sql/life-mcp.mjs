import {execFileSync} from 'node:child_process';
import {fileURLToPath} from 'node:url';
import {securityMigrations} from '../../fixtures/security/migrations.mjs';
import {runLifeSql} from './fixtures/life/runner.mjs';
import {verifyLookupForget} from '../life/lookup-concurrency.mjs';

const gatewayTests = [
  'profile.test.mjs',
  'browser.test.mjs',
  'device-result.test.mjs',
  'site-access-contract.test.mjs',
  'site-access.test.mjs',
  'lookup.test.mjs',
  'oauth.integration.mjs',
].map(name => fileURLToPath(new URL(`../life/${name}`, import.meta.url)));

execFileSync(process.execPath, ['--import', 'tsx', '--test', ...gatewayTests], {stdio: 'inherit'});

await runLifeSql('postgres:17', [
  ...securityMigrations,
  'tests/mcp/life/site-access-approval-fixture.sql',
  'supabase/migrations/20261218030100_os_l40_app_device_approval_keys.sql',
  'supabase/migrations/20261218033800_os_l38_site_access.sql',
  'supabase/migrations/20261218033801_os_l38_site_access_requests.sql',
  'supabase/migrations/20261218033802_os_l38_site_access_owner.sql',
  'supabase/migrations/20261218033803_os_l38_site_access_relay.sql',
  'supabase/migrations/20261218033804_os_l38_site_access_results.sql',
  'supabase/migrations/20261218033805_os_l38_site_access_audit.sql',
  'tests/mcp/life/profile.sql',
  'tests/fixtures/security/settings.sql',
  'tests/mcp/life/security.sql',
  'tests/fixtures/security/rules.sql',
  'tests/mcp/life/rules.sql',
  'tests/mcp/life/browser.sql',
  'tests/mcp/life/lookup.sql',
  'tests/mcp/life/lookup-concurrency.sql',
  'tests/mcp/life/site-access.sql',
],verifyLookupForget);
