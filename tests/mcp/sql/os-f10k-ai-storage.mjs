import {runLifeSql} from './fixtures/life/runner.mjs';

await runLifeSql('postgres:17', [
  'supabase/migrations/20261224000100_os_f10k_ai_storage.sql',
  'supabase/tests/os_f10k_ai_storage.sql',
]);
