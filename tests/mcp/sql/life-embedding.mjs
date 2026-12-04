import {randomUUID} from 'node:crypto';
import {docker, runLifeSql} from './fixtures/life/runner.mjs';

const image = 'pgvector/pgvector@sha256:b513c48566e4777cd3370451400000c78eda6a08131d68f4c31d4a76f27bd8fd';
const container = 'lemma-os-f1-vector-' + randomUUID();
try {
  docker('run', '--rm', '--detach', '--network', 'none', '--name', container,
    '-e', 'POSTGRES_PASSWORD=test-only', image);
  for (let attempt = 0; ; attempt++) {
    const ready = docker('exec', container, 'sh', '-c',
      'if [ "$(cat /proc/1/comm)" = postgres ] && pg_isready -U postgres >/dev/null; then printf ready; fi');
    if (ready === 'ready') break;
    if (attempt === 29) throw new Error('The disposable pgvector database did not start');
    await new Promise(resolve => setTimeout(resolve, 1000));
  }
  runLifeSql(container, [
    'supabase/migrations/20261218023200_life_07_embeddings.sql',
    'supabase/tests/life_07_embeddings.sql',
  ]);
} finally {
  if (docker('ps', '-a', '--filter', 'name=^/' + container + '$', '--format', '{{.ID}}')) docker('stop', container);
}
