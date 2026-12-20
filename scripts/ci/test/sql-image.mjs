import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import { prepareImage } from '../sql-image.mjs';

const read = (file) => readFileSync(new URL('../../../' + file, import.meta.url), 'utf8');
const fixture = read('tests/mcp/sql/life-embedding.mjs');
const image = 'pgvector/pgvector@sha256:b513c48566e4777cd3370451400000c78eda6a08131d68f4c31d4a76f27bd8fd';
const host = '--host=unix:///var/run/docker.sock';
const command = 'run: node scripts/ci/sql-image.mjs';

for (const [workflow, name] of [['pr-gate', 'sql'], ['ci', 'mcp-sql']]) {
  test(workflow + ' prepares the pinned fixture before the unchanged blocking SQL loop', () => {
    const source = read('.github/workflows/' + workflow + '.yml');
    const job = source.split('\n  ' + name + ':\n')[1].split(/\n  [\w-]+:\n/)[0];
    assert.equal(job.split(command).length, 2);
    const [before, after] = job.split(command);
    assert.match(before, /timeout-minutes: 20\n/);
    assert.match(before, /Install pinned isolated PostgreSQL harness/);
    const step = before.slice(before.lastIndexOf('      - name:'));
    if (workflow === 'pr-gate') assert.match(step, /if: needs\.changes\.outputs\.sql == 'true'/);
    else assert.doesNotMatch(step, /if:/);
    assert.match(step, /timeout-minutes: 3\n/);
    assert.doesNotMatch(step, /continue-on-error/);
    assert.match(after, /tests\/mcp\/sql\/\*\.mjs \| sort/);
    assert.match(after, /node "\$f" \|\| rc=1[\s\S]*exit \$rc/);
    assert.match(after, /name: junit-sql/);
  });
}

test('the disposable cluster keeps its original isolation, pin and Docker command deadline', () => {
  const runner = read('tests/mcp/sql/fixtures/life/runner.mjs');
  assert.ok(runner.includes(host));
  assert.match(runner, /timeout: 60_000/);
  assert.match(runner, /'--network', 'none'/);
  assert.ok(fixture.includes("const image = '" + image + "';"));
  assert.match(fixture, /await runLifeSql\(image,/);
});

const inspect = ['image', 'inspect'];
const pull = ['pull', '--quiet'];

// Simulate Docker at the process boundary, including timeout and signal handling.
// Unexpected commands and attempts fail the test even if a later command would succeed.
function docker(...plan) {
  const calls = [];
  function run(bin, args, options) {
    assert.equal(bin, 'docker');
    assert.equal(args[0], host);
    assert.equal(args.at(-1), image);
    assert.equal(options.killSignal, 'SIGKILL');
    calls.push([args.slice(1, -1), options.timeout]);
    assert.ok(plan.length, 'unexpected Docker invocation');
    const next = plan.shift();
    return { stderr: '', ...(typeof next === 'number' ? { status: next } : next) };
  }
  return { calls, run };
}

test('the exact cached image needs no registry or container start', () => {
  const d = docker(0);
  assert.match(prepareImage(fixture, d.run), /Already available/);
  assert.deepEqual(d.calls, [[inspect, 10_000]]);
});

test('a cold runner gets one bounded pull and must resolve the digest locally', () => {
  const d = docker(1, 0, 0);
  assert.match(prepareImage(fixture, d.run), /Downloaded and verified locally/);
  assert.deepEqual(d.calls, [[inspect, 10_000], [pull, 120_000], [inspect, 10_000]]);
});

test('network failure, timeout, missing daemon and missing post-pull image remain blocking', () => {
  for (const [plan, error] of [
    [[1, { status: 1, stderr: 'registry offline' }], /registry offline/],
    [[1, { error: new Error('ETIMEDOUT') }], /docker pull --quiet failed .*120000 ms limit.*ETIMEDOUT/],
    [[{ error: new Error('ENOENT') }], /docker image inspect failed .*10000 ms limit.*ENOENT/],
    [[{ signal: 'SIGKILL', status: null }], /SIGKILL/],
    [[1, 0, 1], /image inspect failed/],
  ]) {
    const d = docker(...plan);
    assert.throws(() => prepareImage(fixture, d.run), error);
    assert.equal(d.calls.length, plan.length);
  }
});

test('a tag, changed repository, malformed or ambiguous pin cannot select an image', () => {
  const d = docker();
  for (const source of [
    '', fixture.replace(image, 'pgvector/pgvector:latest'), fixture.replace(image, 'other/' + image),
    fixture.replace(image, image.slice(0, -1)), fixture + fixture,
  ]) assert.throws(() => prepareImage(source, d.run), /Expected one pinned/);
  assert.equal(d.calls.length, 0);
});
