// The Life fixture's 60-second Docker limit also covers an implicit pull on a cold runner.
// Prepare its exact digest separately, on the same daemon, within the SQL job's existing budget.
import { spawnSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { pathToFileURL } from 'node:url';

const host = '--host=unix:///var/run/docker.sock';

export function prepareImage(source, run = spawnSync) {
  // Read a literal pin without evaluating test code or accepting a tag or another registry.
  const pins = [...source.matchAll(/^const image = '(pgvector\/pgvector@sha256:[0-9a-f]{64})';$/gm)];
  if (pins.length !== 1) throw new Error('Expected one pinned pgvector image in life-embedding.mjs');
  const image = pins[0][1];
  function docker(args, timeout, allowMissing = false) {
    const result = run('docker', [host, ...args, image], {
      timeout, killSignal: 'SIGKILL', stdio: ['ignore', 'ignore', 'pipe'], encoding: 'utf8',
    });
    const phase = 'docker ' + args.join(' ') + ' failed for ' + image;
    if (result.error) throw new Error(phase + ' (' + timeout + ' ms limit): ' + result.error.message);
    if (result.status === 0) return true;
    if (allowMissing && result.status === 1) return false;
    throw new Error(phase + ' (' + (result.signal || result.status) + '): ' + result.stderr.trim());
  }
  if (docker(['image', 'inspect'], 10_000, true)) return 'Already available: ' + image;
  console.log('Pulling ' + image);
  docker(['pull', '--quiet'], 120_000);
  docker(['image', 'inspect'], 10_000);
  return 'Downloaded and verified locally: ' + image;
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const fixture = new URL('../../tests/mcp/sql/life-embedding.mjs', import.meta.url);
  console.log(prepareImage(readFileSync(fixture, 'utf8')));
}
