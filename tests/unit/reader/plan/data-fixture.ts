import assert from 'node:assert/strict';
import {LemmaError} from '../../../../src/data/api';
import type {
  ReaderBook, ReaderCheck, ReaderCommand, ReaderLayerRecord, ReaderPage, ReaderPageRequest,
  ReaderPlan, ReaderPlanBlock, ReaderProgress, ReaderReceipt, ReaderSection,
} from '../../../../src/data/reader';
import type {LiveReadingBook} from '../../../../src/features/reader/shared/liveReader';
import {applyProgress, type ProgressChange, type ReadingLayer, type ReadingProgress} from '../../../../src/features/reader/shared/readingModel';
import {buildPlanBlocks, currentPlanBlock, replanBlocks} from '../../../../src/features/reader/plan/planner';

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
  const cached: LiveReadingBook = {
    id: bookId, title: 'Cached book', returnTo: '/p/algebra', pdf: false, structureVersion: 1, pageCount: null,
    source: {filename: 'old.tex', storage_path: null, outline: [], has_text: true, projects: {slug: 'algebra'}},
    sections: [{id: sectionA, title: 'First', parentId: null, ord: 1, kind: 'section', minutes: {original: 20}}],
    position: null, progress: [],
  };
  const state = {
    metadata: {source_id: bookId, project_id: projectId, title: cached.title, page_count: null, structure_version: 1} as ReaderBook,
    refreshed: cached,
    sections: [section(sectionA, 'First')],
    layers: [] as ReaderLayerRecord[],
    plans: [{id: planId, source_id: bookId, goal: 'skim', minutes: 120, ends_at: '2026-12-31T12:00:00Z',
      blocks: [block(blockA, sectionA, 'doing')], exam_id: null, version: 7}] as ReaderPlan[],
    progress: [] as ReaderProgress[],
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
    ownerId: `plan-data-fixture-owner-${++nextOwner}`,
    cached,
    state,
    reader: {
      async readBook(book: string) {checkBook(book); return structuredClone(state.metadata);},
      async listSections(book: string, request?: ReaderPageRequest) {checkBook(book); return page(state.sections, request);},
      async listPlans(book: string, request?: ReaderPageRequest) {checkBook(book); return page(state.plans, request);},
      async listChecks(book: string, request?: ReaderPageRequest) {checkBook(book); return page<ReaderCheck>([], request);},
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
      async saveProgress(book: string, change: ProgressChange): Promise<ReadingProgress> {
        checkBook(book);
        assert.ok(state.sections.some(section => section.id === change.sectionId));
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
  install: (fixture: PlanDataFixture, storage: PlanDataTestStorage) => void) {
  function setup(fault?: 'get' | 'set') {
    const model = fixture();
    const session = storage(fault);
    install(model, session);
    return {model, session};
  }

  async function finish(model: PlanDataFixture, sectionId: string, blockId: string | null, layer: ReadingLayer = 'original') {
    const change: ProgressChange = {sectionId, layer, seconds: 15, finished: true};
    const intent = data.rememberCrashPlanReading(bookId, planId, blockId, change);
    assert.ok(intent);
    await model.liveReader.saveProgress(bookId, change);
    await data.saveCrashPlanReading(bookId, planId, change, intent);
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
    assert.equal(state.committed.length, 1);
    assert.equal(state.progress.filter(row => row.status === 'done').length, 2);
    // A fresh tab has no session journal; it must see the completion persisted by the reading adapter.
    install(model, storage());
    const otherTab = await data.loadCrashPlanData(model.cached);
    assert.equal(otherTab.planProgress.length, 0);
    assert.deepEqual(otherTab.plans[0].blocks.map(row => row.state), ['done', 'doing']);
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

    install(original.model, original.session);
    await data.saveCrashPlanReading(bookId, planId, change, intent);
    assert.equal(original.model.state.plans[0].blocks[0].state, 'done');
    assert.equal(original.model.state.commands.length, 1);
    assert.equal(other.model.state.plans[0].blocks[0].state, 'doing');
  });
}
