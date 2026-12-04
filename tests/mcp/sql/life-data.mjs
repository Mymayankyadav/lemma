import {execFileSync} from 'node:child_process';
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
const files = [
  'tests/mcp/sql/fixtures/life/owner.sql',
  'supabase/migrations/20261120044716_n191_evidence_receipts.sql',
  'supabase/migrations/20261203083839_life_01_access.sql',
  'supabase/migrations/20261218022600_life_03_data.sql',
  'supabase/tests/life_03_data.sql',
];
function psql(...args) {
  return docker('exec', container, 'psql', '-Xqw', '-U', 'postgres', '-v', 'ON_ERROR_STOP=1', ...args);
}
try {
  psql('-d','postgres','-c',`create database ${database} template template0`);
  for (const file of files) {
    docker('exec',container,'mkdir','-p',`${directory}/${file.slice(0,file.lastIndexOf('/'))}`);
    docker('cp',root + file,`${container}:${directory}/${file}`);
  }
  const output = psql('-d',database,...files.filter((file,index) => index !== 1 && index !== 2)
    .flatMap(file => ['-f',`${directory}/${file}`]));
  for (const line of output.split('\n').filter(line => line.startsWith('OS-L'))) console.log(line);
} finally {
  try {
    psql('-d','postgres','-c',`drop database if exists ${database} with (force)`);
  } finally {
    docker('exec',container,'rm','-rf','--',directory);
  }
}
