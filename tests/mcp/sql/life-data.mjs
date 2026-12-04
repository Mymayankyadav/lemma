import {docker, runLifeSql} from './fixtures/life/runner.mjs';

const url = new URL(process.env.NOTIF_TEST_DATABASE_URL ?? 'postgres://invalid');
if (!['localhost', '127.0.0.1', '[::1]'].includes(url.hostname) || url.pathname !== '/lemma_test' ||
    url.username !== 'postgres' || url.password !== 'test-only' || url.search || url.hash ||
    !['postgres:', 'postgresql:'].includes(url.protocol)) {
  throw new Error('OS-F1 requires the disposable localhost lemma_test service');
}

const container = docker('ps', '--filter', 'ancestor=postgres:17', '--format', '{{.ID}}')
  .split('\n').filter(Boolean).find(id =>
    JSON.parse(docker('inspect', '--format', '{{json (index .NetworkSettings.Ports "5432/tcp")}}', id))
      ?.some(binding => binding.HostPort === (url.port || '5432')));
if (!container) throw new Error('OS-F1 requires a local postgres:17 service container');

runLifeSql(container);
