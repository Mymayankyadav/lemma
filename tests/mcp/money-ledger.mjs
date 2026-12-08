import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { readFile } from 'node:fs/promises';
const { PGlite } = await import(process.env.PGLITE_MODULE || '@electric-sql/pglite');
const db = new PGlite();
const owner = randomUUID();
const other = randomUUID();
const bank = randomUUID();
const card = randomUUID();
const expense = randomUUID();
const migrations = [
  '20261207062300_account_delete_guard.sql',
  '20261218005000_money_01_ledger.sql',
  '20261218005100_money_02_ledger_rules.sql',
  '20261218005110_money_02_category_defaults.sql',
  '20261218005200_money_03_command.sql',
  '20261218022200_money_57_account_deletion.sql',
];
const query = async (sql, args = []) => (await db.query(sql, args)).rows;
const claims = async (user, client = null) => {
  await query("select set_config('request.jwt.claims', $1, false)", [
    JSON.stringify({ sub: user, ...(client ? { client_id: client } : {}) }),
  ]);
};
const command = (resource, operation, id, version, patch) => ({
  operationId: randomUUID(), schemaVersion: 1, resource, operation, target: { id },
  expectedVersion: version, patch,
});
const run = async cmd => (await query('select public.money_command($1) as data', [JSON.stringify(cmd)]))[0].data;
try {
  await db.exec(`
    create role anon; create role authenticated; create role service_role;
    create schema auth;
    create table auth.users(id uuid primary key);
    create function auth.uid() returns uuid language sql as $uid$
      select (nullif(current_setting('request.jwt.claims',true),'')::jsonb ->> 'sub')::uuid
    $uid$;
    grant usage on schema auth to authenticated;
    grant execute on function auth.uid() to authenticated;
    alter default privileges grant all on tables to anon, authenticated, service_role;
  `);
  for (const migration of migrations) {
    const path = new URL(`../../supabase/migrations/${migration}`, import.meta.url);
    await db.exec(await readFile(path, 'utf8'));
  }
  await query('insert into auth.users values($1),($2)', [owner, other]);
  await db.exec('set role authenticated');
  await claims(owner);
  const accountCommand = command('money_accounts', 'create', bank, 0, {
    kind: 'bank', label: 'Main', openingBalanceMinor: 2148000, openingOn: '2026-01-01',
  });
  const opening = await run(accountCommand);
  assert.equal(opening.status, 'applied', opening.message);
  assert.deepEqual(await run(accountCommand), opening);
  assert.equal((await run({ ...accountCommand, patch: { ...accountCommand.patch, label: 'Changed' } })).status, 'conflict');
  const cardReceipt = await run(command('money_accounts', 'create', card, 0, {
    kind: 'credit_card', label: 'Card', openingBalanceMinor: 621000, openingOn: '2026-01-01', creditLimitMinor: 99999999,
  }));
  assert.equal(cardReceipt.status, 'applied', cardReceipt.message);
  assert.equal((await run(command('money_accounts', 'update', bank, 2, { label: 'Stale' }))).status, 'conflict');

  await query("select set_config('lemma.source','claude',false)");
  const category = (await query("select id from money_categories where key='other'"))[0].id;
  const classified = (await query("select id from money_categories where key='food.chai'"))[0].id;
  const originalSplits = [{ categoryId: category, amountBaseMinor: 7000, noteText: 'Lobby tea', tags: ['morning'] },
    { categoryId: category, amountBaseMinor: 5000, noteText: 'Afternoon tea', tags: ['friends'] }];
  const manual = await run(command('money_entries', 'create_manual', expense, 0, {
    accountId: bank, valueOn: '2026-06-01', amountMinor: -12000, merchantText: 'Tea', splits: originalSplits,
  }));
  assert.equal(manual.status, 'applied', manual.message);
  assert.deepEqual((await query('select created_via,created_by_client from money_entries where id=$1', [expense]))[0],
    { created_via: 'app', created_by_client: null });
  const classification = (await query('select id,version from money_classifications where entry_id=$1', [expense]))[0];
  const beforeReview = (await query('select splits from money_classifications where id=$1', [classification.id]))[0].splits;
  const reviewedSplits = beforeReview.map((split, index) => index === 0 ? { ...split, categoryId: classified } : split);
  const changed = await run(command('money_classifications', 'classify', classification.id, classification.version, { splits: reviewedSplits }));
  assert.equal(changed.status, 'applied', changed.message);
  assert.deepEqual((await query('select splits from money_classifications where id=$1', [classification.id]))[0].splits, reviewedSplits,
    'review changes the selected category without losing any split notes, tags, amounts, or other categories');
  const restored = await run(command('money_classifications', 'restore', classification.id, changed.changed[0].version, { actionNo: changed.actionNo }));
  assert.equal(restored.status, 'applied', restored.message);
  assert.deepEqual((await query('select splits from money_classifications where id=$1', [classification.id]))[0].splits, originalSplits);
  const reverse = await run(command('money_entries', 'reverse', expense, 1, { reasonText: 'Duplicate entry' }));
  assert.equal(reverse.status, 'applied', reverse.message);
  const balance = async (id, date) => Number((await query('select money_balance_at($1,$2) as n', [id, date]))[0].n);
  assert.equal(await balance(bank, '2026-06-01'), 2136000, 'historical debit remains unless reversal was already effective');
  assert.equal(await balance(bank, 'infinity'), 2148000, 'reversal offsets the immutable original');
  assert.equal(await balance(card, 'infinity'), -621000, 'the credit limit is not a posting');
  assert.equal((await run(command('money_entries', 'reverse', expense, 2, { reasonText: 'Again' }))).status, 'rejected');
  const editSource = randomUUID();
  assert.equal((await run(command('money_entries', 'create_manual', editSource, 0, {
    accountId: bank, valueOn: '2026-06-02', amountMinor: -12000, merchantText: 'Before edit', splits: originalSplits,
  }))).status, 'applied');
  const merchantEdit = await run(command('money_entries', 'replace', editSource, 1, {
    accountId: bank, valueOn: '2026-06-02', amountMinor: -12000, merchantText: 'After edit',
    reasonText: 'Correct merchant', categoryId: null, splits: originalSplits,
  }));
  assert.equal(merchantEdit.status, 'applied', merchantEdit.message);
  const editedClassification = (await query(`select c.splits from money_classifications c join money_entries e on e.id=c.entry_id
    where e.user_id=$1 and e.merchant_text='After edit' and e.status='posted'`, [owner]))[0];
  assert.deepEqual(editedClassification.splits, originalSplits, 'the current replacement retains every original split note and tag');
  await assert.rejects(query('update money_postings set amount_minor=1 where entry_id=$1', [expense]), /permission denied/);

  await claims(owner, 'chat-client');
  assert.equal((await query('select id from money_accounts')).length, 0);
  await assert.rejects(query('select money_balance_at($1,$2)', [bank, 'infinity']), /app session/);
  await claims(other);
  assert.equal((await query('select id from money_entries')).length, 0);
  assert.equal(await balance(bank, 'infinity'), 0);
  await assert.rejects(query('select * from money_command_receipts'), /permission denied/);
  await db.exec('reset role');
  await assert.rejects(query('update money_postings set amount_minor=1 where entry_id=$1', [expense]), /immutable/);
  const foreignLedger = randomUUID();
  await query("insert into money_ledger_accounts(id,user_id,type,path) values($1,$2,'asset','foreign')", [foreignLedger, other]);
  const orgLedger = (await query('select ledger_account_id from money_accounts where id=$1', [bank]))[0].ledger_account_id;
  await assert.rejects(db.transaction(async tx => {
    const id = randomUUID();
    await tx.query("insert into money_entries(id,user_id,kind,value_on) values($1,$2,'purchase','2026-06-01')", [id,owner]);
    await tx.query('insert into money_postings(user_id,entry_id,ledger_account_id,account_id,amount_minor) values($1,$2,$3,$4,-100)',
      [owner,id,orgLedger,bank]);
    await tx.query("update money_entries set status='posted',posted_at=now() where id=$1", [id]);
  }), /unbalanced/);
  await assert.rejects(query("insert into money_accounts(user_id,kind,label_text,liquidity,ledger_account_id,opened_on) values($1,'cash','Cross-owner','liquid',$2,'2026-06-01')",
    [owner,foreignLedger]), /foreign key/);
  await assert.rejects(query("insert into money_accounts(user_id,kind,label_text,liquidity,ledger_account_id,opened_on,currency) values($1,'cash','Currency','liquid',$2,'2026-06-01','USD')",
    [other,foreignLedger]), /foreign key/);
  console.log('Money ledger isolation, command idempotency and historical reversal passed');
} finally {
  await db.close();
}
