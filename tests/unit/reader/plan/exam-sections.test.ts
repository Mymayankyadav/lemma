import {expect, it} from 'vitest';
import {examSectionIds} from '../../../../src/features/reader/plan/examSections';
import {buildPlanBlocks, type PlanSection} from '../../../../src/features/reader/plan/planner';

const sections: PlanSection[] = [
  {id: 'dense', parentId: null, ord: 1, kind: 'section', title: 'Dense proof material', label: '1', minutes: {original: 10}, theoremCount: 8},
  {id: 'energy', parentId: null, ord: 2, kind: 'section', title: 'Energy and work', label: '2.1', minutes: {original: 10}},
  {id: 'power', parentId: null, ord: 3, kind: 'section', title: 'Power', label: '2.2', minutes: {original: 10}},
  {id: 'kinetic', parentId: null, ord: 4, kind: 'section', title: 'Kinetic energy', label: '2.1.3', minutes: {original: 10}},
];

const examReading = (title: string, book = sections) => examSectionIds(book, [{key: 'problems', title, marks: 10}], 'book');

it('uses a numbered section ending at sentence punctuation to prioritize a tight exam plan', () => {
  const named = examReading('Use section 2.1.');
  expect(named).toEqual(['energy']);
  expect(buildPlanBlocks({sections, minutes: 10}).map(row => row.id)).toEqual(['dense']);
  expect(buildPlanBlocks({sections, minutes: 10, examSectionIds: named}).map(row => row.id)).toEqual(['energy']);
});

it('matches plural numbered section references and keeps each dotted label whole', () => {
  expect(examReading('Exercises from sections 2.1 and 2.2')).toEqual(['energy', 'power']);
  expect(examReading('Use sections 2.1.3, 2.2, and 1.')).toEqual(['dense', 'power', 'kinetic']);
  expect(examReading('Review section2.1 and §2.2.')).toEqual(['energy', 'power']);
  expect(examReading('Review section 2.1.3.')).toEqual(['kinetic']);
  expect(examReading('Review section 2.1.3', [{...sections[1], title: 'Section 2.1'}])).toEqual([]);
  expect(examReading('Version 2.1 and dissection 2.2')).toEqual([]);
});
