import {execFileSync} from 'node:child_process';
import {randomUUID} from 'node:crypto';
import {fileURLToPath} from 'node:url';
import pg from 'pg';

const serviceUrl = new URL(process.env.NOTIF_TEST_DATABASE_URL ?? 'postgres://invalid');
if (!['postgres:', 'postgresql:'].includes(serviceUrl.protocol) ||
    !['localhost', '127.0.0.1', '[::1]'].includes(serviceUrl.hostname) ||
    serviceUrl.username !== 'postgres' || serviceUrl.password !== 'test-only' ||
    serviceUrl.pathname !== '/lemma_test' || serviceUrl.search || serviceUrl.hash) {
  throw new Error('OS-L6 requires the isolated localhost lemma_test PostgreSQL service');
}

function docker(...args) {
  return execFileSync('docker', ['--host=unix:///var/run/docker.sock', ...args], {
    encoding: 'utf8', timeout: 60000,
  });
}

// Run psql inside the existing job service so the fixture uses its Unix socket
// and psql handles its includes, variables and transaction boundaries.
const servicePort = serviceUrl.port || '5432';
const localBindings = new Set(['0.0.0.0', '::', '127.0.0.1', '::1']);
const containers = docker('ps', '--filter', 'ancestor=postgres:17', '--format', '{{.ID}}')
  .split('\n').filter(Boolean).filter(id => {
    const bindings = JSON.parse(docker('inspect', '--format',
      '{{json (index .NetworkSettings.Ports "5432/tcp")}}', id));
    return bindings?.some(binding => binding.HostPort === servicePort && localBindings.has(binding.HostIp));
  });
if (containers.length !== 1) {
  throw new Error(`OS-L6 requires one postgres:17 container publishing port ${servicePort} locally`);
}

function runFixture(container, database) {
  const directory = docker('exec', container, 'mktemp', '-d', '/tmp/lemma-os-l6.XXXXXX').trim();
  const fixture = 'tests/life_01_access.sql';
  const migration = 'migrations/20261203083839_life_01_access.sql';
  try {
    docker('exec', container, 'mkdir', `${directory}/tests`, `${directory}/migrations`);
    for (const path of [fixture, migration]) {
      const source = fileURLToPath(new URL(`../../../supabase/${path}`, import.meta.url));
      docker('cp', source, `${container}:${directory}/${path}`);
    }
    const output = docker('exec', container, 'psql', '-Xqw', '-v', 'ON_ERROR_STOP=1',
      '-h', '/var/run/postgresql', '-U', 'postgres', '-d', database, '-f', `${directory}/${fixture}`);
    for (const line of output.split('\n').filter(line => line.startsWith('OS-L6 '))) {
      console.log(line);
    }
  } finally {
    docker('exec', container, 'rm', '-rf', '--', directory);
  }
}

const database = 'lemma_os_l6_test_' + randomUUID().replaceAll('-', '');
const admin = new pg.Client({connectionString: serviceUrl.href, connectionTimeoutMillis: 10000});
await admin.connect();
try {
  await admin.query(`create database ${database} template template0`);
  try {
    runFixture(containers[0], database);
  } finally {
    await admin.query(`drop database ${database} with (force)`);
  }
} finally {
  await admin.end();
}
