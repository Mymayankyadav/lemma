import type {Route} from '@playwright/test';
import type {ReaderCheck, ReaderCheckAnswer, ReaderCommand, ReaderLayerRecord, ReaderPlan, ReaderReceipt} from '../../../src/data/reader';
import {readerFixture, type ReaderFixtureSurface} from './fixture';

const id = (n: number) => '77777777-7777-4777-8777-' + String(n).padStart(12, '0');
export const crashParagraph = 'A closed contour traversed twice adds its turn count on each pass.';
export const checkPrompts = {
  one: 'How many turns does a positive loop make when traced twice?',
  several: 'Which traversals have a positive turn count?',
  short: 'What quantity counts signed turns around a point?',
};

function rows(route: Route, data: unknown[]) {
  const single = route.request().headers().accept?.includes('vnd.pgrst.object');
  return route.fulfill({json: single ? data[0] ?? null : data});
}

export async function crashPlanFixture({
  failCreateResponse = false, failAnswerResponseFor = '', emptyAttachedCheckReads = 0,
  timedTheorem = false, autoAttachCheck = true, failPlanCompletionResponse = false,
}: {
  failCreateResponse?: boolean; failAnswerResponseFor?: string; emptyAttachedCheckReads?: number;
  timedTheorem?: boolean; autoAttachCheck?: boolean; failPlanCompletionResponse?: boolean;
} = {}) {
  const book = await readerFixture();
  const formula = book.sections.find(section => section.anchor === 'sec:formula')!;
  // readerFixture exposes parsed section rows, while the importer can also persist typed block rows.
  const theorem = {...book.cauchy, id: id(600), parent_id: book.cauchy.id, ord: 0, kind: 'theorem',
    anchor: 'thm:cauchy', label: '1.1', title: 'Integrals around a small loop',
    body: 'A holomorphic function integrates to zero around a sufficiently small closed loop.',
    minutes: timedTheorem ? {original: 20, explained: 8, crash: 2} : {}};
  const minutes = new Map([
    [book.winding.id, {original: 80, explained: 65, crash: 45}],
    [book.cauchy.id, {original: 35, crash: 5}],
    [book.example.id, {original: 56, explained: 25, crash: 10}],
    [formula.id, {original: 45}],
    [theorem.id, theorem.minutes],
  ]);
  const sections = [...book.sections, theorem].map(section => ({...section, minutes: minutes.get(section.id) ?? {}}));
  const plans = new Map<string, ReaderPlan>();
  const checks = new Map<string, ReaderCheck>();
  const answers = new Map<string, ReaderCheckAnswer>();
  const writes: ReaderCommand[] = [];
  const layerReads: string[] = [];
  const receipts = new Map<string, ReaderReceipt>();
  let nextVersion = 10;
  let missingReply = failCreateResponse;
  let missingAnswerReply = failAnswerResponseFor;
  let missingPlanCompletionReply = failPlanCompletionResponse;
  let missingChecks = emptyAttachedCheckReads;
  const layerBase = {source_id: book.ids.latex, version: 1, author: 'claude', handoff_id: null,
    stale: false, cleared: false} as const;
  let crashLayer: ReaderLayerRecord = {...layerBase, refs: [], id: id(2), section_id: book.winding.id, layer: 'crash',
    body: ['Keep track of orientation as you move.', crashParagraph].join('\n\n')};
  const explainedLayer: ReaderLayerRecord = {...layerBase, refs: [], id: id(3), section_id: book.example.id, layer: 'explained',
    body: 'Trace the curve through two regions.'};
  const exam = {id: id(1), title: 'Complex Analysis final', status: 'planned', starts_at: '2027-02-01T10:00:00.000Z',
    blueprint: [{key: 'winding', section: 'sec:winding', title: 'The winding number', marks: 10}]};

  function attachCheck(planId: string, {sectionId = book.winding.id, exact = crashParagraph}: {sectionId?: string; exact?: string} = {}) {
    const plan = plans.get(planId);
    if (!plan) throw new Error('The fixture plan must be saved before adding a check.');
    const block = plan.blocks.find(row => row.section_ids.includes(sectionId));
    if (!block) return;
    const quote = {exact, prefix: '', suffix: ''};
    // Model the existing Claude check command attaching a new check to the saved block.
    const check: ReaderCheck = {
      id: id(nextVersion), source_id: plan.source_id, plan_id: plan.id, block_id: block.id, section_id: null, version: nextVersion++,
      questions: [
        {id: 'loop', kind: 'mcq', prompt: checkPrompts.one, options: ['Zero', 'One', 'Two'],
          answer: 'Two', explanation: 'The turn counts add over repeated traversals.', anchor: quote},
        {id: 'positive', kind: 'msq', prompt: checkPrompts.several,
          options: ['Positive loop', 'Positive double loop', 'Clockwise loop'],
          answer: ['Positive loop', 'Positive double loop'], explanation: 'Positive loops add turns.', anchor: quote},
        {id: 'quantity', kind: 'short', prompt: checkPrompts.short, options: ['Winding number', 'Arc length'], answer: 'Winding number',
          explanation: 'The winding number records the signed turn count.', anchor: quote},
      ],
    };
    checks.set(check.id, check);
    plans.set(plan.id, {...plan, version: nextVersion++, blocks: plan.blocks.map(row => row.id === block.id ? {...row, check_id: check.id} : row)});
  }

  function replaceCrashBody(body: string) {
    crashLayer = {...crashLayer, version: crashLayer.version + 1, body};
    return crashLayer.version;
  }

  function prependCrashParagraph(text: string) {
    return replaceCrashBody(text + '\n\n' + crashLayer.body);
  }

  async function install(page: ReaderFixtureSurface) {
    await book.install(page);
    await page.route('**/rest/v1/**', async route => {
      const request = route.request();
      const url = new URL(request.url());
      const resource = url.pathname.split('/rest/v1/')[1];
      const eq = (key: string) => url.searchParams.get(key)?.replace(/^eq\./, '');
      const source = eq('source_id');
      if (resource === 'rpc/reader_command') {
        const {p}: {p: ReaderCommand} = request.postDataJSON();
        if (p.resource !== 'reader_plans' && p.resource !== 'reader_check_answers') return route.fallback();
        writes.push(p);
        const previousReceipt = receipts.get(p.operationId);
        if (previousReceipt) return route.fulfill({json: previousReceipt});
        let saved: ReaderPlan | ReaderCheckAnswer;
        if (p.resource === 'reader_plans') {
          if (p.operation === 'delete') return route.fulfill({status: 400, json: {message: 'Unexpected plan deletion'}});
          if (p.operation === 'create') {
            saved = {id: p.target.id ?? id(nextVersion), source_id: p.target.source_id,
              ...p.patch, exam_id: p.patch.exam_id ?? null, version: nextVersion++};
          } else {
            const previous = plans.get(p.target.id);
            if (previous?.version !== p.expectedVersion) return route.fulfill({json: {
              status: 'conflict', operationId: p.operationId, actionNo: null, changed: [],
              conflict: {currentVersion: previous?.version},
            }});
            saved = {...previous, ...p.patch, version: nextVersion++};
          }
          plans.set(saved.id, saved);
          if (p.operation === 'create' && autoAttachCheck && saved.exam_id) attachCheck(saved.id);
        } else {
          const key = `${p.target.check_id}:${p.target.question_id}`;
          const previous = answers.get(key);
          if ((previous?.version ?? 0) !== p.expectedVersion) return route.fulfill({json: {
            status: 'conflict', operationId: p.operationId, actionNo: null, changed: [],
            conflict: {currentVersion: previous?.version},
          }});
          saved = {...p.target, ...p.patch, id: previous?.id ?? id(nextVersion), version: nextVersion++};
          answers.set(key, saved);
        }
        const receipt = {status: 'ok' as const, operationId: p.operationId, actionNo: nextVersion,
          changed: [{id: saved.id, version: saved.version}]};
        receipts.set(p.operationId, receipt);
        if (missingReply && p.resource === 'reader_plans' && p.operation === 'create') {
          missingReply = false;
          return route.fulfill({status: 503, json: {message: 'Connection interrupted while saving'}});
        }
        if (p.resource === 'reader_check_answers' && p.target.question_id === missingAnswerReply) {
          missingAnswerReply = '';
          return route.fulfill({status: 503, json: {message: 'Connection interrupted while saving the answer'}});
        }
        if (missingPlanCompletionReply && p.resource === 'reader_plans' && p.operation === 'update' &&
            p.patch.blocks?.some(block => block.state === 'done')) {
          missingPlanCompletionReply = false;
          return route.fulfill({status: 503, json: {message: 'Connection interrupted while confirming the finished block'}});
        }
        return route.fulfill({json: receipt});
      }
      if (resource === 'reader_sections' && source === book.ids.latex) {
        return rows(route, sections.filter(section => !eq('id') || section.id === eq('id')));
      }
      if (resource === 'reader_layers' && source === book.ids.latex) {
        const section = eq('section_id');
        if (section) layerReads.push(section);
        if (section === book.winding.id) return rows(route, [crashLayer]);
        if (section === book.example.id) return rows(route, [explainedLayer]);
      }
      if (resource === 'reader_plans') return rows(route, [...plans.values()].filter(plan => plan.source_id === source));
      if (resource === 'reader_checks') {
        if (checks.size && missingChecks > 0) {
          missingChecks--;
          return rows(route, []);
        }
        return rows(route, [...checks.values()].filter(check => check.source_id === source));
      }
      if (resource === 'reader_check_answers') return rows(route, [...answers.values()].filter(answer => answer.check_id === eq('check_id')));
      if (resource === 'exam_sittings') return rows(route, [exam]);
      return route.fallback();
    });
  }

  return {...book, sections, formula, theorem, exam, plans, answers, writes, layerReads, attachCheck, replaceCrashBody,
    prependCrashParagraph, install};
}
