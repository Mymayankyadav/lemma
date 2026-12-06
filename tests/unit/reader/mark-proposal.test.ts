import {expect, it} from 'vitest';
import type {ReaderMark} from '../../../src/data/reader';
import {highlightProposal} from '../../../src/features/reader/tools/markProposal';

const mark: ReaderMark = {id: 'mark', source_id: 'book', section_id: 'section', layer: 'original',
  kind: 'highlight', colour: 'blue', note: null, version: 1,
  anchor: {exact: 'Every compact set has a finite subcover.', prefix: '', suffix: '', page: 3}};

it('keeps a highlight proposal within the real card front limit for long and Unicode section titles', () => {
  for (const title of ['x'.repeat(1500), '📚'.repeat(1500)]) {
    const proposal = highlightProposal(mark, title, 'Topology');
    expect(Array.from(proposal.front)).toHaveLength(1500);
    expect(proposal.front.endsWith('.')).toBe(true);
    expect(proposal.back).toBe(mark.anchor.exact);
    expect(proposal.source).toBe('Topology');
    expect(proposal.page).toBe('3');
  }
  expect(highlightProposal(mark, 'Compactness', null).front).toBe('Recall the highlighted statement from Compactness.');
});

it('does not propose an empty quote or a non-highlight mark', () => {
  expect(() => highlightProposal({...mark, kind: 'bookmark'}, 'Compactness', null)).toThrow();
  expect(() => highlightProposal({...mark, anchor: {...mark.anchor, exact: '  '}}, 'Compactness', null)).toThrow();
});
