import {execFileSync} from 'node:child_process';
import {fileURLToPath} from 'node:url';
import {securityMigrations} from '../../fixtures/security/migrations.mjs';
import {runLifeSql} from './fixtures/life/runner.mjs';
import {verifyLookupForget} from '../life/lookup-concurrency.mjs';

const gatewayTests = [
  'profile.test.mjs',
  'browser.test.mjs',
  'browser-contracts.test.mjs',
  'browser-approval.test.mjs',
  'browser-safety-policy.test.mjs',
  'device-result.test.mjs',
  'lookup.test.mjs',
  'oauth.integration.mjs',
].map(name => fileURLToPath(new URL(`../life/${name}`, import.meta.url)));

execFileSync(process.execPath, ['--import', 'tsx', '--test', ...gatewayTests], {stdio: 'inherit'});

await runLifeSql('postgres:17', [
  ...securityMigrations,
  'supabase/migrations/20261218023500_life_mcp_rules.sql',
  'supabase/migrations/20261218023600_life_mcp_browser.sql',
  'supabase/migrations/20261218023700_life_mcp_lookup.sql',
  'tests/mcp/life/profile.sql',
  'tests/fixtures/security/settings.sql',
  'tests/mcp/life/security.sql',
  'tests/fixtures/security/rules.sql',
  'tests/mcp/life/rules.sql',
  'tests/mcp/life/browser.sql',
  'tests/mcp/life/lookup.sql',
  'tests/mcp/life/lookup-concurrency.sql',
],verifyLookupForget);
