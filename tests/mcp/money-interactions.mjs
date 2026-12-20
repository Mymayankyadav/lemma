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
const commitThenDrop = async (cmd, verifyOnServer) => {
  verifyOnServer(await applied(cmd));
  throw new Error('Connection lost after commit');
};
const readExecution = id => single('select money_execution_status(p_execution_id=>$1) value', [id]);
const readPayment = id => single('select money_execution_status(p_decision_id=>$1) value', [id]);
const readBasket = id => single('select money_execution_status(p_plan_id=>$1) value', [id]);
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
    create table public.calendar_blocks(id uuid primary key,user_id uuid,kind text,title text,starts_at timestamptz,ends_at timestamptz,
      time_zone text,status text not null default 'planned',version integer not null default 1,unique(user_id,id));
    create function public.study_command(p jsonb) returns jsonb language plpgsql as $study$
    declare b public.calendar_blocks; patch jsonb:=p->'patch';
    begin
      if p->>'resource'<>'calendar_blocks' or p->>'operation'<>'create' or patch->>'title'<>'Leave' or patch->>'kind'<>'busy'
        or patch-array['title','kind','starts_at','ends_at','time_zone']<>'{}'::jsonb then
        raise exception 'Money must hand off a generic busy block';
      end if;
      insert into public.calendar_blocks(id,user_id,kind,title,starts_at,ends_at,time_zone)
        values((p#>>'{target,id}')::uuid,auth.uid(),patch->>'kind',patch->>'title',
          (patch->>'starts_at')::timestamptz,(patch->>'ends_at')::timestamptz,patch->>'time_zone') returning * into b;
      return jsonb_build_object('status','ok','changed',jsonb_build_array(jsonb_build_object('id',b.id,'version',b.version)));
    end; $study$;
    create function public.home_summary() returns jsonb language sql as $summary$ select '{"study":true}'::jsonb $summary$;
    create function public.exam_home_summary() returns jsonb language sql as $summary$ select '{"exam":true}'::jsonb $summary$;
  `);
  const dir = new URL('../../supabase/migrations/', import.meta.url);
  const migrationFiles = (await readdir(dir)).filter(name =>
    name === '20261207062300_account_delete_guard.sql' || /_money_\d\d_/.test(name)).sort();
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
  assert.equal(snapshot.safeToSpend, null, 'cold-start cash cannot be treated as spendable');
  const essential = (await query("select id from money_categories where key='home.rent'"))[0].id;
  for (const historyOn of await query(`select
    ((date_trunc('month',$1::date)-make_interval(months=>series))::date+7)::text as date
    from generate_series(1,3) series`, [day])) {
    await applied(command('money_entries', 'create_manual', randomUUID(), 0, {
      accountId: main, valueOn: historyOn.date, amountMinor: -50000, categoryId: essential,
    }));
    await applied(command('money_entries', 'create_manual', randomUUID(), 0, {
      accountId: main, valueOn: historyOn.date, amountMinor: 50000,
    }));
  }
  const fallback = (await single('select money_snapshot() value')).safeToSpend;
  assert.equal(fallback.value, 1513000);
  const fallbackEnd = await single('select ($1::date+7)::text value', [day]);
  assert.deepEqual(fallback.cashBreakdown, { startOn: day, minimumOn: fallbackEnd, startingMinor: 1527000,
    incomeMinor: 0, scheduledMinor: 0, essentialsMinor: 14000, uncoveredMinor: 0, minimumMinor: 1513000 });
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
  assert.equal(evaluation.input.safeToSpendMinor, 1513000);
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

  const travelDay = new Date(Date.parse(day) + 2 * 86_400_000).toISOString().slice(0, 10);
  const trip = { kind: 'transport', title: 'Private destination', amountMinor: 0, neededOn: travelDay };
  await setRole('service_role');
  const tripContext = await single('select money_evaluation_context($1,$2::jsonb) value', [owner, JSON.stringify(trip)]);
  const calendarTripProof = { ...trip, watermark: tripContext.watermark, expiresAt: tripContext.expiresAt, verdict: 'buy', rules: [], questions: [],
    options: [{ key: 'train', label: 'Train', feasible: true, amountMinor: 3500,
      travel: { departureMinute: 510, arrival05: 530, arrival50: 530, arrival95: 530, deadlineMinute: 540, probabilityLate: null, basis: 'buffer' } }] };
  const tripDecision = await single('select money_evaluation_save($1,$2::jsonb,$3::jsonb,$4::jsonb) value',
    [owner, JSON.stringify(trip), JSON.stringify(tripContext), JSON.stringify(calendarTripProof)]);
  await setRole('authenticated', owner);
  const scheduleTrip = version => single('select money_add_travel_calendar_block($1,$2,$3) value', [tripDecision.id, version, 'Asia/Kolkata']);
  await assert.rejects(scheduleTrip(1), /current travel option/);
  const chosenTrip = await applied(command('money_decisions', 'choose', tripDecision.id, 1, { chosenKey: 'train' }));
  const chosenVersion = chosenTrip.changed.find(row => row.resource === 'money_decisions').version;
  const leave = await scheduleTrip(chosenVersion);
  assert.equal(leave.date, travelDay);
  assert.equal((await scheduleTrip(chosenVersion)).blockId, leave.blockId, 'one chosen proof creates one block');
  assert.equal((await single('select money_travel_calendar_link(null,$1) value', [leave.blockId])).decisionId, tripDecision.id);
  await setRole('authenticated', other);
  assert.equal(await single('select money_travel_calendar_link(null,$1) value', [leave.blockId]), null);
  await assert.rejects(scheduleTrip(chosenVersion), /current travel option/);
  await setRole('authenticated', owner, 'other-client');
  await assert.rejects(single('select money_travel_calendar_link(null,$1) value', [leave.blockId]), /app session/);
  await setRole('authenticated', owner);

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
  const supplyFacts = await single('select money_supply_history($1) value',[supply]);
  const receiptPurchase = supplyFacts.find(fact=>fact.source==='receipt');
  assert.equal(receiptPurchase.unitPriceMinor,2500);
  assert.equal(receiptPurchase.entryId,purchaseForReceipt);
  assert.equal(receiptPurchase.kind,'purchase');
  await setRole('authenticated', other);
  assert.deepEqual(await single('select money_supply_history($1) value',[supply]),[]);
  await setRole('authenticated', owner);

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
  assert.equal((await readBasket(planId)).status, 'prepared');
  const basketHandoff = command('money_executions', 'handoff', basketId, 1);
  await assert.rejects(commitThenDrop(basketHandoff, receipt => {
    assert.equal(receipt.result.orders[0].tradingsymbol, 'STOCK');
    assert.equal(receipt.result.orders[0].order_type, 'LIMIT');
    assert.equal(receipt.result.orders[0].tag,receipt.result.reference);
  }), /Connection lost after commit/);
  const recoveredBasket = await readBasket(planId);
  assert.equal(recoveredBasket.id, basketId);
  assert.equal(recoveredBasket.version, 2);
  assert.equal(recoveredBasket.status, 'handed_off');
  assert.ok(recoveredBasket.handedOffAt);
  assert.ok(!JSON.stringify(recoveredBasket).includes('STOCK'));
  assert.ok(!Object.hasOwn(recoveredBasket, 'orders'));
  assert.equal((await applied(basketHandoff)).result.orders, undefined);
  assert.equal((await run(command('money_executions', 'handoff', basketId, 2))).status, 'rejected');
  assert.equal((await applied(command('money_executions', 'report_failed', basketId, 2))).result.state, 'handed_off');
  assert.equal((await readBasket(planId)).reportedOutcome, 'provider_did_not_complete');
  const basketReference = (await readExecution(basketId)).reference;
  const nextPlanProof = await single('select money_invest_plan_decision($1) value', [planId]);
  assert.notEqual(nextPlanProof.id, planProof.id);
  await applied(command('money_decisions', 'choose', nextPlanProof.id, 1, { chosenKey: 'buy' }));
  const repeatBasketId = randomUUID();
  const repeatBasket = await run(command('money_executions', 'prepare', repeatBasketId, 0, {
    decisionId: nextPlanProof.id, channel: 'kite_basket', planId,
  }));
  assert.equal(repeatBasket.status, 'rejected');
  assert.match(repeatBasket.message, /already has a handoff/);
  assert.equal(await single('select count(*)::int value from money_executions where id=$1', [repeatBasketId]), 0);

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
  const preparedState = await readPayment(safeDecision.id);
  assert.equal(preparedState.status, 'prepared');
  await db.exec('reset role');
  await query(`update money_mandates set valid_until=now()-interval '1 minute'
    where id=(select mandate_id from money_executions where id=$1)`, [execution]);
  await setRole('authenticated', owner);
  assert.equal(await readPayment(safeDecision.id), null, 'an unused expired preparation does not block a future decision');
  assert.equal((await run(command('money_executions', 'handoff', execution, 1))).status, 'rejected');
  await db.exec('reset role');
  await query(`update money_mandates set valid_until=$2::timestamptz
    where id=(select mandate_id from money_executions where id=$1)`, [execution,preparedState.expiresAt]);
  await setRole('authenticated', owner);
  const handoff = command('money_executions', 'handoff', execution, 1);
  await assert.rejects(commitThenDrop(handoff, receipt => {
    assert.equal(receipt.result.vpa, 'receiver@okbank');
    assert.equal(receipt.result.state, 'handed_off');
  }), /Connection lost after commit/);
  const recoveredPayment = await readPayment(safeDecision.id);
  assert.equal(recoveredPayment.id, execution);
  assert.equal(recoveredPayment.version, 2);
  assert.equal(recoveredPayment.status, 'handed_off');
  assert.ok(recoveredPayment.handedOffAt);
  assert.ok(!/receiver@okbank|Saved recipient|Book/.test(JSON.stringify(recoveredPayment)));
  assert.equal((await applied(handoff)).result.vpa, undefined, 'retry does not issue payment details again');
  assert.equal((await run(command('money_executions', 'handoff', execution, 2))).status, 'rejected');
  assert.equal((await query('select status from money_executions where id=$1', [execution]))[0].status, 'handed_off');
  assert.equal(await single(`select handed_off_on=(handed_off_at at time zone 'Asia/Kolkata')::date value
    from money_executions where id=$1`, [execution]), true);
  await db.exec('reset role');
  await query(`update money_mandates set valid_until=now()-interval '1 minute'
    where id=(select mandate_id from money_executions where id=$1)`, [execution]);
  await setRole('authenticated', owner);
  assert.equal((await readPayment(safeDecision.id)).id, execution, 'used preparation remains discoverable after its authorization expires');
  const paymentReference = (await readExecution(execution)).reference;
  const repeatExecution = randomUUID();
  const repeat = await run(command('money_executions', 'prepare', repeatExecution, 0, {
    decisionId: safeDecision.id, channel: 'upi_intent', payeeId: payee, noteText: 'Book',
  }));
  assert.equal(repeat.status, 'rejected');
  assert.match(repeat.message, /already has a handoff/);
  assert.equal(await single('select count(*)::int value from money_executions where id=$1', [repeatExecution]), 0);
  const failedReport = await applied(command('money_executions', 'report_failed', execution, 2));
  assert.equal(failedReport.result.state, 'handed_off', 'owner report leaves the evidence state open');
  const oldNoticeId = randomUUID();
  await db.exec('reset role');
  await query(`update money_executions set handed_off_at=now()-interval '11 minutes' where id in ($1,$2)`, [basketId,execution]);
  await query(`insert into money_review_items(id,user_id,kind,ref_id,label,detail,priority,origin_key)
    values($1,$2,'execution_followup',$3::uuid,'Check a Money handoff','The provider opened. Money is still waiting for independent evidence.',6,'handoff:'||$3::uuid::text)`,
    [oldNoticeId,owner,basketId]);
  await setRole('authenticated', owner);
  const upiEvidence = { ...alert, id: randomUUID(), bodyHash: hash('handoff device alert'),
    amountMinor: -45000, reference: paymentReference };
  await ingest([upiEvidence]);
  await assert.rejects(single('select money_execution_reconcile_due(20) value'), /permission denied/);
  await setRole('service_role');
  assert.equal((await single('select money_execution_reconcile_due(20) value')).changed, 1);
  await setRole('authenticated', owner);
  const handoffNotices = await query(`select id,ref_id,detail from money_review_items where kind='execution_followup'`);
  assert.equal(handoffNotices.length,2);
  assert.equal(handoffNotices.find(row=>row.ref_id===basketId).id,oldNoticeId);
  assert.ok(handoffNotices.every(row=>row.detail==='Check the provider’s history. Money is waiting for independent evidence.'));
  let histories = await single('select money_execution_history() value');
  assert.equal(histories.find(row=>row.id===execution).status, 'observed');
  assert.ok(histories.find(row=>row.id===execution).observations.some(row=>row.grade==='alert'));
  assert.ok(histories.find(row=>row.id===execution).observations.some(row=>row.grade==='reported'));
  assert.equal(histories.find(row=>row.id===basketId).planId, planId);
  assert.equal(histories.find(row=>row.id===execution).amountMinor, 45000);
  assert.ok(histories.find(row=>row.id===execution).createdAt);

  // Only a trusted bank-source observation can change this handoff to reconciled.
  await db.exec("reset role; update public.money_executions set last_checked_at=null");
  const serviceStatement = randomUUID();
  await query(`insert into money_sources(id,user_id,kind,label,account_id) values($1,$2,'statement_import','Bank evidence',$3)
    on conflict(user_id,kind,account_id) do update set label=excluded.label`, [serviceStatement,owner,main]);
  await query(`insert into money_observations(user_id,source_id,account_id,kind,value_on,amount_minor,ref_text,raw_hash,grade)
    select $1,s.id,$2,'statement_row',$3,-45000,$4,$5,'confirmed' from money_sources s
      where s.user_id=$1 and s.account_id=$2 and s.kind='statement_import'`, [owner,main,day,paymentReference,hash('trusted statement handoff')]);
  const confirmedEntry = randomUUID();
  await query("select lemma_money.create_entry($1,$2,$3::jsonb,'import',null,'confirmed')", [owner,confirmedEntry,
    JSON.stringify({ accountId:main, valueOn:day, amountMinor:-45000, refText:paymentReference })]);
  await query(`insert into money_links(user_id,entry_id,observation_id,role,statement_row)
    select $1,$2,id,'primary',true from money_observations where user_id=$1 and raw_hash=$3`,
    [owner,confirmedEntry,hash('trusted statement handoff')]);
  await setRole('service_role');
  const fillState = hash('Kite fill state');
  const fillJob = await single('select money_sync_begin_kite($1,$2,$3) value', [owner,vault,fillState]);
  const fillLease = randomUUID();
  await single('select money_sync_claim_kite($1,$2) value', [fillState,fillLease]);
  const providerFill = [{ kind:'trade',valueOn:day,occurredAt:new Date().toISOString(),amountMinor:-14982,
    reference:'provider-trade',label:'STOCK',exchange:'NSE',side:'BUY',product:'CNC',basketTag:basketReference,
    orderReference:'verified-provider-order',units:1,priceMinor:14982,rowHash:hash('trusted broker fill') }];
  assert.equal(await single('select money_sync_finish_kite($1,$2,$3::jsonb) value',[fillJob,fillLease,JSON.stringify(providerFill)]),1);
  assert.equal((await single('select money_execution_reconcile_due(20) value')).changed,2);
  assert.equal((await single('select money_execution_reconcile_due(20) value')).changed,0);
  await setRole('authenticated', owner);
  histories = await single('select money_execution_history() value');
  assert.equal(histories.find(row=>row.id===execution).status,'reconciled');
  assert.equal(histories.find(row=>row.id===basketId).status,'reconciled');
  assert.ok(histories.find(row=>row.id===basketId).observations.some(row=>row.kind==='trade'&&row.grade==='confirmed'));
  assert.equal((await readBasket(planId)).status, 'reconciled');
  assert.equal((await readPayment(safeDecision.id)).status, 'reconciled');
  await setRole('authenticated', other);
  assert.deepEqual(await single('select money_execution_history() value'),[]);
  assert.equal(await readBasket(planId), null);
  assert.equal(await readPayment(safeDecision.id), null);
  assert.equal(await readExecution(basketId), null);
  await setRole('authenticated', owner, 'scoped-chat-client');
  await assert.rejects(readExecution(execution), /Money requires an app session/);
  await setRole('anon');
  await assert.rejects(readExecution(execution), /permission denied/);
  await setRole('authenticated', owner);


  const ruleId = randomUUID();
  await applied(command('money_category_rules','create',ruleId,0,{categoryId:essential,merchant:'  Utility  Store  ',priority:5}));
  assert.equal((await single('select money_category_rules_read() value'))[0].merchant,'utility store');
  const ruleEntry = randomUUID();
  await applied(command('money_entries','create_manual',ruleEntry,0,{
    accountId:main,valueOn:day,amountMinor:-500,merchantText:'Utility Store',
  }));
  assert.equal((await single('select money_entry_read($1) value',[ruleEntry])).categoryId,essential);
  await applied(command('money_category_rules','update',ruleId,1,{enabled:false}));
  const reported = await applied(command('money_decisions','record_outcome',safeDecision.id,2,{
    outcome:{kind:'went_ahead',on:day,noteText:'Provider opened'},
  }));
  assert.equal(reported.changed[0].version,3);
  assert.equal((await single('select money_snapshot() value')).decisions.find(d=>d.id===safeDecision.id).outcome.grade,'reported');

  // Test both closed and eligible auto-match paths with local trusted-only fixtures.
  const expectedMeta = { automaticProposed:true, exactReference:true,role:'primary',probability:.9999,sourceSha256:hash('matching-source'),
    entryId:confirmedEntry };
  await db.exec('reset role');
  expectedMeta.existingObservationId=(await query('select id from money_observations where user_id=$1 and raw_hash=$2',[owner,hash('trusted statement handoff')]))[0].id;
  const alertId=(await query('select id from money_observations where user_id=$1 and raw_hash=$2',[owner,upiEvidence.bodyHash]))[0].id;
  const linkExact = () => single('select lemma_money.link_attested_exact_match($1,$2,$3::jsonb) value',
    [owner,alertId,JSON.stringify(expectedMeta)]);
  assert.equal(await linkExact(),false,'missing real matching attestations always keeps review');
  for (const stage of ['validation','release']) {
    await query(`insert into lemma_money.engine_harness_attestations(artifact_sha256,source_sha256,policy_version,stage,target_alpha,metrics,passed)
      values($1,$2,'money-prob-1',$3,.05,'{"matchingPrecision":1,"matchingRecall":1,"duplicateRate":0}',false)`,
      [hash(stage),expectedMeta.sourceSha256,stage]);
  }
  await query(`insert into public.money_model_state(user_id,model,key,model_version,updated_from,params)
    values($1,'forecast-live-components','owner','money-prob-1',$2,$3::jsonb)`,
    [owner,hash('local fixture'),JSON.stringify({observedThrough:day,autoLinks:200,reversedLinks:0,sourceFingerprint:hash('other matching source')})]);
  assert.equal(await linkExact(),false,'owner telemetry from another source cannot authorize automatic matching');
  await query(`update public.money_model_state set params=params||jsonb_build_object('sourceFingerprint',$2::text)
    where user_id=$1 and model='forecast-live-components'`, [owner,expectedMeta.sourceSha256]);
  assert.equal(await linkExact(),true);
  assert.equal(await linkExact(),false,'a posted observation can match only once');
  const automaticLink=(await query("select id from money_links where user_id=$1 and decided_by='auto'",[owner]))[0].id;
  await setRole('authenticated',owner);
  await applied(command('money_links','unmatch',automaticLink,1));
  await db.exec('reset role');
  assert.equal(await linkExact(),false,'explicitly questioned evidence never auto-matches again');
  await setRole('authenticated',owner);

  // Late statements use payment value dates. Ambiguous, unconfirmed, reversed and other-owner facts do not reconcile.
  const lateOn = await single('select ($1::date-5)::text value', [day]);
  const otherMoneyAccount = randomUUID();
  await setRole('authenticated', other);
  await applied(command('money_accounts', 'create', otherMoneyAccount, 0, { label: 'Other cash', kind: 'cash', openingOn: '2000-01-01', balanceMinor: 0 }));
  await db.exec('reset role');
  const lateCases = Object.fromEntries(await Promise.all(['unique', 'duplicate', 'alert', 'reversed', 'other', 'replacement', 'reconfirmed'].map(async (name, index) => {
    const id = randomUUID(), reference = 'LM' + id.replaceAll('-', '').slice(0, 14).toUpperCase();
    await query(`insert into money_executions(id,user_id,mandate_id,leg_index,channel,reference,status,handed_off_at,handed_off_on,last_checked_at)
      select $1,user_id,mandate_id,$2,'upi_intent',$3,'expired',($4::date+time '23:30') at time zone 'Asia/Kolkata',$4::date,now()-interval '2 days'
      from money_executions where id=$5`, [id,index+1,reference,lateOn,execution]);
    return [name,{id,reference}];
  })));
  const seedLateBankFact = async (caseName, actor, account, variant, grade = 'confirmed', amountMinor = -45000) => {
    const reference = lateCases[caseName].reference;
    const observation = randomUUID(), entry = randomUUID();
    await query(`insert into money_sources(user_id,kind,label,account_id) values($1,'statement_import','Bank evidence',$2)
      on conflict(user_id,kind,account_id) do nothing`, [actor,account]);
    await query(`insert into money_observations(id,user_id,source_id,account_id,kind,value_on,amount_minor,ref_text,counterparty_text,raw_hash,grade)
      select $1,$2,s.id,$3,$4,$5,$10,$6,$7,$8,$9 from money_sources s
      where s.user_id=$2 and s.account_id=$3 and s.kind='statement_import'`, [observation,actor,account,
      grade==='alert'?'sms':'statement_row',lateOn,variant==='narration'?null:reference,
      variant==='narration'?`UPI / Merchant reference: ${reference} / receiver@okbank`:null,hash(`${caseName}:${variant}`),grade,amountMinor]);
    if (grade==='alert') return null;
    await query("select lemma_money.create_entry($1,$2,$3::jsonb,'import',null,'confirmed')", [actor,entry,
      JSON.stringify({ accountId:account, valueOn:lateOn, amountMinor, refText:reference })]);
    await query("insert into money_links(user_id,entry_id,observation_id,role,statement_row) values($1,$2,$3,'primary',true)", [actor,entry,observation]);
    return entry;
  };
  await seedLateBankFact('unique',owner,main,'narration');
  await seedLateBankFact('unique',owner,main,'same-reference credit','confirmed',45000);
  await seedLateBankFact('duplicate',owner,main,'first');
  await seedLateBankFact('duplicate',owner,main,'second');
  await seedLateBankFact('alert',owner,main,'alert','alert');
  await seedLateBankFact('other',other,otherMoneyAccount,'other owner');
  const reversedEvidence = await seedLateBankFact('reversed',owner,main,'reversed');
  const replacedBankEntry = await seedLateBankFact('replacement',owner,main,'original bank posting');
  const reconfirmedBankEntry = await seedLateBankFact('reconfirmed',owner,main,'original bank posting');
  await setRole('authenticated',owner);
  await applied(command('money_entries','reverse',reversedEvidence,1,{reason:'Bank evidence was superseded'}));
  const settingsVersion = (await single('select money_snapshot() value')).settings.version;
  const shiftedZone = await applied(command('money_settings', 'update', owner, settingsVersion, { timeZone: 'Pacific/Kiritimati' }));
  assert.equal(await single(`select (handed_off_at at time zone 'Pacific/Kiritimati')::date=handed_off_on+1 value
    from money_executions where id=$1`, [lateCases.unique.id]), true);
  await setRole('service_role');
  assert.equal((await single('select money_execution_reconcile_due(20) value')).changed,4);
  await setRole('authenticated',owner);
  const lateHistory = await single('select money_execution_history() value');
  const lateRow = name => lateHistory.find(row=>row.id===lateCases[name].id);
  assert.equal(lateRow('unique').status,'reconciled');
  assert.equal(lateRow('replacement').status,'reconciled');
  assert.equal(lateRow('reconfirmed').status,'reconciled');
  assert.equal(lateRow('duplicate').mismatch.field,'reference');
  for (const name of ['alert','reversed','other']) assert.equal(lateRow(name).status,'expired');
  await applied(command('money_settings', 'update', owner, shiftedZone.changed[0].version, { timeZone: 'Asia/Kolkata' }));

  // A completed provider sync can bring in-window Kite fills after the handoff expires.
  async function openKiteBasket(quantity) {
    const planId = randomUUID(), id = randomUUID();
    await applied(command('invest_plans', 'create', planId, 0, {
      kind: 'rebalance', legs: [{ symbol: 'STOCK', exchange: 'NSE', side: 'BUY', quantity, priceMinor: 14982 }],
    }));
    await applied(command('invest_plans', 'accept', planId, 1));
    const proof = await single('select money_invest_plan_decision($1) value', [planId]);
    await applied(command('money_decisions', 'choose', proof.id, 1, { chosenKey: 'buy' }));
    const prepare = { decisionId: proof.id, channel: 'kite_basket', planId };
    await applied(command('money_executions', 'prepare', id, 0, prepare));
    const handoff = command('money_executions', 'handoff', id, 1);
    const receipt = await applied(handoff);
    assert.equal(receipt.result.orders[0].tag, receipt.result.reference);
    return { id, prepare, handoff };
  }

  const lateComplete = await openKiteBasket(1), latePartial = await openKiteBasket(2);
  const lateMismatch = await openKiteBasket(1), wrongKiteEvidence = await openKiteBasket(1), oldKiteBasket = await openKiteBasket(1);
  const lateBaskets = [lateComplete, latePartial, lateMismatch, wrongKiteEvidence, oldKiteBasket];
  const otherBroker = randomUUID();
  await setRole('authenticated', other);
  await applied(command('money_accounts', 'create', otherBroker, 0, {
    label: 'Other broker account', kind: 'investment', openingOn: '2000-01-01', balanceMinor: 0,
  }));
  await db.exec('reset role');
  await query(`update money_executions set handed_off_at=now()-(case when id=$2 then interval '46 days' else interval '4 days' end)
    where user_id=$1 and id=any($3::uuid[])`, [owner, oldKiteBasket.id, lateBaskets.map(basket => basket.id)]);
  await setRole('service_role');
  await single('select money_execution_reconcile_due(20) value');
  await setRole('authenticated', owner);
  for (const basket of lateBaskets) {
    basket.expired = await readExecution(basket.id);
    assert.equal(basket.expired.status, 'expired');
    assert.equal(basket.expired.observedAt, null);
  }
  const ownerReport = await applied(command('money_executions', 'report_failed', latePartial.id, latePartial.expired.version));
  assert.equal(ownerReport.result.state, 'expired');
  await db.exec(`reset role;
    create schema vault;
    create table vault.decrypted_secrets(name text,decrypted_secret text,created_at timestamptz default now());
    insert into vault.decrypted_secrets(name,decrypted_secret) values('money_engine_worker_secret',repeat('fixture',5));
    create schema net;
    create table net.fixture_worker_calls(id bigint generated always as identity,url text);
    create function net.http_post(url text,body jsonb default '{}',params jsonb default '{}',
      headers jsonb default '{}',timeout_milliseconds integer default 1000) returns bigint language sql as $fixture$
      insert into net.fixture_worker_calls(url) values($1) returning id;
    $fixture$;`);
  assert.equal(await single(`select count(*)::int value from money_executions where status in ('prepared','handed_off','observed')`), 0);
  const kickHandoffs = () => single("select money_worker_kick('handoffs') value");
  await setRole('authenticated', owner);
  await assert.rejects(kickHandoffs(), /permission denied/);
  await setRole('service_role');
  assert.equal((await single('select money_execution_reconcile_due(20) value')).checked, 0, 'an owner report is not broker activity');
  assert.equal(await kickHandoffs(), false, 'an expired basket without broker evidence must not wake the worker');

  const localKiteDay = new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Kolkata' });
  function lateFill(basket, name, units, afterHours = 1, tag = basket.expired.reference) {
    const occurred = new Date(Date.parse(basket.expired.handedOffAt) + afterHours * 3_600_000);
    return { kind: 'trade', valueOn: localKiteDay.format(occurred), occurredAt: occurred.toISOString(), amountMinor: -14982 * units,
      reference: name, label: 'STOCK', exchange: 'NSE', side: 'BUY', product: 'CNC', basketTag: tag,
      orderReference: basket.expired.reference, units, priceMinor: 14982, rowHash: hash(name) };
  }
  async function syncLateFills(actor, account, name, fills, inserted = fills.length) {
    const state = hash(name), lease = randomUUID();
    const job = await single('select money_sync_begin_kite($1,$2,$3) value', [actor, account, state]);
    assert.equal(await single('select money_sync_claim_kite($1,$2) value', [state, lease]), job);
    assert.equal(await single('select money_sync_finish_kite($1,$2,$3::jsonb) value', [job, lease, JSON.stringify(fills)]), inserted);
  }
  await syncLateFills(owner, vault, 'first late Kite sync', [
    lateFill(lateComplete, 'late complete fill', 1), lateFill(latePartial, 'late partial fill', 1), lateFill(lateMismatch, 'late overfill', 2),
    lateFill(wrongKiteEvidence, 'out-of-window fill', 1, 73), lateFill(wrongKiteEvidence, 'wrong tag fill', 1, 1, 'LM00000000000000'),
    lateFill(oldKiteBasket, 'beyond late-evidence horizon', 1),
  ]);
  await syncLateFills(other, otherBroker, 'another owner late Kite sync', [lateFill(wrongKiteEvidence, 'other owner exact-tag fill', 1)]);
  assert.equal(await kickHandoffs(), true, 'the scheduled wakeup must dispatch with only eligible expired baskets');
  const lateKiteCheck = await single('select money_execution_reconcile_due(20) value');
  await setRole('authenticated', owner);
  const kiteHistory = await single('select money_execution_history(50) value');
  const basketRow = basket => kiteHistory.find(row => row.id === basket.id);
  const kiteTrades = row => row.observations.filter(observation => observation.kind === 'trade' && observation.grade === 'confirmed');
  assert.equal(basketRow(lateComplete).status, 'reconciled', 'in-window broker evidence reconciles an already expired basket');
  assert.equal(kiteTrades(basketRow(lateComplete)).length, 1);
  assert.equal(basketRow(latePartial).status, 'expired');
  assert.equal(basketRow(latePartial).expiresAt, latePartial.expired.expiresAt);
  assert.equal(kiteTrades(basketRow(latePartial)).length, 1);
  assert.equal(basketRow(latePartial).reportedOutcome, 'provider_did_not_complete');
  assert.equal(basketRow(lateMismatch).status, 'mismatch');
  assert.equal(basketRow(lateMismatch).mismatch.field, 'quantity');
  for (const basket of [wrongKiteEvidence, oldKiteBasket]) {
    assert.equal(basketRow(basket).status, 'expired');
    assert.equal(kiteTrades(basketRow(basket)).length, 0);
  }
  assert.deepEqual(lateKiteCheck, { checked: 3, changed: 2 });
  await setRole('service_role');
  assert.deepEqual(await single('select money_execution_reconcile_due(20) value'), { checked: 0, changed: 0 });
  assert.equal(await kickHandoffs(), false, 'already linked partial fills must not wake the worker');
  await syncLateFills(owner, vault, 'remaining late Kite sync', [lateFill(latePartial, 'remaining partial fill', 1, 48)]);
  assert.equal(await kickHandoffs(), true);
  assert.deepEqual(await single('select money_execution_reconcile_due(20) value'), { checked: 1, changed: 1 });
  assert.equal(await kickHandoffs(), false);
  await db.exec('reset role');
  assert.deepEqual((await query('select url from net.fixture_worker_calls order by id')).map(row => new URL(row.url).search),
    ['?action=handoffs', '?action=handoffs']);
  await setRole('authenticated', owner);
  const completedPartial = await readExecution(latePartial.id);
  assert.equal(completedPartial.status, 'reconciled');
  assert.equal(completedPartial.expiresAt, latePartial.expired.expiresAt);
  assert.equal(kiteTrades((await single('select money_execution_history(50) value')).find(row => row.id === latePartial.id)).length, 2);
  assert.equal((await run(command('money_executions', 'handoff', latePartial.id, completedPartial.version))).status, 'rejected');
  const lateRetry = await run(command('money_executions', 'prepare', randomUUID(), 0, latePartial.prepare));
  assert.equal(lateRetry.status, 'rejected');
  assert.match(lateRetry.message, /already has a handoff/);

  // Confirmed evidence can contradict a basket that previously appeared to be complete.
  const confirmedKite = await readExecution(lateComplete.id);
  assert.ok(confirmedKite.reconciledAt);
  assert.ok(completedPartial.reconciledAt);
  await setRole('service_role');
  await syncLateFills(owner, vault, 'replayed Kite evidence after reconciliation', [lateFill(lateComplete, 'late complete fill', 1)], 0);
  await syncLateFills(owner, vault, 'irrelevant Kite evidence after reconciliation', [
    lateFill(lateComplete, 'late fill before the handoff', 1, -1),
    lateFill(lateComplete, 'late fill after the allowed window', 1, 73),
    lateFill(lateComplete, 'unrelated tag after reconciliation', 1, 2, 'LM00000000000000'),
  ]);
  await syncLateFills(other, otherBroker, 'foreign Kite evidence after reconciliation', [lateFill(lateComplete, 'wrong owner after reconciliation', 1, 2)]);
  assert.equal(await kickHandoffs(), false);
  assert.deepEqual(await single('select money_execution_reconcile_due(20) value'), { checked: 0, changed: 0 });
  await syncLateFills(owner, vault, 'contradictory provider evidence after reconciliation', [
    lateFill(lateComplete, 'additional confirmed stock fill', 1, 2),
    { ...lateFill(latePartial, 'unexpected tagged leg', 1, 2), label: 'UNPLANNED' },
  ]);
  assert.equal(await kickHandoffs(), true, 'a later verified fill must wake the worker even after reconciliation');
  assert.deepEqual(await single('select money_execution_reconcile_due(20) value'), { checked: 2, changed: 2 });
  assert.equal(await kickHandoffs(), false);
  assert.deepEqual(await single('select money_execution_reconcile_due(20) value'), { checked: 0, changed: 0 });
  await setRole('authenticated', owner);
  const contradictedKite = await single('select money_execution_history(50) value');
  for (const [basket, previous, field] of [[lateComplete, confirmedKite, 'quantity'], [latePartial, completedPartial, 'basketLegs']]) {
    const history = contradictedKite.find(row => row.id === basket.id);
    assert.equal(history.status, 'mismatch');
    assert.equal(history.mismatch.field, field);
    assert.equal(history.reconciledAt, null, 'a mismatch no longer has a current reconciliation timestamp');
    assert.equal(history.expiresAt, previous.expiresAt);
    assert.equal(history.version, previous.version + 1);
    assert.equal(kiteTrades(history).length, 2);
    assert.equal((await applied(basket.handoff)).result.orders, undefined, 'replayed receipts remain redacted after a mismatch');
    assert.equal((await run(command('money_executions', 'handoff', basket.id, history.version))).status, 'rejected');
    const prepareAgain = await run(command('money_executions', 'prepare', randomUUID(), 0, basket.prepare));
    assert.equal(prepareAgain.status, 'rejected');
    assert.match(prepareAgain.message, /already has a handoff/);
  }

  // A separate trusted statement with the same exact reference invalidates a prior unique UPI match.
  const confirmedUpi = await readExecution(lateCases.unique.id);
  assert.equal(confirmedUpi.status, 'reconciled');
  assert.ok(confirmedUpi.reconciledAt);
  function lateStatement(label, reference, amountMinor, valueOn = lateOn) {
    const openingMinor = 2000000, closingMinor = openingMinor + amountMinor;
    return { ...batchRequest, fileHash: hash(label), openingMinor, closingMinor, fromOn: valueOn, toOn: valueOn, rows: [
      { valueOn, amountMinor, balanceMinor: closingMinor, narrationText: label, reference },
    ] };
  }
  const previewTrustedBankFact = payload => single('select money_import_preview_service($1,$2::jsonb) value', [owner, JSON.stringify(payload)]);
  await setRole('service_role');
  const secondBankFact = await previewTrustedBankFact(lateStatement('Separate bank posting', lateCases.unique.reference, -45000));
  assert.equal(secondBankFact.status, 'parsed');
  assert.equal(await kickHandoffs(), false, 'an uncommitted bank statement cannot invalidate a confirmed payment');
  await setRole('authenticated', owner);
  const bankReceipt = await applied(command('money_import_batches', 'commit', secondBankFact.id, secondBankFact.version));
  const bankEntryId = bankReceipt.changed.find(row => row.resource === 'money_entries').id;
  assert.equal((await single('select money_entry_read($1) value', [bankEntryId])).grade, 'confirmed');
  await setRole('service_role');
  assert.equal(await kickHandoffs(), true, 'a second confirmed bank candidate must wake reconciliation');
  assert.deepEqual(await single('select money_execution_reconcile_due(20) value'), { checked: 1, changed: 1 });
  assert.equal(await kickHandoffs(), false);
  await setRole('authenticated', owner);
  const contradictedUpi = (await single('select money_execution_history(50) value')).find(row => row.id === lateCases.unique.id);
  assert.equal(contradictedUpi.status, 'mismatch');
  assert.equal(contradictedUpi.mismatch.field, 'reference');
  assert.equal(contradictedUpi.reconciledAt, null);
  assert.equal(contradictedUpi.observations.filter(row => row.kind === 'payment' && row.grade === 'confirmed').length, 1,
    'ambiguous evidence preserves the previous match without claiming a second payment');

  // The current confirmed set can shrink or change when an earlier bank posting is reversed.
  const originalUpi = await readExecution(execution);
  const replacedUpi = await readExecution(lateCases.replacement.id);
  const reconfirmedHistory = async () => (await single('select money_execution_history(50) value')).find(row => row.id === lateCases.reconfirmed.id);
  const reconfirmedUpi = await reconfirmedHistory();
  assert.ok(originalUpi.reconciledAt);
  assert.ok(replacedUpi.reconciledAt);
  assert.ok(reconfirmedUpi.reconciledAt);
  for (const id of [confirmedEntry, replacedBankEntry, reconfirmedBankEntry]) {
    const previous = await single('select money_entry_read($1) value', [id]);
    await applied(command('money_entries', 'reverse', id, previous.version, { reason: 'Bank posting reversed' }));
  }
  await setRole('service_role');
  const replacementFact = await previewTrustedBankFact(lateStatement('Replacement bank posting', lateCases.replacement.reference, -46000));
  const reconfirmedFact = await previewTrustedBankFact(lateStatement('Reaffirming bank posting', lateCases.reconfirmed.reference, -45000));
  assert.equal(replacementFact.status, 'parsed');
  assert.equal(reconfirmedFact.status, 'parsed');
  await setRole('authenticated', owner);
  const wrongReplacementReceipt = await applied(command('money_import_batches', 'commit', replacementFact.id, replacementFact.version));
  await applied(command('money_import_batches', 'commit', reconfirmedFact.id, reconfirmedFact.version));
  await setRole('service_role');
  assert.equal(await kickHandoffs(), true, 'a removed or replaced confirmation must wake reconciliation');
  assert.deepEqual(await single('select money_execution_reconcile_due(20) value'), { checked: 3, changed: 2 });
  assert.equal(await kickHandoffs(), false);
  assert.deepEqual(await single('select money_execution_reconcile_due(20) value'), { checked: 0, changed: 0 });
  await setRole('authenticated', owner);
  const removedConfirmation = await readExecution(execution);
  assert.equal(removedConfirmation.status, 'mismatch', 'a bank alert or owner report cannot replace the reversed bank confirmation');
  assert.equal(removedConfirmation.mismatch.field, 'bankEvidence');
  assert.equal(removedConfirmation.reconciledAt, null);
  assert.equal(removedConfirmation.reportedOutcome, 'provider_did_not_complete');
  const changedConfirmation = await readExecution(lateCases.replacement.id);
  assert.equal(changedConfirmation.status, 'mismatch');
  assert.equal(changedConfirmation.reconciledAt, null);
  assert.deepEqual(changedConfirmation.mismatch, { field: 'amountMinor', expected: 45000, observed: 46000 });
  const renewedConfirmation = await reconfirmedHistory();
  assert.equal(renewedConfirmation.status, 'reconciled');
  assert.ok(Date.parse(renewedConfirmation.reconciledAt) > Date.parse(reconfirmedUpi.reconciledAt));
  assert.equal(renewedConfirmation.version, reconfirmedUpi.version + 1);
  assert.ok(Date.parse(renewedConfirmation.asOf) > Date.parse(reconfirmedUpi.asOf));
  assert.equal(renewedConfirmation.observations.filter(row => row.kind === 'payment' && row.grade === 'confirmed').length, 2);

  // Recovery must also work when the correction arrives after the worker has persisted a mismatch.
  const reverseBankEntry = async id => {
    const previous = await single('select money_entry_read($1) value', [id]);
    await applied(command('money_entries', 'reverse', id, previous.version, { reason: 'Corrected bank evidence' }));
  };
  const checkUpiCorrection = async (message, changed = 1) => {
    await setRole('service_role');
    assert.equal(await kickHandoffs(), true, message);
    assert.deepEqual(await single('select money_execution_reconcile_due(20) value'), { checked: 1, changed });
    assert.equal(await kickHandoffs(), false, 'an unchanged evidence set stays idle');
    assert.deepEqual(await single('select money_execution_reconcile_due(20) value'), { checked: 0, changed: 0 });
    await setRole('authenticated', owner);
  };
  await reverseBankEntry(bankEntryId);
  await checkUpiCorrection('reversing the extra bank record must reconsider the original exact confirmation');
  const uniqueAgain = (await single('select money_execution_history(50) value')).find(row => row.id === lateCases.unique.id);
  assert.equal(uniqueAgain.status, 'reconciled');
  assert.equal(uniqueAgain.mismatch, null);
  assert.ok(uniqueAgain.reconciledAt);
  assert.equal(uniqueAgain.version, contradictedUpi.version + 1);
  assert.equal(uniqueAgain.observations.filter(row => row.kind === 'payment' && row.grade === 'confirmed').length, 1);

  const postSeparateCycleBankFact = async (label, amountMinor) => {
    await setRole('service_role');
    const preview = await previewTrustedBankFact(lateStatement(label, paymentReference, amountMinor, day));
    assert.equal(preview.status, 'parsed');
    assert.equal(await kickHandoffs(), false, 'pending statements do not count as current confirmation');
    await setRole('authenticated', owner);
    const receipt = await applied(command('money_import_batches', 'commit', preview.id, preview.version));
    return receipt.changed.find(row => row.resource === 'money_entries').id;
  };
  const wrongRecoveryEntry = await postSeparateCycleBankFact('Wrong amount after reversal was inspected', -46000);
  await checkUpiCorrection('a new candidate must still pass the approved amount check', 0);
  const wrongRecovery = await readExecution(execution);
  assert.equal(wrongRecovery.status, 'mismatch');
  assert.equal(wrongRecovery.reconciledAt, null);
  assert.deepEqual(wrongRecovery.mismatch, { field: 'amountMinor', expected: 45000, observed: 46000 });
  assert.equal(wrongRecovery.version, removedConfirmation.version + 1, 'a changed mismatch reason advances the public version');
  await reverseBankEntry(wrongRecoveryEntry);
  await checkUpiCorrection('removing the wrong candidate updates the mismatch reason once', 0);
  const waitingRecovery = await readExecution(execution);
  assert.equal(waitingRecovery.status, 'mismatch');
  assert.equal(waitingRecovery.mismatch.field, 'bankEvidence');
  assert.equal(waitingRecovery.version, wrongRecovery.version + 1);

  await postSeparateCycleBankFact('Exact amount after reversal was inspected', -45000);
  await checkUpiCorrection('a later unique exact confirmed replacement must restore reconciliation');
  const restoredPayment = (await single('select money_execution_history(50) value')).find(row => row.id === execution);
  assert.equal(restoredPayment.status, 'reconciled');
  assert.equal(restoredPayment.mismatch, null);
  assert.ok(Date.parse(restoredPayment.reconciledAt) > Date.parse(originalUpi.reconciledAt));
  assert.equal(restoredPayment.version, waitingRecovery.version + 1);
  assert.equal(restoredPayment.expiresAt, originalUpi.expiresAt);
  assert.equal(restoredPayment.reportedOutcome, 'provider_did_not_complete');
  assert.equal(restoredPayment.observations.filter(row => row.kind === 'payment' && row.grade === 'confirmed').length, 3,
    'recovery keeps the historical evidence and links the new confirmation once');
  const prepareAfterRecovery = await run(command('money_executions', 'prepare', randomUUID(), 0, {
    decisionId: safeDecision.id, channel: 'upi_intent', payeeId: payee, noteText: 'Book',
  }));
  assert.equal(prepareAfterRecovery.status, 'rejected');
  assert.match(prepareAfterRecovery.message, /already has a handoff/);
  assert.equal((await applied(handoff)).result.vpa, undefined);
  assert.equal((await run(command('money_executions', 'handoff', execution, restoredPayment.version))).status, 'rejected');

  const wrongReplacementId = wrongReplacementReceipt.changed.find(row => row.resource === 'money_entries').id;
  await reverseBankEntry(wrongReplacementId);
  await checkUpiCorrection('the worker inspects the reversal before explicit reconciliation', 0);
  const waitingExplicit = await readExecution(lateCases.replacement.id);
  await setRole('service_role');
  const explicitFact = await previewTrustedBankFact(lateStatement('Exact statement for explicit reconciliation', lateCases.replacement.reference, -45000));
  await setRole('authenticated', owner);
  const explicitReceipt = await applied(command('money_import_batches', 'commit', explicitFact.id, explicitFact.version));
  const explicitEntryId = explicitReceipt.changed.find(row => row.resource === 'money_entries').id;
  const evidenceLinkId = await single("select id value from money_links where user_id=$1 and entry_id=$2 and role='primary'",
    [owner, explicitEntryId]);
  await applied(command('money_executions', 'reconcile', lateCases.replacement.id, waitingExplicit.version, { evidenceLinkId }));
  const explicitConfirmation = await readExecution(lateCases.replacement.id);
  assert.equal(explicitConfirmation.status, 'reconciled');
  assert.equal(explicitConfirmation.version, waitingExplicit.version + 1);
  await setRole('service_role');
  assert.equal(await kickHandoffs(), false, 'explicit reconciliation already inspected the unique candidate');
  assert.deepEqual(await single('select money_execution_reconcile_due(20) value'), { checked: 0, changed: 0 });
  await setRole('authenticated', owner);
  assert.deepEqual(await readExecution(lateCases.replacement.id), explicitConfirmation);
  await reverseBankEntry(explicitEntryId);
  await checkUpiCorrection('removing an explicitly confirmed candidate must still wake the worker');
  const reversedExplicit = await readExecution(lateCases.replacement.id);
  assert.equal(reversedExplicit.status, 'mismatch');
  assert.equal(reversedExplicit.mismatch.field, 'bankEvidence');
  assert.equal(reversedExplicit.reconciledAt, null);
  assert.equal(reversedExplicit.version, explicitConfirmation.version + 1);

  // Equal CAS transactions in different folios are distinct, but overlap within each folio deduplicates.
  const casByFolio = randomUUID();
  await applied(command('money_accounts','create',casByFolio,0,{ label:'Fund account',kind:'investment',openingOn:'2000-01-01',balanceMinor:0 }));
  const casNextOn = await single('select ($1::date+1)::text value',[lateOn]);
  const identicalBuy = { on:lateOn,kind:'buy',amountMinor:30000,units:3,navMinor:10000,balanceUnits:3 };
  const folio = name => ({ isin:'INF000000002',label:'Fund with multiple folios',folioKey:hash(name),openingUnits:0,
    closingUnits:3,navMinor:10000,valuationMinor:30000,transactions:[identicalBuy] });
  const folios = [folio('first folio'),folio('second folio')];
  const commitCas = async (name, asOfOn, rows) => {
    const preview = await investedImports({ ...casDocument,accountId:casByFolio,fileHash:hash(name),asOfOn,payload:{folios:rows} });
    assert.equal(preview.status,'parsed');
    return applied(command('invest_import_batches','commit',preview.id,1));
  };
  await commitCas('two private folios',lateOn,folios);
  const identifiedHolding = (await single('select money_snapshot() value')).holdings.find(item=>item.isin==='INF000000002');
  const readCas = () => single('select money_invest_analytics($1) value',[identifiedHolding.id]);
  assert.equal((await readCas()).cashFlows.length,2);
  const incompleteBuy = { ...identicalBuy };
  delete incompleteBuy.balanceUnits;
  await assert.rejects(investedImports({ ...casDocument,accountId:casByFolio,fileHash:hash('incomplete identified transaction'),
    asOfOn:lateOn,payload:{folios:[{ ...folios[0],transactions:[incompleteBuy] }]} }), /reported running unit balance/);
  const updated = { ...folios[0],closingUnits:4,valuationMinor:40000,transactions:[identicalBuy,
    { ...identicalBuy,on:casNextOn,amountMinor:10000,units:1,balanceUnits:4 }] };
  await commitCas('subset of already known folios',casNextOn,[updated]);
  let folioReport = await readCas();
  assert.equal(folioReport.cashFlows.length,3);
  assert.equal(Number(folioReport.holdings[0].units),7);
  assert.equal(folioReport.holdings[0].grade,'stale');
  assert.equal(folioReport.complete,false);
  await commitCas('both folios refreshed',casNextOn,[updated,folios[1]]);
  folioReport = await readCas();
  assert.equal(folioReport.cashFlows.length,3);
  assert.equal(folioReport.holdings[0].grade,'reported');
  assert.equal(folioReport.complete,true);

  // Control vectors require recorded baseline weeks and exclude the target and co-treated categories.
  const experiment = randomUUID(), targetRule = randomUUID(), overlappingRule = randomUUID();
  const experimentCategories = Object.fromEntries((await query("select id,key from money_categories where key in ('food.groceries','study.books','transport.rail','food.delivery')")).map(row=>[row.key,row.id]));
  const eligibleControl = experimentCategories['transport.rail'];
  await db.exec('reset role');
  await query(`insert into money_policies(id,user_id,label,kind,effect,category_id,created_at)
    values($1,$2,'Target rule','category_cap','warn',$3,$4::date-28),
      ($5,$2,'Overlapping advice','category_cap','warn',$6,$4::date-14)`,
  [targetRule,owner,experimentCategories['food.groceries'],day,overlappingRule,experimentCategories['study.books']]);
  await query(`insert into money_experiments(id,user_id,policy_id,design,metric,started_on,stopped_on,status)
    values($1,$2,$3,'before_after','category_spend',$4::date-28,$4::date,'stopped')`, [experiment,owner,targetRule,day]);
  for (const categoryId of Object.values(experimentCategories)) {
    await query(`select lemma_money.create_entry($1,gen_random_uuid(),jsonb_build_object('accountId',$2::uuid,
      'valueOn',$3::date-84+7*weeks.n,'amountMinor',-700,'categoryId',$4::uuid),'app',null)
      from generate_series(0,11) weeks(n)`, [owner,main,day,categoryId]);
  }
  await query("select lemma_money.create_entry($1,$2,$3::jsonb,'app',null)",[owner,randomUUID(),JSON.stringify({
    accountId:main,valueOn:lateOn,amountMinor:-800,splits:[
      {categoryId:experimentCategories['food.groceries'],amountBaseMinor:400},
      {categoryId:experimentCategories['food.delivery'],amountBaseMinor:400},
    ],
  })]);
  await setRole('authenticated',owner);
  await assert.rejects(single('select money_experiment_inputs_service($1,$2) value',[owner,experiment]), /permission denied/);
  await setRole('service_role');
  const readExperiment = () => single('select money_experiment_inputs_service($1,$2) value',[owner,experiment]);
  const controlled = await readExperiment();
  assert.deepEqual(controlled.controlIds,[eligibleControl]);
  assert.deepEqual(controlled.days.slice(0,2).map(item=>item.controls),[[700],[0]]);
  assert.equal(await single('select money_experiment_inputs_service($1,$2) value',[other,experiment]),null);
  await db.exec('reset role');
  await query(`insert into money_policies(user_id,label,kind,effect,created_at)
    values($1,'Global advisory','purchase_cap','warn',$2::date-14)`,[owner,day]);
  await setRole('service_role');
  assert.equal((await readExperiment()).controlIds,undefined);
  await setRole('authenticated',owner);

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
  assert.ok(context.facts.safeToSpend, 'basic context keeps the scoped allowance');
  assert.equal(context.facts.safeToSpend.cashBreakdown, undefined, 'only the owner app receives cash breakdown terms');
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
  // Use whichever side of the date line differs from Kolkata right now. Replaying the same
  // undated command after a time-zone change must return the first receipt and posting date.
  await setRole('authenticated', owner);
  const alternateZone = await single(`select name value from (values ('Pacific/Kiritimati'),('Pacific/Pago_Pago')) t(name)
    where (now() at time zone name)::date <> (now() at time zone 'Asia/Kolkata')::date limit 1`);
  const localDay = await single('select (now() at time zone $1)::date::text value', [alternateZone]);
  const beforeChatZone = (await single('select money_snapshot() value')).settings;
  const chatZone = await applied(command('money_settings', 'update', owner, beforeChatZone.version, { timeZone: alternateZone }));
  const omittedDate = command('money_entries', 'create_manual', randomUUID(), 0, { accountId: main, amountMinor: -100 });
  const record = () => mcp(grant.result.token, 'record', { purpose: 'review', command: omittedDate });
  await setRole('service_role');
  const originalRecord = await record();
  assert.equal(originalRecord.status, 'applied');
  await setRole('authenticated', owner);
  assert.equal(await single('select value_on::text value from money_entries where id=$1', [omittedDate.target.id]), localDay);
  await applied(command('money_settings', 'update', owner, chatZone.changed[0].version, { timeZone: beforeChatZone.timeZone }));
  await setRole('service_role');
  assert.deepEqual(await record(), originalRecord);
  const proposal = await mcp(grant.result.token, 'propose', { purpose: 'review', operationId: randomUUID(),
    kind: 'goal', payload: { label: 'Reserve', targetMinor: 70000, targetOn: day }, rationale: 'Suggested target' });
  assert.equal(proposal.status, 'pending');
  await setRole('authenticated', owner);
  assert.equal((await single('select money_snapshot() value')).goals.length, 0);
  const activity = await single('select money_grant_audit($1) value', [grantId]);
  assert.ok(activity.length >= 7);
  assert.ok(activity.some(row => row.tool === 'money_query' && row.summary === 'Queried posted entries'));
  assert.ok(activity.some(row => row.tool === 'money_record' && row.summary === 'Refused · Requested a Money change'));
  assert.ok(activity.some(row => row.tool === 'money_propose' && row.summary === 'Proposed an investment goal'));
  assert.ok(!JSON.stringify(activity).includes('Suggested target'));
  assert.ok(!JSON.stringify(activity).includes(grant.result.token));
  const readOnlyId = randomUUID();
  const readOnly = await applied(command('money_grants', 'create', readOnlyId, 0, {
    label: 'Read-only chat', days: 30, purposes: ['general'], scopes: ['money.context.basic', 'money.query.entries'],
  }));
  const readOnlyPublic = (await single('select money_snapshot() value')).connections.find(row => row.id === readOnlyId);
  assert.deepEqual(readOnlyPublic.scopes, ['money.context.basic', 'money.query.entries']);
  assert.deepEqual(readOnlyPublic.purposes, ['general']);
  await setRole('service_role');
  const readOnlyAttempt = await mcp(readOnly.result.token, 'record', { purpose: 'general', command: omittedDate });
  assert.equal(readOnlyAttempt.error.code, 'scope_denied');
  await setRole('authenticated', owner);
  assert.ok((await single('select money_snapshot() value')).connections.find(row => row.id === readOnlyId).lastUsedAt);
  await applied(command('money_grants', 'revoke', readOnlyId, 1));
  await applied(command('money_grants', 'revoke', grantId, 1));
  await setRole('service_role');
  assert.equal((await mcp(grant.result.token, 'status', {})).error.code, 'scope_denied');

  const bulkGrant = { label: 'Owner chat', days: 1, purposes: ['general'], scopes: ['money.context.basic'] };
  const originalGrantIds = [randomUUID(), randomUUID()];
  await setRole('authenticated', owner);
  const tokens = [];
  for (const id of originalGrantIds) {
    tokens.push((await applied(command('money_grants', 'create', id, 0, bulkGrant))).result.token);
  }
  const newerRevoked = [];
  for (let i = 0; i < 50; i++) {
    const id = randomUUID();
    await applied(command('money_grants', 'create', id, 0, bulkGrant));
    await applied(command('money_grants', 'revoke', id, 1));
    newerRevoked.push(id);
  }
  const listed = (await single('select money_snapshot() value')).connections;
  assert.deepEqual(listed.filter(row => !row.revokedAt).map(row => row.id).sort(), [...originalGrantIds].sort(),
    'Security lists older active Money grants even after 50 newer revocations');
  assert.deepEqual(listed.filter(row => row.revokedAt).map(row => row.id).sort(), newerRevoked.sort(),
    'the snapshot retains recent grant history');
  const otherGrantId = randomUUID();
  await setRole('authenticated', other);
  await applied(command('money_grants', 'create', otherGrantId, 0, bulkGrant));

  const revokeAll = command('money_grants', 'revoke_all', randomUUID(), 0);
  await setRole('authenticated', owner, 'external-client');
  await assert.rejects(run(revokeAll), /app session/);
  await setRole('authenticated', owner);
  const bulkReceipt = await applied(revokeAll);
  assert.deepEqual(bulkReceipt.changed.map(change => change.id).sort(), originalGrantIds.sort());
  assert.deepEqual(await run(revokeAll), bulkReceipt);
  await setRole('service_role');
  for (const token of tokens) assert.equal((await mcp(token, 'status', {})).error.code, 'scope_denied');
  await setRole('authenticated', other);
  assert.equal((await single('select money_snapshot() value')).connections.find(row => row.id === otherGrantId).revokedAt, null);

  // Saved options use the current owner's private data and only saved, reported input costs.
  await setRole('authenticated',owner);
  assert.equal((await single('select money_grant_audit($1) value', [readOnlyId]))[0].summary, 'Refused · Recorded spending');
  const supplyVersion = (await single('select money_snapshot() value')).supplies.find(item=>item.id===supply).version;
  await applied(command('supply_items','observe',supply,supplyVersion,{quantity:'3',kind:'count',observedOn:day}));
  const beforeOptionSave = (await single('select money_snapshot() value')).watermark;
  const nearby = randomUUID(), recipe = randomUUID(), route = randomUUID();
  await applied(command('money_decision_options','create',nearby,0,{kind:'nearby',label:'Stated local price',amountMinor:14000,minutes:15}));
  await applied(command('money_decision_options','create',recipe,0,{kind:'cook',label:'Stock-checked recipe',amountMinor:0,minutes:30,
    ingredients:[{itemId:supply,quantity:'2',replacementMinor:5000}]}));
  await applied(command('money_decision_options','create',route,0,{kind:'route',label:'Saved route',amountMinor:6000,minutes:34,
    legs:[{type:'walk',mean:10,sd:2},{type:'wait',headway:8,empirical:[4,8]},{type:'ride',mean:20,sd:4}]}));
  assert.notEqual((await single('select money_snapshot() value')).watermark,beforeOptionSave);
  const ownerMealOptions = await single("select money_decision_options_read('meal') value");
  assert.deepEqual(new Set(ownerMealOptions.map(option=>option.id)),new Set([nearby,recipe]));
  assert.equal((await single("select money_decision_options_read('transport') value"))[0].id,route);
  await setRole('authenticated',other);
  assert.deepEqual(await single("select money_decision_options_read('meal') value"),[]);
  assert.equal((await run(command('money_decision_options','archive',nearby,1))).status,'rejected');
  await setRole('authenticated',owner,'external-client');
  await assert.rejects(single('select money_decision_options_read() value'),/app session/);
  await setRole('service_role');
  const selectedMeal = JSON.stringify({kind:'meal',title:'Dinner',amountMinor:0,minutesAvailable:50,savedOptionIds:[recipe,nearby]});
  const meal = await single('select money_evaluation_context($1,$2::jsonb) value',[owner,selectedMeal]);
  assert.equal(meal.savedOptions[0].stockProbability,1);
  assert.equal(meal.savedOptions[0].costPerMealMinor,5000);
  assert.equal(meal.savedOptions[1].amountMinor,14000);
  await assert.rejects(single('select money_evaluation_context($1,$2::jsonb) value',[other,selectedMeal]),/saved options/);
  const travel = await single('select money_evaluation_context($1,$2::jsonb) value',[owner,JSON.stringify({
    kind:'transport',title:'Travel',amountMinor:0,departureMinute:530,deadlineMinute:600,deadlineKind:'hard',savedOptionIds:[route],
  })]);
  assert.equal(travel.savedOptions[0].departureMinute,530);
  assert.equal(travel.savedOptions[0].legs[1].headway,8);
  assert.deepEqual(travel.savedOptions[0].legs[1].empirical,[4,8]);
  const travelDraft = { kind:'transport',title:'Recorded trip',amountMinor:0,departureMinute:530,deadlineMinute:600,deadlineKind:'hard',savedOptionIds:[route] };
  const tripProof = { kind:'transport',watermark:travel.watermark,expiresAt:travel.expiresAt,verdict:'buy',rules:[],
    options:[{key:`saved-${route}`,feasible:true,travel:{departureMinute:530,deadlineMinute:600.5,probabilityLate:.04,basis:'modelled'}}] };
  const travelDecision = await single('select money_evaluation_save($1,$2::jsonb,$3::jsonb,$4::jsonb) value',
    [owner,JSON.stringify(travelDraft),JSON.stringify(travel),JSON.stringify(tripProof)]);
  await setRole('authenticated',owner);
  await applied(command('money_decisions','choose',travelDecision.id,1,{chosenKey:`saved-${route}`}));
  const originalTravel = await single('select money_travel_outcome_read($1) value',[travelDecision.id]);
  assert.equal(originalTravel.routeVersion,1);
  assert.equal(originalTravel.timeZone,'Asia/Kolkata');
  assert.deepEqual(originalTravel.legTypes,['walk','wait','ride']);
  await db.exec('reset role');
  await query("update money_decisions set created_at=now()-interval '2 hours' where id=$1",[travelDecision.id]);
  const actual = { departedAt:new Date(Date.now()-3600000).toISOString(),arrivedAt:new Date(Date.now()-1800000).toISOString(),
    legs:[{index:1,minutes:7},{index:2,minutes:15,delayed:false,delayMinutes:0}] };
  await setRole('authenticated',other);
  assert.equal(await single('select money_travel_outcome_read($1) value',[travelDecision.id]),null);
  assert.equal((await run(command('money_travel_outcomes','record',travelDecision.id,0,actual))).status,'rejected');
  await setRole('authenticated',owner);
  assert.equal((await run(command('money_travel_outcomes','correct',travelDecision.id,0,actual))).status,'rejected');
  assert.equal((await applied(command('money_travel_outcomes','record',travelDecision.id,0,actual))).result.grade,'reported');
  assert.equal((await applied(command('money_travel_outcomes','correct',travelDecision.id,1,{ ...actual,legs:[] }))).result.version,2);
  assert.deepEqual((await single('select money_travel_outcome_read($1) value',[travelDecision.id])).outcome.legs,[]);
  await applied(command('money_decision_options','update',route,1,{kind:'route',label:'Revised route',amountMinor:6500,minutes:33}));
  await setRole('service_role');
  const changedRoute = await single('select money_evaluation_context($1,$2::jsonb) value',[owner,JSON.stringify(travelDraft)]);
  assert.equal(changedRoute.savedOptions[0].presetVersion,2);
  assert.deepEqual(changedRoute.savedOptions[0].routeSamples,[]);
  await setRole('authenticated',owner);
  assert.equal((await single('select money_travel_outcome_read($1) value',[travelDecision.id])).routeVersion,1);

  await assert.rejects(single("select money_set_preference_order('meal','[0,0,2,3]'::jsonb) value"),/four factors/);
  const stated = await single("select money_set_preference_order('meal','[1,3,0,2]'::jsonb) value");
  assert.deepEqual(stated.statedOrder,{meal:[1,3,0,2],transport:[]});
  assert.equal(stated.enabled,false);
  assert.deepEqual((await single('select money_preferences_settings(true) value')).statedOrder,stated.statedOrder);
  assert.deepEqual((await single('select money_preferences_settings(false) value')).statedOrder,stated.statedOrder);
  await setRole('service_role');
  const withPrior = await single('select money_evaluation_context($1,$2::jsonb) value',[owner,selectedMeal]);
  assert.deepEqual(withPrior.preference.weights,[.4,.8,.2,.6]);
  assert.equal(withPrior.preference.observations,0);
  await setRole('authenticated',owner);
  await applied(command('money_decision_options','archive',nearby,1));
  assert.equal((await single("select money_decision_options_read('meal') value")).length,1);
  assert.notEqual((await single('select money_snapshot() value')).watermark,meal.watermark);

  // Approving the series must populate, invalidate and queue the normal owner forecast.
  const beforeSeries = await single('select money_snapshot() value');
  await db.exec('reset role');
  const seriesOn = await single('select lemma_money.owner_day($1)::text value', [owner]);
  const seriesReview = randomUUID();
  const posterior = { mean: Math.log(20000), weight: 6, shape: 5, scale: .31 };
  const timingOffsets = [{ value: 1, weight: 1 }];
  const seriesMetadata = {
    series: { label: 'Learned electricity', kind: 'expense', cadence: 'monthly', nextOn: seriesOn, amountMinor: 20000, accountId: main },
    period: 'monthly', timing: timingOffsets, skipProbability: .125,
    amount: { kind: 'variable', centerMinor: 20000, p90Minor: 40000, model: posterior },
  };
  await query(`insert into money_review_items(id,user_id,kind,ref_id,label,detail,metadata,source_watermark)
    values($1,$2,'series_confirm',$3,'Review recurring bill','Fixture',$4::jsonb,$5)`,
  [seriesReview, owner, purchaseForReceipt, JSON.stringify(seriesMetadata), beforeSeries.watermark]);
  await setRole('authenticated', owner);
  const acceptedSeries = await applied(command('money_review_items', 'accept', seriesReview, 1, { cadence: 'monthly' }));
  const seriesId = acceptedSeries.changed.find(row => row.resource === 'money_series').id;
  const afterSeries = await single('select money_snapshot() value');
  assert.notEqual(afterSeries.watermark, beforeSeries.watermark);
  assert.equal(afterSeries.safeToSpend.value, Math.max(0, beforeSeries.safeToSpend.value - 40000));

  await db.exec('reset role');
  const forecastJob = await single("select id value from money_jobs where user_id=$1 and kind='forecast' and payload->>'watermark'=$2",
    [owner, afterSeries.watermark]);
  await setRole('service_role');
  const claimed = await single('select money_engine_claim($1,$2) value', [forecastJob, randomUUID()]);
  assert.equal(claimed.id, forecastJob);
  const seriesEventId = `series:${seriesId}:${seriesOn}`;
  assert.deepEqual(claimed.payload.events.find(row => row.id === seriesEventId), {
    id: seriesEventId, on: seriesOn, kind: 'bill', amountMinor: 20000, confirmed: false, horizonAnchor: false,
    upperAmountMinor: 40000,
    offsets: timingOffsets, offsetUnit: 'business_days', skipProbability: .125, amountModel: posterior,
  });

  await setRole('authenticated', owner);
  const explicitBill = randomUUID();
  await applied(command('money_obligations', 'create', explicitBill, 0,
    { label: 'Known electricity amount', kind: 'bill', dueOn: seriesOn, amountMinor: 21000, accountId: main, seriesId }));
  await db.exec('reset role');
  const explicit = await single('select lemma_money.engine_input($1,lemma_money.watermark($1)) value', [owner]);
  assert.equal(explicit.events.some(row => row.id === seriesEventId), false);
  assert.equal(explicit.events.find(row => row.id === explicitBill).amountMinor, 21000);
  assert.equal(explicit.events.find(row => row.id === explicitBill).amountModel, undefined);
  const separateOwner = await single('select lemma_money.engine_input($1,lemma_money.watermark($1)) value', [other]);
  assert.equal(separateOwner.events.some(row => row.id.includes(seriesId) || row.id === explicitBill), false);
  await setRole('authenticated', owner);
  await applied(command('money_obligations', 'skip', explicitBill, 1));
  await db.exec('reset role');
  const skipped = await single('select lemma_money.engine_input($1,lemma_money.watermark($1)) value', [owner]);
  assert.equal(skipped.events.some(row => row.id === seriesEventId || row.id === explicitBill), false);

  const statement = randomUUID();
  const payOn = await single('select ($1::date + 2)::text value', [seriesOn]);
  const statementDetails = { kind: 'card_due', label: 'Card statement payment', accountId: card, dueOn: payOn, amountMinor: 190000,
    statementOn: seriesOn, minimumDueMinor: 19000, unbilledMinor: 12000, unbilledOn: seriesOn };
  await setRole('authenticated', owner);
  const cashBeforeStatement = (await single('select money_available_now() value')).value;
  await applied(command('money_obligations', 'create', statement, 0, statementDetails));
  const withStatement = await single('select money_snapshot() value');
  const savedPayment = withStatement.obligations.find(row => row.id === statement);
  assert.equal(savedPayment.due_on, payOn);
  assert.equal(savedPayment.statement_on, seriesOn);
  assert.equal(Number(savedPayment.minimum_due_minor), 19000);
  assert.equal(Number(savedPayment.unbilled_minor), 12000);
  assert.equal(savedPayment.unbilled_on, seriesOn);
  assert.equal(withStatement.availableNow.value, cashBeforeStatement, 'recording a card due never charges the ledger twice');
  assert.equal((await run(command('money_obligations', 'create', randomUUID(), 0, statementDetails))).status, 'rejected');
  assert.equal((await run(command('money_obligations', 'update', statement, 1, { minimumDueMinor: 190001 }))).status, 'rejected');
  assert.equal((await run(command('money_obligations', 'update', statement, 1, { statementOn: payOn }))).status, 'rejected');
  await applied(command('money_obligations', 'mark_paid', statement, 1));
  assert.equal((await single('select money_snapshot() value')).obligations.find(row => row.id === statement).status, 'paid');
  await setRole('authenticated', other);
  assert.equal((await single('select money_snapshot() value')).obligations.some(row => row.id === statement), false);
  assert.notEqual((await run(command('money_obligations', 'update', statement, 2, { minimumDueMinor: 0 }))).status, 'applied');

  for (const role of ['anon', 'authenticated', 'service_role']) {
    await setRole(role, owner);
    await assert.rejects(query('select candidate_ids from money_upi_reconciliation_checks'), /permission denied/);
    await assert.rejects(query("update money_upi_reconciliation_checks set candidate_ids='{}'"), /permission denied/);
  }
  await db.exec('reset role');
  const checkedCandidates = () => single(`select cardinality(candidate_ids) value from money_upi_reconciliation_checks
    where user_id=$1 and execution_id=$2`, [owner, lateCases.duplicate.id]);
  assert.equal(await checkedCandidates(), 2);
  await query('delete from money_executions where user_id=$1 and id=$2', [owner, lateCases.duplicate.id]);
  assert.equal(await checkedCandidates(), undefined, 'deleting the execution also deletes the checkpoint');

  // A marked owner may have queued work while permanent deletion waits for Storage cleanup.
  const queueWorkerFixture = async actor => {
    await setRole('authenticated', actor);
    await single('select money_preferences_settings(true) value');
    const draft = JSON.stringify({ kind: 'meal', title: 'Worker fixture meal', amountMinor: 0, minutesAvailable: 45 });
    await setRole('service_role');
    const context = await single('select money_evaluation_context($1,$2::jsonb) value', [actor, draft]);
    const proof = { kind: 'meal', watermark: context.watermark, expiresAt: context.expiresAt, verdict: 'buy', rules: [],
      options: [{ key: 'first', feasible: true, learningVector: [1, 0, 0, 0] },
        { key: 'second', feasible: true, learningVector: [0, 1, 0, 0] }] };
    const decision = await single('select money_evaluation_save($1,$2::jsonb,$3::jsonb,$4::jsonb) value',
      [actor, draft, JSON.stringify(context), JSON.stringify(proof)]);
    await setRole('authenticated', actor);
    await applied(command('money_decisions', 'choose', decision.id, 1, { chosenKey: 'first' }));
    const preparedId = randomUUID();
    await applied(command('money_executions', 'prepare', preparedId, 0, { decisionId: decision.id, channel: 'manual' }));
    const forecastId = await single('select money_engine_enqueue() value');
    await db.exec('reset role');
    await query(`update money_mandates set valid_until=now()-interval '1 minute'
      where id=(select mandate_id from money_executions where user_id=$1 and id=$2)`, [actor, preparedId]);
    await query('select lemma_money.enqueue_insights($1)', [actor]);
    const insightId = await single(`select id value from money_jobs where user_id=$1
      and idempotency_key='insights:'||lemma_money.watermark($1)`, [actor]);
    return { preparedId, forecastId, insightId };
  };
  const makeJobsDue = async (actor, fixture, forecastDelay, insightDelay) => {
    await query(`update money_jobs set not_before=now()+interval '1 day'
      where user_id=$1 and kind in ('forecast','insights')`, [actor]);
    await query(`update money_jobs set not_before=now()-make_interval(secs=>case id when $1 then $3::int else $4::int end),
      status='queued',lease_id=null,lease_until=null,attempts=0 where user_id=$5 and id in ($1,$2)`,
    [fixture.forecastId, fixture.insightId, forecastDelay, insightDelay, actor]);
  };
  const deletingWork = await queueWorkerFixture(owner);
  await query(`update money_jobs set not_before=now()+interval '1 day'
    where user_id=$1 and kind in ('forecast','insights')`, [other]);
  await makeJobsDue(owner, deletingWork, 120, 60);
  const exhaustedJob = await single(`insert into money_jobs(user_id,kind,idempotency_key,not_before,attempts,max_attempts)
    values($1,'forecast','exhausted-delete-fixture',now()-interval '3 minutes',3,3) returning id value`, [owner]);
  await query("update money_jobs set created_at=now()-interval '2 days' where kind='forecast'");
  await setRole('service_role');
  assert.equal((await single('select money_preferences_claim() value')).owner, owner, 'the marked-owner learner is otherwise eligible');
  await query('select lemma_begin_account_delete($1)', [owner]);
  for (const action of ['forecast', 'insights', 'handoffs']) {
    assert.equal(await single('select money_worker_kick($1) value', [action]), false, `only marked ${action} work stays idle`);
  }
  for (const jobId of [deletingWork.forecastId, exhaustedJob]) {
    assert.equal(await single('select money_engine_claim($1,$2) value', [jobId, randomUUID()]), null);
  }
  assert.equal(await single('select money_preferences_claim() value'), null);
  assert.deepEqual(await single('select money_execution_reconcile_due(20) value'), { checked: 0, changed: 0 });
  assert.equal(await single('select money_engine_enqueue_due(25) value'), 1, 'daily enqueue still admits the other owner');
  assert.equal(await single("select money_worker_kick('forecast') value"), true);

  const remainingWork = await queueWorkerFixture(other);
  await makeJobsDue(other, remainingWork, 60, 120);
  await setRole('service_role');
  for (const action of ['forecast', 'insights', 'handoffs']) {
    assert.equal(await single('select money_worker_kick($1) value', [action]), true, `another owner can wake ${action}`);
  }
  assert.equal((await single('select money_engine_claim(null,$1) value', [randomUUID()])).id, remainingWork.forecastId);
  assert.equal((await single('select money_insights_claim($1) value', [randomUUID()])).owner, other);
  assert.equal((await single('select money_preferences_claim() value')).owner, other);
  assert.deepEqual(await single('select money_execution_reconcile_due(20) value'), { checked: 1, changed: 1 });
  assert.equal(await kickHandoffs(), false);
  await db.exec('reset role');
  assert.equal(await single('select status value from money_executions where id=$1', [deletingWork.preparedId]), 'prepared');
  assert.equal(await single('select status value from money_executions where id=$1', [remainingWork.preparedId]), 'expired');
  assert.equal(await single('select status value from money_jobs where id=$1', [exhaustedJob]), 'queued');
  assert.equal(await single('select exists(select 1 from account_deletion_requests where user_id=$1) value', [owner]), true);

  // OS-F6: editing must win the original's version guard before creating an
  // effect; replacement approval remains the server's atomic proposal path.
  await setRole('authenticated', other);
  const editOriginal = randomUUID();
  const editPayload = {label: 'OS-F6 concurrent budget', period: 'month', budgetMinor: 10000};
  await applied(command('money_proposals', 'create', editOriginal, 0, {kind: 'envelope', payload: editPayload}));
  await applied(command('money_proposals', 'approve', editOriginal, 1));
  const raceGuard = await run(command('money_proposals', 'reject', editOriginal, 1));
  assert.equal(raceGuard.status, 'conflict');
  assert.equal(await single('select count(*)::int value from money_envelopes where user_id=$1 and label=$2', [other, editPayload.label]), 1);

  const editable = randomUUID(), replacementProposal = randomUUID();
  await applied(command('money_proposals', 'create', editable, 0, {kind: 'envelope', payload: {...editPayload, label: 'OS-F6 edited budget'}}));
  const resolveOriginal = command('money_proposals', 'reject', editable, 1);
  const createEdited = command('money_proposals', 'create', replacementProposal, 0,
    {kind: 'envelope', payload: {...editPayload, label: 'OS-F6 edited budget', budgetMinor: 27500}});
  const approveEdited = command('money_proposals', 'approve', replacementProposal, 1);
  const editedReceipts = [];
  for (const value of [resolveOriginal, createEdited, approveEdited]) editedReceipts.push(await applied(value));
  assert.equal(await single('select budget_minor::int value from money_envelopes where user_id=$1 and label=$2', [other, 'OS-F6 edited budget']), 27500);
  for (const [index, value] of [resolveOriginal, createEdited, approveEdited].entries()) assert.deepEqual(await run(value), editedReceipts[index]);
  assert.equal(await single('select count(*)::int value from money_envelopes where user_id=$1 and label=$2', [other, 'OS-F6 edited budget']), 1);

  const failedOriginal = randomUUID(), failedReplacement = randomUUID();
  await applied(command('money_proposals', 'create', failedOriginal, 0, {kind: 'envelope', payload: {...editPayload, label: 'OS-F6 invalid edit'}}));
  await applied(command('money_proposals', 'reject', failedOriginal, 1));
  await applied(command('money_proposals', 'create', failedReplacement, 0,
    {kind: 'envelope', payload: {...editPayload, label: 'OS-F6 invalid edit', budgetMinor: -100}}));
  assert.equal((await run(command('money_proposals', 'approve', failedReplacement, 1))).status, 'rejected');
  assert.equal(await single('select status value from money_proposals where id=$1', [failedReplacement]), 'pending');
  assert.equal(await single('select count(*)::int value from money_envelopes where user_id=$1 and label=$2', [other, 'OS-F6 invalid edit']), 0);

  const searchAccount = randomUUID(), deposit = randomUUID();
  await applied(command('money_accounts', 'create', searchAccount, 0, {label: 'Rent cash', kind: 'cash', openingOn: day}));
  const rent = await single("select id value from money_categories where key='home.rent'");
  await applied(command('money_entries', 'create_manual', deposit, 0, {
    accountId: searchAccount, valueOn: day, amountMinor: -15000, merchantText: 'Rent transfer', noteText: 'January deposit',
    splits: [{categoryId: rent, amountBaseMinor: 15000, noteText: 'Apartment'}],
  }));
  const legacySearch = await single('select money_entries_page($1::jsonb) value', [{fromOn: day, toOn: day, text: 'deposit'}]);
  assert.equal(legacySearch.items.find(row => row.id === deposit).noteText, 'Apartment');
  assert.equal(await single('select description_text value from money_entries where user_id=$1 and id=$2', [other, deposit]), 'January deposit');
  const correctedDeposit = await applied(command('money_entries', 'replace', deposit, 1, {
    accountId: searchAccount, valueOn: day, amountMinor: -15000, merchantText: 'Rent payment', reasonText: 'Correct merchant',
    noteText: 'January deposit', splits: [{categoryId: rent, amountBaseMinor: 15000, noteText: 'Apartment'}],
  }));
  const replacement = correctedDeposit.changed.at(-1).id;
  assert.equal(await single('select description_text value from money_entries where user_id=$1 and id=$2', [other, replacement]), 'January deposit');
  const replacementRead = await single('select money_entry_read($1) value', [replacement]);
  assert.equal((replacementRead.entry ?? replacementRead).noteText, 'Apartment');

  const dueBill = randomUUID(), otherBill = randomUUID(), billOwner = randomUUID();
  await db.exec('reset role');
  await query('insert into auth.users values($1)', [billOwner]);
  await query(`insert into money_obligations(user_id,label,kind,amount_minor,due_on,status)
    select $1,'Paid history','bill',10000,$2::date-30-offset_day,'paid' from generate_series(1,50) offset_day`, [other, day]);
  await query(`insert into money_obligations(id,user_id,label,kind,amount_minor,due_on)
    values($1,$2,'Water bill','bill',15000,$5::date+2),($3,$4,'Other owner bill','bill',90000,$5::date+2)`,
  [dueBill, other, otherBill, billOwner, day]);
  await setRole('authenticated', other);
  const oldBillSnapshot = (await single('select money_snapshot() value')).obligations;
  assert.equal(oldBillSnapshot.length, 50);
  assert.equal(oldBillSnapshot.some(row => row.id === dueBill), false);
  const currentBills = await query(`select id,amount_minor::int from money_obligations where user_id=$1
    and (status='scheduled' or due_on between $2::date and $2::date+7) order by id`, [other, day]);
  assert.deepEqual(currentBills.find(row => row.id === dueBill), {id: dueBill, amount_minor: 15000});
  assert.equal(await single('select id value from money_obligations where user_id=$1 and id=$2', [billOwner, otherBill]), undefined);
  await setRole('authenticated', billOwner);
  assert.equal(await single('select description_text value from money_entries where user_id=$1 and id=$2', [other, deposit]), undefined);

  console.log('Money imports, bank alerts, recurring forecasts, FIFO trades, decisions, one-time handoff, scoped MCP and OS-F6 proposal edit races and owner-scoped reads passed');
} catch (error) {
  console.error(error.stack ?? error.message, error.code ?? '', error.where ?? '');
  process.exitCode = 1;
} finally {
  await db.close();
}
