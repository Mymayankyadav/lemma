import {runLifeSql} from './fixtures/life/runner.mjs';

const image = 'pgvector/pgvector@sha256:b513c48566e4777cd3370451400000c78eda6a08131d68f4c31d4a76f27bd8fd';
await runLifeSql(image, [
  'supabase/migrations/20261218023200_life_07_embeddings.sql',
  'supabase/tests/life_07_embeddings.sql',
  'supabase/migrations/20261218023301_life_mcp_profile.sql',
  'tests/mcp/life/ranked-memory.sql',
]);
