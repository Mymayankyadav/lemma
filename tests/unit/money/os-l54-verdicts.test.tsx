import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import type { ReactNode } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { MemoryRouter } from 'react-router';
import { afterEach, expect, it } from 'vitest';
import { evaluatePurchase } from '../../../supabase/functions/_shared/money/decisions';
import { moneyId } from '../../../src/data/money/persona';
import { MoneyPrivacyProvider } from '../../../src/features/money/components';
import { DecisionDetail, Decisions } from '../../../src/features/money/Decisions';
import { basketVerdict, proofVerdict, shoppingVerdict, wishlistVerdict } from '../../../src/features/money/decisionVerdict';
import { KiteBasket } from '../../../src/features/money/KiteBasket';
import { ShoppingList } from '../../../src/features/money/Supplies';
import { SnackbarProvider } from '../../../src/ui/v8';
import { decisionId, moneyScreenFixture, planId } from '../../fixtures/os-f6-money';

const startingUrl = window.location.href;
afterEach(() => window.history.replaceState(null, '', startingUrl));

function render(children: ReactNode, blur: boolean, v8 = true) {
  window.history.replaceState(null, '', `/?flags=${v8 ? '' : '-'}v8Look`);
  const client = new QueryClient();
  const result = renderToStaticMarkup(<QueryClientProvider client={client}><MemoryRouter>
    <SnackbarProvider enabled={v8}><MoneyPrivacyProvider blur={blur}>{children}</MoneyPrivacyProvider></SnackbarProvider>
  </MemoryRouter></QueryClientProvider>);
  client.clear();
  const dom = document.createElement('template');
  dom.innerHTML = result;
  return dom.content;
}

it('uses the saved proof verdict and reason, including existing hard blocks and missing inputs', () => {
  const proof = moneyScreenFixture().decisions[0];
  expect(proofVerdict(proof)).toEqual({ choice: 'buy', reason: proof.summary });
  expect(proofVerdict({ ...proof, verdict: 'blocked' })).toEqual({ choice: 'skip', reason: proof.summary });
  expect(proofVerdict({ ...proof, verdict: 'needs_input' })).toEqual({ choice: 'wait', reason: proof.summary });
  expect(basketVerdict(true, proof)).toEqual(proofVerdict(proof));
  expect(basketVerdict(true).choice).toBe('wait');
  expect(basketVerdict(false).choice).toBe('skip');
});

it('uses existing affordability, waiting and envelope decisions for list items with known prices', () => {
  const snapshot = moneyScreenFixture();
  const saved = snapshot.wishlist[0];
  const active = { ...saved, title: 'New desk lamp', status: 'ready' as const };
  const input = { amountMinor: active.amountMinor, safeToSpendMinor: snapshot.safeToSpend!.value };
  expect(wishlistVerdict(snapshot, active)).toEqual({ choice: 'buy', reason: evaluatePurchase(input).reason });
  expect(wishlistVerdict(snapshot, { ...active, amountMinor: 1_000_000 })).toEqual({
    choice: 'skip', reason: evaluatePurchase({ ...input, amountMinor: 1_000_000 }).reason,
  });
  expect(wishlistVerdict(snapshot, { ...active, status: 'waiting' })).toEqual({
    choice: 'wait', reason: evaluatePurchase({ ...input, waitingDays: 3 }).reason,
  });
  snapshot.envelopes.push({ id: moneyId(6101), version: 1, label: 'November purchases', period: '2026-11', categoryId: null,
    budgetMinor: 60_000, spentMinor: 40_000, hard: true });
  expect(wishlistVerdict(snapshot, active)).toEqual({ choice: 'wait',
    reason: evaluatePurchase({ ...input, envelopeHard: true, envelopeRemainingMinor: 20_000 }).reason });
});

it('asks for the shopping quantity’s total price even when a current proof has the same name', () => {
  const snapshot = moneyScreenFixture();
  const proof = { ...snapshot.decisions[0], title: 'Milk', amountMinor: 6_000,
    summary: 'One litre fits your allowance.', expiresAt: new Date(Date.now() + 60_000).toISOString() };
  snapshot.decisions = [proof];
  const milk = snapshot.supplies.find(item => item.label === 'Milk')!;
  snapshot.shoppingList = [{ id: moneyId(6102), version: 1, supplyId: milk.id, title: milk.label, status: 'needed', quantity: '5', neededOn: null }];
  const missing = evaluatePurchase({ amountMinor: null, safeToSpendMinor: snapshot.safeToSpend!.value });
  expect(shoppingVerdict()).toEqual({ choice: 'wait', reason: missing.reason });
  const row = render(<ShoppingList snapshot={snapshot}/>, false).querySelector('[role="group"][aria-label="Milk"]');
  expect(row?.textContent).toContain(`5 ${milk.unit}`);
  expect(row?.textContent).toContain(missing.reason);
  expect(row?.textContent).not.toContain(proof.summary);
});

it('uses the owner rule reason when only the per-purchase cap blocks a wishlist price', () => {
  const snapshot = moneyScreenFixture();
  snapshot.decisions = [];
  const item = { ...snapshot.wishlist[0], status: 'ready' as const };
  const cap = item.amountMinor - 1;
  snapshot.policies.push({ id: moneyId(6103), version: 1, kind: 'purchase_cap', label: 'Per-purchase limit', enabled: true,
    effect: 'block', limitMinor: cap, categoryId: null, days: null });
  const safe = snapshot.safeToSpend!.value!;
  expect(safe).toBeGreaterThan(item.amountMinor);
  const ownerReason = 'An owner spending rule blocks this option. Check the category and limit.';
  expect(wishlistVerdict(snapshot, item)).toEqual({ choice: 'skip', reason: ownerReason });
  const beyondCash = { ...item, amountMinor: safe + 1 };
  expect(wishlistVerdict(snapshot, beyondCash)).toEqual({ choice: 'skip',
    reason: evaluatePurchase({ amountMinor: beyondCash.amountMinor, safeToSpendMinor: safe, blocked: true, blockReason: ownerReason }).reason });
});

it('matches the live unresolved-category block before offering Buy for a wishlist item without a proof', () => {
  const snapshot = moneyScreenFixture(); snapshot.mode = 'live'; snapshot.decisions = [];
  snapshot.envelopes[0].hard = true;
  const item = {...snapshot.wishlist[0], status: 'ready' as const};
  const expected = evaluatePurchase({amountMinor: item.amountMinor, safeToSpendMinor: snapshot.safeToSpend!.value,
    blocked: true, blockReason: 'An owner spending rule blocks this option. Check the category and limit.'});
  expect(wishlistVerdict(snapshot, item)).toEqual({choice: 'skip', reason: expected.reason});
  snapshot.envelopes = [];
  snapshot.policies.push({...snapshot.policies[0], id: moneyId(6120), kind: 'category_cap', categoryId: snapshot.categories[0].id, limitMinor: 10000});
  expect(wishlistVerdict(snapshot, item)).toEqual({choice: 'skip', reason: expected.reason});
});

it('renders the four verdict layouts and Check price slots behind v8Look and masks the actual amounts', () => {
  const snapshot = moneyScreenFixture();
  snapshot.decisions[0].summary = 'Fits with ₹1,234.56 left in your allowance.';
  const screens = [
    {slot: 'decision', element: <DecisionDetail snapshot={snapshot} id={decisionId}/>, amount: '₹425', choice: 'Buy'},
    {slot: 'wishlist', element: <Decisions snapshot={snapshot} section="wishlist"/>, amount: '₹425', choice: 'Wait'},
    {slot: 'shopping-list', element: <ShoppingList snapshot={snapshot}/>, amount: undefined, choice: 'Wait'},
    {slot: 'kite-basket', element: <KiteBasket snapshot={snapshot} id={planId}/>, amount: '₹250', choice: 'Wait'},
  ];
  for (const {slot, element, amount, choice} of screens) {
    const shown = render(element, false);
    const hidden = render(element, true);
    const legacy = render(element, false, false);
    const selector = `[data-money-check-price-slot="${slot}"]`;
    expect(shown.querySelector(selector)?.querySelector('strong')?.textContent).toBe(choice);
    expect(hidden.querySelector(selector)).toBeTruthy();
    if (amount) {
      expect(shown.textContent).toContain(amount);
      expect(hidden.textContent).not.toContain(amount);
    }
    expect(hidden.textContent).not.toContain('₹1,234.56');
    expect(legacy.querySelector(selector)).toBeNull();
    expect(shown.querySelector('form[method="post"]')).toBeNull();
  }
  expect(render(<Decisions snapshot={snapshot}/>, false).querySelector('[data-money-check-price-slot="decision"]')).toBeTruthy();
});
