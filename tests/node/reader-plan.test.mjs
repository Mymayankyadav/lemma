import assert from 'node:assert/strict';
import {execFileSync} from 'node:child_process';
import {existsSync} from 'node:fs';
import {createRequire, registerHooks} from 'node:module';
import {pathToFileURL} from 'node:url';
import test from 'node:test';

// Node 24 strips the repository's TypeScript. Resolve its bundler-style imports
// so the same modules can also be checked with existing packages supplied through NODE_PATH.
const require = createRequire(import.meta.url);
const markedUrl = pathToFileURL(require.resolve('marked')).href;
const validationUrl = new URL('../../src/pdf/validate.ts', import.meta.url).href;
let katexUrl;
try {katexUrl = pathToFileURL(require.resolve('katex')).href;}
catch {
  // These cases exercise reference resolution, not mathematical rendering.
  katexUrl = 'data:text/javascript,export class ParseError extends Error {} export default {};';
}
registerHooks({resolve(specifier, context, nextResolve) {
  if (specifier === 'marked') return nextResolve(markedUrl, context);
  if (specifier === 'katex') return nextResolve(katexUrl, context);
  if (specifier.startsWith('.') && context.parentURL?.startsWith('file:')) {
    const source = new URL(specifier + '.ts', context.parentURL);
    if (existsSync(source)) return nextResolve(source.href, context);
    if (source.href === validationUrl) return {url: validationUrl, shortCircuit: true};
  }
  return nextResolve(specifier, context);
}, load(url, context, nextLoad) {
  // Read the original tracked module when the constrained checkout is sparse.
  if (url === validationUrl && !existsSync(new URL(url))) return {format: 'module-typescript', shortCircuit: true,
    source: execFileSync('git', ['show', 'HEAD:src/pdf/validate.ts'], {encoding: 'utf8'})};
  return nextLoad(url, context);
}});

const {buildPlanBlocks, replanBlocks, planBudget, planReadingLayer, planLayerSections, applyPlanProgress, countSectionTheorems, currentPlanBlock, finishPlanReading} =
  await import('../../src/features/reader/plan/planner.ts');
const {createPlanCommands} = await import('../../src/features/reader/plan/planCommands.ts');
const {LemmaError} = await import('../../src/data/api.ts');
const {examSectionIds} = await import('../../src/features/reader/plan/examSections.ts');
const {blockHasQuickCheck, cacheCheckAnswer, canSaveCheckAnswer, checkForPlanBlock, isCheckAnswerCorrect,
  isQuickCheckComplete, makeCheckParagraphLinks, planChecksMissing} =
  await import('../../src/features/reader/plan/quickCheckModel.ts');
const {DocumentBuilder} = await import('../../src/reader/doc/document.ts');
const {buildMarkdown} = await import('../../src/reader/doc/markdown.ts');
const {buildLatex} = await import('../../src/reader/doc/latex.ts');
const {registerPlanNavigationCases} = await import('../unit/reader/plan/navigation-fixture.ts');
registerPlanNavigationCases(test);

const id = n => '88888888-8888-4888-8888-' + String(n).padStart(12, '0');
const now = Date.parse('2026-12-06T10:00:00Z');
const section = (n, extra = {}) => ({id: id(n), parentId: null, ord: n, kind: 'section',
  title: 'Section ' + n, label: String(n), minutes: {original: 30, explained: 15, crash: 10}, ...extra});
const progress = (n, layer, state, seconds = 0) => ({sectionId: id(n), layer, state, seconds});
const plan = blocks => ({id: id(99), source_id: id(90), version: 7, goal: 'skim',
  ends_at: new Date(now + 120 * 60_000).toISOString(), minutes: 120, exam_id: null, blocks});
const draft = () => {const {id: _, source_id: __, version: ___, ...value} = plan(buildPlanBlocks({sections: [section(1)], minutes: 120})); return value;};

test('two hours and an equivalent end time create the same bounded budget', () => {
  const budget = planBudget({hours: 2}, now);
  assert.equal(budget.minutes, 120);
  assert.deepEqual(planBudget({endsAt: budget.ends_at}, now), budget);
  for (const hours of [0, -1, Infinity, NaN]) assert.equal(planBudget({hours}, now), null);
  assert.equal(planBudget({endsAt: 'not a date'}, now), null);
  assert.equal(planBudget({endsAt: new Date(now - 1).toISOString()}, now), null);
});

test('the reading layer falls back through actual available content', () => {
  assert.deepEqual(planReadingLayer(section(1)), {layer: 'crash', minutes: 10});
  assert.deepEqual(planReadingLayer(section(1, {availableLayers: ['original', 'explained']})), {layer: 'explained', minutes: 15});
  assert.deepEqual(planReadingLayer(section(1, {availableLayers: ['original']})), {layer: 'original', minutes: 30});
  assert.equal(planReadingLayer(section(1, {minutes: {crash: NaN, original: 0}})), null);
});

test('exam sections precede theorem-rich sections and every generated budget respects 40 blocks', () => {
  const sections = [section(1), section(2, {theoremCount: 4}), section(3, {theoremCount: 1})];
  assert.deepEqual(buildPlanBlocks({sections, minutes: 30, examSectionIds: [id(3)]}).map(block => block.id), [id(3), id(2), id(1)]);
  const large = Array.from({length: 130}, (_, i) => section(i + 1, {minutes: {crash: (i % 13) + .1}, theoremCount: i % 5}));
  for (let budget = 1; budget <= 240; budget++) {
    const blocks = buildPlanBlocks({sections: large, minutes: budget});
    assert.ok(blocks.length <= 40);
    assert.ok(blocks.reduce((sum, block) => sum + block.minutes, 0) <= budget);
    assert.equal(new Set(blocks.map(block => block.id)).size, blocks.length);
    assert.ok(blocks.every(block => Number.isInteger(block.minutes) && block.minutes >= 1));
  }
});

test('replan uses time left, excludes skipped and completed work, and preserves checked blocks and answers', () => {
  const sections = Array.from({length: 6}, (_, i) => section(i + 1));
  const original = plan(buildPlanBlocks({sections, minutes: 120}));
  original.blocks[0].state = 'skipped';
  original.blocks[1].state = 'done';
  original.blocks[5].check_id = id(500);
  const revised = replanBlocks({sections, plan: original, nowMs: now + 95 * 60_000});
  const active = revised.filter(block => ['todo', 'doing'].includes(block.state));
  assert.ok(active.reduce((sum, block) => sum + block.minutes, 0) <= 25);
  assert.ok(active.every(block => ![id(1), id(2)].includes(block.id)));
  assert.equal(revised.find(block => block.id === id(1)).state, 'skipped');
  assert.equal(revised.find(block => block.id === id(2)).state, 'done');
  assert.equal(revised.find(block => block.id === id(6)).check_id, id(500));
  assert.equal(revised.find(block => block.id === id(6)).state, 'skipped');
  const expired = replanBlocks({sections, plan: original, nowMs: now + 125 * 60_000});
  assert.equal(expired.filter(block => ['todo', 'doing'].includes(block.state)).length, 0);
});

test('recorded progress reduces remaining work and finishes the matching block', () => {
  const sections = [section(1), section(2)];
  const readings = [progress(1, 'crash', 'reading', 300), progress(2, 'original', 'done')];
  const blocks = buildPlanBlocks({sections, minutes: 5, progress: readings});
  assert.equal(blocks.length, 1);
  assert.equal(blocks[0].minutes, 5);
  assert.equal(blocks[0].state, 'doing');
  assert.equal(applyPlanProgress(blocks, [progress(1, 'crash', 'done')])[0].state, 'done');
  assert.equal(countSectionTheorems('**Theorem 1.** A fact.\n\nLemma 2: Another fact.\nThis theorem is discussed in prose.'), 2);
});

test('exam blueprint references match exact labels or names and stay within the book', () => {
  const sections = [section(1, {title: 'Cauchy theorem'}), section(2, {title: 'Compactness'})];
  assert.deepEqual(examSectionIds(sections, [{key: 'a', title: 'Review Cauchy theorem', marks: 5}], id(90)), [id(1)]);
  assert.deepEqual(examSectionIds(sections, [{key: 'b', title: 'Proof', section: '2', marks: 5}], id(90)), [id(2)]);
  assert.deepEqual(examSectionIds(sections, [{key: 'c', title: 'Cauchy theorem', source: id(91), marks: 5}], id(90)), []);
  assert.deepEqual(examSectionIds(sections, [{key: 'd', title: 'Review section 1.2', marks: 5}], id(90)), []);
});

const question = (kind, answer, anchor = {exact: 'A useful fact.', prefix: '', suffix: ''}) => ({
  id: 'q1', kind, prompt: 'Which statement holds?', options: ['A', 'B', 'C'], answer,
  explanation: 'Use the condition in the cited paragraph.', anchor,
});
const paragraph = (id, text, extra = {}) => ({id, type: 'paragraph', content: [{type: 'text', text}], ...extra});

test('one-choice answers distinguish a valid wrong answer from a correct answer', () => {
  const check = question('mcq', 'B');
  assert.equal(canSaveCheckAnswer(check, 'A'), true);
  assert.equal(isCheckAnswerCorrect(check, 'A'), false);
  assert.equal(isCheckAnswerCorrect(check, 'B'), true);
  assert.equal(canSaveCheckAnswer(check, 'unknown'), false);
});

test('several-choice answers compare complete sets and reject missing or duplicate choices', () => {
  const check = question('msq', ['A', 'C']);
  assert.equal(isCheckAnswerCorrect(check, ['C', 'A']), true);
  assert.equal(isCheckAnswerCorrect(check, ['A']), false);
  assert.equal(isCheckAnswerCorrect(check, ['A', 'B', 'C']), false);
  assert.equal(canSaveCheckAnswer(check, ['A', 'A']), false);
  assert.equal(canSaveCheckAnswer(check, []), false);
});

test('short answers normalize spaces but preserve mathematical case', () => {
  const check = question('short', 'A = B');
  assert.equal(isCheckAnswerCorrect(check, '  A   = B  '), true);
  assert.equal(isCheckAnswerCorrect(check, 'a = b'), false);
  assert.equal(canSaveCheckAnswer(check, ' '), false);
});

test('a wrong-answer link locates the exact nested paragraph across block sections', () => {
  const link = makeCheckParagraphLinks(id(90), [
    {sectionId: id(1), blocks: [paragraph('p1', 'Another fact.')]},
    {sectionId: id(2), blocks: [{id: 'proof', type: 'proof', blocks: [paragraph('p2', 'A useful fact.')]}]},
  ]);
  assert.equal(link(question('mcq', 'A')), `/read/${id(90)}/${id(2)}?layer=original&anchor=p2`);
});

test('quote context disambiguates repeated passages and missing quotes never invent a link', () => {
  const link = makeCheckParagraphLinks(id(90), [{sectionId: id(1), blocks: [
    paragraph('p1', 'First. A useful fact. End.'), paragraph('p2', 'Second. A useful fact. End.'),
  ]}]);
  const anchor = {exact: 'A useful fact.', prefix: 'Second.', suffix: 'End.'};
  assert.match(link(question('mcq', 'A', anchor)), /anchor=p2$/);
  assert.equal(link(question('mcq', 'A')), null);
  assert.equal(link(question('mcq', 'A', {exact: 'Missing.', prefix: '', suffix: ''})), null);
});

test('page hints disambiguate matching paragraphs without opening the PDF overlay', () => {
  const link = makeCheckParagraphLinks(id(90), [{sectionId: id(1), blocks: [
    paragraph('page-one', 'A useful fact.', {page: 1}), paragraph('page-two', 'A useful fact.', {page: 2}),
  ]}]);
  const target = link(question('mcq', 'A', {exact: 'A useful fact.', prefix: '', suffix: '', page: 2}));
  assert.match(target, /anchor=page-two$/);
  assert.equal(new URLSearchParams(target.split('?')[1]).has('page'), false);
});

test('a quote found in Crash links back to Crash rather than losing its paragraph', () => {
  const link = makeCheckParagraphLinks(id(90), [
    {sectionId: id(1), layer: 'original', blocks: [paragraph('original', 'The full proof.')]},
    {sectionId: id(1), layer: 'crash', blocks: [paragraph('crash', 'A useful fact.')]},
  ], 'crash');
  assert.match(link(question('mcq', 'A')), /layer=crash&anchor=crash$/);
});

function storeFixture(transport) {
  let sequence = 1000;
  let valid = true;
  const sent = [];
  const service = createPlanCommands({
    newId: () => id(sequence++),
    identity: () => ({key: 'fixture-owner-session', verify() {if (!valid) throw new Error('Account changed');}}),
    command: async input => {
      sent.push(structuredClone(input));
      return transport(input, sent.length);
    },
  });
  return {service, sent, switchAccount: () => {valid = false;}};
}
const success = (command, version = 11) => ({operationId: command.operationId, status: 'ok', actionNo: 1,
  changed: [{id: command.target.id ?? id(700), version}]});

test('a response lost after create is retried with the original operation and plan ID', async () => {
  const fixture = storeFixture(async (command, attempt) => {
    if (attempt === 1) throw new Error('Response lost');
    return success(command);
  });
  const value = draft();
  await assert.rejects(fixture.service.create(id(90), value), /Response lost/);
  const saved = await fixture.service.create(id(90), value);
  assert.deepEqual(fixture.sent[0], fixture.sent[1]);
  assert.equal(saved.id, fixture.sent[0].target.id);
  assert.equal(saved.version, 11);
});

test('an uncertain save cannot be silently replaced by different content', async () => {
  const fixture = storeFixture(async () => {throw new Error('Response lost');});
  const value = draft();
  await assert.rejects(fixture.service.create(id(90), value));
  await assert.rejects(fixture.service.create(id(90), {...value, minutes: 90}), /Retry the previous save/);
  assert.equal(fixture.sent.length, 1);
});

test('an incomplete success receipt also retains the original create identity', async () => {
  const fixture = storeFixture(async (command, attempt) => attempt === 1
    ? {...success(command), changed: []} : success(command));
  const value = draft();
  await assert.rejects(fixture.service.create(id(90), value), /could not be confirmed/);
  await fixture.service.create(id(90), value);
  assert.deepEqual(fixture.sent[0], fixture.sent[1]);
});

test('conflicts keep the saved plan intact and never retry with a newer version', async () => {
  const fixture = storeFixture(async command => ({status: 'conflict', operationId: command.operationId,
    actionNo: null, changed: [], conflict: {currentVersion: 12}}));
  const original = plan(buildPlanBlocks({sections: [section(1)], minutes: 120}));
  const unchanged = structuredClone(original);
  await assert.rejects(fixture.service.update(original, {blocks: [{...original.blocks[0], state: 'skipped'}]}), /changed on another device/);
  assert.deepEqual(original, unchanged);
  assert.equal(fixture.sent.length, 1);
  assert.equal(fixture.sent[0].expectedVersion, 7);
});

test('answers carry their exact saved version and retain their data', async () => {
  const fixture = storeFixture(async command => success(command, 21));
  const previous = {id: id(700), source_id: id(90), check_id: id(500), question_id: 'q1', answer: 'A', version: 14};
  const saved = await fixture.service.answer(id(90), id(500), 'q1', ['B', 'C'], previous);
  assert.equal(fixture.sent[0].expectedVersion, 14);
  assert.deepEqual(fixture.sent[0].target, {source_id: id(90), check_id: id(500), question_id: 'q1'});
  assert.deepEqual(saved.answer, ['B', 'C']);
  assert.equal(saved.version, 21);
  await assert.rejects(fixture.service.answer(id(90), id(501), 'q1', 'B', previous), /different question/);
  assert.equal(fixture.sent.length, 1);
});

test('answer retries keep the original envelope after a refresh observes the committed answer', async () => {
  const fixture = storeFixture(async (command, attempt) => {
    if (attempt === 1) throw new Error('Response lost after commit');
    return success(command, 21);
  });
  await assert.rejects(fixture.service.answer(id(90), id(500), 'q1', 'B'));
  const refreshed = {id: id(700), source_id: id(90), check_id: id(500), question_id: 'q1', answer: 'B', version: 21};
  const saved = await fixture.service.answer(id(90), id(500), 'q1', 'B', refreshed);
  assert.deepEqual(fixture.sent[0], fixture.sent[1]);
  assert.equal(saved.version, 21);
});

test('an account switch discards the response before it can enter this plan cache', async () => {
  const fixture = storeFixture(async command => {fixture.switchAccount(); return success(command);});
  await assert.rejects(fixture.service.create(id(90), draft()), /Account changed/);
});

test('the current block respects exam priority when a later section was already started', () => {
  const blocks = buildPlanBlocks({sections: [section(1), section(2)], minutes: 25,
    examSectionIds: [id(2)], progress: [progress(1, 'crash', 'reading', 60)]});
  assert.equal(blocks[1].state, 'doing');
  assert.equal(currentPlanBlock(blocks).id, id(2));
  assert.equal(currentPlanBlock([{...blocks[0], state: 'done'}, blocks[1]]).id, id(1));
});

test('replan can replace an unchecked group with a fitting exam section without duplicate IDs', () => {
  const sections = [section(1, {minutes: {original: 8}}), section(2, {minutes: {original: 8}})];
  const grouped = {id: id(1), title: 'Both sections', section_ids: [id(1), id(2)], minutes: 16, state: 'todo'};
  const original = plan([grouped]);
  const replanTime = now + 110 * 60_000;
  const revised = replanBlocks({sections, plan: original, nowMs: replanTime, examSectionIds: [id(1)]});
  const replacementId = 'replan:' + JSON.stringify([id(1), grouped.id, replanTime]);
  assert.deepEqual(revised.map(block => [block.id, block.section_ids, block.minutes, block.state]), [[replacementId, [id(1)], 8, 'todo']]);
  assert.notEqual(revised[0].id, grouped.id, 'a replacement must not reuse its removed group identity');
  const enoughTime = replanBlocks({sections, plan: original, nowMs: now, examSectionIds: [id(1)]});
  assert.equal(new Set(enoughTime.map(block => block.id)).size, enoughTime.length);
  assert.deepEqual(enoughTime[0].section_ids, grouped.section_ids);
  const checked = replanBlocks({sections, plan: plan([{...grouped, check_id: id(500)}]),
    nowMs: now + 110 * 60_000, examSectionIds: [id(1)]});
  assert.deepEqual(checked, [{...grouped, check_id: id(500), state: 'skipped'}]);
});

test('source Markdown and TeX quotes resolve to rendered inline paragraphs without losing math case or subscripts', () => {
  const rendered = {id: 'formatted', type: 'paragraph', content: [
    {type: 'text', text: 'The '}, {type: 'strong', content: [{type: 'text', text: 'index'}]},
    {type: 'text', text: ' of '}, {type: 'math', tex: 'z'}, {type: 'text', text: ' is 2.'},
  ]};
  const link = makeCheckParagraphLinks(id(90), [{sectionId: id(1), blocks: [rendered,
    paragraph('math', 'The value of x_1 is A_B.'), paragraph('code', 'Use literal_a_b.')]}]);
  const quote = exact => question('mcq', 'A', {exact, prefix: '', suffix: ''});
  assert.match(link(quote('The **index** of $z$ is 2.')), /anchor=formatted$/);
  assert.match(link(quote('The \\textbf{index} of \\(z\\) is 2.')), /anchor=formatted$/);
  assert.match(link(quote('The _value_ of **$x_1$** is $A_B$.')), /anchor=math$/);
  assert.match(link(quote('Use `literal_a_b`.')), /anchor=code$/);
  assert.equal(link(quote('The value of $x_1$ is $a_b$.')), null);
});

test('formatted quote context distinguishes repeated paragraphs but never invents an ambiguous link', () => {
  const link = makeCheckParagraphLinks(id(90), [{sectionId: id(1), blocks: [
    paragraph('first', 'First. The index of z is 2. End.'),
    paragraph('second', 'Second. The index of z is 2. End.'),
  ]}]);
  const anchor = {exact: 'The **index** of $z$ is 2.', prefix: '**Second.**', suffix: 'End.', start: 100, end: 130};
  assert.match(link(question('mcq', 'A', anchor)), /anchor=second$/);
  assert.equal(link(question('mcq', 'A', {...anchor, prefix: ''})), null);
});

test('a remounted plan recovers its original write even when its form and deadline are gone', async () => {
  const fixture = storeFixture(async (command, attempt) => {
    if (attempt === 1) throw new Error('Response lost');
    return success(command);
  });
  await assert.rejects(fixture.service.create(id(90), draft()));
  assert.equal(fixture.service.pendingPlan(id(91)), null);
  const recovery = fixture.service.pendingPlan(id(90));
  assert.ok(recovery);
  const saved = await recovery.retry();
  assert.deepEqual(fixture.sent[0], fixture.sent[1]);
  assert.equal(saved.id, fixture.sent[0].target.id);
  assert.equal(fixture.service.pendingPlan(id(90)), null);
  await fixture.service.create(id(90), {...draft(), minutes: 90});
  assert.notEqual(fixture.sent[2].operationId, fixture.sent[0].operationId);
});

test('a remounted check recovers the immutable submitted answer and retries its exact envelope', async () => {
  const fixture = storeFixture(async (command, attempt) => {
    if (attempt === 1) throw new Error('Response lost');
    return success(command);
  });
  await assert.rejects(fixture.service.answer(id(90), id(500), 'q1', ['B', 'C']));
  const recovered = fixture.service.pendingAnswer(id(90), id(500), 'q1');
  assert.deepEqual(recovered.answer, ['B', 'C']);
  recovered.answer.push('A');
  assert.deepEqual(fixture.service.pendingAnswer(id(90), id(500), 'q1').answer, ['B', 'C']);
  assert.equal(fixture.service.pendingAnswer(id(90), id(501), 'q1'), undefined);
  assert.deepEqual((await recovered.retry()).answer, ['B', 'C']);
  assert.deepEqual(fixture.sent[0], fixture.sent[1]);
  assert.equal(fixture.service.pendingAnswer(id(90), id(500), 'q1'), undefined);
});

test('a definitive command rejection permits a corrected plan and answer without an uncertain retry', async () => {
  for (const code of ['not_found', 'invalid', 'conflict', 'auth', 'not_implemented']) {
    const fixture = storeFixture(async (command, attempt) => {
      if (attempt === 1 || attempt === 3) throw new LemmaError(code, 'Command rejected');
      return success(command);
    });
    await assert.rejects(fixture.service.create(id(90), {...draft(), exam_id: id(800)}), /Command rejected/);
    assert.equal(fixture.service.pendingPlan(id(90)), null);
    await fixture.service.create(id(90), draft());
    assert.notEqual(fixture.sent[0].operationId, fixture.sent[1].operationId);
    await assert.rejects(fixture.service.answer(id(90), id(500), 'q1', 'A'));
    assert.equal(fixture.service.pendingAnswer(id(90), id(500), 'q1'), undefined);
    await fixture.service.answer(id(90), id(500), 'q1', 'B');
    assert.equal(fixture.sent[3].patch.answer, 'B');
  }
});

test('an old create response cannot clear a newer create awaiting confirmation', async () => {
  let releaseFirst, releaseSecond;
  const firstReply = new Promise(resolve => {releaseFirst = resolve;});
  const secondReply = new Promise(resolve => {releaseSecond = resolve;});
  const fixture = storeFixture(async (command, attempt) => {
    if (attempt === 1) await firstReply;
    if (attempt === 3) {
      await secondReply;
      throw new Error('Second response lost after commit');
    }
    return success(command, attempt === 1 || attempt === 2 ? 11 : 12);
  });
  const first = fixture.service.create(id(90), draft());
  await fixture.service.pendingPlan(id(90)).retry();
  const nextDraft = {...draft(), minutes: 90};
  const second = fixture.service.create(id(90), nextDraft);
  releaseFirst();
  await first;
  assert.ok(fixture.service.pendingPlan(id(90)), 'the later envelope must survive the earlier response');
  releaseSecond();
  await assert.rejects(second, /Second response lost/);
  await fixture.service.create(id(90), nextDraft);
  assert.deepEqual(fixture.sent[2], fixture.sent[3]);
  assert.equal(new Set(fixture.sent.map(command => command.operationId)).size, 2);
  assert.equal(new Set(fixture.sent.map(command => command.target.id)).size, 2);
});

test('an old answer receipt preserves a newer saved answer and its incorrect grading state', () => {
  const response = {id: id(700), source_id: id(90), check_id: id(500), question_id: 'q1', answer: 'B', version: 7};
  const newer = {...response, answer: 'A', version: 9};
  const existing = [newer];
  const merged = cacheCheckAnswer(existing, response);
  assert.equal(merged, existing);
  assert.equal(isCheckAnswerCorrect(question('mcq', 'B'), merged[0].answer), false);
  assert.equal(cacheCheckAnswer(existing, {...response, version: 10})[0].answer, 'B');
  assert.equal(cacheCheckAnswer(existing, {...response, version: 9}), existing);
});

test('connector Markdown links and padded code resolve through the reader parser to exact paragraphs', () => {
  const link = makeCheckParagraphLinks(id(90), [{sectionId: id(1), blocks: [
    {id: 'definition', type: 'paragraph', content: [{type: 'text', text: 'See '},
      {type: 'link', href: 'https://en.wikipedia.org/wiki/Ring_(mathematics)', content: [{type: 'text', text: 'the definition'}]},
      {type: 'text', text: ' for details.'}]},
    {id: 'run', type: 'paragraph', content: [{type: 'text', text: 'Run '}, {type: 'code', text: 'check'}, {type: 'text', text: '.'}]},
  ]}]);
  const quote = exact => question('mcq', 'A', {exact, prefix: '', suffix: ''});
  assert.match(link(quote('See [the definition](<https://en.wikipedia.org/wiki/Ring_(mathematics)>) for details.')), /anchor=definition$/);
  assert.match(link(quote('Run ` check `.')), /anchor=run$/);
});

test('refined theorem blocks load layer availability outside the contents and replan at the real reading time', () => {
  const sections = [section(1, {kind: 'chapter', minutes: {original: 30}}),
    section(2, {kind: 'theorem', parentId: id(1), minutes: {original: 20, explained: 8, crash: 2}})];
  const saved = plan([{id: id(2), title: 'Theorem', section_ids: [id(2)], minutes: 20, state: 'doing'}]);
  assert.deepEqual(planLayerSections(sections, []).map(row => row.id), [id(1)]);
  const reads = planLayerSections(sections, [saved]);
  assert.deepEqual(reads.map(row => row.id), [id(1), id(2)]);
  for (const row of reads) row.availableLayers = ['original'];
  assert.deepEqual(planReadingLayer(sections[1]), {layer: 'original', minutes: 20});
  assert.equal(replanBlocks({sections, plan: saved, nowMs: now + 115 * 60_000})[0].state, 'skipped');
});

test('paragraph links prefer the only matching paragraph over a repeated heading in either layer', () => {
  const builder = new DocumentBuilder('markdown');
  buildMarkdown('# Compactness\n\nCompactness gives a finite subcover.', builder);
  const blocks = builder.finish().sections.flatMap(section => section.blocks);
  const cited = question('mcq', 'A', {exact: 'Compactness', prefix: '', suffix: ''});
  const link = makeCheckParagraphLinks(id(90), [{sectionId: id(1), layer: 'crash', blocks}], 'crash');
  assert.match(link(cited), /layer=crash&anchor=block-2$/);
  const across = makeCheckParagraphLinks(id(90), [
    {sectionId: id(1), layer: 'crash', blocks: [blocks[0]]},
    {sectionId: id(1), layer: 'original', blocks: [blocks[1]]},
  ], 'crash');
  assert.match(across(cited), /layer=original&anchor=block-2$/);
  const equation = makeCheckParagraphLinks(id(90), [{sectionId: id(1), blocks: [{id: 'equation', type: 'equation', tex: 'x_1=2'}]}]);
  assert.match(equation(question('mcq', 'A', {exact: '$x_1=2$', prefix: '', suffix: ''})), /anchor=equation$/);
});

test('a recovered answer retains its operation after settlement and cannot overwrite a newer answer', async () => {
  let release;
  const delayed = new Promise(resolve => {release = resolve;});
  const receipts = new Map();
  let stored = {id: id(700), source_id: id(90), check_id: id(500), question_id: 'q1', answer: 'C', version: 1};
  const fixture = storeFixture(async command => {
    if (receipts.has(command.operationId)) return receipts.get(command.operationId);
    assert.equal(command.expectedVersion, stored.version);
    stored = {...stored, answer: command.patch.answer, version: stored.version + 1};
    const receipt = success(command, stored.version);
    receipts.set(command.operationId, receipt);
    await delayed;
    return receipt;
  });
  const original = fixture.service.answer(id(90), id(500), 'q1', 'A', stored);
  const recovery = fixture.service.pendingAnswer(id(90), id(500), 'q1');
  release();
  await original;
  assert.equal(fixture.service.pendingAnswer(id(90), id(500), 'q1'), undefined);
  stored = {...stored, answer: 'B', version: 3};
  const current = [stored];
  const replay = await recovery.retry();
  assert.deepEqual(fixture.sent[0], fixture.sent[1]);
  assert.equal(stored.answer, 'B');
  assert.equal(stored.version, 3);
  assert.equal(cacheCheckAnswer(current, replay), current);
});

test('a historical correct receipt cannot complete a check until authoritative answers have refreshed', () => {
  const check = {id: id(500), source_id: id(90), plan_id: id(99), block_id: id(1), section_id: null, version: 1,
    questions: [question('mcq', 'B')]};
  const historical = {id: id(700), source_id: id(90), check_id: id(500), question_id: 'q1', answer: 'B', version: 7};
  assert.equal(isQuickCheckComplete(check, [historical], true), false);
  assert.equal(isQuickCheckComplete(check, [{...historical, answer: 'A', version: 8}], false), false);
  assert.equal(isQuickCheckComplete(check, [], false), false); // The answer was undone.
  assert.equal(isQuickCheckComplete(check, [{...historical, version: 9}], false), true);
});

test('a known check reference cannot be treated as unchecked when its snapshot row is missing', () => {
  const block = {id: id(1), title: 'Study', section_ids: [id(1)], minutes: 10, state: 'doing', check_id: id(500)};
  const saved = plan([block]);
  const stale = {id: id(501), source_id: id(90), plan_id: saved.id, block_id: block.id, section_id: null,
    version: 1, questions: [question('mcq', 'B')]};
  assert.equal(blockHasQuickCheck(block, [], saved.id), true);
  assert.equal(checkForPlanBlock(block, [stale], saved.id), undefined);
  assert.equal(planChecksMissing([saved], [stale]), true);
  const attached = {...stale, id: id(500), version: 2};
  assert.equal(checkForPlanBlock(block, [stale, attached], saved.id), attached);
  assert.equal(planChecksMissing([saved], [attached]), false);
  assert.equal(blockHasQuickCheck({...block, check_id: null}, [], saved.id), false);
});

test('untimed imported theorem blocks keep their saved duration when replan has enough time', () => {
  const sections = [section(1, {minutes: {original: 7}}),
    section(2, {kind: 'theorem', parentId: id(1), minutes: {}})];
  for (const checked of [false, true]) {
    const saved = plan([{id: id(60), title: 'Refined theorem', section_ids: [id(2)], minutes: 5, state: 'doing',
      ...(checked ? {check_id: id(500)} : {})}]);
    const revised = replanBlocks({sections, plan: saved, nowMs: now + 108 * 60_000});
    assert.equal(revised.find(block => block.id === id(60))?.minutes, 5);
    assert.equal(revised.find(block => block.id === id(60))?.state, 'doing');
    assert.equal(revised.reduce((total, block) => total + block.minutes, 0), 12);
    if (checked) assert.equal(revised.find(block => block.id === id(60))?.check_id, id(500));
  }
});

test('a new exam review includes already read material and still prioritizes its named section', () => {
  const sections = [section(1, {minutes: {original: 20}}), section(2, {minutes: {original: 20}})];
  const readings = [progress(1, 'original', 'done', 1_200), progress(2, 'original', 'done', 1_200)];
  const blocks = buildPlanBlocks({sections, minutes: 120, progress: readings, examSectionIds: [id(2)], includeRead: true});
  assert.deepEqual(blocks.map(block => block.id), [id(2), id(1)]);
  assert.deepEqual(blocks.map(block => block.minutes), [20, 20]);
  assert.ok(blocks.every(block => block.state === 'todo'));
});

test('explicit reading completion advances only its plan block and preserves checks and skipped history', () => {
  const blocks = [
    {id: 'first', title: 'First', section_ids: [id(1)], minutes: 10, state: 'doing'},
    {id: 'checked', title: 'Checked', section_ids: [id(2)], minutes: 10, state: 'todo', check_id: id(500)},
    {id: 'group', title: 'Group', section_ids: [id(3), id(4)], minutes: 10, state: 'todo'},
    {id: 'skip', title: 'Skip', section_ids: [id(1)], minutes: 10, state: 'skipped'},
  ];
  const first = finishPlanReading(blocks, id(1));
  assert.deepEqual(first.map(block => block.state), ['done', 'doing', 'todo', 'skipped']);
  assert.equal(first[3], blocks[3]);
  const checked = finishPlanReading(first, id(2));
  assert.equal(checked[1].state, 'doing');
  assert.equal(checked[1].check_id, id(500));
  assert.equal(finishPlanReading(checked, id(3), 'group')[2].state, 'doing');
});

test('raw Markdown Unicode offsets disambiguate repeated paragraphs despite markup and blank lines', () => {
  for (const prefix of ['', 'An introduction.\n\n', '🧠 Review first.\n\n']) {
    for (const exact of ['Use **compactness** here.', 'Use compactness here.']) {
      const source = prefix + exact + '\n\n' + exact;
      const builder = new DocumentBuilder('markdown');
      buildMarkdown(source, builder);
      const blocks = builder.finish().sections.flatMap(section => section.blocks);
      const start = [...(prefix + exact + '\n\n')].length;
      const quoted = question('mcq', 'A', {exact, prefix: '', suffix: '', start, end: start + [...exact].length});
      const link = makeCheckParagraphLinks(id(90), [{sectionId: id(1), layer: 'crash', source, blocks}], 'crash');
      assert.match(link(quoted), new RegExp(`layer=crash&anchor=${blocks.at(-1).id}$`));
      assert.equal(link(question('mcq', 'A', {exact, prefix: '', suffix: ''})), null);
    }
  }
});

test('raw source offsets do not invent a paragraph when source and rendered duplicate counts disagree', () => {
  const exact = 'Use **compactness** here.';
  const source = exact + '\n\n' + exact + '\n\n' + exact;
  const blocks = [paragraph('p1', 'Use compactness here.'), paragraph('p2', 'Use compactness here.')];
  const link = makeCheckParagraphLinks(id(90), [{sectionId: id(1), layer: 'crash', source, blocks}], 'crash');
  const start = [...(exact + '\n\n')].length;
  assert.equal(link(question('mcq', 'A', {exact, prefix: '', suffix: '', start, end: start + [...exact].length})), null);
});

const {createPlanReadingJournal} = await import('../../src/features/reader/plan/planReadingJournal.ts');

function readingJournalStorage() {
  const entries = new Map();
  return {
    entries,
    getItem: key => entries.get(key) ?? null,
    setItem: (key, value) => entries.set(key, value),
    removeItem: key => entries.delete(key),
  };
}

test('a plan reading finish survives remount until the matching pending intent is acknowledged', () => {
  const storage = readingJournalStorage();
  const account = 'fixture-account-session';
  const reading = {bookId: id(90), planId: id(99), blockId: 'first', sectionId: id(1), layer: 'crash'};
  const initial = createPlanReadingJournal(storage, () => id(801));
  const old = initial.remember(account, reading);
  const reopened = createPlanReadingJournal(storage);
  assert.deepEqual(reopened.list(account, reading.bookId), [old]);
  const replacement = reopened.remember(account, reading);
  assert.notEqual(replacement.token, old.token);
  const otherBook = reopened.remember(account, {...reading, bookId: id(91)});
  const otherPlan = reopened.remember(account, {...reading, planId: id(98)});
  const otherAccount = reopened.remember('other-fixture-session', reading);

  initial.acknowledge(account, old);
  initial.acknowledge(account, {...replacement, layer: 'original'});
  assert.deepEqual(reopened.list(account, reading.bookId), [replacement, otherPlan]);
  initial.acknowledge(account, replacement);
  assert.deepEqual(reopened.list(account, reading.bookId), [otherPlan]);
  assert.deepEqual(reopened.list(account, otherBook.bookId), [otherBook]);
  assert.deepEqual(reopened.list('other-fixture-session', reading.bookId), [otherAccount]);
});

test('a malformed saved finish is reported and preserved', () => {
  const storage = readingJournalStorage();
  const journal = createPlanReadingJournal(storage);
  const account = 'fixture-account-session';
  const reading = {bookId: id(90), planId: id(99), blockId: 'first', sectionId: id(1), layer: 'crash'};
  const pending = journal.remember(account, reading);
  const [key] = storage.entries.keys();
  const invalid = JSON.stringify([{...pending, token: null}]);
  storage.setItem(key, invalid);
  assert.throws(() => journal.list(account, reading.bookId), /saved crash plan reading journal is invalid/);
  assert.throws(() => journal.remember(account, reading), /saved crash plan reading journal is invalid/);
  assert.throws(() => journal.acknowledge(account, pending), /saved crash plan reading journal is invalid/);
  assert.equal(storage.getItem(key), invalid);
});

test('saved quote context repairs a raw offset after same-length paragraphs swap', () => {
  const exact = 'Finite subcover.';
  for (const [caseA, caseB] of [['Case A.', 'Case B.'], ['**Case A.**', '**Case B.**']]) {
    const prefix = 'Case A.';
    const start = [...(caseA + ' ')].length;
    const quoted = question('mcq', 'A', {exact, prefix, suffix: '', start, end: start + [...exact].length});
    const source = `${caseB} ${exact}\n\n${caseA} ${exact}`;
    const blocks = [paragraph('first', 'Case B. ' + exact), paragraph('second', prefix + ' ' + exact)];
    const link = makeCheckParagraphLinks(id(90), [{sectionId: id(1), blocks, source}]);
    assert.equal(link(quoted), `/read/${id(90)}/${id(1)}?layer=original&anchor=second`);
  }
});

test('replan retains current-block reading completion in a checked group and reserves time for its check', () => {
  const sections = [section(1, {minutes: {original: 15}}), section(2, {minutes: {original: 15}})];
  const group = {id: 'group', title: 'Two proofs', section_ids: [id(1), id(2)], minutes: 30, state: 'doing', check_id: id(500)};
  const completed = [{...progress(1, 'original', 'done'), blockId: group.id}];
  const revised = replanBlocks({sections, plan: plan([group]), nowMs: now + 105 * 60_000, progress: completed});
  assert.deepEqual(revised, [{...group, minutes: 15}]);
  completed.push({...progress(2, 'original', 'done'), blockId: group.id});
  assert.equal(applyPlanProgress([group], completed)[0].state, 'doing');
  assert.deepEqual(replanBlocks({sections, plan: plan([group]), nowMs: now + 119 * 60_000, progress: completed}),
    [{...group, minutes: 1}]);
});

test('separate review blocks sharing a section retain their own completion and remaining reading budget', () => {
  const sections = [section(1, {minutes: {original: 15}})];
  const first = {id: 'intro', title: 'Introduction', section_ids: [id(1)], minutes: 15, state: 'doing'};
  const second = {...first, id: 'review', title: 'Review', state: 'todo'};
  const blocks = finishPlanReading([first, second], id(1), first.id);
  assert.deepEqual(blocks.map(block => block.state), ['done', 'doing']);
  const completed = [{...progress(1, 'original', 'done'), blockId: first.id}];
  assert.deepEqual(applyPlanProgress(blocks, completed).map(block => block.state), ['done', 'doing']);
  assert.deepEqual(replanBlocks({sections, plan: plan(blocks), nowMs: now + 105 * 60_000, progress: completed}), blocks);
  const notRead = replanBlocks({sections, plan: plan([first, second]), nowMs: now + 90 * 60_000});
  assert.deepEqual(notRead.map(block => block.id), [first.id, second.id]);
});

test('confirmed reading stays with its original plan block after remount and cannot finish another review', () => {
  const storage = readingJournalStorage();
  const journal = createPlanReadingJournal(storage);
  const account = 'fixture-account-session';
  const reading = {bookId: id(90), planId: id(99), blockId: 'group', sectionId: id(1), layer: 'original'};
  const intent = journal.remember(account, reading);
  journal.acknowledge(account, intent);
  const reopened = createPlanReadingJournal(storage);
  assert.deepEqual(reopened.list(account, reading.bookId), []);
  assert.deepEqual(reopened.completed(account, reading.bookId), [intent]);
  assert.deepEqual(reopened.completed('another-session', reading.bookId), []);
  const blocks = [
    {id: 'group', title: 'Two proofs', section_ids: [id(1), id(2)], minutes: 30, state: 'doing', check_id: id(500)},
    {id: 'review', title: 'Review', section_ids: [id(1)], minutes: 15, state: 'todo'},
  ];
  const scoped = reopened.completed(account, reading.bookId).map(row => ({
    blockId: row.blockId, sectionId: row.sectionId, layer: row.layer, state: 'done', seconds: 0,
  }));
  assert.deepEqual(applyPlanProgress(blocks, scoped).map(block => block.state), ['doing', 'todo']);
});

test('replan fresh alternatives do not repeat a completed section from a displaced group', () => {
  const sections = [section(1, {minutes: {original: 6}, theoremCount: 2}),
    section(2, {minutes: {original: 12}}), section(3, {minutes: {original: 5}})];
  const group = {id: 'group', title: 'Combined reading', section_ids: [id(1), id(2)], minutes: 18, state: 'doing'};
  const revised = replanBlocks({sections, plan: plan([group]), nowMs: now + 113 * 60_000,
    progress: [{...progress(1, 'original', 'done'), blockId: group.id}]});
  assert.deepEqual(revised.map(block => block.section_ids), [[id(3)]]);
  assert.equal(revised[0].minutes, 5);
});

test('reading Next targets the current matching block while explicit completed review IDs remain authoritative', () => {
  const blocks = [
    {id: 'first', title: 'First', section_ids: [id(1)], minutes: 10, state: 'doing'},
    {id: 'second', title: 'Second', section_ids: [id(2)], minutes: 10, state: 'todo'},
    {id: 'review', title: 'Later review', section_ids: [id(2)], minutes: 10, state: 'todo'},
  ];
  const first = finishPlanReading(blocks, id(1), 'first');
  const next = finishPlanReading(first, id(2), 'first');
  assert.deepEqual(next.map(block => block.state), ['done', 'done', 'doing']);
  assert.deepEqual(finishPlanReading(next, id(2), 'second'), next);
  const ambiguous = [{...blocks[0], section_ids: [id(3)]}, blocks[1], blocks[2]];
  assert.deepEqual(finishPlanReading(ambiguous, id(2)), ambiguous);
  assert.deepEqual(finishPlanReading(ambiguous, id(2), 'first').map(block => block.state), ['doing', 'done', 'todo']);
  const firstAlreadyRead = [ambiguous[0], {...blocks[1], state: 'done'}, {...blocks[2], state: 'doing'}];
  assert.deepEqual(finishPlanReading(firstAlreadyRead, id(2), 'first'), firstAlreadyRead);
});

test('raw Markdown quote offsets select exact paragraphs at list and nested quotation delimiters', () => {
  const linkFor = (source, displayed = source) => {
    const builder = new DocumentBuilder('markdown');
    buildMarkdown(displayed, builder);
    const blocks = builder.finish().sections.flatMap(section => section.blocks);
    return makeCheckParagraphLinks(id(90), [{sectionId: id(1), source, blocks}]);
  };
  const url = target => `/read/${id(90)}/${id(1)}?layer=original&anchor=${target}`;
  for (const [before, exact, after, target] of [
    ['- Energy is conserved.\n', '- Energy is conserved.', '', 'block-3'],
    ['> > **Energy** is conserved.\n>\n', '> > **Energy** is conserved.', '', 'block-5'],
    ['1. _Energy_ is conserved.\n', '2. _Energy_ is conserved.', '', 'block-3'],
    ['- **Energy** is conserved.\n', '- **Energy**', ' is conserved.', 'block-3'],
  ]) {
    const link = linkFor(before + exact + after);
    const start = [...before].length;
    const quote = {exact, prefix: '', suffix: ''};
    assert.equal(link(question('mcq', 'A', {...quote, start, end: start + [...exact].length})), url(target));
    assert.equal(link(question('mcq', 'A', quote)), null);
  }

  const exact = '- Finite subcover.';
  const swapped = linkFor(`Case B.\n\n${exact}\n\nCase A.\n\n${exact}`);
  const start = 'Case A.\n\n'.length;
  assert.equal(swapped(question('mcq', 'A', {exact, prefix: 'Case A.', suffix: '', start, end: start + exact.length})), url('block-6'));

  const shorter = linkFor([exact, exact, exact].join('\n'), [exact, exact].join('\n'));
  const repeatedStart = exact.length + 1;
  assert.equal(shorter(question('mcq', 'A', {exact, prefix: '', suffix: '', start: repeatedStart, end: repeatedStart + exact.length})), null);
});

test('numbered exam references handle punctuation, plural lists, and exact dotted labels in a tight plan', () => {
  const sections = [section(1, {title: 'Dense proof material', minutes: {original: 10}, theoremCount: 8}),
    section(2, {title: 'Energy and work', label: '2.1', minutes: {original: 10}}),
    section(3, {title: 'Power', label: '2.2', minutes: {original: 10}}),
    section(4, {title: 'Kinetic energy', label: '2.1.3', minutes: {original: 10}})];
  const named = (title, book = sections) => examSectionIds(book, [{key: 'problems', title, marks: 10}], id(90));
  const prioritized = named('Use section 2.1.');
  assert.deepEqual(prioritized, [id(2)]);
  assert.deepEqual(named('Exercises from sections 2.1 and 2.2'), [id(2), id(3)]);
  assert.deepEqual(named('Use sections 2.1.3, 2.2, and 1.'), [id(1), id(3), id(4)]);
  assert.deepEqual(named('Use section 2.1.3.'), [id(4)]);
  assert.deepEqual(named('Review section 2.1.3', [{...sections[1], title: 'Section 2.1'}]), []);
  assert.deepEqual(named('Version 2.1 and dissection 2.2'), []);
  assert.deepEqual(buildPlanBlocks({sections, minutes: 10}).map(block => block.id), [id(1)]);
  assert.deepEqual(buildPlanBlocks({sections, minutes: 10, examSectionIds: prioritized}).map(block => block.id), [id(2)]);
});

test('raw Markdown reference-link quotes and context resolve using definitions in their source document', () => {
  const linkFor = source => {
    const builder = new DocumentBuilder('markdown');
    buildMarkdown(source, builder);
    return makeCheckParagraphLinks(id(90), [{sectionId: id(1), source,
      blocks: builder.finish().sections.flatMap(section => section.blocks)}]);
  };
  for (const [exact, definition] of [
    ['Read [the proof][proof].', '[proof]: https://example.invalid/proof'],
    ['Read [the proof][].', '[the proof]: https://example.invalid/proof'],
    ['Read [the proof].', '[the proof]: https://example.invalid/proof'],
  ]) {
    assert.equal(linkFor(exact + '\n\n' + definition)(question('mcq', 'A', {exact, prefix: '', suffix: ''})),
      `/read/${id(90)}/${id(1)}?layer=original&anchor=block-1`);
  }
  const link = linkFor('Use [Case A][case]. A useful fact.\n\nUse [Case B][case]. A useful fact.\n\n[case]: https://example.invalid/case');
  assert.equal(link(question('mcq', 'A', {exact: 'A useful fact.', prefix: 'Use [Case B][case].', suffix: ''})),
    `/read/${id(90)}/${id(1)}?layer=original&anchor=block-2`);
});

test('blank-exact positional anchors resolve paragraphs beginning at Markdown list and quotation delimiters', () => {
  for (const [before, selected] of [
    ['- First fact.\n', '- Second fact.'],
    ['1. First fact.\n', '2. Second fact.'],
    ['> First fact.\n>\n', '> Second fact.'],
  ]) {
    const source = before + selected;
    const builder = new DocumentBuilder('markdown');
    buildMarkdown(source, builder);
    const blocks = builder.finish().sections.flatMap(section => section.blocks);
    const targetParagraph = entries => {
      for (const entry of entries) {
        if (entry.type === 'paragraph' && entry.content?.some(part => part.text === 'Second fact.')) return entry.id;
        const nested = targetParagraph(entry.type === 'list' ? entry.items.flat() : entry.blocks ?? []);
        if (nested) return nested;
      }
    };
    const expected = targetParagraph(blocks);
    assert.ok(expected, 'the actual reader parser produces the second paragraph');
    const link = makeCheckParagraphLinks(id(90), [{sectionId: id(1), source, blocks}]);
    assert.equal(link(question('mcq', 'A', {exact: '', prefix: '', suffix: '', start: [...before].length,
      end: [...source].length})), `/read/${id(90)}/${id(1)}?layer=original&anchor=${expected}`);
  }
});

test('exam chapter labels accept Roman punctuation and section-sign labels', () => {
  const sections = [section(1, {kind: 'chapter', title: 'Dense material', label: 'III', minutes: {original: 10}, theoremCount: 8}),
    section(2, {kind: 'chapter', title: 'Named chapter', label: 'IV', minutes: {original: 10}}),
    section(3, {title: 'Named section', label: '§1.2', minutes: {original: 10}})];
  const named = title => examSectionIds(sections, [{key: 'exercise', title, marks: 10}], id(90));
  assert.deepEqual(named('Study Chapter IV.'), [id(2)]);
  assert.deepEqual(named('Study Section 1.2.'), [id(3)]);
  assert.deepEqual(named('Study Chapter III and IV.'), [id(1), id(2)]);
  assert.deepEqual(named('Study Chapter IV.a.'), []);
  assert.deepEqual(buildPlanBlocks({sections, minutes: 10, examSectionIds: named('Study Chapter IV.')})
    .map(block => block.id), [id(2)]);
});

test('explicit exam references and specific titles do not also prioritize unrelated title substrings', () => {
  const sections = [section(1, {title: 'Groups', minutes: {original: 8}, theoremCount: 4}),
    section(2, {title: 'Symmetry groups', anchor: 'sec:symmetry', minutes: {original: 8}})];
  for (const blueprint of [
    [{key: 'exercise', title: 'Symmetry groups', section: 'sec:symmetry', marks: 10}],
    [{key: 'exercise', title: 'Review Symmetry groups', marks: 10}],
  ]) {
    const named = examSectionIds(sections, blueprint, id(90));
    assert.deepEqual(named, [id(2)]);
    assert.deepEqual(buildPlanBlocks({sections, minutes: 8, examSectionIds: named}).map(block => block.id), [id(2)]);
  }
});

test('a literal price followed by Windows paths cannot hang positional paragraph resolution', () => {
  const exact = 'A useful fact.';
  const source = exact + '\n\nThe printed price is $25. ' + Array.from({length: 30}, () => String.raw`C:\folder\file`).join(' ');
  // Isolate the actual resolver: a regressed synchronous expression must fail this test rather than hang the test runner.
  const probe = `
    import assert from 'node:assert/strict';
    import {existsSync} from 'node:fs';
    import {createRequire, registerHooks} from 'node:module';
    import {pathToFileURL} from 'node:url';
    const require = createRequire(pathToFileURL(process.cwd() + '/package.json'));
    const marked = pathToFileURL(require.resolve('marked')).href;
    registerHooks({resolve(specifier, context, nextResolve) {
      if (specifier === 'marked') return nextResolve(marked, context);
      if (specifier.startsWith('.') && context.parentURL?.startsWith('file:')) {
        const path = new URL(specifier.endsWith('.ts') ? specifier : specifier + '.ts', context.parentURL);
        if (existsSync(path)) return nextResolve(path.href, context);
      }
      return nextResolve(specifier, context);
    }});
    const {makeCheckParagraphLinks} = await import(${JSON.stringify(new URL('../../src/features/reader/plan/quickCheckModel.ts', import.meta.url).href)});
    const {DocumentBuilder} = await import(${JSON.stringify(new URL('../../src/reader/doc/document.ts', import.meta.url).href)});
    const {buildMarkdown} = await import(${JSON.stringify(new URL('../../src/reader/doc/markdown.ts', import.meta.url).href)});
    const source = ${JSON.stringify(source)};
    const builder = new DocumentBuilder('markdown');
    buildMarkdown(source, builder);
    const blocks = builder.finish().sections.flatMap(section => section.blocks);
    const link = makeCheckParagraphLinks('book', [{sectionId: 'section', source, blocks}]);
    assert.equal(link({id: 'proof', kind: 'short', prompt: 'Which fact?', options: [], answer: 'A', explanation: 'Use the fact.',
      anchor: {exact: ${JSON.stringify(exact)}, prefix: '', suffix: '', start: 0, end: ${exact.length}}}),
      '/read/book/section?layer=original&anchor=block-1');
    console.log('resolved');
  `;
  assert.equal(execFileSync(process.execPath, ['--input-type=module', '--eval', probe],
    {encoding: 'utf8', timeout: 5000, maxBuffer: 1024 * 1024}).trim(), 'resolved');
});

test('raw footnote identities select the right paragraph without offsets and repair a stale offset', () => {
  const first = 'A useful fact.[^alpha]';
  const exact = 'A useful fact.[^bravo]';
  const source = `${first}\n\n${exact}\n\n[^alpha]: First note.\n[^bravo]: Second note.`;
  const builder = new DocumentBuilder('markdown');
  buildMarkdown(source, builder);
  const blocks = builder.finish().sections.flatMap(section => section.blocks);
  const link = makeCheckParagraphLinks(id(90), [{sectionId: id(1), source, blocks}]);
  const anchor = {exact, prefix: '', suffix: ''};
  const expected = `/read/${id(90)}/${id(1)}?layer=original&anchor=block-2`;
  assert.equal(link(question('mcq', 'A', anchor)), expected);
  assert.equal(link(question('mcq', 'A', {...anchor, start: 0, end: first.length})), expected);
});

test('a written explicit exam section is resolved before a colliding blueprint key', () => {
  const sections = [section(1, {title: 'Groups', minutes: {original: 8}, theoremCount: 4}),
    section(2, {title: 'Symmetry groups', label: '2.1', minutes: {original: 8}})];
  const named = examSectionIds(sections, [{key: 'groups', section: 'Section 2.1', title: 'Exercise', marks: 10}], id(90));
  assert.deepEqual(named, [id(2)]);
  assert.deepEqual(buildPlanBlocks({sections, minutes: 8, examSectionIds: named}).map(row => row.id), [id(2)]);
});

test('exam chapter qualifiers keep a same-label section out of the available budget', () => {
  const sections = [section(1, {kind: 'section', title: 'Dense section', label: 'II', minutes: {original: 10}, theoremCount: 8}),
    section(2, {kind: 'chapter', title: 'Named chapter', label: 'II', minutes: {original: 10}})];
  const named = examSectionIds(sections, [{key: 'exercise', title: 'Review Chapter II', marks: 10}], id(90));
  assert.deepEqual(named, [id(2)]);
  assert.deepEqual(buildPlanBlocks({sections, minutes: 10, examSectionIds: named}).map(row => row.id), [id(2)]);
});

test('raw LaTeX cross-reference quotes resolve the actual Reader paragraphs and reference context', () => {
  const raw = [String.raw`Compare \autoref{sec:lemma} for the proof.`,
    String.raw`Compare \ref{sec:lemma} for the proof.`, String.raw`Compare \eqref{eq:energy} for the proof.`];
  const suffix = String.raw`See \autoref{sec:lemma}.`;
  const source = [...raw, String.raw`A useful fact. See \autoref{sec:other}.`, 'A useful fact. ' + suffix].join('\n\n');
  const builder = new DocumentBuilder('latex');
  buildLatex(builder, String.raw`\begin{document}
\section{Background}
\subsection{Lemma}\label{sec:lemma}
\begin{equation}\label{eq:energy} E=mc^2\end{equation}
\subsection{Other}\label{sec:other}
\section{Examples}
` + source + '\n\\end{document}', 'book.tex');
  const blocks = builder.finish().sections.find(section => section.title === 'Examples').blocks;
  const paragraphs = blocks.filter(block => block.type === 'paragraph');
  assert.equal(paragraphs.length, 5, 'the real LaTeX parser produces distinct target paragraphs');
  const resolve = makeCheckParagraphLinks(id(90), [{sectionId: id(1), source, blocks}]);
  const target = index => `/read/${id(90)}/${id(1)}?layer=original&anchor=${paragraphs[index].id}`;
  for (const [index, exact] of raw.entries()) {
    const start = [...source.slice(0, source.indexOf(exact))].length;
    assert.equal(resolve(question('mcq', 'A', {exact, prefix: '', suffix: '', start, end: start + [...exact].length})), target(index));
  }
  assert.equal(resolve(question('mcq', 'A', {exact: 'Compare Section 1.1 for the proof.', prefix: '', suffix: ''})), target(0));
  assert.equal(resolve(question('mcq', 'A', {exact: 'A useful fact.', prefix: '', suffix})), target(4));
});
