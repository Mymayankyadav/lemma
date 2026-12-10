import { QueryClient } from '@tanstack/react-query';
import { describe, expect, it } from 'vitest';
import { askActions, askClaudeLink, canHighlightPassage, groupTurns, newAsk, passageKey, readAlongLink,
  type Passage, type PassageTurn } from '../../../src/features/reader/ask/model';
import { sessionWrites } from '../../../src/features/reader/ask/activity';
import type { ActivityRow } from '../../../src/features/reader/ask/readerApi';
import { refreshClaudePreparation } from '../../../src/features/reader/library/claudePreparation';
import { libraryBooks, type LayerSummary, type LibrarySource } from '../../../src/features/reader/library/model';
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

  it('includes the whole selected passage in Claude’s prompt beyond the stored excerpt', () => {
    const text = 'The running example stays fixed. '.repeat(20) + 'The final example crosses the boundary.';
    const long = { ...passage, text, anchor: { ...passage.anchor, exact: text.slice(0, 500) } };
    const command = newAsk('book', long, 'Why does the final example cross the boundary?', 'operation');
    const restored = groupTurns([{...turn('1'), ...command.patch}]).get(passageKey(long))!;
    expect(new URL(askClaudeLink('Linear Algebra', restored.passage, 'Follow up')).searchParams.get('q')).toContain(text);
    expect(command.patch.anchor.exact).toHaveLength(500);
    expect(new URL(askClaudeLink('Linear Algebra', long, command.patch.question)).searchParams.get('q')).toContain(text);
  });

  it('refuses a truncated highlight before a partial mark can be saved', () => {
    const text = '🌱'.repeat(648);
    const long = {...passage, text, anchor: {...passage.anchor, exact: '🌱'.repeat(500), start: 0, end: 648}};
    expect(canHighlightPassage(long)).toBe(false);
    expect(canHighlightPassage({...long, text: undefined})).toBe(false);
    expect(canHighlightPassage({...long, text: '🌱'.repeat(500), anchor: {...long.anchor, end: 500}})).toBe(true);
  });

  it('groups what Claude wrote by journal action and refreshes the Library’s saved layer coverage', async () => {
    const section: ReadingSection = { id: 'section', parentId: null, ord: 1, kind: 'section', title: 'Eigenvectors', minutes: {} };
    const base: ActivityRow = { action_no: 22, table_name: 'reader_turns', op: 'update', section: section.id, previous_section: null,
      handoff: null, layer: null, cleared: null, turn_state: 'answered', page: '6', actions: { created_at: turn('1').requested_at } };
    const rows = [base, { ...base, table_name: 'reader_checks' },
      { ...base, action_no: 21, table_name: 'reader_layers', layer: 'crash', handoff: 'here' },
      { ...base, action_no: 20, table_name: 'reader_layers', layer: 'explained', handoff: 'another' },
      { ...base, action_no: 19, turn_state: 'claimed' },
      { ...base, action_no: 18, table_name: 'reader_figures', op: 'insert' },
      { ...base, action_no: 17, table_name: 'reader_checks', op: 'insert' },
      { ...base, action_no: 16, table_name: 'reader_plans', op: 'insert' }];
    expect(sessionWrites(rows, 'here', indexSections([section]))).toEqual([
      { action: 22, labels: ['Answer pinned to p. 6', 'Quick check · Eigenvectors'], undoable: true },
      { action: 21, labels: ['Crash · Eigenvectors'], undoable: true },
    ]);
    const client = new QueryClient();
    const key = ['reader-library', 'live', 'owner', 1];
    client.setQueryData(key, { explained: 0, crash: 0 });
    await refreshClaudePreparation(client);
    expect(client.getQueryState(key)?.isInvalidated).toBe(true);
  });

  it('counts a chapter covered by a written chapter or by all of its written sections', () => {
    const path = { id: 'p', slug: 'algebra', title: 'Algebra' };
    const source: LibrarySource = {
      id: 'book', path, projectId: path.id, title: 'Algebra', short: 'algebra',
      filename: 'algebra.md', pageCount: 12, hasText: true, status: 'ready',
      outline: [], createdAt: '2026-12-06T14:00:00Z',
    };
    const sections = [
      { id: 'a', parentId: null, kind: 'chapter' }, { id: 'as', parentId: 'a', kind: 'section' },
      { id: 'b', parentId: null, kind: 'chapter' }, { id: 'bs1', parentId: 'b', kind: 'section' },
      { id: 'bs2', parentId: 'b', kind: 'section' },
    ].map((section, ord) => ({ ...section, sourceId: source.id, title: section.id, ord }));
    const savedLayer = (sectionId: string, layer: LayerSummary['layer']): LayerSummary => ({
      sectionId, layer, author: 'claude', stale: false,
    });
    const layers = [
      savedLayer('a', 'crash'), savedLayer('as', 'explained'),
      savedLayer('bs1', 'crash'), savedLayer('bs2', 'crash'), savedLayer('bs1', 'explained'),
    ];
    const { books } = libraryBooks({ sources: [source], sections, layers, positions: [], progress: [] });
    expect(books[0].preparation).toEqual({ total: 2, explained: 1, crash: 2, next: 2 });
  });
});
