import { QueryClient } from '@tanstack/react-query';
import { describe, expect, it } from 'vitest';
import { askActions, askClaudeLink, groupTurns, newAsk, passageKey, readAlongLink,
  type Passage, type PassageTurn } from '../../../src/features/reader/ask/model';
import { sessionWrites } from '../../../src/features/reader/ask/activity';
import type { ActivityRow } from '../../../src/features/reader/ask/readerApi';
import { refreshClaudePreparation } from '../../../src/features/reader/library/claudePreparation';
import { indexSections, type ReadingSection } from '../../../src/features/reader/shared/readingModel';

const passage: Passage = { sectionId: 'section', layer: 'crash', anchor: {
  exact: 'An eigenvector stays on one line.', prefix: 'For example:', suffix: '', start: 14, end: 47, page: 6,
} };

function turn(id: string, anchor = passage.anchor, layer = passage.layer): PassageTurn {
  return { id, anchor, layer, source_id: 'book', section_id: 'section', question: 'Why?', version: 1, state: 'waiting',
    answer: null, answer_refs: [], figure_id: null, check_id: null, requested_at: `2026-12-06T14:0${id}:00.000Z` };
}

describe('Ask the book model', () => {
  it('creates a journaled ask envelope with a stable target and the selected layer, section and quote', () => {
    for (const action of askActions) expect(newAsk('book', passage, ` ${action.question} `, 'operation')).toEqual({
      resource: 'reader_turns', operation: 'ask', expectedVersion: 0, operationId: 'operation',
      target: { source_id: 'book', id: 'operation' },
      patch: { section_id: 'section', layer: 'crash', anchor: passage.anchor, question: action.question },
    });
    expect(askActions.map(action => action.intent)).toEqual(['explain', 'example', 'visualise', 'quiz']);
  });

  it('groups turns on the same occurrence and sorts them by ask time across replies', () => {
    const later = { ...turn('2'), state: 'answered' as const, answer: 'Because it is invariant.', version: 18 };
    const groups = groupTurns([later, turn('3', { ...passage.anchor, start: 93, end: 126 }), turn('1'), turn('4', passage.anchor, 'explained')]);
    expect(groups.size).toBe(3);
    expect(groups.get(passageKey(passage))?.turns).toEqual([turn('1'), later]);
  });

  it('prefills Claude without losing the question, punctuation or page', () => {
    const link = new URL(askClaudeLink('Linear Algebra & Geometry', passage, 'Why $Av=λv$?'));
    expect(link.origin + link.pathname).toBe('https://claude.ai/new');
    expect(link.searchParams.get('q')).toBe('Why $Av=λv$?\n\nFrom Linear Algebra & Geometry · Crash · p. 6\n\n“An eigenvector stays on one line.”');
    expect(new URL(readAlongLink('AABBCCDD-11223344')).searchParams.get('q')).toBe('Read along with me in Lemma · AABBCCDD-11223344');
  });

  it('groups what Claude wrote by journal action and refreshes the Library’s saved layer coverage', async () => {
    const section: ReadingSection = { id: 'section', parentId: null, ord: 1, kind: 'section', title: 'Eigenvectors', minutes: {} };
    const base: ActivityRow = { action_no: 22, table_name: 'reader_turns', op: 'update', section: section.id, previous_section: null,
      handoff: null, layer: null, cleared: null, turn_state: 'answered', page: '6', actions: { created_at: turn('1').requested_at } };
    const rows = [base, { ...base, table_name: 'reader_checks' },
      { ...base, action_no: 21, table_name: 'reader_layers', layer: 'crash', handoff: 'here' },
      { ...base, action_no: 20, table_name: 'reader_layers', layer: 'explained', handoff: 'another' },
      { ...base, action_no: 19, turn_state: 'claimed' }];
    expect(sessionWrites(rows, 'here', indexSections([section]))).toEqual([
      { action: 22, labels: ['Answer pinned to p. 6', 'Quick check · Eigenvectors'] },
      { action: 21, labels: ['Crash · Eigenvectors'] },
    ]);
    const client = new QueryClient();
    const key = ['reader-library', 'live', 'owner', 1];
    client.setQueryData(key, { explained: 0, crash: 0 });
    await refreshClaudePreparation(client);
    expect(client.getQueryState(key)?.isInvalidated).toBe(true);
  });
});
