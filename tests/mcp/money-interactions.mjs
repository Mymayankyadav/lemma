import assert from 'node:assert/strict';
import { randomUUID, createHash } from 'node:crypto';
import { readFile, readdir } from 'node:fs/promises';

const { PGlite } = await import(process.env.PGLITE_MODULE || '@electric-sql/pglite');
const db = new PGlite();
const owner = randomUUID();
const other = randomUUID();
const main = randomUUID();
const card = randomUUID();
const day = new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Kolkata' }).format(new Date());
const hash = value => createHash('sha256').update(value).digest('hex');
const query = async (sql, params = []) => (await db.query(sql, params)).rows;
const single = async (sql, params) => (await query(sql, params))[0]?.value;
const setRole = async (role, actor, clientId) => {
  await db.exec(`set role ${role}`);
  await query("select set_config('request.jwt.claims',$1,false)", [
    JSON.stringify({ sub: actor, ...(clientId === undefined ? {} : { client_id: clientId }) }),
  ]);
};
const command = (resource, operation, id, expectedVersion, patch = {}) => ({
  operationId: randomUUID(), schemaVersion: 1, resource, operation, target: { id }, expectedVersion, patch,
});
const run = cmd => single('select money_command($1::jsonb) value', [JSON.stringify(cmd)]);
const applied = async cmd => {
  const receipt = await run(cmd);
  assert.equal(receipt.status, 'applied', receipt.message);
  return receipt;
};
const mcp = (token, tool, args, oauthOwner = null, oauthClient = null) => single(
  'select money_mcp_call($1,$2,$3,$4,$5::jsonb) value', [token ? hash(token) : null, oauthOwner, oauthClient, tool, JSON.stringify(args)],
);
const imports = payload => single('select money_import_preview($1::jsonb) value', [JSON.stringify(payload)]);

try {
  await db.exec(`
    create role anon;create role authenticated;create role service_role;
    create schema auth;create table auth.users(id uuid primary key);
    create function auth.uid() returns uuid language sql as $uid$
      select (nullif(current_setting('request.jwt.claims',true),'')::jsonb->>'sub')::uuid
    $uid$;
    grant usage on schema auth to authenticated;
    alter default privileges grant all on tables to anon,authenticated,service_role;
    create table public.proposals(id uuid,user_id uuid,kind text,status text,created_at timestamptz);
    create function public.home_summary() returns jsonb language sql as $summary$ select '{"study":true}'::jsonb $summary$;
    create function public.exam_home_summary() returns jsonb language sql as $summary$ select '{"exam":true}'::jsonb $summary$;
  `);
  const dir = new URL('../../supabase/migrations/', import.meta.url);
  const migrationFiles = (await readdir(dir)).filter(name => /_money_\d\d_/.test(name)).sort();
  for (const migration of migrationFiles) {
    await db.exec(await readFile(new URL(migration, dir), 'utf8'));
  }
  await query('insert into auth.users values($1),($2)', [owner, other]);
  await setRole('authenticated', owner);
  await applied(command('money_accounts', 'create', main, 0, {
    label: 'Private 8888888888', mask: '42', kind: 'cash', balanceMinor: 2148000, openingOn: '2000-01-01',
  }));
  await applied(command('money_accounts', 'create', card, 0, {
    label: 'Private Card', kind: 'credit_card', balanceMinor: 621000, openingOn: '2000-01-01', creditLimitMinor: 10000000,
  }));
  let snapshot = await single('select money_snapshot() value');
  assert.equal(snapshot.availableNow.value, 1527000);
  assert.equal(snapshot.settings.blurAmounts, true);
  assert.equal((await single('select money_home_summary(false) value')).study, true);
  assert.equal((await single('select money_home_summary(true) value')).exam, true);

  const supply = randomUUID();
  await applied(command('supply_items', 'create', supply, 0, { label: 'Pens', area: 'Desk', unit: 'pcs', quantity: '4' }));
  await applied(command('supply_list_items', 'add', randomUUID(), 0, { supplyId: supply, quantity: '3', neededOn: day }));
  snapshot = await single('select money_snapshot() value');
  assert.equal(snapshot.shoppingList[0].supplyId, supply);

  const batchRequest = {
    accountId: main, fileName: 'Statement.csv', fileHash: hash('statement'), template: 'cash-csv',
    openingMinor: 2148000, closingMinor: 2136000, fromOn: day, toOn: day,
    proofs: [{ key: 'client', passed: true }], rows: [
      { valueOn: day, amountMinor: -12000, balanceMinor: 2136000, narrationText: 'Chai', reference: 'PRIVATE123456' },
    ],
  };
  const failed = await imports({ ...batchRequest, fileHash: hash('failed'), closingMinor: 1 });
  assert.equal(failed.status, 'failed');
  assert.equal(failed.proofs.find(proof => proof.key === 'p2').passed, false);
  const batch = await imports(batchRequest);
  assert.equal(batch.status, 'parsed');
  assert.equal((await imports(batchRequest)).id, batch.id);
  const importPage = await single('select money_import_read($1,null,1) value', [batch.id]);
  assert.equal(importPage.summary.rowCount, 1);
  assert.equal(importPage.summary.debitMinor, 12000);
  assert.equal(importPage.rows.length, 1);
  const committed = await applied(command('money_import_batches', 'commit', batch.id, batch.version));
  const createdEntry = committed.changed.find(row => row.resource === 'money_entries');
  const entry = await single('select money_entry_read($1) value', [createdEntry.id]);
  assert.equal(entry.grade, 'reported', 'browser claims do not confer provider confirmation');
  assert.equal(entry.importBatchId, batch.id);
  assert.equal((await query('select status from public.money_reconciliations where batch_id=$1', [batch.id]))[0].status, 'balanced');
  await applied(command('money_import_batches', 'rollback', batch.id, 2, { reason: 'Test rollback' }));
  const activeIntake = await applied(command('money_settings', 'update', randomUUID(), 1, { intakeEnabled: true }));
  assert.equal(activeIntake.changed[0].version, 2);
  const alert = { id: randomUUID(), source: 'sms', sender: 'AX-HDFCBK', accountMask: '42',
    amountMinor: -1200, currency: 'INR', occurredAt: new Date().toISOString(), reference: null,
    merchantText: 'Store', bodyHash: hash('alert body'), templateVersion: 'in-bank-v1' };
  const ingest = items => single('select money_ingest_alerts($1::jsonb) value', [JSON.stringify({ ownerId: owner, items })]);
  await assert.rejects(single('select money_ingest_alerts($1::jsonb) value',
    [JSON.stringify({ ownerId: other, items: [alert] })]), /owner disagrees/);
  assert.deepEqual((await ingest([alert])).acceptedIds, [alert.id]);
  const replayAlert = { ...alert, id: randomUUID() };
  assert.deepEqual((await ingest([replayAlert])).acceptedIds, [replayAlert.id]);
  assert.equal((await query('select grade from money_observations where raw_hash=$1', [alert.bodyHash]))[0].grade, 'alert');
  assert.equal((await single('select money_snapshot() value')).availableNow.value, 1527000, 'alerts are observations only');

  const appRequest = { kind: 'purchase', title: 'Book', amountMinor: 45000 };
  await assert.rejects(single('select money_evaluation_context($1,$2::jsonb) value', [owner, JSON.stringify(appRequest)]), /permission denied/);
  await setRole('service_role');
  const evaluation = await single('select money_evaluation_context($1,$2::jsonb) value', [owner, JSON.stringify(appRequest)]);
  assert.equal(evaluation.input.safeToSpendMinor, 1527000);
  const proof = { kind: 'purchase', title: 'Book', amountMinor: 45000, watermark: evaluation.watermark,
    expiresAt: evaluation.expiresAt, verdict: 'blocked', rules: [{ label: 'Reserve', hard: true, passed: false }],
    options: [{ key: 'buy', feasible: false }, { key: 'wait', feasible: true }], questions: [] };
  const decision = await single('select money_evaluation_save($1,$2::jsonb,$3::jsonb,$4::jsonb) value',
    [owner, JSON.stringify(appRequest), JSON.stringify(evaluation), JSON.stringify(proof)]);
  await setRole('authenticated', owner);
  const blocked = await run(command('money_decisions', 'choose', decision.id, 1, { chosenKey: 'buy' }));
  assert.equal(blocked.status, 'rejected');
  const wait = await applied(command('money_decisions', 'choose', decision.id, 1, { chosenKey: 'wait', saveWishlist: true }));
  assert.ok(wait.changed.some(row => row.resource === 'money_wishlist_items'));

  const vault = randomUUID(), holding = randomUUID();
  await applied(command('money_accounts', 'create', vault, 0, {
    label: 'Broker account', kind: 'investment', openingOn: '2000-01-01', balanceMinor: 0,
  }));
  await applied(command('invest_holdings', 'create', holding, 0, {
    label: 'ETF', kind: 'etf', assetClass: 'equity', accountId: vault,
  }));
  const firstTrade = randomUUID(), secondTrade = randomUUID();
  await applied(command('invest_trades', 'record_trade', firstTrade, 0, {
    holdingId: holding, cashAccountId: main, side: 'buy', tradeOn: day, units: '1', price: '100.50', feeMinor: 10,
  }));
  await applied(command('invest_trades', 'record_trade', secondTrade, 0, {
    holdingId: holding, cashAccountId: main, side: 'sell', tradeOn: day, units: '0.5', price: '150.00', feeMinor: 3,
  }));
  const lot = (await query('select cost_minor,quantity_open from invest_lots where trade_id=$1', [firstTrade]))[0];
  assert.equal(lot.cost_minor, 5025);
  assert.equal(Number(lot.quantity_open), 0.5);
  assert.equal((await query('select proceeds_minor from invest_disposals where trade_id=$1', [secondTrade]))[0].proceeds_minor, 7497);
  assert.equal((await single('select money_snapshot() value')).holdings[0].value_minor, 7500);
  const report = await single('select money_invest_analytics($1) value', [holding]);
  assert.equal(report.complete, true);
  assert.deepEqual(report.trades.map(item => item.netMinor), [10060, 7497]);
  assert.equal(report.disposals[0].gainMinor, 2472);
  assert.deepEqual(report.coverage.includedHoldings, [holding]);
  const investedImports = payload => single('select money_invest_import_preview($1::jsonb) value', [JSON.stringify(payload)]);
  const casDocument = {
    accountId: vault, kind: 'cas', fileName: 'Consolidated.pdf', fileHash: hash('cas'), asOfOn: day,
    payload: { folios: [{ isin: 'INF000000001', label: 'Fund', openingUnits: 0, closingUnits: 3, navMinor: 10000, valuationMinor: 30000,
      transactions: [{ on: day, kind: 'buy', amountMinor: 30000, units: 3, navMinor: 10000, balanceUnits: 3 }] }] },
  };
  const cas = await investedImports(casDocument);
  assert.equal(cas.status, 'parsed');
  assert.deepEqual(cas.proofs.map(item => item.key), ['P6', 'P7', 'P8']);
  await applied(command('invest_import_batches', 'commit', cas.id, 1));
  const casHolding = (await single('select money_snapshot() value')).holdings.find(item => item.isin === 'INF000000001');
  assert.equal(casHolding.grade, 'reported');
  const casReport = await single('select money_invest_analytics($1) value', [casHolding.id]);
  assert.equal(casReport.complete, true);
  assert.equal(casReport.trades[0].netMinor, 30000);
  assert.equal(casReport.trades[0].source, 'reported_cas');
  const tradeDocument = {
    accountId: vault, cashAccountId: main, kind: 'tradebook', fileName: 'Tradebook.csv', fileHash: hash('tradebook'), asOfOn: day,
    payload: { trades: [{ id: 'TRADE1', on: day, isin: 'INE000000001', symbol: 'STOCK', exchange: 'NSE',
      side: 'BUY', units: 2, priceMinor: 14982, feeMinor: 7, netMinor: 29971 }] },
  };
  const tradeBatch = await investedImports(tradeDocument);
  assert.equal(tradeBatch.status, 'parsed');
  await applied(command('invest_import_batches', 'commit', tradeBatch.id, 1));
  const repeatedTradeBatch = await investedImports({ ...tradeDocument, fileHash: hash('same trade with changed export') });
  const repeatedTradeReceipt = await applied(command('invest_import_batches', 'commit', repeatedTradeBatch.id, 1));
  assert.equal(repeatedTradeReceipt.result.summary.reused, 1);
  const purchaseForReceipt = randomUUID();
  await applied(command('money_entries', 'create_manual', purchaseForReceipt, 0, {
    accountId: main, valueOn: day, amountMinor: -5000, merchantText: 'Stationery',
  }));
  const receipt = await single('select money_receipt_preview($1::jsonb) value', [JSON.stringify({
    fileHash: hash('receipt'), issuedOn: day, merchantText: 'Stationery', totalMinor: 5000,
    lines: [{ nameText: 'Pen', quantity: '2', unit: 'pcs', unitPriceMinor: 2500, lineMinor: 5000, supplyItemId: supply }],
  })]);
  assert.equal(receipt.proofs[0].key, 'P12');
  await applied(command('money_receipts', 'commit', receipt.id, 1, { entryId: purchaseForReceipt, observeSupplies: true }));
  assert.equal(Number((await single('select money_snapshot() value')).supplies[0].estimatedQuantity), 6);

  const quoteRequest = {
    provider: 'nse', sourceUrl: 'https://www.nseindia.com/reports/historical',
    quotes: [{ isin: 'INE000000001', code: 'STOCK', label: 'Stock', kind: 'stock', assetClass: 'equity',
      on: day, price: '149.82', source: 'exchange' },
    { code: 'NIFTY-TRI', label: 'Nifty TRI', kind: 'other', assetClass: 'equity',
      on: day, price: '1200.25', source: 'index' }],
    history: { assetClasses: ['equity','debt','gold','cash'], rows: [{ on: day, returns: [0.03,0.02,0.01,0.005], cpi: '105.2' }] },
  };
  await assert.rejects(single('select money_reference_ingest($1::jsonb) value', [JSON.stringify(quoteRequest)]), /permission denied/);
  await setRole('service_role');
  const loaded = await single('select money_reference_ingest($1::jsonb) value', [JSON.stringify(quoteRequest)]);
  assert.equal(loaded.quotes, 2);
  assert.equal(loaded.history, 1);
  assert.equal((await single('select money_reference_ingest($1::jsonb) value', [JSON.stringify(quoteRequest)])).replayed, true);
  const kiteStateHash = hash('Kite webhook state');
  const kiteJob = await single('select money_sync_begin_kite($1,$2,$3) value', [owner,vault,kiteStateHash]);
  const kiteLease = randomUUID();
  assert.equal(await single('select money_sync_claim_kite($1,$2) value', [kiteStateHash,kiteLease]), kiteJob);
  const kiteRows = [{ kind: 'api_holding', valueOn: day, amountMinor: 29964, reference: 'INE000000001', label: 'Stock',
    units: 2, priceMinor: 14982, instrumentKind: 'equity', rowHash: hash('broker holdings') }];
  assert.equal(await single('select money_sync_finish_kite($1,$2,$3::jsonb) value', [kiteJob,kiteLease,JSON.stringify(kiteRows)]), 1);
  await setRole('authenticated', owner);
  assert.equal((await single('select money_kite_sync_status($1) value', [kiteJob])).status, 'done');
  const stockHolding = (await single('select money_snapshot() value')).holdings.find(item => item.isin === 'INE000000001');
  assert.equal(stockHolding.grade, 'derived');
  assert.equal((await single('select money_invest_analytics($1) value', [stockHolding.id])).benchmarks[0].label, 'Nifty TRI');

  const planId = randomUUID();
  await applied(command('invest_plans', 'create', planId, 0, {
    kind: 'rebalance', legs: [{ symbol: 'STOCK', exchange: 'NSE', side: 'BUY', quantity: 1, priceMinor: 14982 }],
  }));
  await applied(command('invest_plans', 'accept', planId, 1));
  const planProof = await single('select money_invest_plan_decision($1) value', [planId]);
  assert.equal(planProof.verdict, 'buy');
  assert.equal(planProof.planId, planId);
  await applied(command('money_decisions', 'choose', planProof.id, 1, { chosenKey: 'buy' }));
  const basketId = randomUUID();
  await applied(command('money_executions', 'prepare', basketId, 0, { decisionId: planProof.id, channel: 'kite_basket', planId }));
  const basket = await applied(command('money_executions', 'handoff', basketId, 1));
  assert.equal(basket.result.orders[0].tradingsymbol, 'STOCK');
  assert.equal(basket.result.orders[0].order_type, 'LIMIT');

  await db.exec("reset role; update public.money_jobs set not_before=not_before-interval '1 day' where kind='insights'");
  await setRole('service_role');
  const insightLease = randomUUID();
  let insightJob;
  for (let i = 0; i < 20; i++) {
    insightJob = await single('select money_insights_claim($1) value', [insightLease]);
    if (!insightJob || insightJob.status !== 'superseded') break;
  }
  assert.equal(insightJob.owner, owner);
  const savedSuggestion = await single('select money_insights_save($1,$2,$3,$4::jsonb) value', [
    insightJob.id, insightLease, insightJob.watermark, JSON.stringify([{
      kind: 'duplicate_suspect', refId: purchaseForReceipt, label: 'Check repeat purchase', detail: 'Look again at the receipt.', priority: 8,
    }]),
  ]);
  assert.equal(savedSuggestion.suggestions, 1);
  await setRole('authenticated', owner);
  const review = (await single('select money_review_queue(5) value')).find(row => row.refId===purchaseForReceipt);
  assert.equal(review.kind, 'duplicate_suspect');
  await applied(command('money_review_items', 'accept', review.id, 1));


  const payee = randomUUID();
  await applied(command('money_payees', 'create', payee, 0, { label: 'Saved recipient', vpa: 'receiver@okbank' }));
  assert.ok(!JSON.stringify(await single('select money_snapshot() value')).includes('receiver@okbank'));
  await assert.rejects(query('select vpa from money_payees'), /permission denied/);
  assert.ok(!JSON.stringify(await single('select money_export() value')).includes('receiver@okbank'));
  await setRole('service_role');
  const fresh = await single('select money_evaluation_context($1,$2::jsonb) value', [owner, JSON.stringify(appRequest)]);
  const safeProof = { ...proof, watermark: fresh.watermark, expiresAt: fresh.expiresAt,
    verdict: 'buy', rules: [{ label: 'Reserve', hard: true, passed: true }], options: [{ key: 'buy', feasible: true }] };
  const safeDecision = await single('select money_evaluation_save($1,$2::jsonb,$3::jsonb,$4::jsonb) value',
    [owner, JSON.stringify(appRequest), JSON.stringify(fresh), JSON.stringify(safeProof)]);
  await setRole('authenticated', owner);
  await applied(command('money_decisions', 'choose', safeDecision.id, 1, { chosenKey: 'buy' }));
  const execution = randomUUID();
  const prepared = await applied(command('money_executions', 'prepare', execution, 0, {
    decisionId: safeDecision.id, channel: 'upi_intent', payeeId: payee, noteText: 'Book',
  }));
  assert.equal(prepared.result.vpa, undefined);
  const handoff = command('money_executions', 'handoff', execution, 1);
  const handedOff = await applied(handoff);
  assert.equal(handedOff.result.vpa, 'receiver@okbank');
  assert.equal(handedOff.result.state, 'handed_off');
  assert.equal((await applied(handoff)).result.vpa, undefined, 'retry does not issue payment details again');
  assert.equal((await run(command('money_executions', 'handoff', execution, 2))).status, 'rejected');
  assert.equal((await query('select status from money_executions where id=$1', [execution]))[0].status, 'handed_off');

  const grantId = randomUUID();
  const createGrant = command('money_grants', 'create', grantId, 0, {
    label: 'Review connection', days: 1, purposes: ['review'],
    scopes: ['money.context.basic', 'money.query.entries', 'money.record', 'money.propose'],
  });
  const grant = await applied(createGrant);
  assert.match(grant.result.token, /^[a-f0-9]{64}$/);
  assert.equal((await applied(createGrant)).result.token, undefined, 'grant bearer is returned only once');
  await assert.rejects(query('select token_hash from public.money_grants'), /permission denied/);
  await setRole('authenticated', owner, 'external-client');
  assert.equal((await query('select id from public.money_entries')).length, 0);
  await assert.rejects(single('select money_snapshot() value'), /app session/);
  await assert.rejects(ingest([alert]), /app session/);
  await setRole('service_role');
  assert.equal((await mcp(grant.result.token, 'context', { purpose: 'meal' })).error.code, 'purpose_denied');
  const context = await mcp(grant.result.token, 'context', { purpose: 'review' });
  assert.equal(context.purpose, 'review');
  assert.equal(context.facts.balances, undefined);
  assert.ok(!JSON.stringify(context).includes(owner));
  const queryResult = await mcp(grant.result.token, 'query', { purpose: 'review', resource: 'entries', from: day, to: day });
  assert.ok(queryResult.items.length >= 1, JSON.stringify(queryResult));
  assert.ok(!JSON.stringify(queryResult).includes('PRIVATE123456'));
  const aggregate = await mcp(grant.result.token, 'query', {
    purpose: 'review', resource: 'entries', from: day, to: day, groupBy: 'counterparty',
  });
  assert.ok(aggregate.groups.length >= 1, JSON.stringify(aggregate));
  const hijack = await mcp(grant.result.token, 'record', { purpose: 'review',
    command: command('money_executions', 'prepare', randomUUID(), 0, { decisionId: decision.id }) });
  assert.equal(hijack.error.code, 'scope_denied');
  const income = await mcp(grant.result.token, 'record', { purpose: 'review',
    command: command('money_entries', 'create_manual', randomUUID(), 0, { accountId: main, valueOn: day, amountMinor: 1 }) });
  assert.equal(income.status, 'rejected');
  const proposal = await mcp(grant.result.token, 'propose', { purpose: 'review', operationId: randomUUID(),
    kind: 'goal', payload: { label: 'Reserve', targetMinor: 70000, targetOn: day }, rationale: 'Suggested target' });
  assert.equal(proposal.status, 'pending');
  await setRole('authenticated', owner);
  assert.equal((await single('select money_snapshot() value')).goals.length, 0);
  assert.ok((await single('select money_grant_audit($1) value', [grantId])).length >= 7);
  await applied(command('money_grants', 'revoke', grantId, 1));
  await setRole('service_role');
  assert.equal((await mcp(grant.result.token, 'status', {})).error.code, 'scope_denied');
  console.log('Money imports, bank alerts, FIFO trades, decisions, one-time handoff and scoped MCP passed');
} catch (error) {
  console.error(error.message, error.code ?? '', error.where ?? '');
  process.exitCode = 1;
} finally {
  await db.close();
}
