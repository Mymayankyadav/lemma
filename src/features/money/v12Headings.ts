import type { MoneySnapshot } from '../../data/money/contract';
import { moneyViewDate } from './format';

/** V12 · a Money page's heading and the line under it, as the frames draw them (lemma-control assets-v12,
 *  `money-*` frames: the serif heading with Hide beside it). `null` where the frame has none (Decisions, Stock),
 *  or where the page's own body names the record (an account, a holding, a plan). */
/** `hidden`: the heading is for screen readers only and Hide stays in the chips row (frames money-decisions, money-supplies). */
export interface MoneyHeading { title: string; intro?: string; hidden?: boolean }

const fixed: Record<string, MoneyHeading> = {
  '/money/to-review': { title: 'To check', intro: 'Review new evidence and proposed entries before adding them to Money.' },
  '/money/review': { title: 'To check', intro: 'Review new evidence and proposed entries before adding them to Money.' },
  '/money/bills': { title: 'Bills & income', intro: 'Scheduled bills and expected income.' },
  '/money/accounts': { title: 'Accounts', intro: 'Balances and the evidence behind them.' },
  '/money/accounts/new': { title: 'Add account' },
  '/money/settings': { title: 'Money settings', intro: 'Manage forecast preferences, privacy and connections.' },
  '/money/import': { title: 'Import statement', intro: 'Check extracted dates, amounts and balances before committing a statement.' },
  '/money/rules': { title: 'Money rules', intro: 'Set limits that Lemma checks before a money action.' },
  '/money/ask': { title: 'Ask Lemma', intro: 'Compare a choice with your recent spending, evidence and rules.' },
  '/money/log': { title: 'Log money' },
  '/money/receipt': { title: 'Verify a receipt' },
  '/money/forecast': { title: 'Cash forecast', intro: 'See the effect of expected income and upcoming bills.' },
  '/money/connections': { title: 'Chat connections', intro: 'Choose what an AI chat can read or suggest and how long access lasts.' },
  '/money/executions': { title: 'Handoff history', intro: 'Track payment and order handoffs with their latest recorded status.' },
  '/money/payees': { title: 'Saved payees', intro: 'Review saved payment destinations before making a handoff.' },
  '/money/decisions': { title: 'Decisions', intro: 'Keep a record of what you considered and what you chose.', hidden: true },
  '/money/supplies': { title: 'Stock', intro: 'Know what’s left before you buy.', hidden: true },
  '/money/wishlist': { title: 'Wishlist', intro: 'Come back to saved purchases when you’re ready.' },
  '/money/experiments': { title: 'Spending experiments', intro: 'Try one change at a time and compare it with your usual spending.' },
  '/money/supplies/list': { title: 'Shopping list', intro: 'Check off items as you shop.' },
  '/money/supplies/use-first': { title: 'Use first', intro: 'Supplies approaching their use-by dates.' },
  '/money/supplies/add': { title: 'Track a supply' },
  '/money/invest/look': { title: 'What you own', intro: 'Underlying company exposure across the equity holdings.' },
  '/money/invest/goals': { title: 'Investment goals', intro: 'Track what you’ve set aside and what’s left to fund.' },
  '/money/invest/rebalance': { title: 'Rebalance', intro: 'Compare the current mix with your saved targets.' },
  '/money/invest/tax': { title: 'Tax records', intro: 'Review realised gains and the costs supporting them.' },
  '/money/invest/add': { title: 'Add a holding' },
  '/money/invest/import': { title: 'Import investments', intro: 'Preview holdings before adding them to an investment account.' },
  '/money/invest/kite': { title: 'Sync with Kite', intro: 'Review which holdings and balances a read-only connection can import.' },
  '/money/invest/plans': { title: 'Investment plans', intro: 'Review the scope, order estimates and handoff status for each draft.' },
  '/money/invest/plans/new': { title: 'Draft Kite orders' },
  '/money/share': { title: 'Shared file', intro: 'Continue with evidence from another app.' },
};

const longDate = (civil: string, options: Intl.DateTimeFormatOptions) => {
  const [year, month, day] = civil.slice(0, 10).split('-').map(Number);
  return new Date(Date.UTC(year, month - 1, day)).toLocaleDateString('en-GB', { ...options, timeZone: 'UTC' });
};

export function v12MoneyHeading(path: string, view: string, snapshot?: MoneySnapshot): MoneyHeading | null {
  if (view === 'unavailable') return { title: 'Money view unavailable' };
  if (fixed[path]) return fixed[path];
  const today = snapshot ? moneyViewDate(snapshot) : null;
  if (path === '/money') return { title: 'Money overview', intro: today ? longDate(today, { weekday: 'long', day: 'numeric', month: 'long', year: 'numeric' }) : undefined };
  if (path === '/money/spend') {
    if (!today || !snapshot) return { title: 'Spending' };
    const month = today.slice(0, 7);
    const count = snapshot.entries.filter(entry => entry.kind === 'expense' && entry.status === 'posted' && entry.valueOn.startsWith(month)).length;
    return { title: 'Spending', intro: `${longDate(today, { month: 'long', year: 'numeric' })} · ${count} recorded ${count === 1 ? 'expense' : 'expenses'}` };
  }
  if (path === '/money/budgets') return { title: 'Budgets', intro: today ? `See what’s left in each ${longDate(today, { month: 'long' })} envelope.` : undefined };
  if (path === '/money/invest') return { title: 'Portfolio', intro: today ? `Valuations as of ${longDate(today, { day: 'numeric', month: 'long', year: 'numeric' })}.` : undefined };
  if (/^\/money\/spend\/e\/[^/]+\/replace$/.test(path)) return { title: 'Replace entry' };
  if (/^\/money\/spend\/e\/[^/]+$/.test(path)) return { title: 'Entry details' };
  if (/^\/money\/d\/[^/]+\/pay$/.test(path)) return { title: 'UPI handoff', intro: 'Check the payment details before you open the handoff preview.' };
  if (/^\/money\/d\/[^/]+$/.test(path)) return { title: 'Purchase decision', intro: 'Review the cost and cash assumptions for this purchase.' };
  if (/^\/money\/(?:proposals|inbox)\/[^/]+$/.test(path)) return { title: 'Money proposal', intro: 'Check the source, category and amount before recording the entry.' };
  if (/^\/money\/executions\/[^/]+$/.test(path)) return { title: 'Handoff details' };
  return null;
}
