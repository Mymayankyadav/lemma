import assert from 'node:assert/strict';
import {LemmaError} from '../../../../src/data/api';
import type {
  ReaderBook, ReaderCheck, ReaderCommand, ReaderLayerRecord, ReaderPage, ReaderPageRequest,
  ReaderPlan, ReaderPlanBlock, ReaderProgress, ReaderReceipt, ReaderSection,
} from '../../../../src/data/reader';
import type {LiveReadingBook} from '../../../../src/features/reader/shared/liveReader';
import type {ReadingBlocksContent, SectionContent} from '../../../../src/features/reader/shared/readingContent';
import {DocumentBuilder} from '../../../../src/reader/doc/document';
import {buildMarkdown} from '../../../../src/reader/doc/markdown';
import {applyProgress, type ProgressChange, type ReadingLayer, type ReadingProgress} from '../../../../src/features/reader/shared/readingModel';
import {buildPlanBlocks, currentPlanBlock, replanBlocks} from '../../../../src/features/reader/plan/planner';
import {resolvePlanParagraph, withCurrentBookReading} from '../../../../src/features/reader/plan/paragraphVisit';
import {planParagraphFromQuery, planParagraphPath} from '../../../../src/features/reader/plan/planNavigation';

const id = (number: number) => '88888888-8888-4888-8888-' + String(number).padStart(12, '0');
const bookId = id(90);
const projectId = id(91);
const planId = id(92);
const sectionA = id(1);
const sectionB = id(2);
const blockA = 'baseline-a';
const blockB = 'baseline-b';
const reviewB = 'later-b';
let nextOwner = 0;

function section(sectionId: string, title: string, extra: Partial<ReaderSection> = {}): ReaderSection {
  return {
    id: sectionId, source_id: bookId, parent_id: null, structure_version: 1, active: true, ord: 1,
    kind: 'section', label: null, title, anchor: null, page_from: null, page_to: null, body: title,
    words: 1, minutes: {original: 20}, ...extra,
  };
}

function page<T>(rows: T[], request: ReaderPageRequest = {}): ReaderPage<T> {
  const {offset = 0, limit = 100} = request;
  const end = offset + limit;
  return {rows: structuredClone(rows.slice(offset, end)), nextOffset: end < rows.length ? end : null};
}

function block(blockId: string, sectionId: string, state: ReaderPlanBlock['state'] = 'todo'): ReaderPlanBlock {
  return {id: blockId, title: blockId, section_ids: [sectionId], minutes: 20, state};
}

function fixture() {
  const ownerId = `plan-data-fixture-owner-${++nextOwner}`;
  const cached: LiveReadingBook = {
    id: bookId, ownerId, title: 'Cached book', returnTo: '/p/algebra', pdf: false, structureVersion: 1, pageCount: null,
    source: {filename: 'old.tex', storage_path: null, outline: [], has_text: true, projects: {slug: 'algebra'}, version: 1},
    sections: [{id: sectionA, title: 'First', parentId: null, ord: 1, kind: 'section', minutes: {original: 20}}],
    position: null, progress: [],
  };
  const state = {
    metadata: {source_id: bookId, project_id: projectId, title: cached.title, page_count: null, structure_version: 1} as ReaderBook,
    refreshed: cached,
    sections: [section(sectionA, 'First')],
    layers: [] as ReaderLayerRecord[],
    checks: [] as ReaderCheck[],
    afterSectionRead: null as (() => void) | null,
    plans: [{id: planId, source_id: bookId, goal: 'skim', minutes: 120, ends_at: '2026-12-31T12:00:00Z',
      blocks: [block(blockA, sectionA, 'doing')], exam_id: null, version: 7}] as ReaderPlan[],
    progress: [] as ReaderProgress[],
    progressAttempts: [] as ProgressChange[],
    beforeProgressWrite: null as ((change: ProgressChange) => void) | null,
    commands: [] as ReaderCommand[],
    committed: [] as string[],
    loseNextPlanReply: false,
    holdNextPlanReply: null as (() => Promise<void>) | null,
    refreshes: [] as string[],
    examReads: [] as {project: string; slug: string}[],
  };
  const receipts = new Map<string, {command: ReaderCommand; receipt: ReaderReceipt}>();
  function checkBook(requestedBook: string) {assert.equal(requestedBook, bookId);}
  return {
    ownerId,
    sessionId: 'fixture-session',
    cached,
    state,
    reader: {
      async readBook(book: string) {checkBook(book); return structuredClone(state.metadata);},
      async listSections(book: string, request?: ReaderPageRequest) {checkBook(book); return page(state.sections.filter(row => row.active), request);},
      async readSection(book: string, sectionId: string) {checkBook(book); return structuredClone(state.sections.find(row => row.id === sectionId) ?? null);},
      async listPlans(book: string, request?: ReaderPageRequest) {checkBook(book); return page(state.plans, request);},
      async listChecks(book: string, request?: ReaderPageRequest) {checkBook(book); return page(state.checks, request);},
      async listProgress(book: string, request?: ReaderPageRequest) {checkBook(book); return page(state.progress, request);},
      async listLayers(book: string, sectionId: string, request?: ReaderPageRequest) {
        checkBook(book);
        return page(state.layers.filter(layer => layer.section_id === sectionId), request);
      },
      async command(command: ReaderCommand): Promise<ReaderReceipt> {
        assert.ok(command.resource === 'reader_plans' && command.operation === 'update');
        checkBook(command.target.source_id);
        state.commands.push(structuredClone(command));
        const saved = receipts.get(command.operationId);
        if (saved) {
          assert.deepEqual(command, saved.command);
          return structuredClone(saved.receipt);
        }
        const index = state.plans.findIndex(plan => plan.id === command.target.id);
        const previous = state.plans[index];
        assert.ok(previous);
        if (previous.version !== command.expectedVersion) {
          const receipt: ReaderReceipt = {operationId: command.operationId, status: 'conflict', actionNo: null,
            changed: [], conflict: {currentVersion: previous.version}};
          receipts.set(command.operationId, {command: structuredClone(command), receipt});
          return structuredClone(receipt);
        }
        const updated = {...previous, ...structuredClone(command.patch), version: previous.version + 1};
        state.plans[index] = updated;
        state.committed.push(command.operationId);
        const receipt: ReaderReceipt = {operationId: command.operationId, status: 'ok', actionNo: updated.version,
          changed: [{id: updated.id, version: updated.version, resource: 'reader_plans'}]};
        receipts.set(command.operationId, {command: structuredClone(command), receipt});
        const loseReply = state.loseNextPlanReply;
        const holdReply = state.holdNextPlanReply;
        state.loseNextPlanReply = false;
        state.holdNextPlanReply = null;
        if (holdReply) await holdReply();
        if (loseReply) throw new LemmaError('server', 'Reader command returned HTTP 503 after committing.');
        return structuredClone(receipt);
      },
    },
    liveReader: {
      async book(book: string) {checkBook(book); state.refreshes.push(book); return structuredClone(state.refreshed);},
      async section(book: LiveReadingBook, selected: {id: string}): Promise<SectionContent> {
        checkBook(book.id);
        const parse = (body: string): ReadingBlocksContent => {
          const builder = new DocumentBuilder('markdown');
          buildMarkdown(body, builder);
          const document = builder.finish();
          return {blocks: document.sections.flatMap(row => row.blocks), macros: document.macros, assets: document.assets,
            figures: new Map(), unplacedFigures: []};
        };
        const content: SectionContent = {original: parse(state.sections.find(row => row.id === selected.id)?.body ?? ''),
          references: {names: new Map(), sections: new Map()}};
        for (const layer of state.layers.filter(row => row.section_id === selected.id && !row.cleared)) {
          content[layer.layer] = {...parse(layer.body), claude: true, writtenAt: null, stale: layer.stale, citations: []};
        }
        state.afterSectionRead?.();
        return content;
      },
      async saveProgress(book: string, change: ProgressChange): Promise<ReadingProgress> {
        checkBook(book);
        state.progressAttempts.push(structuredClone(change));
        state.beforeProgressWrite?.(change);
        if (!state.sections.some(section => section.id === change.sectionId && section.active)) {
          throw new LemmaError('not_found', 'Section not found in this book.');
        }
        const index = state.progress.findIndex(row => row.section_id === change.sectionId && row.layer === change.layer);
        const previous = state.progress[index];
        const result = applyProgress(previous && {sectionId: previous.section_id, layer: previous.layer,
          state: previous.status, seconds: previous.seconds_read}, change);
        const row = {id: previous?.id ?? id(300 + state.progress.length), source_id: book, section_id: result.sectionId,
          layer: result.layer, status: result.state, seconds_read: result.seconds, version: (previous?.version ?? 0) + 1};
        if (previous) state.progress[index] = row;
        else state.progress.push(row);
        return result;
      },
    },
    exam: {
      async read(project: string, slug: string) {
        state.examReads.push({project, slug});
        return {sittings: []};
      },
    },
  };
}

function storage(fault?: 'get' | 'set') {
  const entries = new Map<string, string>();
  const failures: string[] = [];
  return {
    entries, failures,
    get length() {return entries.size;},
    key(index: number) {return [...entries.keys()][index] ?? null;},
    getItem(key: string) {
      if (fault === 'get') {
        failures.push('SecurityError');
        throw new DOMException('Storage access is blocked.', 'SecurityError');
      }
      return entries.get(key) ?? null;
    },
    setItem(key: string, value: string) {
      if (fault === 'set') {
        failures.push('QuotaExceededError');
        throw new DOMException('Storage is full.', 'QuotaExceededError');
      }
      entries.set(key, value);
    },
    removeItem(key: string) {entries.delete(key);},
  };
}

export type PlanDataFixture = ReturnType<typeof fixture>;
export type PlanDataTestStorage = ReturnType<typeof storage>;
type PlanData = typeof import('../../../../src/features/reader/plan/planData');

export function registerPlanDataCases(test: (name: string, run: () => Promise<void>) => unknown, data: PlanData,
  install: (fixture: PlanDataFixture, storage: PlanDataTestStorage, shared?: PlanDataTestStorage) => void,
  newDevice: () => Promise<PlanData>) {
  function setup(fault?: 'get' | 'set') {
    const model = fixture();
    const session = storage(fault);
    const shared = storage(fault);
    install(model, session, shared);
    return {model, session, shared};
  }

  async function finish(model: PlanDataFixture, sectionId: string, blockId: string | null, layer: ReadingLayer = 'original', adapter = data) {
    const change: ProgressChange = {sectionId, layer, seconds: 15, finished: true};
    const intent = adapter.rememberCrashPlanReading(bookId, planId, blockId, change);
    assert.ok(intent);
    await model.liveReader.saveProgress(bookId, change);
    await adapter.saveCrashPlanReading(bookId, planId, change, intent);
  }

  test('loads updated book metadata and builds a crash plan from its fresh section rows', async () => {
    const {model} = setup();
    const {cached, state} = model;
    const chapter = id(3);
    state.metadata = {...state.metadata, structure_version: 2, title: 'Revised book', page_count: 38};
    state.refreshed = {...cached, structureVersion: 2,
      source: {...cached.source, filename: 'new.tex', projects: {slug: 'revised-algebra'}}};
    state.sections = [
      section(chapter, 'Chapter 2', {structure_version: 2, kind: 'chapter', minutes: {}}),
      section(sectionB, 'Eigenvectors', {structure_version: 2, parent_id: chapter, ord: 4, label: '2.1', anchor: 'eigenvectors',
        page_from: 11, page_to: 13, minutes: {original: 20, crash: 5}, body: '**Theorem 2.1**\n\nSynthetic text.'}),
    ];
    state.layers = [{id: id(11), source_id: bookId, section_id: sectionB, layer: 'crash', author: 'claude', body: 'Summary.',
      cleared: false, stale: false, handoff_id: null, refs: [], version: 1}];
    const current = await data.loadCrashPlanData(cached);
    assert.deepEqual(state.refreshes, [bookId]);
    assert.deepEqual(state.examReads, [{project: projectId, slug: 'revised-algebra'}]);
    assert.equal(current.book.structureVersion, 2);
    assert.equal(current.book.title, 'Revised book');
    assert.equal(current.book.pageCount, 38);
    assert.equal(current.book.source.filename, 'new.tex');
    assert.deepEqual(current.book.sections, current.sections);
    assert.deepEqual(current.sections.map(row => [row.id, row.parentId, row.label, row.anchor, row.pageFrom, row.pageTo, row.theoremCount]), [
      [chapter, null, null, null, null, null, 0], [sectionB, chapter, '2.1', 'eigenvectors', 11, 13, 1],
    ]);
    assert.deepEqual(buildPlanBlocks({sections: current.sections, minutes: 5}).map(row => [row.section_ids, row.minutes]), [[[sectionB], 5]]);
  });

  test('rejects mixed section revisions after loading refreshed book metadata', async () => {
    const {model} = setup();
    model.state.metadata.structure_version = 2;
    model.state.refreshed = {...model.cached, structureVersion: 2};
    model.state.sections.push(section(sectionB, 'Second', {structure_version: 2}));
    await assert.rejects(data.loadCrashPlanData(model.cached), /book contents changed while opening the plan/i);
    assert.deepEqual(model.state.refreshes, [bookId]);
  });

  test('an imported raw LaTeX theorem wins an equal-time plan slot without typed theorem child rows', async () => {
    const {model} = setup();
    model.state.sections = [section(sectionA, 'Earlier prose', {minutes: {original: 10}}),
      section(sectionB, 'Later result', {ord: 2, minutes: {original: 10},
        body: String.raw`\begin{theorem}A useful fact.\end{theorem}`})];
    const loaded = await data.loadCrashPlanData(model.cached);
    assert.deepEqual(loaded.sections.map(row => [row.id, row.theoremCount]), [[sectionA, 0], [sectionB, 1]]);
    assert.deepEqual(buildPlanBlocks({sections: loaded.sections, minutes: 10}).map(row => row.section_ids), [[sectionB]]);
  });

  for (const [fault, error] of [['get', 'SecurityError'], ['set', 'QuotaExceededError']] as const) {
    test(`loads and finishes both book and plan progress when storage raises ${error}`, async () => {
      const {model, session} = setup(fault);
      const opened = await data.loadCrashPlanData(model.cached);
      assert.equal(opened.plans[0].blocks[0].state, 'doing');
      await finish(model, sectionA, blockA);
      const saved = await data.loadCrashPlanData(model.cached);
      assert.ok(session.failures.includes(error));
      assert.deepEqual(saved.progress, [{sectionId: sectionA, layer: 'original', state: 'done', seconds: 15}]);
      assert.equal(saved.plans[0].blocks[0].state, 'done');
      assert.equal(saved.plans[0].version, 8);
      assert.equal(model.state.commands.length, 1);
      assert.equal(model.state.commands[0].expectedVersion, 7);
      assert.deepEqual(saved.planProgress.map(entry => [entry.sectionId, entry.blockId]), [[sectionA, blockA]]);
    });
  }

  test('Finish section distinguishes lifetime reading from confirmed work in a pending checked group', async () => {
    const {model} = setup();
    const {state} = model;
    state.sections.push(section(sectionB, 'Second', {ord: 2}));
    state.plans[0].blocks = [{...block(blockA, sectionA), section_ids: [sectionA, sectionB], check_id: id(40)}];
    await model.liveReader.saveProgress(bookId, {sectionId: sectionA, layer: 'original', seconds: 90, finished: true});
    assert.equal(state.progress[0].status, 'done');
    assert.equal(await data.canFinishCrashPlanSection(bookId, planId, blockA, sectionA), true);

    await finish(model, sectionA, blockA);
    assert.equal(state.plans[0].blocks[0].state, 'doing');
    assert.equal(await data.canFinishCrashPlanSection(bookId, planId, blockA, sectionA), false);
    assert.equal(await data.canFinishCrashPlanSection(bookId, planId, blockA, sectionB), true);

    // Book progress can be undone after a plan reading is confirmed.
    state.progress = [];
    assert.equal(await data.canFinishCrashPlanSection(bookId, planId, blockA, sectionA), true);
  });

  test('loads and finishes a legacy group with mixed-case section UUIDs', async () => {
    const {model} = setup();
    const {state} = model;
    const firstId = 'abcdef00-0000-4000-8000-000000000001';
    const legacyId = firstId.toUpperCase();
    const legacyBlockId = 'Legacy Block';
    state.sections = [section(firstId, 'First'), section(sectionB, 'Second', {ord: 2})];
    state.plans[0].blocks = [{...block(legacyBlockId, legacyId, 'doing'), section_ids: [legacyId, sectionB],
      read_sections: [{section_id: legacyId, layer: 'original'}]}];
    await model.liveReader.saveProgress(bookId, {sectionId: firstId, layer: 'original', seconds: 60, finished: true});

    const opened = await data.loadCrashPlanData(model.cached);
    assert.deepEqual(opened.plans[0].blocks[0].section_ids, [firstId, sectionB]);
    assert.deepEqual(opened.planProgress.map(entry => [entry.blockId, entry.sectionId, entry.state]), [[legacyBlockId, firstId, 'done']]);
    assert.equal(await data.canFinishCrashPlanSection(bookId, planId, legacyBlockId, firstId), false);

    await finish(model, sectionB, legacyBlockId);
    assert.equal(state.plans[0].blocks[0].id, legacyBlockId);
    assert.equal(state.plans[0].blocks[0].state, 'done');
    assert.deepEqual(state.plans[0].blocks[0].read_sections?.map(row => row.section_id), [firstId, sectionB]);
  });

  test('a quick-check paragraph opens from a plan with a legacy section UUID', async () => {
    const {model} = setup();
    const sectionId = 'abcdef00-0000-4000-8000-000000000001';
    const checkId = id(41);
    model.cached.sections = model.cached.sections.map(row => ({...row, id: sectionId}));
    model.state.sections = [section(sectionId, 'A useful fact.')];
    model.state.plans[0].blocks = [{...block(blockA, sectionId.toUpperCase()), check_id: checkId}];
    model.state.checks = [{id: checkId, source_id: bookId, plan_id: planId, block_id: blockA, section_id: null, version: 1,
      questions: [{id: 'proof', kind: 'short', prompt: 'Which fact?', options: [], answer: 'A',
        explanation: 'Use this paragraph.', anchor: {exact: 'A useful fact.', prefix: '', suffix: ''}}]}];

    const target = await resolvePlanParagraph(model.cached, {planId, blockId: blockA, checkId, questionId: 'proof'});
    assert.ok(target);
    assert.equal(target.sectionId, sectionId);
    assert.equal(target.query.get('anchor'), 'block-1');
  });

  test('binds Next reading to the resolved plan block so an old URL cannot finish a later review', async () => {
    const {model, session} = setup();
    const {state} = model;
    state.sections.push(section(sectionB, 'Second', {ord: 2}));
    state.plans[0].blocks.push(block(blockB, sectionB), block(reviewB, sectionB));

    await finish(model, sectionA, blockA);
    assert.deepEqual(state.plans[0].blocks.map(row => row.state), ['done', 'doing', 'todo']);
    await finish(model, sectionB, blockA);
    assert.deepEqual(state.plans[0].blocks.map(row => row.state), ['done', 'done', 'doing']);
    const [stored] = session.entries.values();
    const confirmedB = JSON.parse(stored).completed.find((entry: {sectionId: string}) => entry.sectionId === sectionB);
    assert.equal(confirmedB.blockId, blockA);
    assert.equal(confirmedB.resolvedBlockId, blockB);

    await finish(model, sectionB, blockA);
    const current = await data.loadCrashPlanData(model.cached);
    assert.deepEqual(current.plans[0].blocks.map(row => row.state), ['done', 'done', 'doing']);
    assert.deepEqual(state.commands.map(command => command.expectedVersion), [7, 8]);
    assert.deepEqual(current.planProgress.map(entry => [entry.sectionId, entry.blockId]), [[sectionA, blockA], [sectionB, blockB]]);
  });

  test('keeps a Next binding when the same reading URL switches layers before a later review', async () => {
    const {model, session} = setup();
    const {state} = model;
    const layers = ['crash', 'explained'] as const;
    state.sections.push(section(sectionB, 'Second', {ord: 2, minutes: {original: 20, crash: 5, explained: 25}}));
    state.layers = layers.map((layer, index) => ({id: id(20 + index), source_id: bookId, section_id: sectionB, layer,
      author: 'claude', body: 'Second section in ' + layer, cleared: false, stale: false, handoff_id: null, refs: [], version: 1}));
    state.plans[0].blocks.push(block(blockB, sectionB), block(reviewB, sectionB));
    await finish(model, sectionA, blockA);
    await finish(model, sectionB, blockA);
    const opened = await data.loadCrashPlanData(model.cached);
    assert.deepEqual(opened.plans[0].blocks.map(row => row.state), ['done', 'done', 'doing']);
    assert.deepEqual(opened.sections.find(row => row.id === sectionB)?.availableLayers, ['original', ...layers]);

    for (const layer of layers) {
      await finish(model, sectionB, blockA, layer);
      const reopened = await data.loadCrashPlanData(model.cached);
      assert.equal(reopened.plans[0].blocks.find(row => row.id === reviewB)?.state, 'doing');
      assert.ok(reopened.progress.some(row => row.sectionId === sectionB && row.layer === layer && row.state === 'done'));
      assert.deepEqual(reopened.planProgress.filter(row => row.sectionId === sectionB && row.layer === layer)
        .map(row => row.blockId), [blockB]);
    }
    const [stored] = session.entries.values();
    const completions = JSON.parse(stored).completed as {sectionId: string; blockId: string; resolvedBlockId: string; layer: ReadingLayer}[];
    assert.deepEqual(completions.filter(row => row.sectionId === sectionB).map(row => [row.layer, row.blockId, row.resolvedBlockId]),
      ['original', ...layers].map(layer => [layer, blockA, blockB]));
    assert.deepEqual(state.commands.map(command => command.expectedVersion), [7, 8]);
    assert.equal(await data.canFinishCrashPlanSection(bookId, planId, blockA, sectionB), false);
    assert.equal(await data.canFinishCrashPlanSection(bookId, planId, reviewB, sectionB), true);

    await finish(model, sectionB, reviewB);
    const reviewed = await data.loadCrashPlanData(model.cached);
    assert.deepEqual(reviewed.plans[0].blocks.map(row => row.state), ['done', 'done', 'done']);
    assert.deepEqual(state.commands.map(command => command.expectedVersion), [7, 8, 9]);
  });

  test('settles a committed reading reply lost after plan mount and accepts distinct Replan and Skip updates', async () => {
    const {model} = setup();
    const {state} = model;
    const sectionC = id(3);
    state.sections.push(section(sectionB, 'Second', {ord: 2}), section(sectionC, 'Third', {ord: 3}));
    state.plans[0].blocks.push(block(blockB, sectionB));
    // PlanPage captures this value at mount, before the Reader's asynchronous finish reaches the plan command.
    assert.equal(data.pendingCrashPlanSave(bookId), null);
    const opened = await data.loadCrashPlanData(model.cached);
    assert.equal(opened.plans[0].version, 7);
    state.loseNextPlanReply = true;
    await assert.rejects(finish(model, sectionA, blockA), /HTTP 503 after committing/);
    assert.equal(state.commands.length, 1);
    const [reading] = state.commands;
    assert.equal(reading.expectedVersion, 7);
    assert.equal(state.plans[0].version, 8);
    assert.deepEqual(state.plans[0].blocks.map(row => row.state), ['done', 'doing']);

    // Another device changes the plan after the reading save. Its current row is newer than the replayed receipt.
    const latest = {...state.plans[0], minutes: 90, version: 9};
    state.plans[0] = latest;
    const resumed = await data.loadCrashPlanData(model.cached);
    assert.deepEqual(state.commands, [reading, reading]);
    assert.deepEqual(state.committed, [reading.operationId]);
    assert.deepEqual(resumed.plans[0], latest);
    assert.deepEqual(resumed.planProgress.map(row => [row.sectionId, row.blockId]), [[sectionA, blockA]]);
    assert.equal(resumed.planProgress[0].seconds, 15, 'replaying the command cannot record the reading time twice');
    assert.equal(data.pendingCrashPlanSave(bookId), null);

    const blocks = replanBlocks({plan: resumed.plans[0], sections: resumed.sections, progress: resumed.progress,
      nowMs: Date.parse('2026-12-31T11:00:00Z')});
    assert.ok(blocks.some(row => row.section_ids.includes(sectionC)));
    const replanned = await data.updateCrashPlan(resumed.plans[0], {blocks});
    assert.equal(replanned.version, 10);
    assert.equal(currentPlanBlock(replanned.blocks)?.id, blockB);
    const skipBlocks = replanned.blocks.map(row => row.id === blockB ? {...row, state: 'skipped' as const} : row);
    const next = currentPlanBlock(skipBlocks);
    assert.deepEqual(next?.section_ids, [sectionC]);
    const skipped = await data.updateCrashPlan(replanned, {blocks: skipBlocks.map(row => row === next ? {...row, state: 'doing'} : row)});
    const [, , replan, skip] = state.commands;
    assert.equal(skip.expectedVersion, 10);
    assert.equal(skipped.version, 11);
    assert.deepEqual(state.commands, [reading, reading, replan, skip]);
    assert.deepEqual(state.committed, [reading.operationId, replan.operationId, skip.operationId]);
    assert.equal(data.pendingCrashPlanSave(bookId), null);

    const final = await data.loadCrashPlanData(model.cached);
    assert.equal(final.plans[0].version, 11);
    assert.deepEqual(final.plans[0].blocks.map(row => row.state), ['done', 'skipped', 'doing']);
    assert.deepEqual(final.planProgress.map(row => [row.sectionId, row.blockId]), [[sectionA, blockA]]);
    assert.equal(final.planProgress[0].seconds, 15);
  });

  test('a late reading reply leaves a newer unresolved Skip envelope available for exact retry', async () => {
    const {model} = setup();
    const {state} = model;
    state.sections.push(section(sectionB, 'Second', {ord: 2}));
    state.plans[0].blocks.push(block(blockB, sectionB));
    assert.equal(data.pendingCrashPlanSave(bookId), null);
    let accepted!: () => void;
    let release!: () => void;
    const committed = new Promise<void>(resolve => {accepted = resolve;});
    const delayed = new Promise<void>(resolve => {release = resolve;});
    state.holdNextPlanReply = () => {accepted(); return delayed;};

    const finishReading = finish(model, sectionA, blockA);
    try {
      await Promise.race([committed, finishReading]);
      const [reading] = state.commands;
      const resumed = await data.loadCrashPlanData(model.cached);
      assert.deepEqual(state.commands, [reading, reading]);
      assert.equal(resumed.plans[0].version, 8);

      const blocks = resumed.plans[0].blocks.map(row => row.id === blockB ? {...row, state: 'skipped' as const} : row);
      state.loseNextPlanReply = true;
      await assert.rejects(data.updateCrashPlan(resumed.plans[0], {blocks}), /HTTP 503 after committing/);
      const [, , skip] = state.commands;
      assert.ok(data.pendingCrashPlanSave(bookId));
      release();
      await finishReading;
      const retry = data.pendingCrashPlanSave(bookId);
      assert.ok(retry, 'the earlier reading response leaves the newer unresolved skip in the command store');
      const saved = await retry();
      assert.deepEqual(state.commands, [reading, reading, skip, skip]);
      assert.deepEqual(state.committed, [reading.operationId, skip.operationId]);
      assert.equal(saved.version, 9);
      assert.deepEqual(saved.blocks.map(row => row.state), ['done', 'skipped']);
      assert.equal(data.pendingCrashPlanSave(bookId), null);
    } finally {
      release();
      await finishReading.catch(() => {});
    }
  });

  test('a plan-only reading entry freezes the resolved block while bare reading remains unscoped', async () => {
    const {model, session} = setup();
    const {state} = model;
    state.sections[0].minutes = {};
    state.sections.push(section(sectionB, 'Scheduled section', {ord: 2}));
    state.plans[0].blocks = [block(blockB, sectionB, 'doing'), block(reviewB, sectionB)];
    const change: ProgressChange = {sectionId: sectionB, layer: 'original', seconds: 15, finished: true};
    assert.equal(data.rememberCrashPlanReading(bookId, null, null, change), undefined);
    assert.equal(session.entries.size, 0);
    const intent = data.rememberCrashPlanReading(bookId, planId, null, change);
    assert.ok(intent, 'an explicit plan ID retains an intent even before a block is known');
    const [pending] = session.entries.values();
    assert.equal(JSON.parse(pending).pending[0].blockId, null);
    await model.liveReader.saveProgress(bookId, change);
    await data.saveCrashPlanReading(bookId, planId, change, intent);
    assert.deepEqual(state.plans[0].blocks.map(row => row.state), ['done', 'doing']);
    assert.equal(await data.canFinishCrashPlanSection(bookId, planId, null, sectionB), false);
    assert.equal(await data.canFinishCrashPlanSection(bookId, planId, reviewB, sectionB), true);
    await finish(model, sectionB, null, 'crash');
    const loaded = await data.loadCrashPlanData(model.cached);
    assert.deepEqual(loaded.plans[0].blocks.map(row => row.state), ['done', 'doing']);
    assert.deepEqual(loaded.planProgress.filter(row => row.sectionId === sectionB).map(row => row.blockId), [blockB, blockB]);
    assert.equal(state.committed.length, 1);
  });

  test('finishing a whole unchecked group persists Done before the plan screen or another tab opens', async () => {
    const {model} = setup();
    const {state} = model;
    const sectionC = id(3);
    state.sections.push(section(sectionB, 'Second', {ord: 2}), section(sectionC, 'Third', {ord: 3}));
    state.plans[0].blocks = [
      {...block(blockA, sectionA, 'doing'), section_ids: [sectionA, sectionB], minutes: 40},
      block('next-c', sectionC),
    ];
    await finish(model, sectionA, blockA);
    assert.equal(state.plans[0].blocks[0].state, 'doing');
    await finish(model, sectionB, blockA);
    assert.deepEqual(state.plans[0].blocks.map(row => row.state), ['done', 'doing']);
    assert.equal(state.committed.length, 2, 'each newly completed group member is saved on the server');
    assert.equal(state.progress.filter(row => row.status === 'done').length, 2);
    // A fresh tab has no session journal; it must see the completion persisted by the reading adapter.
    install(model, storage());
    const otherTab = await data.loadCrashPlanData(model.cached);
    assert.deepEqual(otherTab.planProgress.map(row => [row.sectionId, row.blockId, row.state]),
      [[sectionA, blockA, 'done'], [sectionB, blockA, 'done']]);
    assert.deepEqual(otherTab.plans[0].blocks.map(row => row.state), ['done', 'doing']);
  });

  test('keeps finished group members through repeated Replan on independent devices', async () => {
    const {model} = setup();
    const {state} = model;
    const sectionC = id(3);
    state.sections[0].minutes = {original: 10};
    state.sections.push(section(sectionB, 'Second', {ord: 2, minutes: {original: 60}}),
      section(sectionC, 'Third', {ord: 3, minutes: {original: 5}}));
    state.plans[0].blocks = [{...block(blockA, sectionA, 'doing'), section_ids: [sectionA, sectionB], minutes: 70}];
    await finish(model, sectionA, blockA);
    const nowMs = Date.parse('2026-12-31T11:40:00Z');

    install(model, storage(), storage());
    const firstDevice = await data.loadCrashPlanData(model.cached);
    const first = replanBlocks({sections: firstDevice.sections, plan: firstDevice.plans[0],
      progress: firstDevice.planProgress, nowMs});
    await data.updateCrashPlan(firstDevice.plans[0], {blocks: first});

    install(model, storage(), storage());
    const secondDevice = await data.loadCrashPlanData(model.cached);
    const second = replanBlocks({sections: secondDevice.sections, plan: secondDevice.plans[0],
      progress: secondDevice.planProgress, nowMs});
    assert.deepEqual(second, first);
    assert.deepEqual(first.map(row => [row.section_ids, row.state]), [[[sectionA], 'done'], [[sectionC], 'todo']]);
    assert.deepEqual(first[0].read_sections, [{section_id: sectionA, layer: 'original'}]);
  });

  test('Next can finish the first repeated section before the previous block reply arrives', async () => {
    const {model} = setup();
    const {state} = model;
    state.sections.push(section(sectionB, 'Second', {ord: 2}));
    state.plans[0].blocks.push(block(blockB, sectionB), block(reviewB, sectionB));
    const change: ProgressChange = {sectionId: sectionA, layer: 'original', seconds: 15, finished: true};
    const delayedIntent = data.rememberCrashPlanReading(bookId, planId, blockA, change);
    assert.ok(delayedIntent);
    await model.liveReader.saveProgress(bookId, change);
    // The committed book response has not yet reached A's caller; its plan update has not started.
    await finish(model, sectionB, blockA);
    assert.deepEqual(state.plans[0].blocks.map(row => row.state), ['doing', 'done', 'todo']);
    await data.saveCrashPlanReading(bookId, planId, change, delayedIntent);
    assert.deepEqual(state.plans[0].blocks.map(row => row.state), ['done', 'done', 'doing']);
    await finish(model, sectionB, blockA, 'crash');
    assert.deepEqual(state.plans[0].blocks.map(row => row.state), ['done', 'done', 'doing']);
    assert.deepEqual(state.commands.map(command => command.expectedVersion), [7, 8]);
  });

  test('Replan credits elapsed reading only to the explicit review block that earned it', async () => {
    const {model} = setup();
    const {state} = model;
    const extra = id(3);
    state.sections.push(section(sectionB, 'Repeated material', {ord: 2, minutes: {original: 10}}),
      section(extra, 'Unrelated material', {ord: 3, minutes: {original: 5}}));
    state.plans[0].blocks = [{...block(blockB, sectionB, 'doing'), minutes: 10}, {...block(reviewB, sectionB), minutes: 10}];
    const change: ProgressChange = {sectionId: sectionB, layer: 'original', seconds: 300, finished: false};
    const intent = data.rememberCrashPlanReading(bookId, planId, blockB, change);
    await model.liveReader.saveProgress(bookId, change);
    await data.saveCrashPlanReading(bookId, planId, change, intent);
    const loaded = await data.loadCrashPlanData(model.cached);
    const progress = loaded.planProgress.filter(row => row.planId === planId);
    assert.deepEqual(progress.map(row => [row.blockId, row.state, row.seconds]), [[blockB, 'reading', 300]]);
    const replanned = replanBlocks({sections: loaded.sections, plan: loaded.plans[0], progress,
      nowMs: Date.parse('2026-12-31T11:45:00Z')});
    assert.deepEqual(replanned.map(row => [row.id, row.minutes, row.state]), [[blockB, 5, 'doing'], [reviewB, 10, 'todo']]);
    assert.ok(replanned.every(row => !row.section_ids.includes(extra)));
  });

  test('a new review retains its elapsed credit even when lifetime book progress is already Done', async () => {
    const {model} = setup();
    const {state} = model;
    state.sections[0].minutes = {original: 30};
    state.plans[0].blocks[0].minutes = 30;
    state.progress = [{id: id(300), source_id: bookId, section_id: sectionA, layer: 'original',
      status: 'done', seconds_read: 1800, version: 1}];
    const change: ProgressChange = {sectionId: sectionA, layer: 'original', seconds: 600, finished: false};
    const intent = data.rememberCrashPlanReading(bookId, planId, blockA, change);
    await model.liveReader.saveProgress(bookId, change);
    await data.saveCrashPlanReading(bookId, planId, change, intent);
    const loaded = await data.loadCrashPlanData(model.cached);
    assert.equal(loaded.progress[0].state, 'done');
    assert.equal(loaded.progress[0].seconds, 2400);
    const progress = loaded.planProgress.filter(row => row.planId === planId);
    assert.deepEqual(progress.map(row => [row.blockId, row.state, row.seconds]), [[blockA, 'reading', 600]]);
    const nowMs = Date.parse('2026-12-31T11:40:00Z');
    const replanned = replanBlocks({sections: loaded.sections, plan: loaded.plans[0], progress, nowMs});
    assert.deepEqual(replanned.map(row => [row.id, row.minutes, row.state]), [[blockA, 20, 'doing']]);
    assert.deepEqual(replanBlocks({sections: loaded.sections, plan: {...loaded.plans[0], blocks: replanned}, progress, nowMs}), replanned);
  });

  test('an outgoing reader cannot read plans or journal a plan finish under the new account', async () => {
    const {model: oldBook} = setup();
    const {session, shared} = setup();
    const change: ProgressChange = {sectionId: sectionA, layer: 'original', seconds: 15, finished: true};
    assert.equal(data.rememberCrashPlanReading(bookId, planId, blockA, change, oldBook.ownerId), undefined);
    assert.equal(session.length + shared.length, 0);
    await assert.rejects(data.canFinishCrashPlanSection(bookId, planId, blockA, sectionA, oldBook.ownerId), /account changed/);
    await assert.rejects(data.resumeCrashPlanReading(bookId, oldBook.ownerId), /account changed/);
    await assert.rejects(data.loadCrashPlanData(oldBook.cached), /account changed/);
  });

  test('a pending reading intent cannot act under a different account with the same book and plan IDs', async () => {
    const original = setup();
    const change: ProgressChange = {sectionId: sectionA, layer: 'original', seconds: 15, finished: true};
    const intent = data.rememberCrashPlanReading(bookId, planId, blockA, change);
    assert.ok(intent);
    await original.model.liveReader.saveProgress(bookId, change);

    const other = setup();
    assert.notEqual(original.model.ownerId, other.model.ownerId);
    let otherReads = 0;
    const listPlans = other.model.reader.listPlans;
    other.model.reader.listPlans = async (book, request) => {
      otherReads++;
      return listPlans(book, request);
    };
    await data.saveCrashPlanReading(bookId, planId, change, intent);
    assert.equal(otherReads, 0);
    assert.equal(other.model.state.commands.length, 0);
    assert.equal(other.model.state.plans[0].blocks[0].state, 'doing');

    install(original.model, original.session, original.shared);
    await data.saveCrashPlanReading(bookId, planId, change, intent);
    assert.equal(original.model.state.plans[0].blocks[0].state, 'done');
    assert.equal(original.model.state.commands.length, 1);
    assert.equal(other.model.state.plans[0].blocks[0].state, 'doing');
  });

  test('finishing group members in independent reader tabs persists the whole group Done', async () => {
    const {model, session: firstTab} = setup();
    const shared = storage();
    install(model, firstTab, shared);
    const {state} = model;
    state.sections.push(section(sectionB, 'Second', {ord: 2}));
    state.plans[0].blocks = [{...block(blockA, sectionA, 'doing'), section_ids: [sectionA, sectionB], minutes: 40}];
    await finish(model, sectionA, blockA);
    assert.equal(state.plans[0].blocks[0].state, 'doing');

    const secondTab = storage();
    install(model, secondTab, shared);
    await finish(model, sectionB, blockA);
    assert.equal(state.progress.filter(row => row.status === 'done').length, 2);
    assert.equal(state.plans[0].blocks[0].state, 'done');
    assert.equal(state.committed.length, 2, 'each tab persists its newly completed group member');
    assert.equal(state.progress.reduce((seconds, row) => seconds + row.seconds_read, 0), 30);

    install(model, storage(), shared);
    const reopened = await data.loadCrashPlanData(model.cached);
    assert.equal(reopened.plans[0].blocks[0].state, 'done');
  });

  test('separate devices finish a saved group without crediting lifetime reading or a later review', async () => {
    const {model} = setup();
    const {state} = model;
    state.sections.push(section(sectionB, 'Second', {ord: 2}));
    state.plans[0].blocks = [{...block(blockA, sectionA, 'doing'), section_ids: [sectionA, sectionB], minutes: 40},
      block(reviewB, sectionB)];
    await model.liveReader.saveProgress(bookId, {sectionId: sectionB, layer: 'original', seconds: 300, finished: true});
    await finish(model, sectionA, blockA);
    assert.equal(state.plans[0].blocks[0].state, 'doing');
    assert.equal(state.committed.length, 1, 'partial group completion is durable before switching devices');

    const laptop = {...model, sessionId: 'independent-laptop'};
    const laptopSession = storage();
    const laptopLocal = storage();
    install(laptop, laptopSession, laptopLocal);
    const laptopData = await newDevice();
    assert.equal(laptopSession.length, 0);
    assert.equal(laptopLocal.length, 0);
    const opened = await laptopData.loadCrashPlanData(model.cached);
    assert.deepEqual(opened.planProgress.map(row => [row.sectionId, row.blockId, row.state]), [[sectionA, blockA, 'done']]);
    assert.equal(await laptopData.canFinishCrashPlanSection(bookId, planId, blockA, sectionA), false);
    assert.equal(await laptopData.canFinishCrashPlanSection(bookId, planId, blockA, sectionB), true);
    await finish(laptop, sectionB, blockA, 'original', laptopData);
    assert.deepEqual(state.plans[0].blocks.map(row => row.state), ['done', 'doing']);
    assert.deepEqual(state.commands.map(command => command.expectedVersion), [7, 8]);
    assert.equal(state.progress.find(row => row.section_id === sectionB)?.seconds_read, 315);

    install({...model, sessionId: 'third-device'}, storage(), storage());
    const reopened = await (await newDevice()).loadCrashPlanData(model.cached);
    assert.deepEqual(reopened.planProgress.map(row => [row.sectionId, row.blockId, row.state]),
      [[sectionA, blockA, 'done'], [sectionB, blockA, 'done']]);
    assert.equal(await data.canFinishCrashPlanSection(bookId, planId, reviewB, sectionB), true);
  });

  test('Undo of a group reading save restores server evidence without reviving local completion', async () => {
    const {model} = setup();
    const {state} = model;
    state.sections.push(section(sectionB, 'Second', {ord: 2}));
    state.plans[0].blocks = [{...block(blockA, sectionA, 'doing'), section_ids: [sectionA, sectionB], minutes: 40}];
    await finish(model, sectionA, blockA);
    const partial = structuredClone(state.plans[0]);
    await finish(model, sectionB, blockA);
    assert.equal(state.plans[0].blocks[0].state, 'done');
    // The database Undo restores the prior plan snapshot; ordinary book progress remains Done.
    state.plans[0] = partial;
    const restored = await data.loadCrashPlanData(model.cached);
    assert.equal(restored.plans[0].blocks[0].state, 'doing');
    assert.equal(restored.progress.filter(row => row.state === 'done').length, 2);
    assert.deepEqual(restored.planProgress.filter(row => row.state === 'done').map(row => row.sectionId), [sectionA]);
    assert.equal(await data.canFinishCrashPlanSection(bookId, planId, blockA, sectionB), true);
  });

  test('a reload replays a lost reading receipt without repeating a save another device has undone', async () => {
    const {model, session, shared} = setup();
    const {state} = model;
    const previous = structuredClone(state.plans[0]);
    state.loseNextPlanReply = true;
    await assert.rejects(finish(model, sectionA, blockA), /HTTP 503 after committing/);
    const [issued] = state.commands;
    assert.equal(state.plans[0].blocks[0].state, 'done');
    // Undo restores this command's prior plan row while its immutable receipt remains.
    state.plans[0] = previous;
    install(model, session, shared);
    const remounted = await newDevice();
    const reopened = await remounted.loadCrashPlanData(model.cached);
    assert.deepEqual(state.commands, [issued, issued], 'reload retries the original operation instead of issuing the undone save again');
    assert.deepEqual(state.committed, [issued.operationId]);
    assert.deepEqual(reopened.plans[0], previous);
    assert.ok(reopened.planProgress.every(row => row.state !== 'done'));
    assert.equal(await remounted.canFinishCrashPlanSection(bookId, planId, blockA, sectionA), true);
  });

  test('Replan transfers grouped elapsed reading to its new replacement and accepts an already-open reading finish', async () => {
    const {model} = setup();
    const {state} = model;
    state.sections[0].minutes = {original: 8};
    state.sections.push(section(sectionB, 'Second', {ord: 2, minutes: {original: 8}}));
    state.plans[0].blocks = [{...block(blockA, sectionA, 'doing'), section_ids: [sectionA, sectionB], minutes: 16}];
    const change: ProgressChange = {sectionId: sectionA, layer: 'original', seconds: 300, finished: false};
    data.rememberCrashPlanReading(bookId, planId, blockA, change);
    await model.liveReader.saveProgress(bookId, change);
    const loaded = await data.loadCrashPlanData(model.cached);
    const nowMs = Date.parse('2026-12-31T11:57:00Z');
    const blocks = replanBlocks({plan: loaded.plans[0], sections: loaded.sections,
      progress: loaded.planProgress, nowMs});
    assert.deepEqual(blocks.map(row => [row.section_ids, row.minutes, row.state]), [[[sectionA], 3, 'doing']]);
    assert.notEqual(blocks[0].id, blockA);
    await data.updateCrashPlan(loaded.plans[0], {blocks});

    const reopened = await data.loadCrashPlanData(model.cached);
    assert.deepEqual(reopened.planProgress.map(row => [row.blockId, row.sectionId, row.seconds]), [[blocks[0].id, sectionA, 300]]);
    assert.deepEqual(replanBlocks({plan: reopened.plans[0], sections: reopened.sections,
      progress: reopened.planProgress, nowMs}), blocks);
    await finish(model, sectionA, blockA);
    assert.equal(state.plans[0].blocks[0].state, 'done');
    assert.equal(state.progress[0].seconds_read, 315);
  });

  test('an obsolete group link cannot complete a separately scheduled review retained by Replan', async () => {
    const {model} = setup();
    const {state} = model;
    state.sections[0].minutes = {original: 10};
    state.sections.push(section(sectionB, 'Second', {ord: 2, minutes: {original: 10}}));
    state.plans[0].blocks = [
      {...block(blockA, sectionA, 'doing'), section_ids: [sectionA, sectionB], minutes: 20},
      {...block(reviewB, sectionB), minutes: 10},
    ];
    const loaded = await data.loadCrashPlanData(model.cached);
    const blocks = replanBlocks({plan: loaded.plans[0], sections: loaded.sections,
      progress: loaded.planProgress, examSectionIds: [sectionB], nowMs: Date.parse('2026-12-31T11:50:00Z')});
    assert.deepEqual(blocks.map(row => row.id), [reviewB]);
    await data.updateCrashPlan(loaded.plans[0], {blocks});
    await finish(model, sectionB, blockA);
    assert.notEqual(state.plans[0].blocks[0].state, 'done');
    assert.equal(state.committed.length, 1);
    await finish(model, sectionB, reviewB);
    assert.equal(state.plans[0].blocks[0].state, 'done');
    assert.equal(state.committed.length, 2);
  });

  test('a committed replacement with a lost reply transfers elapsed credit when its exact save is recovered', async () => {
    const {model} = setup();
    const {state} = model;
    state.sections[0].minutes = {original: 8};
    state.sections.push(section(sectionB, 'Second', {ord: 2, minutes: {original: 8}}));
    state.plans[0].blocks = [{...block(blockA, sectionA, 'doing'), section_ids: [sectionA, sectionB], minutes: 16}];
    const change: ProgressChange = {sectionId: sectionA, layer: 'original', seconds: 300, finished: false};
    data.rememberCrashPlanReading(bookId, planId, blockA, change);
    await model.liveReader.saveProgress(bookId, change);
    const loaded = await data.loadCrashPlanData(model.cached);
    const blocks = [{...block(sectionA, sectionA, 'doing'), minutes: 3}];
    state.loseNextPlanReply = true;
    await assert.rejects(data.updateCrashPlan(loaded.plans[0], {blocks}), /HTTP 503 after committing/);
    assert.equal(state.plans[0].blocks[0].id, sectionA);
    // A separate refinement arrives before the exact retry: the receipt still proves the original replacement.
    state.plans[0] = {...state.plans[0], blocks: [...state.plans[0].blocks, block(reviewB, sectionB)],
      version: state.plans[0].version + 1};
    const recovery = data.pendingCrashPlanSave(bookId);
    assert.ok(recovery);
    const recovered = await recovery();
    assert.deepEqual(recovered.blocks.map(row => row.id), [sectionA, reviewB]);
    assert.deepEqual(state.commands[0], state.commands[1]);
    assert.equal(state.committed.length, 1);
    const reopened = await data.loadCrashPlanData(model.cached);
    assert.deepEqual(reopened.planProgress.map(row => [row.blockId, row.seconds]), [[sectionA, 300]]);
    await finish(model, sectionA, blockA);
    assert.equal(state.plans[0].blocks[0].state, 'done');
  });

  test('a rejected replacement never redirects recorded reading or a stale visit to another saved block', async () => {
    const {model} = setup();
    const {state} = model;
    state.sections.push(section(sectionB, 'Second', {ord: 2}));
    state.plans[0].blocks = [{...block(blockA, sectionA, 'doing'), section_ids: [sectionA, sectionB], minutes: 40}];
    const change: ProgressChange = {sectionId: sectionA, layer: 'original', seconds: 300, finished: false};
    data.rememberCrashPlanReading(bookId, planId, blockA, change);
    await model.liveReader.saveProgress(bookId, change);
    const loaded = await data.loadCrashPlanData(model.cached);
    const blocks = [{...block(sectionA, sectionA, 'doing'), minutes: 15}];
    state.plans[0].version++;
    await assert.rejects(data.updateCrashPlan(loaded.plans[0], {blocks}), /changed on another device/);
    const unchanged = await data.loadCrashPlanData(model.cached);
    assert.deepEqual(unchanged.planProgress.map(row => [row.blockId, row.seconds]), [[blockA, 300]]);
    assert.equal(state.committed.length, 0);

    // A later independent edit reuses the section's usual singleton ID; the failed command cannot authorize a transfer.
    state.plans[0] = {...state.plans[0], blocks, version: state.plans[0].version + 1};
    const independent = await data.loadCrashPlanData(model.cached);
    assert.ok(independent.planProgress.every(row => row.blockId !== sectionA));
    await finish(model, sectionA, blockA);
    assert.equal(state.plans[0].blocks[0].state, 'doing');
    assert.equal(state.committed.length, 0);
  });

  test('reopening a stable wrong-answer link resolves the rewritten paragraph and pins that fresh document', async () => {
    const {model} = setup();
    const {state} = model;
    const checkId = id(41);
    state.plans[0].blocks[0].check_id = checkId;
    state.checks = [{id: checkId, source_id: bookId, plan_id: planId, block_id: blockA, section_id: null, version: 1,
      questions: [{id: 'proof', kind: 'mcq', prompt: 'Which fact?', options: ['A', 'B'], answer: 'A',
        explanation: 'Use this paragraph.', anchor: {exact: 'A useful fact.', prefix: '', suffix: ''}}]}];
    const layer: ReaderLayerRecord = {id: id(42), source_id: bookId, section_id: sectionA, layer: 'crash', author: 'claude',
      body: 'An earlier paragraph.\n\nA useful fact.', cleared: false, stale: false, handoff_id: null, refs: [], version: 1};
    state.layers = [layer];
    const href = planParagraphPath(bookId, {planId, blockId: blockA, checkId, questionId: 'proof'});
    const reference = planParagraphFromQuery(new URL(href, 'https://lemma.invalid').searchParams);
    assert.ok(reference);
    const original = await resolvePlanParagraph(model.cached, reference);
    assert.equal(original?.query.get('anchor'), 'block-2');

    // The href in the original tab stays unchanged while a different session rewrites the source.
    layer.body = 'Inserted paragraph.\n\n' + layer.body;
    layer.version++;
    const reopened = await resolvePlanParagraph(model.cached, reference);
    assert.ok(reopened);
    assert.equal(reopened.sectionId, sectionA);
    assert.equal(reopened.query.get('layer'), 'crash');
    assert.equal(reopened.query.get('anchor'), 'block-3');
    assert.equal(reopened.query.get('planId'), planId);
    assert.equal(reopened.query.get('blockId'), blockA);
    assert.equal(reopened.query.has('checkId'), false);
    const target = reopened.content.crash?.blocks.find(row => row.id === reopened.query.get('anchor'));
    assert.ok(target && target.type === 'paragraph' && target.content.some(part => part.type === 'text' && part.text === 'A useful fact.'));

    layer.body = 'The tested paragraph was removed.';
    assert.equal(await resolvePlanParagraph(model.cached, reference), null);
    state.checks = [];
    assert.equal(await resolvePlanParagraph(model.cached, reference), null);
  });

  test('a paragraph rewrite during destination loading is retried instead of pairing mismatched source and blocks', async () => {
    const {model} = setup();
    const {state} = model;
    const checkId = id(41);
    state.checks = [{id: checkId, source_id: bookId, plan_id: planId, block_id: blockA, section_id: null, version: 1,
      questions: [{id: 'proof', kind: 'short', prompt: 'Which fact?', options: [], answer: 'A',
        explanation: 'Use this paragraph.', anchor: {exact: 'A useful fact.', prefix: '', suffix: ''}}]}];
    state.sections[0].body = 'A useful fact.';
    state.afterSectionRead = () => {state.sections[0].body = 'The source changed.';};
    await assert.rejects(resolvePlanParagraph(model.cached, {planId, blockId: blockA, checkId, questionId: 'proof'}),
      /text changed while opening the paragraph/);
  });

  test('a pinned paragraph visit receives current book completion and position while retaining its resolved outline', async () => {
    const {model} = setup();
    const pinned = {...model.cached, structureVersion: 1};
    const position = {sectionId: sectionA, layer: 'original' as const,
      anchor: {block: 'block-1', offset: 0, fraction: 1}, updatedAt: 100};
    await finish(model, sectionA, blockA);
    const current = {...model.cached, structureVersion: 2, position, sections: [],
      progress: model.state.progress.map(row => ({sectionId: row.section_id, layer: row.layer,
        state: row.status, seconds: row.seconds_read}))};
    const displayed = withCurrentBookReading(pinned, current);
    assert.equal(displayed.structureVersion, 1);
    assert.equal(displayed.sections, pinned.sections);
    assert.equal(displayed.progress, current.progress);
    assert.equal(displayed.progress[0].state, 'done');
    assert.equal(displayed.position, position);
    assert.deepEqual(pinned.progress, []);
    assert.equal(pinned.position, null);
  });

  for (const duringWrite of [false, true]) {
    test(`a retained checked group completes when a member retires ${duringWrite ? 'during its progress write' : 'before completion'}`, async () => {
      const {model} = setup();
      const {state} = model;
      const retired = section(sectionB, 'Removed section', {ord: 2, active: duringWrite});
      state.sections.push(retired);
      state.plans[0].blocks = [{...block(blockA, sectionA, 'doing'),
        section_ids: [sectionA, sectionB], minutes: 40, check_id: id(41)}];
      if (duringWrite) state.beforeProgressWrite = change => {
        if (change.sectionId === sectionB) retired.active = false;
      };
      // A correct retained check calls the same completion operation before marking its plan block Done.
      const progress = await data.completeCrashPlanBlock(bookId, [
        {sectionId: sectionA, layer: 'original'}, {sectionId: sectionB, layer: 'original'},
      ]);
      assert.deepEqual(progress.map(row => [row.sectionId, row.state]), [[sectionA, 'done']]);
      assert.deepEqual(state.progress.map(row => row.section_id), [sectionA]);
      assert.deepEqual(state.progressAttempts.map(row => row.sectionId), duringWrite ? [sectionA, sectionB] : [sectionA]);
      const saved = await data.updateCrashPlan(state.plans[0], {
        blocks: state.plans[0].blocks.map(row => ({...row, state: 'done' as const})),
      });
      assert.equal(saved.blocks[0].state, 'done');
      assert.equal(saved.blocks[0].check_id, id(41));
      assert.equal(state.plans[0].blocks[0].state, 'done');
    });
  }

  test('an unrelated missing progress record still prevents completion of an active checked group', async () => {
    const {model} = setup();
    const {state} = model;
    state.sections.push(section(sectionB, 'Still active', {ord: 2}));
    state.plans[0].blocks = [{...block(blockA, sectionA, 'doing'), section_ids: [sectionA, sectionB],
      minutes: 40, check_id: id(41)}];
    state.beforeProgressWrite = change => {
      if (change.sectionId === sectionB) throw new LemmaError('not_found', 'Unrelated missing progress record.');
    };
    await assert.rejects(data.completeCrashPlanBlock(bookId, [
      {sectionId: sectionA, layer: 'original'}, {sectionId: sectionB, layer: 'original'},
    ]), /Unrelated missing progress record/);
    assert.equal(state.plans[0].blocks[0].state, 'doing');
    assert.equal(state.commands.length, 0);
  });
}
