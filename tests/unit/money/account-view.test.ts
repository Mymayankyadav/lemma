import { expect, it } from 'vitest';
import { activeCardDue, cardStatementIssue } from '../../../src/data/money/card-statements';
import type { Obligation } from '../../../src/data/money/contract';
import { buildMoneyPersona } from '../../../src/data/money/persona';
import { accountProvenance, accountsSummary, configuredCardDate } from '../../../src/features/money/accountView';

it('reconciles the audited cash and card totals with Overview without treating debt as a second debit', () => {
  const snapshot = buildMoneyPersona();
  expect(accountsSummary(snapshot, snapshot.accounts)).toMatchObject({
    usableMinor: 2_341_000, owedMinor: 621_000, cardMinor: 621_000, availableMinor: 1_720_000, reconciles: true,
  });
  const mixed = accountProvenance(snapshot.accounts[1], snapshot.settings.timeZone, '2026-11-28');
  expect(mixed.label).toContain('Statement');
  expect(mixed.label).toContain('Your entries');
  expect(mixed.label).not.toMatch(/confirmed|verified/i);
  expect(accountProvenance(snapshot.accounts[0], snapshot.settings.timeZone, '2026-12-02')).toMatchObject({ stale: true });
});

it('picks the latest active statement and keeps habitual dates separate from recorded dues', () => {
  const card = buildMoneyPersona().accounts[1];
  const payment = { id: 'new', version: 1, label: 'Card statement', dueOn: '2026-12-02', amountMinor: 400_000, accountId: card.id,
    kind: 'card_due', status: 'scheduled', autopay: false, seriesId: null, grade: 'reported', statementOn: '2026-11-25',
    minimumDueMinor: 30_000, unbilledMinor: 23_000, unbilledOn: '2026-11-28' } satisfies Obligation;
  const old = { ...payment, id: 'old', statementOn: '2026-10-25', dueOn: '2026-11-02' };
  const future = { ...payment, id: 'future', statementOn: '2026-11-29' };
  expect(activeCardDue([old, future, payment], card.id, '2026-11-28')).toEqual(payment);
  expect(activeCardDue([old, { ...payment, status: 'paid' }], card.id, '2026-11-28')).toBeUndefined();
  expect(configuredCardDate('2027-02-11', 31)).toBe('2027-02-28');
  expect(cardStatementIssue(payment, card, '2026-11-28')).toBeNull();
  expect(cardStatementIssue({ ...payment, minimumDueMinor: payment.amountMinor + 1 }, card, '2026-11-28')).toMatch(/minimum/);
  expect(cardStatementIssue({ ...payment, unbilledOn: '2026-11-29' }, card, '2026-11-28')).toMatch(/unbilled/);
});
