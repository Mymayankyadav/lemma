import {readdirSync} from 'node:fs';
import {expect, it} from 'vitest';

it('keeps the reader search migration version unique in the integrated migration set', () => {
  const files = readdirSync('supabase/migrations').filter(file => file.endsWith('.sql'));
  const search = files.filter(file => /_reader_search_01\.sql$/.test(file));
  expect(search).toHaveLength(1);
  const version = search[0].split('_', 1)[0];
  expect(files.filter(file => file.startsWith(version + '_'))).toEqual(search);
});
