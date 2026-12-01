import { expect, it } from 'vitest';
import { moneySearchItems } from '../../../src/app/v7/moneySearch';
import { search } from '../../../src/app/v7/searchModel';
import { buildMoneyPersona, moneyId } from '../../../src/data/money/persona';

const options = { invest: true, supplies: true, chat: true };

it('finds private Money records only with a snapshot and opens the holding detail route', () => {
  const snapshot = buildMoneyPersona();
  const query = 'Nifty 50';
  expect(search(moneySearchItems(undefined, query, options), query).flat).toHaveLength(0);
  expect(search(moneySearchItems(snapshot, query, options), query).flat[0]?.to).toBe(`/money/invest/h/${moneyId(501)}`);
  expect(search(moneySearchItems(snapshot, query, { ...options, invest: false }), query).flat).toHaveLength(0);
});

it('finds an entry by its note or exact amount while preserving masked labels', () => {
  const snapshot = buildMoneyPersona();
  const entry = snapshot.entries.find(row => row.id === moneyId(24))!;
  entry.merchantText = 'Canteen ₹120';
  entry.noteText = 'Club meeting · ₹120';
  const results = (query: string) => search(moneySearchItems(snapshot, query, options), query).flat;

  for (const query of ['club meeting', '120', '₹120.00']) {
    expect(results(query)).toHaveLength(1);
    expect(results(query)[0]).toMatchObject({ to: `/money/spend/e/${entry.id}`, title: 'Canteen ₹ ••,•••' });
  }
  expect(results('₹12')).toHaveLength(0);
});

it('links to an exact merchant filter and shows a total only for an unmasked, complete month', () => {
  const snapshot = buildMoneyPersona();
  const [chai] = snapshot.entries.filter(row => row.merchantText === 'Chai');
  snapshot.entries.push({ ...chai, id: moneyId(30), merchantText: 'chai', amountMinor: -2350 });
  snapshot.entries.push({ ...chai, id: moneyId(31), status: 'reversed' });
  snapshot.entries.push({ ...chai, id: moneyId(32), valueOn: '2026-10-31' });
  const merchant = () => moneySearchItems(snapshot, 'Chai', options).find(item => item.id.startsWith('money:merchant:') && item.title === 'Chai');

  expect(merchant()).toMatchObject({ parent: 'Merchant', to: `/money/spend?merchant=${chai.id}` });
  snapshot.settings.blurAmounts = false;
  expect(merchant()?.parent).toBe('₹143.50 this month');
  snapshot.mode = 'live';
  for (let index = snapshot.entries.length; index < 50; index++) snapshot.entries.push({ ...chai, id: moneyId(1000 + index) });
  expect(merchant()?.parent).toBe('Merchant');
});

it('lists spending rules and the separately enabled chat connection action', () => {
  const snapshot = buildMoneyPersona();
  expect(search(moneySearchItems(snapshot, 'Protect my reserve', options), 'Protect my reserve').flat[0]?.to).toBe('/money/rules');
  expect(search(moneySearchItems(snapshot, 'connect a chat', options), 'connect a chat').flat[0]?.to).toBe('/money/connections');
  expect(search(moneySearchItems(snapshot, 'connect a chat', { ...options, chat: false }), 'connect a chat').flat).toHaveLength(0);
});
