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

it('prioritizes exam sections named for the book with an uppercase source UUID', () => {
  const bookId = 'abcdef00-0000-4000-8000-000000000001';
  const named = examSectionIds(sections, [
    {key: 'energy', title: 'Review energy', section: '2.1', source: bookId.toUpperCase(), marks: 10},
    {key: 'power', title: 'Review power', section: '2.2', source: 'ABCDEF00-0000-4000-8000-000000000002', marks: 10},
  ], bookId);
  expect(named).toEqual(['energy']);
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

it('recognizes Roman chapters and labels saved with a section sign', () => {
  const book = [
    {...sections[0], kind: 'chapter', title: 'Chapter III', label: 'III'},
    {...sections[1], kind: 'chapter', title: 'Chapter IV', label: 'IV'},
    {...sections[2], title: 'Section 1.2', label: '§1.2'},
  ];
  expect(examReading('Study Chapter IV.', book)).toEqual(['energy']);
  expect(examReading('Study Chapter III and IV.', book)).toEqual(['dense', 'energy']);
  expect(examReading('Use Section1.2.', book)).toEqual(['power']);
  expect(examReading('Study Chapter IV.a.', book)).toEqual([]);
});

it('follows an explicit section reference and prefers longer matching titles at the same occurrence', () => {
  const book = [
    {...sections[0], title: 'Groups'},
    {...sections[1], title: 'Symmetry groups', anchor: 'sec:symmetry'},
    {...sections[2], title: 'Matrices'},
  ];
  const explicit = [{key: 'groups', title: 'Symmetry groups', section: 'sec:symmetry', marks: 10}];
  expect(examSectionIds(book, explicit, 'book')).toEqual(['energy']);
  for (const section of ['Section 2.1', 'Section 2.1.']) {
    expect(examSectionIds(book, [{...explicit[0], section}], 'book')).toEqual(['energy']);
  }
  expect(examSectionIds(book, [{...explicit[0], title: 'Review problems', section: 'Section 9'}], 'book')).toEqual(['dense']);
  expect(examReading('Review Symmetry groups and Matrices.', book)).toEqual(['energy', 'power']);
  expect(examReading('Review Groups, then Symmetry groups.', book)).toEqual(['dense', 'energy']);
  expect(buildPlanBlocks({sections: book, minutes: 10, examSectionIds: examReading('Review Symmetry groups', book)})
    .map(row => row.id)).toEqual(['energy']);
});

it('uses chapter and section qualifiers ahead of a colliding blueprint key', () => {
  const book = [
    {...sections[0], title: 'Groups', label: 'II'},
    {...sections[1], kind: 'chapter', title: 'Limits', label: 'II'},
    {...sections[2], kind: 'subsection', title: 'Examples', label: 'II'},
    {...sections[3], kind: 'subsection', title: 'More examples', label: '2.1'},
  ];
  const row = {key: 'groups', title: 'Review Chapter II', marks: 10};
  const named = examSectionIds(book, [row], 'book');
  expect(named).toEqual(['energy']);
  expect(buildPlanBlocks({sections: book, minutes: 10, examSectionIds: named}).map(block => block.id)).toEqual(['energy']);
  expect(examSectionIds(book, [{...row, title: 'Review problems', note: 'Review Chapter II'}], 'book')).toEqual(['energy']);
  expect(examSectionIds(book, [{...row, title: 'Review Limits'}], 'book')).toEqual(['energy']);
  expect(examReading('Review Section II', book)).toEqual(['dense']);
  expect(examReading('Review Subsection II', book)).toEqual(['power']);
  expect(examReading('Review Section 2.1', book)).toEqual(['kinetic']);
  expect(examReading('Review §II', book)).toEqual(['dense', 'power']);
  expect(examSectionIds(book, [{...row, section: 'II'}], 'book')).toEqual(['dense', 'energy', 'power']);
});
