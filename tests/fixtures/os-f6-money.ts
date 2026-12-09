import {buildMoneyPersona, MONEY_PERSONA_AS_OF, moneyId} from '../../src/data/money/persona';
import type {MoneySnapshot} from '../../src/data/money/contract';

export const reviewPath = '/money/to-review';
export const entryPath = `/money/spend/e/${moneyId(24)}`;
export const proposalId = moneyId(911);
export const statementId = moneyId(913);
export const decisionId = moneyId(914);
export const planId = moneyId(917);
export const demoMoneyStorage = 'lemma.money-demo.v1:default';
export const scaffolding = /\b(?:samples?|previews?|examples?|fixtures?)\b/i;

export function moneyScreenFixture(): MoneySnapshot {
  const snapshot = buildMoneyPersona();
  const entry = snapshot.entries.find(row => row.id === moneyId(21))!;
  entry.merchantText = 'Metro fare';
  entry.categoryId = null;
  snapshot.proposals.push({
    id: proposalId, version: 1, title: 'Weekend reserve', kind: 'reserve', status: 'pending',
    reason: 'Keep some money for the weekend', createdAt: MONEY_PERSONA_AS_OF, expiresAt: '2026-12-04T12:25:00Z',
    snapshotHash: snapshot.watermark, effects: [], patch: {
      resource: 'money_reservations', operation: 'create', target: {id: moneyId(912)}, expectedVersion: 0,
      patch: {label: 'Weekend reserve', amountMinor: 20_000, dueOn: '2026-11-30'},
    },
  });
  snapshot.imports.push({
    id: statementId, version: 1, accountId: moneyId(1), fileName: 'November statement.csv', fileHash: 'a'.repeat(64),
    template: 'HDFC', status: 'committed', fromOn: '2026-11-01', toOn: '2026-11-27', openingMinor: 2_160_000,
    closingMinor: 2_148_000, createdAt: MONEY_PERSONA_AS_OF,
    proofs: ['Account', 'Period', 'Running balance', 'Closing balance'].map((label, index) => ({
      key: String(index + 1), label, passed: true, detail: 'Verified',
    })),
    rows: [{id: moneyId(918), valueOn: '2026-11-27', amountMinor: -12_000, balanceMinor: 2_148_000,
      narrationText: 'Weekly market', reference: null, disposition: 'link', linkedEntryId: moneyId(23)}],
  });
  snapshot.decisions.push({
    id: decisionId, version: 1, code: 'buy-desk-lamp', kind: 'purchase', title: 'Desk lamp', status: 'evaluated',
    verdict: 'buy', summary: 'Fits your allowance and leaves the protected reserve intact.', amountMinor: 42_500,
    currency: 'INR', asOf: MONEY_PERSONA_AS_OF, watermark: snapshot.watermark, expiresAt: '2026-12-04T12:25:00Z',
    grade: 'estimated', facts: [], rules: [], assumptions: [], questions: [], chosenKey: null, evidenceIds: [],
    options: [{key: 'buy', label: 'Buy', amountMinor: 42_500, feasible: true, reasons: ['Fits your allowance.'], utility: null}],
  });
  snapshot.wishlist.push({id: moneyId(915), version: 1, title: 'Desk lamp', amountMinor: 42_500,
    status: 'waiting', addedOn: '2026-11-28', checkOn: '2026-12-01'});
  snapshot.shoppingList = [{id: moneyId(916), version: 1, supplyId: moneyId(402), title: 'Milk',
    status: 'needed', quantity: '1', neededOn: '2026-11-30'}];
  snapshot.investTargets = {id: moneyId(919), version: 1, includeLocked: true, targets: {equity: 0.65, debt: 0.3, gold: 0.05}};
  snapshot.investPlans = [{id: planId, version: 1, watermark: snapshot.watermark, kind: 'rebalance', status: 'accepted',
    createdAt: MONEY_PERSONA_AS_OF, legs: [{symbol: 'DEMO-EQ', exchange: 'NSE', side: 'BUY', quantity: 2, priceMinor: 12_500}]}];
  snapshot.accounts.push({...snapshot.accounts[0], id: moneyId(500), label: 'Investments', kind: 'investment',
    balanceMinor: 0, availableMinor: null, mask: null, includeInAvailable: false});
  return snapshot;
}

export const moneyScreenGroups = {
  spend: [
    ['money-spend', '/money/spend', 'spend'],
    ['money-entry', entryPath, 'entry'],
    ['money-entry-replace', `${entryPath}/replace`, 'entry'],
    ['money-budgets', '/money/budgets', 'budgets'],
    ['money-bills', '/money/bills', 'bills'],
    ['money-rules', '/money/rules', 'rules'],
  ],
  accounts: [
    ['money-accounts', '/money/accounts', 'accounts'],
    ['money-account-new', '/money/accounts/new', 'accounts'],
    ['money-account', `/money/accounts/${moneyId(1)}`, 'account'],
    ['money-settings', '/money/settings', 'settings'],
    ['money-connections', '/money/connections', 'connections'],
    ['money-import', '/money/import', 'import'],
    ['money-statement', `/money/import/${statementId}`, 'import'],
    ['money-receipt', '/money/receipt', 'receipt'],
    ['money-share', '/money/share', 'share'],
  ],
  decisions: [
    ['money-ask', '/money/ask', 'ask'],
    ['money-decisions', '/money/decisions', 'decisions'],
    ['money-decision', `/money/d/${decisionId}`, 'decision'],
    ['money-wishlist', '/money/wishlist', 'decisions'],
    ['money-experiments', '/money/experiments', 'decisions'],
    ['money-supplies', '/money/supplies', 'supplies'],
    ['money-shopping-list', '/money/supplies/list', 'supplies'],
    ['money-use-first', '/money/supplies/use-first', 'supplies'],
    ['money-supply-new', '/money/supplies/add', 'supply'],
    ['money-supply', `/money/supplies/${moneyId(402)}`, 'supply'],
  ],
  invest: [
    ['money-invest', '/money/invest', 'invest'],
    ['money-look-through', '/money/invest/look', 'invest'],
    ['money-goals', '/money/invest/goals', 'invest'],
    ['money-goal', `/money/invest/goals/${moneyId(701)}`, 'goal'],
    ['money-rebalance', '/money/invest/rebalance', 'invest'],
    ['money-tax', '/money/invest/tax', 'invest'],
    ['money-holding-new', '/money/invest/add', 'holding'],
    ['money-invest-import', '/money/invest/import', 'invest-import'],
    ['money-kite', '/money/invest/kite', 'invest-kite'],
    ['money-plans', '/money/invest/plans', 'invest-plans'],
    ['money-plan-new', '/money/invest/plans/new', 'invest-plan'],
    ['money-plan', `/money/invest/plans/${planId}`, 'invest-plan'],
    ['money-holding', `/money/invest/h/${moneyId(501)}`, 'holding'],
  ],
} as const;
