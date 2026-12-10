import assert from 'node:assert/strict';
import {existsSync} from 'node:fs';
import {registerHooks} from 'node:module';
import test from 'node:test';

// Exercise the production TypeScript without a bundler or mocked model.
registerHooks({resolve(specifier, context, nextResolve) {
  if (specifier.startsWith('.') && context.parentURL?.startsWith('file:')) {
    const source = new URL(specifier + '.ts', context.parentURL);
    if (existsSync(source)) return nextResolve(source.href, context);
  }
  return nextResolve(specifier, context);
}});

const {askActions, askClaudeLink, canHighlightPassage, cardFieldLimits, groupTurns, newAsk, originalCitation, passageKey, readAlongLink} =
  await import('../../src/features/reader/ask/model.ts');
const {recentBookWrites, sessionWrites} = await import('../../src/features/reader/ask/activity.ts');
const {libraryBooks} = await import('../../src/features/reader/library/model.ts');
const {indexSections} = await import('../../src/features/reader/shared/readingModel.ts');

const section = {id: 'section', parentId: null, ord: 1, kind: 'section', title: 'Eigenvectors', label: '1.1',
  pageFrom: 6, pageTo: 7, minutes: {}};
const passage = {sectionId: section.id, layer: 'explained', anchor: {
  exact: 'An eigenvector stays on one line.', prefix: 'For example:', suffix: 'Continue.', start: 14, end: 47, page: 6,
}};
const waiting = (id, anchor = passage.anchor, layer = passage.layer) => ({
  id, source_id: 'book', section_id: section.id, layer, anchor, question: 'Why?', version: 1,
  state: 'waiting', answer: null, answer_refs: [], figure_id: null, check_id: null,
  requested_at: `2026-12-06T14:0${id}:00.000Z`,
});

test('all four Ask actions keep the selected occurrence in every reading layer', () => {
  assert.deepEqual(askActions.map(action => action.intent), ['explain', 'example', 'visualise', 'quiz']);
  for (const layer of ['original', 'explained', 'crash']) {
    for (const action of askActions) {
      const selected = {...passage, layer};
      const command = newAsk('book', selected, ` ${action.question} `, 'retry-operation');
      assert.equal(command.resource, 'reader_turns');
      assert.equal(command.operation, 'ask');
      assert.equal(command.operationId, 'retry-operation');
      assert.deepEqual(command.target, {source_id: 'book', id: 'retry-operation'});
      assert.equal(command.expectedVersion, 0);
      assert.deepEqual(command.patch, {section_id: section.id, layer, anchor: passage.anchor, question: action.question});
    }
  }
});

test('a waiting turn and its reply remain in the same passage conversation', () => {
  const first = {...waiting('1'), version: 9, state: 'answered', answer: 'The line is invariant.'};
  const followup = waiting('2');
  const elsewhere = waiting('3', {...passage.anchor, start: 100, end: 133});
  const otherLayer = waiting('4', passage.anchor, 'crash');
  const groups = groupTurns([elsewhere, followup, otherLayer, first]);
  assert.equal(groups.size, 3);
  assert.deepEqual(groups.get(passageKey(passage)).turns, [first, followup]);
  assert.equal(groups.get(passageKey({...passage, anchor: elsewhere.anchor})).turns[0].id, '3');
  assert.equal(groups.get(passageKey({...passage, layer: 'crash'})).turns[0].id, '4');
});

test('Claude fallback carries the full selection and question without URL corruption', () => {
  const text = '🌱 Let A & B be maps. '.repeat(40) + 'The final vector is λv.';
  const selected = {...passage, text, anchor: {...passage.anchor, exact: Array.from(text).slice(0, 500).join('')}};
  const question = 'Why $Av=λv$? #case + follow-up';
  const url = new URL(askClaudeLink('Algebra & Geometry', selected, question));
  assert.equal(url.origin + url.pathname, 'https://claude.ai/new');
  assert.equal(url.searchParams.get('q'), `${question}\n\nFrom Algebra & Geometry · Explained · p. 6\n\n“${text}”`);
  assert.equal(new URL(readAlongLink('R4T-9XB')).searchParams.get('q'), 'Read along with me in Lemma · R4T-9XB');
  assert.equal(newAsk('book', selected, question, 'operation').patch.anchor.exact, selected.anchor.exact);
});

test('answer citation chips target the original section or physical PDF page', () => {
  const next = {...section, id: 'next', ord: 2, label: '1.2', title: 'Bases', pageFrom: 8, pageTo: 10};
  const index = indexSections([section, next]);
  assert.deepEqual(originalCitation({kind: 'section', section_id: next.id}, index, section, false),
    {sectionId: next.id, label: '1.2 · Bases'});
  assert.deepEqual(originalCitation({kind: 'page', page: 9}, index, section, true),
    {sectionId: next.id, page: 9, label: 'p. 9'});
  assert.equal(originalCitation({kind: 'section', section_id: 'missing'}, index, section, false), null);
  assert.equal(originalCitation({kind: 'page', page: 99}, index, section, false), null);
});

test('session journal excludes standalone writes from an independent chat while retaining reply attachments', () => {
  const base = {action_no: 22, table_name: 'reader_turns', op: 'update', section: section.id,
    previous_section: null, handoff: null, layer: null, cleared: null, turn_state: 'answered', page: '6',
    actions: {created_at: waiting('1').requested_at}};
  const rows = [{...base, table_name: 'reader_checks'}, base,
    {...base, action_no: 21, table_name: 'reader_layers', layer: 'crash', handoff: 'current'},
    {...base, action_no: 20, table_name: 'reader_layers', layer: 'explained', handoff: 'other'},
    {...base, action_no: 19, turn_state: 'claimed'},
    ...['reader_figures', 'reader_checks', 'reader_plans'].map((table_name, i) =>
      ({...base, table_name, action_no: 18 - i, op: 'insert'}))];
  assert.deepEqual(sessionWrites(rows, 'current', indexSections([section])), [
    {action: 22, labels: ['Quick check · 1.1', 'Answer pinned to p. 6'], undoable: true},
    {action: 21, labels: ['Crash · 1.1'], undoable: true},
  ]);
});

test('a long selection cannot silently save a highlight for just its 500-character excerpt', () => {
  const text = '🌱'.repeat(648);
  const long = {...passage, text, anchor: {...passage.anchor, exact: '🌱'.repeat(500), start: 10, end: 658}};
  assert.equal(canHighlightPassage(long), false);
  assert.equal(canHighlightPassage({...long, text: undefined}), false);
  assert.equal(canHighlightPassage({...long, text: '🌱'.repeat(500), anchor: {...long.anchor, end: 510}}), true);
});

test('card field limits count Unicode characters and accept the database boundary', () => {
  assert.deepEqual(cardFieldLimits('🌱'.repeat(1501), 'x'.repeat(3001)), {front: true, back: true});
  assert.deepEqual(cardFieldLimits('🌱'.repeat(1500), 'x'.repeat(3000)), {front: false, back: false});
  assert.deepEqual(cardFieldLimits('  ' + 'x'.repeat(1500) + '  ', '\n' + '🌱'.repeat(3000) + '\n'), {front: false, back: false});
});

test('standalone writes remain visible without inventing provenance absent from the connector journal', () => {
  const base = {op: 'insert', section: section.id, previous_section: null, handoff: null, layer: null,
    cleared: null, turn_state: null, page: null, actions: {created_at: waiting('1').requested_at}};
  // A handoff-authorized standalone write and an independent one have exactly
  // the same public journal fields. Both appear as recent book updates.
  const rows = [
    {...base, action_no: 31, table_name: 'reader_figures'},
    {...base, action_no: 32, table_name: 'reader_checks'},
    {...base, action_no: 33, table_name: 'reader_plans'},
  ];
  const index = indexSections([section]);
  assert.deepEqual(sessionWrites(rows, 'current', index), []);
  assert.deepEqual(recentBookWrites(rows, 'current', index), [
    {action: 31, labels: ['Figure · 1.1'], undoable: false},
    {action: 32, labels: ['Quick check · 1.1'], undoable: false},
    {action: 33, labels: ['Crash plan'], undoable: false},
  ]);
  const reply = {...base, action_no: 31, table_name: 'reader_turns', turn_state: 'answered'};
  assert.deepEqual(recentBookWrites([...rows, reply], 'current', index).map(write => write.action), [32, 33]);
});

test('layer clears cannot borrow the content author’s handoff to claim a clearing chat or session Undo', () => {
  const authored = {action_no: 40, table_name: 'reader_layers', op: 'insert', section: section.id,
    previous_section: null, handoff: 'current', layer: 'explained', cleared: 'false', turn_state: null, page: null,
    actions: {created_at: waiting('1').requested_at}};
  // Both clear call paths retain handoff_id from the authored layer. Neither
  // public row proves which chat issued the later clear.
  const attachedClear = {...authored, action_no: 41, op: 'update', cleared: 'true'};
  const independentClear = {...attachedClear, action_no: 42, layer: 'crash'};
  const figure = {...independentClear, table_name: 'reader_figures', handoff: null, cleared: null, layer: null};
  const rows = [authored, attachedClear, independentClear, figure];
  const index = indexSections([section]);
  assert.deepEqual(sessionWrites(rows, 'current', index), [{action: 40, labels: ['Explained · 1.1'], undoable: true}]);
  assert.deepEqual(recentBookWrites(rows, 'current', index), [
    {action: 41, labels: ['Explained cleared · 1.1'], undoable: false},
    {action: 42, labels: ['Crash cleared · 1.1', 'Figure · 1.1'], undoable: false},
  ]);
});

test('the SQL connector fixture separates attached and independent standalone writes and clears by the action’s grant', async () => {
  const {fakeReaderConnector} = await import('../e2e/reader/ask-connector.ts');
  const connector = fakeReaderConnector('book', section.id, 'elsewhere');
  try {
    let route;
    await connector.install({route: async (_path, handler) => {route = handler;}});
    const request = (rest, body) => route({
      request: () => ({url: () => 'https://example.invalid/rest/v1/' + rest, postDataJSON: () => body,
        headers: () => ({}), method: () => body ? 'POST' : 'GET'}),
      fulfill: async response => response.json, fallback: async () => assert.fail('Unexpected fixture route'),
    });
    const share = await request('rpc/reader_handoff_command', {p: {operation: 'start', sourceId: 'book'}});
    connector.attach();
    connector.standaloneWrite('reader_figures', connector.code);
    connector.standaloneWrite('reader_checks');
    assert.throws(() => connector.standaloneWrite('reader_plans', 'invalid-code'), /handoff unavailable/);
    const standalone = await request('action_changes?actions.tool=eq.study');
    assert.equal(standalone.length, 2);
    assert.ok(standalone.every(row => row.handoff === null));
    const index = indexSections([section]);
    assert.deepEqual(sessionWrites(standalone, share.id, index), [
      {action: 90, labels: ['Figure · 1.1'], undoable: true},
    ]);
    assert.deepEqual(recentBookWrites(standalone, share.id, index).map(write => write.labels), [['Quick check']]);

    const command = newAsk('book', passage, 'Explain this passage.', 'turn');
    await request('rpc/reader_handoff_ask', {p: command, p_intent: 'explain'});
    connector.reply('turn');
    const journal = await request('action_changes?actions.tool=eq.study');
    const reply = sessionWrites(journal, share.id, index).find(write => write.labels.some(label => label.startsWith('Answer pinned')));
    assert.deepEqual(reply.labels, ['Answer pinned to p. 6', 'Figure · 1.1', 'Quick check · 1.1']);
    assert.deepEqual(recentBookWrites(journal, share.id, index).map(write => write.labels), [['Quick check']]);

    connector.clearLayer('explained', connector.code);
    connector.clearLayer('crash');
    const cleared = await request('action_changes?actions.tool=eq.study');
    const clearRows = cleared.filter(row => row.cleared === 'true');
    assert.equal(clearRows.length, 2);
    assert.ok(clearRows.every(row => row.handoff === share.id));
    assert.deepEqual(sessionWrites(cleared, share.id, index).filter(write => write.labels.some(label => label.includes('cleared'))), [
      {action: 92, labels: ['Explained cleared · 1.1'], undoable: true},
    ]);
    assert.deepEqual(recentBookWrites(cleared, share.id, index).filter(write => write.labels.some(label => label.includes('cleared'))), [
      {action: 93, labels: ['Crash cleared · 1.1'], undoable: false},
    ]);
  } finally {connector.close();}
});

test('Library coverage follows writes and undo across both generated layers', () => {
  const sections = [
    {id: 'a', parentId: null, kind: 'chapter'}, {id: 'as', parentId: 'a', kind: 'section'},
    {id: 'b', parentId: null, kind: 'chapter'}, {id: 'bs1', parentId: 'b', kind: 'section'},
    {id: 'bs2', parentId: 'b', kind: 'section'},
  ].map((row, ord) => ({...row, ord, sourceId: 'book', title: row.id}));
  const layers = [
    {sectionId: 'as', layer: 'explained'}, {sectionId: 'a', layer: 'crash'},
    {sectionId: 'bs1', layer: 'crash'}, {sectionId: 'bs2', layer: 'crash'},
  ].map(row => ({...row, author: 'claude', stale: false}));
  const data = {sources: [{id: 'book', filename: 'algebra.tex', title: 'Algebra', pageCount: 10}],
    sections, progress: [], positions: []};
  const coverage = rows => libraryBooks({...data, layers: rows}).books[0].preparation;
  assert.deepEqual(coverage([]), {total: 2, explained: 0, crash: 0, next: 1});
  assert.deepEqual(coverage(layers), {total: 2, explained: 1, crash: 2, next: 2});
  assert.deepEqual(coverage(layers.filter(row => row.sectionId !== 'bs2')),
    {total: 2, explained: 1, crash: 1, next: 2});
  assert.deepEqual(coverage(layers.map(row => ({...row, stale: true}))),
    {total: 2, explained: 0, crash: 0, next: 1});
});
