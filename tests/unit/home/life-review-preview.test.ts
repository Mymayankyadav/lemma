import {expect, it} from 'vitest';
import {compactLiveReviewRound} from '../../../src/features/home/v7/useTodayReviewRound';

it('previews the launched review count and subject order with the same after-exam cap', () => {
  const queue = [...Array(13).fill('logic'), ...Array(10).fill('topology')];
  const ordinary = compactLiveReviewRound(queue, false, {cards: 20, minutes: 10});
  expect(ordinary.projects).toEqual(queue);
  expect(ordinary.minutes).toBe(10);
  const afterExam = compactLiveReviewRound(queue, true, {cards: 20, minutes: 10});
  expect(afterExam.projects).toEqual([...Array(13).fill('logic'), ...Array(7).fill('topology')]);
  expect(afterExam.minutes).toBe(9);
  expect(compactLiveReviewRound(queue, true, {cards: 25, minutes: 5}).projects).toHaveLength(11);
});
