import assert from 'node:assert/strict';
import {canRefreshBookStructure, planParagraphFromQuery, planParagraphPath, resolvePlanNavigation} from '../../../../src/features/reader/plan/planNavigation';

export function registerPlanNavigationCases(test: (name: string, run: () => void) => unknown) {
  const context = {bookId: 'book-a', planId: 'plan-a', blockId: 'block-a'};

  test('browser Back restores an ordinary reading entry without attaching the later plan', () => {
    const back = resolvePlanNavigation(context, 'book-a', '?layer=original', 'POP');
    assert.equal(back.redirectSearch, null);
    assert.deepEqual(back.context, {bookId: 'book-a', planId: null, blockId: null});
    const next = resolvePlanNavigation(back.context, 'book-a', '?layer=crash', 'PUSH');
    assert.equal(next.redirectSearch, null);
    assert.equal(next.context.planId, null);
    assert.equal(next.context.blockId, null);
  });

  test('in-reader layer and section navigation preserves the context owned by its history entry', () => {
    const back = resolvePlanNavigation(null, 'book-a', '?planId=plan-a&blockId=block-a&layer=original', 'POP');
    assert.deepEqual(back.context, context);
    assert.equal(back.redirectSearch, null);
    const next = resolvePlanNavigation(back.context, 'book-a', '?layer=crash&anchor=paragraph-2', 'PUSH');
    const redirected = new URLSearchParams(next.redirectSearch!);
    assert.equal(redirected.get('layer'), 'crash');
    assert.equal(redirected.get('anchor'), 'paragraph-2');
    assert.deepEqual(redirected.getAll('planId'), ['plan-a']);
    assert.deepEqual(redirected.getAll('blockId'), ['block-a']);
    const replaced = resolvePlanNavigation(next.context, 'book-a', next.redirectSearch!, 'REPLACE');
    assert.equal(replaced.redirectSearch, null);
    assert.deepEqual(replaced.context, context);
  });

  test('changing books or selecting a different plan cannot reuse the previous block context', () => {
    const otherBook = resolvePlanNavigation(context, 'book-b', '?layer=original', 'PUSH');
    assert.deepEqual(otherBook.context, {bookId: 'book-b', planId: null, blockId: null});
    assert.equal(otherBook.redirectSearch, null);
    const otherPlan = resolvePlanNavigation(context, 'book-a', '?plan=1&planId=plan-b', 'REPLACE');
    assert.deepEqual(otherPlan.context, {bookId: 'book-a', planId: 'plan-b', blockId: null});
    assert.equal(otherPlan.redirectSearch, null);
    const oldEntry = resolvePlanNavigation(context, 'book-a', '?planId=plan-b&blockId=block-b', 'POP');
    assert.deepEqual(oldEntry.context, {bookId: 'book-a', planId: 'plan-b', blockId: 'block-b'});
    assert.equal(oldEntry.redirectSearch, null);
  });

  test('a restored outline token replaces its starting revision but cannot overwrite an intervening refresh', () => {
    assert.equal(canRefreshBookStructure(2, 2, 1), true);
    assert.equal(canRefreshBookStructure(1, 1, 2), true);
    assert.equal(canRefreshBookStructure(3, 2, 1), false);
    assert.equal(canRefreshBookStructure(1, 2, 3), false);
    assert.equal(canRefreshBookStructure(undefined, 2, 1), false);
    assert.equal(canRefreshBookStructure(2, 2, 2), false);
  });

  test('a paragraph link carries durable check identity without a stale positional anchor', () => {
    const target = {planId: 'plan-a', blockId: 'group / 1', checkId: 'check-a', questionId: 'Q & proof #2'};
    const url = new URL(planParagraphPath('book-a', target), 'https://lemma.invalid');
    assert.equal(url.pathname, '/read/book-a');
    assert.equal(url.searchParams.has('anchor'), false);
    assert.deepEqual(planParagraphFromQuery(url.searchParams), target);
    for (const field of ['planId', 'blockId', 'checkId', 'questionId']) {
      const incomplete = new URLSearchParams(url.searchParams);
      incomplete.delete(field);
      assert.equal(planParagraphFromQuery(incomplete), null);
    }
    const reopened = resolvePlanNavigation(null, 'book-a', url.search, 'POP');
    assert.deepEqual(reopened.context, {bookId: 'book-a', planId: target.planId, blockId: target.blockId});
    assert.equal(reopened.redirectSearch, null);
  });
}
