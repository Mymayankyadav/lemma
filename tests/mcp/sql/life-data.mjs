import {execFileSync} from 'node:child_process';
import {mkdtempSync, readFileSync, rmSync, writeFileSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {randomUUID} from 'node:crypto';
import {fileURLToPath} from 'node:url';

const url = new URL(process.env.NOTIF_TEST_DATABASE_URL ?? 'postgres://invalid');
if (!['localhost', '127.0.0.1', '[::1]'].includes(url.hostname) || url.pathname !== '/lemma_test' ||
    url.username !== 'postgres' || url.password !== 'test-only' || url.search || url.hash ||
    !['postgres:', 'postgresql:'].includes(url.protocol)) {
  throw new Error('OS-F1 requires the disposable localhost lemma_test service');
}

function docker(...args) {
  return execFileSync('docker', ['--host=unix:///var/run/docker.sock', ...args], {
    encoding: 'utf8', timeout: 60_000,
  }).trim();
}

const container = docker('ps', '--filter', 'ancestor=postgres:17', '--format', '{{.ID}}')
  .split('\n').filter(Boolean).find(id =>
    JSON.parse(docker('inspect', '--format', '{{json (index .NetworkSettings.Ports "5432/tcp")}}', id))
      ?.some(binding => binding.HostPort === (url.port || '5432')));
if (!container) throw new Error('OS-F1 requires a local postgres:17 service container');

const root = fileURLToPath(new URL('../../../', import.meta.url));
const database = 'lemma_os_f1_test_' + randomUUID().replaceAll('-', '');
const directory = docker('exec', container, 'mktemp', '-d', '/tmp/lemma-os-f1.XXXXXX');
const fixtures = [
  'tests/mcp/sql/fixtures/life/owner.sql',
  'tests/mcp/sql/fixtures/life/inbox.sql',
  'supabase/migrations/20261218022600_life_03_data.sql',
  'supabase/tests/life_03_data.sql',
  'supabase/migrations/20261218022700_life_04_memory_inbox.sql',
  'supabase/tests/life_04_memory_inbox.sql',
  'supabase/migrations/20261218022800_life_02_devices.sql',
  'supabase/tests/life_02_devices.sql',
  'supabase/migrations/20261218022900_life_08_browser.sql',
  'supabase/tests/life_08_browser.sql',
  'supabase/migrations/20261218023000_life_05_capture.sql',
  'supabase/tests/life_05_capture.sql',
  'supabase/migrations/20261218023100_life_09_collections.sql',
  'supabase/tests/life_09_collections.sql',
];
const includes = [
  'supabase/migrations/20261120044716_n191_evidence_receipts.sql',
  'supabase/migrations/20261203083839_life_01_access.sql',
];
const temp = mkdtempSync(join(tmpdir(), 'lemma-os-f1-view-'));
const legacy = readFileSync(root + 'supabase/migrations/20261218005700_money_08_chat_and_execution.sql','utf8');
const original = /^create view public\.inbox_items_v\b[\s\S]*?^grant select on public\.inbox_items_v to authenticated;/m.exec(legacy);
if (!original) throw new Error('Could not find the original Inbox view definition');
const view = join(temp, 'original-inbox-view.sql');
writeFileSync(view, original[0]);
function psql(...args) {
  return docker('exec', container, 'psql', '-Xqw', '-U', 'postgres', '-v', 'ON_ERROR_STOP=1', ...args);
}
try {
  psql('-d','postgres','-c',`create database ${database} template template0`);
  for (const file of [...fixtures,...includes]) {
    docker('exec',container,'mkdir','-p',`${directory}/${file.slice(0,file.lastIndexOf('/'))}`);
    docker('cp',root + file,`${container}:${directory}/${file}`);
  }
  docker('cp',view,`${container}:${directory}/tests/mcp/sql/fixtures/life/original-inbox-view.sql`);
  const output = psql('-d',database,...fixtures.flatMap(file => ['-f',`${directory}/${file}`]));
  for (const line of output.split('\n').filter(line => line.startsWith('OS-L'))) console.log(line);
} finally {
  try {
    psql('-d','postgres','-c',`drop database if exists ${database} with (force)`);
  } finally {
    rmSync(temp,{recursive:true,force:true});
    docker('exec',container,'rm','-rf','--',directory);
  }
}
