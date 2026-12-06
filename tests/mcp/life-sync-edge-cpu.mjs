import {spawnSync} from 'node:child_process';
import {copyFileSync, mkdirSync, mkdtempSync, rmSync, writeFileSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join} from 'node:path';

// Run the production handler with a fresh, network-isolated Edge worker for
// each fixture request. The runtime enforces its hosted two-second CPU limit.
const fixtureDirectory = mkdtempSync(join(tmpdir(), 'life-sync-edge-'));
const files = new URL('../..', import.meta.url);
const worker = String.raw`
import {handleLifeSync} from './handler.ts';
import gmail from './gmail.json' with {type: 'json'};

const cronSecret = 'recorded test worker cron secret';
const messages = gmail.list.messages.map(({id}) => gmail.messages[id]);
const expectedKinds = ['seminar', 'deadline', 'mail'];

Deno.serve(async request => {
  const count = Number(new URL(request.url).searchParams.get('count'));
  const job = {owner: 'fixture-owner', provider: 'gmail', job: 'fixture-lease',
    config: {}, refresh: 'initial-refresh', continuation: 'first-page'};
  let saved = 0;
  const response = await handleLifeSync(new Request(request.url, {
    method: 'POST', headers: {'X-Lemma-Life-Sync': cronSecret},
    body: JSON.stringify({action: 'sync'}),
  }), {
    cronSecret,
    callbackUrl: 'https://fixture.test/callback',
    now: () => new Date('2026-12-05T12:00:00Z'),
    key: async () => 'fixture',
    claim: async () => [job],
    active: async candidate => candidate === job,
    fetch: async input => {
      const url = new URL(input);
      if (url.hostname === 'oauth2.googleapis.com') {
        return Response.json({access_token: 'recorded-access', refresh_token: 'rotated-refresh'});
      }
      if (url.hostname !== 'gmail.googleapis.com') throw new Error('Unexpected provider request');
      const id = url.pathname.split('/').at(-1);
      if (id === 'messages') {
        if (url.searchParams.get('maxResults') !== '30' || url.searchParams.get('pageToken') !== 'first-page') {
          throw new Error('Expected a requested Gmail page');
        }
        return Response.json({messages: Array.from({length: count}, (_, i) => ({id: String(i)})), nextPageToken: 'next-page'});
      }
      if (url.searchParams.get('fields') !== 'id,internalDate,labelIds,snippet,payload(headers(name,value))') {
        throw new Error('Expected the index-only Gmail fields');
      }
      return Response.json({...messages[Number(id) % messages.length], id});
    },
    finish: async (candidate, result) => {
      const rows = result.items ?? [];
      const validRows = rows.length === count && rows.every((row, index) =>
        row.key === String(index) && row.kind === expectedKinds[index % expectedKinds.length] &&
        (row.kind !== 'mail' || row.title === 'Account security message' && row.summary === ''));
      if (candidate !== job || result.status !== 'ready' || result.continuation !== 'next-page' ||
          result.refresh !== 'rotated-refresh' || !validRows || /123456|Example Street/.test(JSON.stringify(rows))) {
        throw new Error('Missing or unsafe Gmail index write');
      }
      saved += rows.length;
      return true;
    },
  });
  if (!response.ok || (await response.json()).processed !== 1 || saved !== count) {
    return new Response('Gmail page did not reach the index', {status: 500});
  }
  return new Response('Saved ' + saved + ' recorded Gmail rows');
});
`;
const main = String.raw`
Deno.serve(async request => {
  try {
    const worker = await EdgeRuntime.userWorkers.create({
      servicePath: '/fixture/worker', forceCreate: true, envVars: [],
      memoryLimitMb: 256, workerTimeoutMs: 15_000,
      cpuTimeSoftLimitMs: 2_000, cpuTimeHardLimitMs: 2_000,
    });
    return await worker.fetch(request);
  } catch (error) {
    return new Response(String(error), {status: 500});
  }
});
`;
const run = String.raw`
set -eu
edge-runtime start --main-service /fixture/main --ip 127.0.0.1 --graceful-exit-timeout 2 &
edge_pid=$!
trap 'kill "$edge_pid" 2>/dev/null || true; wait "$edge_pid" 2>/dev/null || true' EXIT
for attempt in {1..50}; do
  if (exec 3<>/dev/tcp/127.0.0.1/9000) 2>/dev/null; then break; fi
  sleep 0.1
done
for count in 3 30 30 30 30; do
  exec 3<>/dev/tcp/127.0.0.1/9000
  printf 'GET /?count=%s HTTP/1.1\r\nHost: localhost\r\nConnection: close\r\n\r\n' "$count" >&3
  read -r status <&3
  response=$(cat <&3)
  exec 3>&-
  printf '%s\n%s\n' "$status" "$response"
  [[ "$status" == 'HTTP/1.1 200 OK'* && "$response" == *"Saved $count recorded Gmail rows"* ]]
done
`;

try {
  mkdirSync(join(fixtureDirectory, 'main'));
  mkdirSync(join(fixtureDirectory, 'worker'));
  writeFileSync(join(fixtureDirectory, 'main/index.ts'), main);
  writeFileSync(join(fixtureDirectory, 'worker/index.ts'), worker);
  writeFileSync(join(fixtureDirectory, 'run.sh'), run);
  for (const name of ['handler.ts', 'providers.ts']) {
    copyFileSync(new URL('supabase/functions/life-sync/' + name, files), join(fixtureDirectory, 'worker', name));
  }
  copyFileSync(new URL('tests/fixtures/life-sync/gmail.json', files), join(fixtureDirectory, 'worker/gmail.json'));
  const result = spawnSync('docker', ['run', '--rm', '--network', 'none',
    '--volume', fixtureDirectory + ':/fixture:ro', '--entrypoint', '/bin/bash',
    'supabase/edge-runtime:v1.79.2', '/fixture/run.sh'], {stdio: 'inherit', timeout: 90_000});
  if (result.error) throw result.error;
  process.exitCode = result.status ?? 1;
} finally {
  rmSync(fixtureDirectory, {recursive: true, force: true});
}
