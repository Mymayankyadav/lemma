import assert from 'node:assert/strict';
import type {
  ReaderBook, ReaderCheck, ReaderCommand, ReaderLayerRecord, ReaderPage, ReaderPageRequest,
  ReaderPlan, ReaderPlanBlock, ReaderProgress, ReaderReceipt, ReaderSection,
} from '../../../../src/data/reader';
import type {LiveReadingBook} from '../../../../src/features/reader/shared/liveReader';
import {applyProgress, type ProgressChange, type ReadingProgress} from '../../../../src/features/reader/shared/readingModel';
import {buildPlanBlocks} from '../../../../src/features/reader/plan/planner';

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
    refreshes: [] as string[],
    examReads: [] as {project: string; slug: string}[],
  };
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
        const index = state.plans.findIndex(plan => plan.id === command.target.id);
        const previous = state.plans[index];
        assert.ok(previous);
        if (previous.version !== command.expectedVersion) return {
          operationId: command.operationId, status: 'conflict', actionNo: null, changed: [], conflict: {currentVersion: previous.version},
        };
        const updated = {...previous, ...structuredClone(command.patch), version: previous.version + 1};
        state.plans[index] = updated;
        return {operationId: command.operationId, status: 'ok', actionNo: updated.version,
          changed: [{id: updated.id, version: updated.version, resource: 'reader_plans'}]};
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

  async function finish(model: PlanDataFixture, sectionId: string, blockId: string) {
    const change: ProgressChange = {sectionId, layer: 'original', seconds: 15, finished: true};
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
}
