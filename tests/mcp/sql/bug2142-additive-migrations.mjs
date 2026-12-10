import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { migrationFindings, functionNames } from '../../../scripts/ci/migrations.mjs';

const names = [
  '20261223214201_life_memory_search_dates.sql',
  '20261223214202_mcp_settings_section_guard.sql',
  '20261223214203_mcp_calendar_and_page_reads.sql',
];
const files = names.map(name => {
  const filename = 'supabase/migrations/' + name;
  const sql = readFileSync(new URL('../../../' + filename, import.meta.url), 'utf8');
  return { filename, status: 'added', patch: sql.split('\n').map(line => '+' + line).join('\n'), sql };
});
// These exact replacement names are present in the pinned base: the Life MCP
// profile and BUG1759 migrations. The other RPCs are newly created by this task.
const existing = new Set(['mcp_search', 'mcp_commit']);
const body = [
  'Replaces function: lemma_life.mcp_search (reviewer verified signature and behaviour)',
  'Replaces function: public.mcp_commit (reviewer verified signature and behaviour)',
].join('\n');
assert.deepEqual(migrationFindings(files, { existing, body }), [],
  'all BUG2142 migrations satisfy the actual production additive guard');
assert(functionNames(files[0].sql).has('mcp_dated_memory_ranks'),
  'the guard must see the new function whose default privileges are revoked');
assert.equal(migrationFindings(files, { existing }).length, 2,
  'the two existing function replacements still require explicit review declarations');
console.log('PASS BUG2142 additive migrations and reviewed replacement declarations');
