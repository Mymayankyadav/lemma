import {execFileSync} from 'node:child_process';
import {mkdtempSync, readFileSync, rmSync, writeFileSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {randomUUID} from 'node:crypto';
import {fileURLToPath} from 'node:url';

function docker(...args) {
  return execFileSync('docker', ['--host=unix:///var/run/docker.sock', ...args], {
    encoding: 'utf8', timeout: 60_000,
  }).trim();
}

export async function runLifeSql(image, extraFixtures = [], verify) {
  // PostgreSQL roles are cluster-wide. Use a fresh cluster even when the CI job already has a service.
  const container = 'lemma-os-f1-' + randomUUID();
  try {
    docker('run', '--rm', '--detach', '--network', 'none', '--name', container,
      '-e', 'POSTGRES_PASSWORD=test-only', image);
    for (let attempt = 0; ; attempt++) {
      const ready = docker('exec', container, 'sh', '-c',
        'if [ "$(cat /proc/1/comm)" = postgres ] && pg_isready -U postgres >/dev/null; then printf ready; fi');
      if (ready === 'ready') break;
      if (attempt === 29) throw new Error('The disposable Life database did not start');
      await new Promise(resolve => setTimeout(resolve, 1000));
    }
    await runFixtures(container, extraFixtures, verify);
  } finally {
    if (docker('ps', '-a', '--filter', 'name=^/' + container + '$', '--format', '{{.ID}}')) docker('stop', container);
  }
}

async function runFixtures(container, extraFixtures, verify) {
  const root = fileURLToPath(new URL('../../../../../', import.meta.url));
  const database = 'lemma_os_f1_test_' + randomUUID().replaceAll('-', '');
  const fixtures = [
    'tests/mcp/sql/fixtures/life/owner.sql',
    'tests/mcp/sql/fixtures/life/inbox.sql',
    'supabase/migrations/20261218022600_life_03_data.sql',
    'supabase/migrations/20261222062000_bug2097_mail_dismissal.sql',
    'supabase/tests/life_03_data.sql',
    'supabase/migrations/20261218022700_life_04_memory_inbox.sql',
    'supabase/tests/life_04_memory_inbox.sql',
    'supabase/migrations/20261218022800_life_02_devices.sql',
    'supabase/tests/life_02_devices.sql',
    'supabase/migrations/20261218022900_life_08_browser.sql',
    'supabase/tests/life_08_browser.sql',
    'supabase/migrations/20261218023000_life_05_capture.sql',
    'supabase/migrations/20261222062001_bug2097_capture_text_replay.sql',
    'supabase/tests/life_05_capture.sql',
    'supabase/migrations/20261218023100_life_09_collections.sql',
    'supabase/tests/life_09_collections.sql',
    ...extraFixtures,
  ];
  const includes = [
    'supabase/migrations/20261106200000_lemma_command_registries.sql',
    'supabase/migrations/20261120044716_n191_evidence_receipts.sql',
    'supabase/migrations/20261203083839_life_01_access.sql',
    'supabase/migrations/20261213130000_n160_device_commands.sql',
  ];
  const legacy = readFileSync(root + 'supabase/migrations/20261218005700_money_08_chat_and_execution.sql','utf8');
  const original = /^create view public\.inbox_items_v\b[\s\S]*?^grant select on public\.inbox_items_v to authenticated;/m.exec(legacy);
  if (!original) throw new Error('Could not find the original Inbox view definition');
  const directory = docker('exec', container, 'mktemp', '-d', '/tmp/lemma-os-f1.XXXXXX');
  const temp = mkdtempSync(join(tmpdir(), 'lemma-os-f1-view-'));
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
    await verify?.(statement => psql('-d',database,'-Aqt','-c',statement),{container,database});
  } finally {
    try {
      psql('-d','postgres','-c',`drop database if exists ${database} with (force)`);
    } finally {
      rmSync(temp,{recursive:true,force:true});
      docker('exec',container,'rm','-rf','--',directory);
    }
  }
}
