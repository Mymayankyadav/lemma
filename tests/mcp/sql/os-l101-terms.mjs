import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { readFile } from 'node:fs/promises';
import { openReaderDb } from './fixtures/reader.mjs';

const testSql = await readFile(new URL('../../../supabase/tests/os_l101_terms.sql', import.meta.url), 'utf8');
const f = await openReaderDb(process.env.NOTIF_TEST_DATABASE_URL);
try {
  const { owner } = await f.student('dated-terms');
  const { owner: other } = await f.student('other-owner');
  const account = randomUUID();
  const ownerValue = (who, sql, args = []) => f.as(who, () => f.value(sql, args));
  const inventory = who => f.as(who, async () => (await f.q(testSql))[0]);
  const created = await ownerValue(owner, 'select money_command($1) value', [{
    schemaVersion: 1, operationId: randomUUID(), resource: 'money_accounts', operation: 'create',
    target: { id: account }, expectedVersion: 0,
    patch: { label: 'Test savings', kind: 'bank', openingOn: '2000-01-01', balanceMinor: 1_000_000 },
  }]);
  assert.equal(created.status, 'applied');
  const rule = { issuer: 'River', product: 'Savings', page: 3, documentOn: '2026-11-30', retrievedOn: '2026-12-03',
    from: '2026-12-01', until: null, validThrough: null, eligibility: 'closing', method: 'whole', cadence: 'quarterly',
    dayCount: 'actual/365', rounding: 'daily', slabs: [{ lowerMinor: 0, ratePpm: 36500 }], replaces: [] };
  const approve = (who, id, revision = 0, data = rule) => ownerValue(who,
    'select public.money_terms_approve($1,$2,$3,$4) value', [account, id, revision, JSON.stringify(data)]);
  const versions = who => ownerValue(who, 'select public.money_terms_export() value');
  const unchanged = () => ownerValue(owner, 'select public.money_export() value').then(result => {
    const { money_accounts, money_postings, money_entries, money_balance_observations, money_interest_rules } = result.tables;
    return { money_accounts, money_postings, money_entries, money_balance_observations, money_interest_rules };
  });
  const before = await unchanged(), first = randomUUID(), second = randomUUID();
  await assert.rejects(approve(other, first), /Account unavailable/);
  await assert.rejects(approve(owner, first, 0, { ...rule, rawStatement: 'disallowed' }), /Incomplete product terms/);
  await assert.rejects(approve(owner, first, 0, { ...rule, slabs: [{ lowerMinor: 1, ratePpm: 2 }] }), /Invalid rate slab/);
  assert.equal(await approve(owner, first), 1);
  assert.equal(await approve(owner, first), 1);
  await assert.rejects(approve(owner, second), /Review newer terms/);
  const change = { ...rule, from: '2026-12-15', replaces: [first], slabs: [{ lowerMinor: 0, ratePpm: 43800 }] };
  assert.equal(await approve(owner, second, 1, change), 2);
  assert.deepEqual((await versions(owner)).map(row => row.rule), [rule, change]);
  assert.deepEqual(await versions(other), []);
  assert.deepEqual(await inventory(owner), { protected: true, immutable: true, isolated: true, visible: 2 });
  assert.deepEqual(await inventory(other), { protected: true, immutable: true, isolated: true, visible: 0 });
  for (const invalid of [{ exp: 1 }, { client_id: 'expired-grant' }]) {
    await f.q("select set_config('request.jwt.claims',$1,false)", [JSON.stringify({ sub: owner, ...invalid })]);
    try {
      assert.equal((await inventory(owner)).visible, 0);
      await assert.rejects(versions(owner), /app session/i);
      await assert.rejects(approve(owner, randomUUID(), 2), /app session/i);
    } finally { await f.q("select set_config('request.jwt.claims','',false)"); }
  }
  assert.deepEqual(await unchanged(), before);
  // Account deletion first purges owner-scoped non-cascading audit rows.
  await f.as(null, async () => {
    await f.q('select public.lemma_begin_account_delete($1::uuid)', [owner]);
    const result = await f.value('select public.lemma_purge_account_rows($1::uuid) value', [owner]);
    assert.equal(result.status, 'purged');
  }, 'service_role');
  assert.equal(await f.value('select count(*)::integer value from public.money_terms_versions where user_id=$1', [owner]), 0);
  await f.q('delete from auth.users where id=$1', [owner]);
  assert.equal(await f.value('select count(*)::integer value from auth.users where id=$1', [other]), 1);
  assert.equal(await f.value('select count(*)::integer value from public.money_terms_versions where user_id=$1', [owner]), 0);
  console.log('OS-L101 passed: two owners, immutable versions, expired grants, export, unchanged ledger and account deletion.');
} finally { await f.db.close(); }
