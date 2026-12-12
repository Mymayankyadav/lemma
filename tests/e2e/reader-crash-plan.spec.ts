import {expect, test, type Page} from '@playwright/test';
import {checkPrompts, crashParagraph, crashPlanFixture} from './reader/crash-plan-fixture';
import {newReaderPage, readerUrl} from './reader/fixture';

test.use({serviceWorkers: 'block'});

function testTime() {
  return Math.floor((Date.now() - 30 * 60_000) / 60_000) * 60_000;
}

async function readWithClock(page: Page, intervals: number) {
  await page.bringToFront();
  await expect.poll(() => page.evaluate(() => document.hasFocus())).toBe(true);
  for (let interval = 0; interval < intervals; interval++) {
    // Activity inside the Reader keeps each elapsed interval below its idle cutoff.
    await page.keyboard.press('Shift');
    await page.clock.fastForward(51_000);
  }
}

for (const layout of ['phone', 'wide'] as const) {
  test.describe(`Crash plan on ${layout}`, () => {
    test.use({viewport: layout === 'phone' ? {width: 390, height: 844} : {width: 1180, height: 820},
      hasTouch: layout === 'phone'});

    test('builds a two-hour exam plan, saves quick checks, and replans around a skip', async ({context}) => {
      const fixture = await crashPlanFixture();
      const page = await newReaderPage(context, fixture);
      const started = testTime();
      await page.clock.setFixedTime(started);
      await page.goto(readerUrl(fixture.ids.latex, fixture.winding.id));
      await page.getByRole('link', {name: 'Crash plan'}).click();
      await page.getByLabel('Hours available').fill('2');
      await page.getByLabel('Link to exam').selectOption(fixture.exam.id);
      await page.getByRole('button', {name: 'Build plan'}).click();

      const current = page.locator('[aria-current="step"]');
      const studyBlocks = page.getByRole('region', {name: 'Study blocks'});
      const block = (title: string) => studyBlocks.getByRole('listitem').filter({has: page.getByRole('heading', {name: title, exact: true})});
      await expect(page.getByText('2 h left in this plan')).toBeVisible();
      await expect(page.getByText(fixture.exam.title, {exact: false})).toBeVisible();
      await expect(current).toContainText(fixture.winding.title);
      await expect(current.getByRole('link', {name: 'Read Crash'})).toBeVisible();
      await expect(block(fixture.cauchy.title)).toContainText('35 min');
      await expect(block(fixture.example.title)).toContainText('25 min');
      await expect(block(fixture.formula.title)).toHaveCount(0);
      expect([...fixture.plans.values()][0]).toMatchObject({goal: 'exam', exam_id: fixture.exam.id, minutes: 120});

      const oneAnswer = page.getByRole('group', {name: checkPrompts.one});
      await oneAnswer.getByRole('radio', {name: 'One', exact: true}).check();
      await oneAnswer.getByRole('button', {name: 'Check answer'}).click();
      await expect(page.getByText('Incorrect.', {exact: true})).toBeVisible();
      await expect(page.getByText('The turn counts add over repeated traversals.', {exact: false})).toBeVisible();
      expect([...fixture.answers.values()]).toEqual([expect.objectContaining({question_id: 'loop', answer: 'One'})]);
      expect([...fixture.progress.values()].some(row => row.status === 'done')).toBe(false);

      await page.reload();
      await expect(oneAnswer.getByRole('radio', {name: 'One', exact: true})).toBeChecked();
      const paragraph = page.getByRole('link', {name: 'Read the paragraph'});
      await expect(paragraph).toHaveAttribute('href', /checkId=.+&questionId=loop/);
      const locator = new URLSearchParams((await paragraph.getAttribute('href'))!.split('?')[1]);
      expect(locator.has('anchor')).toBe(false);
      await paragraph.click();
      await expect(page.getByRole('button', {name: 'Crash', exact: true})).toHaveAttribute('aria-pressed', 'true');
      const target = page.locator('[data-reader-anchor]').filter({hasText: crashParagraph});
      await expect(target).toBeInViewport();
      await expect(target).toBeFocused();
      await page.getByRole('link', {name: 'Crash plan'}).click();

      await oneAnswer.getByRole('radio', {name: 'Two', exact: true}).check();
      await oneAnswer.getByRole('button', {name: 'Check answer'}).click();
      await expect(page.getByText('Correct.', {exact: true})).toHaveCount(1);
      const several = page.getByRole('group', {name: checkPrompts.several});
      await several.getByRole('checkbox', {name: 'Clockwise loop'}).check();
      await several.getByRole('button', {name: 'Check answer'}).click();
      await expect(page.getByText('Incorrect.', {exact: true})).toBeVisible();
      await several.getByRole('checkbox', {name: 'Clockwise loop'}).uncheck();
      await several.getByRole('checkbox', {name: 'Positive double loop'}).check();
      await several.getByRole('checkbox', {name: 'Positive loop', exact: true}).check();
      await several.getByRole('button', {name: 'Check answer'}).click();
      await expect(page.getByText('Correct.', {exact: true})).toHaveCount(2);
      const short = page.getByRole('group', {name: checkPrompts.short});
      await short.getByRole('textbox', {name: 'Short answer'}).fill('Arc length');
      await short.getByRole('button', {name: 'Check answer'}).click();
      await expect(page.getByText('Incorrect.', {exact: true})).toBeVisible();
      await short.getByRole('textbox', {name: 'Short answer'}).fill('Winding number');
      await short.getByRole('button', {name: 'Check answer'}).click();
      await expect(page.getByText('Correct.', {exact: true})).toHaveCount(3);
      await expect(block(fixture.winding.title)).toContainText('Done');
      await expect(current).toContainText(fixture.cauchy.title);
      await expect(current.getByRole('link', {name: 'Read Original'})).toBeVisible();
      expect([...fixture.progress.values()]).toContainEqual(expect.objectContaining({
        section_id: fixture.winding.id, layer: 'crash', status: 'done',
      }));
      await page.getByRole('link', {name: 'Back to reading'}).click();
      await expect(page.getByText(/25% read/)).toBeVisible();
      await page.getByRole('link', {name: 'Crash plan'}).click();

      await page.getByRole('button', {name: 'Skip', exact: true}).click();
      await expect(block(fixture.cauchy.title)).toContainText('Skipped');
      await expect(current).toContainText(fixture.example.title);
      await expect(current.getByRole('link', {name: 'Read Explained'})).toBeVisible();
      await page.clock.setFixedTime(started + 49 * 60_000);
      await page.getByRole('button', {name: 'Replan'}).click();
      await expect(page.getByText('1 h 11 min left in this plan')).toBeVisible();
      await expect(block(fixture.formula.title)).toBeVisible();
      await expect(block(fixture.cauchy.title)).toContainText('Skipped');

      await page.clock.setFixedTime(started + 61 * 60_000);
      await page.getByRole('button', {name: 'Replan'}).click();
      await expect(page.getByText('59 min left in this plan')).toBeVisible();
      await expect(block(fixture.formula.title)).toHaveCount(0);
      await page.reload();
      await expect(block(fixture.winding.title)).toContainText('Done');
      await expect(block(fixture.cauchy.title)).toContainText('Skipped');
      await expect(current).toContainText(fixture.example.title);
      expect([...fixture.plans.values()][0].blocks.map(row => row.state)).toEqual(['done', 'skipped', 'doing']);
    });
  });
}

test('ranks a raw LaTeX theorem above earlier prose with the same reading time', async ({context}) => {
  const fixture = await crashPlanFixture();
  // Imported theorem environments can live in the section body without a typed child row.
  fixture.sections.splice(fixture.sections.findIndex(row => row.id === fixture.theorem.id), 1);
  for (const row of fixture.sections) {
    row.minutes = row.id === fixture.cauchy.id || row.id === fixture.winding.id ? {original: 10} : {};
    if (row.id === fixture.winding.id) row.body = String.raw`\begin{theorem}A saved result.\end{theorem}`;
  }
  const page = await newReaderPage(context, fixture);
  await page.clock.setFixedTime(testTime());
  await page.goto(readerUrl(fixture.ids.latex, fixture.cauchy.id, '?plan=1'));
  await page.getByLabel('Hours available').fill('0.17');
  await page.getByRole('button', {name: 'Build plan'}).click();

  await expect(page.locator('[aria-current="step"]')).toContainText(fixture.winding.title);
  expect([...fixture.plans.values()]).toEqual([expect.objectContaining({minutes: 10, blocks: [
    expect.objectContaining({section_ids: [fixture.winding.id], minutes: 10}),
  ]})]);
});

for (const {name, delayReplay} of [
  {name: 'uses an end time and retries the exact plan after an interrupted response', delayReplay: false},
  {name: 'keeps New plan disabled until a delayed create retry completes', delayReplay: true},
]) {
  test(name, async ({context}) => {
    const fixture = await crashPlanFixture({failCreateResponse: true});
    const page = await newReaderPage(context, fixture);
    const started = testTime();
    const deadline = new Date(started + 120 * 60_000);
    const localValue = new Date(deadline.getTime() - deadline.getTimezoneOffset() * 60_000).toISOString().slice(0, 16);
    await page.clock.setFixedTime(started);
    await page.goto(readerUrl(fixture.ids.latex, fixture.winding.id, '?plan=1'));
    await page.getByRole('radio', {name: 'End time'}).check();
    await page.getByLabel('Finish by').fill(localValue);
    await page.getByRole('button', {name: 'Build plan'}).click();
    const retry = page.getByRole('button', {name: 'Retry save'});
    await expect(retry).toBeVisible();
    // A route remount recovers the command with its original time budget.
    await page.getByRole('link', {name: 'Back to reading'}).click();
    await page.clock.setFixedTime(started + 10 * 60_000);
    await page.getByRole('link', {name: 'Crash plan'}).click();
    const newPlan = page.getByRole('button', {name: 'New plan'});
    const studyBlocks = page.getByRole('region', {name: 'Study blocks'});
    await expect(retry).toBeVisible();
    await expect(newPlan).toBeDisabled();
    const createWrites = () => fixture.writes.filter(write => write.resource === 'reader_plans' && write.operation === 'create');

    if (delayReplay) {
      const replayStarted = Promise.withResolvers<void>();
      const releaseReplay = Promise.withResolvers<void>();
      await page.route('**/rest/v1/rpc/reader_command', async route => {
        const {p} = route.request().postDataJSON();
        if (p.resource === 'reader_plans' && p.operation === 'create') {
          replayStarted.resolve();
          await releaseReplay.promise;
        }
        return route.fallback();
      });
      try {
        await retry.click();
        await replayStarted.promise;
        // The first create committed, and clicking Retry save has already hidden the notice.
        await expect(studyBlocks).toBeVisible();
        await expect(retry).toHaveCount(0);
        await expect(newPlan).toBeDisabled();
        expect(createWrites()).toHaveLength(1);
      } finally {
        releaseReplay.resolve();
      }
    } else {
      await retry.click();
    }

    // New plan becomes available after the replay is confirmed and the plan is refreshed.
    await expect(newPlan).toBeEnabled();
    const writes = createWrites();
    expect(writes).toHaveLength(2);
    expect(writes[0]).toEqual(writes[1]);
    await expect(studyBlocks).toBeVisible();
    await expect(retry).toHaveCount(0);
    expect([...fixture.plans.values()]).toEqual([expect.objectContaining({minutes: 120, exam_id: null, ends_at: deadline.toISOString()})]);
  });
}

test('immediately reflects a section finished in the reading view and preserves it when replanning', async ({context}) => {
  const fixture = await crashPlanFixture();
  const started = testTime();
  const planId = '77777777-7777-4777-8777-000000000900';
  fixture.plans.set(planId, {id: planId, source_id: fixture.ids.latex, goal: 'skim', exam_id: null, version: 3,
    minutes: 120, ends_at: new Date(started + 120 * 60_000).toISOString(), blocks: [{
      id: fixture.formula.id, title: fixture.formula.title, section_ids: [fixture.formula.id], minutes: 45, state: 'doing',
    }]});
  const page = await newReaderPage(context, fixture);
  await page.clock.setFixedTime(started);
  await page.goto(readerUrl(fixture.ids.latex, fixture.formula.id, `?plan=1&planId=${planId}`));
  const studyBlocks = page.getByRole('region', {name: 'Study blocks'});
  const formula = studyBlocks.getByRole('listitem').filter({has: page.getByRole('heading', {name: fixture.formula.title, exact: true})});
  await expect(formula).toContainText('Current block');
  await formula.getByRole('link', {name: 'Read Original'}).click();
  await page.getByRole('button', {name: 'Finish section'}).click();
  await expect(page.getByText('Section read', {exact: true})).toBeVisible();
  await page.getByRole('link', {name: 'Crash plan'}).click();
  // The clock has not advanced: this is still inside the app's normal 30-second query freshness window.
  await expect(formula).toContainText('Done');
  await expect.poll(() => fixture.plans.get(planId)?.blocks[0].state).toBe('done');
  await page.getByRole('button', {name: 'Replan'}).click();
  await expect(formula).toContainText('Done');
  expect(fixture.plans.get(planId)?.blocks.find(block => block.id === fixture.formula.id)?.state).toBe('done');
});

test('reflects a reading save that finishes after the plan has already reopened', async ({context}) => {
  const fixture = await crashPlanFixture();
  const started = testTime();
  const planId = '77777777-7777-4777-8777-000000000901';
  fixture.plans.set(planId, {id: planId, source_id: fixture.ids.latex, goal: 'skim', exam_id: null, version: 3,
    minutes: 120, ends_at: new Date(started + 120 * 60_000).toISOString(), blocks: [{
      id: fixture.formula.id, title: fixture.formula.title, section_ids: [fixture.formula.id], minutes: 45, state: 'doing',
    }]});
  const page = await newReaderPage(context, fixture);
  await page.clock.setFixedTime(started);
  let release!: () => void;
  let requested!: () => void;
  const gate = new Promise<void>(resolve => {release = resolve;});
  const requestStarted = new Promise<void>(resolve => {requested = resolve;});
  await page.route('**/rest/v1/rpc/reader_command', async route => {
    const {p} = route.request().postDataJSON();
    if (p.resource === 'reader_progress' && p.target.section_id === fixture.formula.id && p.patch.status === 'done') {
      requested();
      await gate;
    }
    return route.fallback();
  });
  await page.goto(readerUrl(fixture.ids.latex, fixture.formula.id, `?plan=1&planId=${planId}`));
  const block = page.getByRole('region', {name: 'Study blocks'}).getByRole('listitem');
  await block.getByRole('link', {name: 'Read Original'}).click();
  await page.getByRole('button', {name: 'Finish section'}).click();
  await requestStarted;
  const initialRead = page.waitForResponse(response => response.request().method() === 'GET' &&
    new URL(response.url()).pathname.endsWith('/reader_progress'));
  await page.getByRole('link', {name: 'Crash plan'}).click();
  await initialRead;
  await expect(page.getByRole('button', {name: 'Replan'})).toBeEnabled();
  await expect(block).toContainText('Current block');
  release();
  await expect(block).toContainText('Done');
  await expect.poll(() => fixture.plans.get(planId)?.blocks[0].state).toBe('done');
});

test('replays a lost plan completion reply while the plan is already open', async ({context}) => {
  const fixture = await crashPlanFixture({failPlanCompletionResponse: true});
  const started = testTime();
  const planId = '77777777-7777-4777-8777-000000000911';
  fixture.plans.set(planId, {id: planId, source_id: fixture.ids.latex, goal: 'skim', exam_id: null, version: 3,
    minutes: 120, ends_at: new Date(started + 120 * 60_000).toISOString(), blocks: [{
      id: fixture.formula.id, title: fixture.formula.title, section_ids: [fixture.formula.id], minutes: 45, state: 'doing',
    }]});
  const page = await newReaderPage(context, fixture);
  await page.clock.setFixedTime(started);
  let release!: () => void;
  let requested!: () => void;
  const gate = new Promise<void>(resolve => {release = resolve;});
  const issued = new Promise<void>(resolve => {requested = resolve;});
  await page.route('**/rest/v1/rpc/reader_command', async route => {
    const {p} = route.request().postDataJSON();
    if (p.resource === 'reader_progress' && p.target.section_id === fixture.formula.id && p.patch.status === 'done') {
      requested();
      await gate;
    }
    return route.fallback();
  });

  await page.goto(readerUrl(fixture.ids.latex, fixture.formula.id, `?plan=1&planId=${planId}`));
  await page.getByRole('link', {name: 'Read Original'}).click();
  await page.getByRole('button', {name: 'Finish section'}).click();
  await issued;
  const replan = page.getByRole('button', {name: 'Replan'});
  try {
    await page.getByRole('link', {name: 'Crash plan'}).click();
    await expect(replan).toBeEnabled();
    await expect(page.locator('[aria-current="step"]')).toContainText(fixture.formula.title);
    expect(fixture.writes).toHaveLength(0);
  } finally {
    release();
  }

  await expect.poll(() => fixture.writes.length).toBeGreaterThanOrEqual(2);
  expect(fixture.writes[0]).toEqual(fixture.writes[1]);
  expect(fixture.writes[0]).toMatchObject({resource: 'reader_plans', operation: 'update', expectedVersion: 3,
    patch: {blocks: [expect.objectContaining({state: 'done'})]}});
  await expect(page.getByRole('region', {name: 'Study blocks'}).getByRole('listitem')).toContainText('Done');
  const finishedVersion = fixture.plans.get(planId)!.version;
  await replan.click();
  await expect.poll(() => fixture.plans.get(planId)!.version).toBeGreaterThan(finishedVersion);
  expect(fixture.writes.at(-1)?.operationId).not.toBe(fixture.writes[0].operationId);
});

test('resumes finishing a plan section after reloading before the reading save responds', async ({context}) => {
  const fixture = await crashPlanFixture();
  const started = testTime();
  const planId = '77777777-7777-4777-8777-000000000906';
  const progressKey = `${fixture.formula.id}:original`;
  fixture.plans.set(planId, {id: planId, source_id: fixture.ids.latex, goal: 'skim', exam_id: null, version: 3,
    minutes: 120, ends_at: new Date(started + 120 * 60_000).toISOString(), blocks: [{
      id: fixture.formula.id, title: fixture.formula.title, section_ids: [fixture.formula.id], minutes: 45, state: 'doing',
    }]});

  const page = await newReaderPage(context, fixture);
  await page.clock.setFixedTime(started);
  const operations: string[] = [];
  let startedFirst!: () => void;
  let releaseFirst!: () => void;
  const firstIssued = new Promise<void>(resolve => {startedFirst = resolve;});
  const holdFirst = new Promise<void>(resolve => {releaseFirst = resolve;});
  await page.route('**/rest/v1/rpc/reader_command', async route => {
    const {p} = route.request().postDataJSON();
    if (p.resource === 'reader_progress' && p.target.section_id === fixture.formula.id && p.patch.status === 'done') {
      operations.push(p.operationId);
      if (operations.length === 1) {
        startedFirst();
        await holdFirst;
        // Reload destroys the page that issued this request. Only the replay reaches the fixture store.
        return route.abort().catch(() => {});
      }
    }
    return route.fallback();
  });

  await page.goto(readerUrl(fixture.ids.latex, fixture.formula.id, `?plan=1&planId=${planId}`));
  await page.getByRole('link', {name: 'Read Original'}).click();
  await page.getByRole('button', {name: 'Finish section'}).click();
  await firstIssued;
  expect(fixture.progress.get(progressKey)?.status).not.toBe('done');
  expect(fixture.plans.get(planId)?.blocks[0].state).toBe('doing');

  try {
    await page.reload({waitUntil: 'domcontentloaded'});
  } finally {
    releaseFirst();
  }
  await expect.poll(() => fixture.progress.get(progressKey)?.status).toBe('done');
  await expect(page.getByText(/25% read/)).toBeVisible();
  await expect.poll(() => fixture.plans.get(planId)?.blocks[0].state).toBe('done');
  expect(operations).toEqual([operations[0], operations[0]]);
  await page.getByRole('link', {name: 'Crash plan'}).click();
  await expect(page.getByRole('region', {name: 'Study blocks'}).getByRole('listitem')).toContainText('Done');
});

for (const previouslyRead of [false, true]) {
  test(`replanning keeps a partly read checked block after ${previouslyRead ? 'rereading' : 'reading'} a section`, async ({context}) => {
    const fixture = await crashPlanFixture();
    const started = testTime();
    const planId = '77777777-7777-4777-8777-000000000908';
    const blockId = 'complex-integrals-review';
    const title = 'Complex integrals review';
    const progressKey = `${fixture.cauchy.id}:original`;
    fixture.sections.find(section => section.id === fixture.cauchy.id)!.minutes = {original: 15};
    fixture.sections.find(section => section.id === fixture.winding.id)!.minutes = {original: 15, crash: 15};
    if (previouslyRead) {
      fixture.progress.set(progressKey, {id: fixture.cauchy.id, source_id: fixture.ids.latex,
        section_id: fixture.cauchy.id, layer: 'original', version: 1, status: 'done', seconds_read: 900});
    }
    fixture.plans.set(planId, {id: planId, source_id: fixture.ids.latex, goal: 'exam', exam_id: fixture.exam.id, version: 3,
      minutes: 30, ends_at: new Date(started + 30 * 60_000).toISOString(), blocks: [{
        id: blockId, title, section_ids: [fixture.cauchy.id, fixture.winding.id], minutes: 30, state: 'doing',
      }]});
    fixture.attachCheck(planId);
    const attached = fixture.plans.get(planId)!;
    const checkId = attached.blocks[0].check_id;
    expect(checkId).toBeTruthy();

    const page = await newReaderPage(context, fixture);
    await page.clock.setFixedTime(started);
    await page.goto(readerUrl(fixture.ids.latex, fixture.cauchy.id, `?plan=1&planId=${planId}`));
    const current = page.locator('[aria-current="step"]');
    const replan = page.getByRole('button', {name: 'Replan'});
    await expect(current).toContainText(title);
    if (previouslyRead) {
      await replan.click();
      await expect.poll(() => fixture.plans.get(planId)!.version).toBeGreaterThan(attached.version);
      await expect(current).toContainText('30 min');
    }
    await current.getByRole('link', {name: `${fixture.cauchy.title} · Original`, exact: true}).click();
    await expect(page.getByRole('region', {name: fixture.cauchy.title, exact: true})
      .getByText(/If a function is holomorphic on a disk/)).toBeVisible();
    await page.getByRole('link', {name: `Next section, ${fixture.winding.title}`}).click();
    await expect.poll(() => fixture.progress.get(progressKey)?.version ?? 0).toBeGreaterThan(previouslyRead ? 1 : 0);
    await expect.poll(() => fixture.progress.get(progressKey)?.status).toBe('done');
    await page.getByRole('link', {name: 'Crash plan'}).click();
    await expect(page.getByRole('group', {name: checkPrompts.one})).toBeVisible();
    await page.reload();
    await expect(current).toContainText(title);

    await page.clock.setFixedTime(started + 15 * 60_000);
    await replan.click();
    await expect(page.getByText('15 min left in this plan')).toBeVisible();
    await expect.poll(() => fixture.plans.get(planId)?.blocks.find(block => block.id === blockId)).toMatchObject({
      state: 'doing', minutes: 15, check_id: checkId,
    });
    await expect(current).toContainText('15 min');
    await expect(page.getByRole('group', {name: checkPrompts.one})).toBeVisible();
  });
}

test('finishing a shared section completes only the plan block opened for reading', async ({context}) => {
  const fixture = await crashPlanFixture();
  const started = testTime();
  const planId = '77777777-7777-4777-8777-000000000909';
  const firstId = 'formula-first-pass';
  const secondId = 'formula-second-pass';
  const firstTitle = 'First pass of the formula';
  const secondTitle = 'Second pass of the formula';
  fixture.plans.set(planId, {id: planId, source_id: fixture.ids.latex, goal: 'skim', exam_id: null, version: 3,
    minutes: 90, ends_at: new Date(started + 120 * 60_000).toISOString(), blocks: [
      {id: firstId, title: firstTitle, section_ids: [fixture.formula.id], minutes: 45, state: 'doing'},
      {id: secondId, title: secondTitle, section_ids: [fixture.formula.id], minutes: 45, state: 'todo'},
    ]});
  const page = await newReaderPage(context, fixture);
  await page.clock.setFixedTime(started);
  await page.goto(readerUrl(fixture.ids.latex, fixture.formula.id, `?plan=1&planId=${planId}`));
  const current = page.locator('[aria-current="step"]');
  await expect(current).toContainText(firstTitle);
  await current.getByRole('link', {name: 'Read Original'}).click();
  await expect.poll(() => new URLSearchParams(new URL(page.url()).hash.split('?')[1]).get('blockId')).toBe(firstId);
  await page.getByRole('button', {name: 'Finish section'}).click();
  await expect.poll(() => fixture.plans.get(planId)?.blocks.map(({id, state}) => ({id, state}))).toEqual([
    {id: firstId, state: 'done'}, {id: secondId, state: 'doing'},
  ]);
  await page.getByRole('link', {name: 'Crash plan'}).click();
  const firstBlock = page.getByRole('region', {name: 'Study blocks'}).getByRole('listitem')
    .filter({has: page.getByRole('heading', {name: firstTitle, exact: true})});
  await expect(firstBlock).toContainText('Done');
  await expect(current).toContainText(secondTitle);
  await expect(current.getByRole('link', {name: 'Read Original'})).toHaveAttribute('href', new RegExp(`blockId=${secondId}(?:&|$)`));
});

for (const alreadyRead of [false, true]) {
  test(alreadyRead ? 'offers a fresh plan finish on a previously read final section' :
    'Back to reading binds the returned section to the newly built plan', async ({context}) => {
    const fixture = await crashPlanFixture();
    for (const section of fixture.sections) if (section.id !== fixture.formula.id) section.minutes = {};
    const progressKey = `${fixture.formula.id}:original`;
    if (alreadyRead) fixture.progress.set(progressKey, {id: fixture.formula.id, source_id: fixture.ids.latex,
      section_id: fixture.formula.id, layer: 'original', version: 1, status: 'done', seconds_read: 60});
    const page = await newReaderPage(context, fixture);
    await page.clock.setFixedTime(testTime());
    await page.goto(readerUrl(fixture.ids.latex, fixture.formula.id));
    await page.getByRole('link', {name: 'Crash plan'}).click();
    await page.getByRole('button', {name: 'Build plan'}).click();
    const current = page.locator('[aria-current="step"]');
    await expect(current).toContainText(fixture.formula.title);
    const plan = [...fixture.plans.values()][0];
    if (alreadyRead) {
      await current.getByRole('link', {name: 'Read Original'}).click();
      await expect(page.getByRole('button', {name: 'Section read', exact: true})).toBeDisabled();
      await expect(page.getByText(/25% read/)).toBeVisible();
    } else await page.getByRole('link', {name: 'Back to reading'}).click();

    await expect(page.getByRole('heading', {level: 1, name: fixture.formula.title, exact: true})).toBeVisible();
    const reading = new URLSearchParams(new URL(page.url()).hash.split('?')[1]);
    expect(reading.get('planId')).toBe(plan.id);
    expect(reading.get('blockId')).toBe(plan.blocks[0].id);
    await page.getByRole('button', {name: alreadyRead ? 'Finish plan section' : 'Finish section', exact: true}).click();
    await expect.poll(() => fixture.progress.get(progressKey)?.status).toBe('done');
    await expect.poll(() => fixture.plans.get(plan.id)?.blocks[0].state).toBe('done');
    await page.getByRole('link', {name: 'Crash plan'}).click();
    await expect(page.getByRole('region', {name: 'Study blocks'}).getByRole('listitem')).toContainText('Done');
  });
}

test('browser Back to a bare reader entry does not reenable a plan', async ({context}) => {
  const fixture = await crashPlanFixture();
  const started = testTime();
  const planId = '77777777-7777-4777-8777-000000000912';
  fixture.plans.set(planId, {id: planId, source_id: fixture.ids.latex, goal: 'skim', exam_id: null, version: 3,
    minutes: 120, ends_at: new Date(started + 120 * 60_000).toISOString(), blocks: [
      {id: fixture.cauchy.id, title: fixture.cauchy.title, section_ids: [fixture.cauchy.id], minutes: 35, state: 'doing'},
      {id: fixture.formula.id, title: fixture.formula.title, section_ids: [fixture.formula.id], minutes: 45, state: 'todo'},
    ]});
  const page = await newReaderPage(context, fixture);
  await page.clock.setFixedTime(started);
  await page.goto(readerUrl(fixture.ids.latex, fixture.formula.id));
  const formula = page.getByRole('heading', {level: 1, name: fixture.formula.title, exact: true});
  await expect(formula).toBeVisible();
  await page.getByRole('link', {name: 'Crash plan'}).click();
  await page.locator('[aria-current="step"]').getByRole('link', {name: 'Read Original'}).click();
  await expect(page.getByRole('heading', {level: 1, name: fixture.cauchy.title, exact: true})).toBeVisible();

  await page.goBack();
  await expect(page.getByRole('heading', {level: 1, name: 'Crash plan'})).toBeVisible();
  await page.goBack();
  await expect(formula).toBeVisible();
  const query = new URLSearchParams(new URL(page.url()).hash.split('?')[1]);
  expect(query.has('planId')).toBe(false);
  expect(query.has('blockId')).toBe(false);
  await page.getByRole('button', {name: 'Finish section', exact: true}).click();
  await expect.poll(() => fixture.progress.get(`${fixture.formula.id}:original`)?.status).toBe('done');
  await page.getByRole('link', {name: 'Crash plan'}).click();
  await expect(page.getByRole('button', {name: 'Replan'})).toBeEnabled();
  expect(fixture.plans.get(planId)?.blocks.map(block => block.state)).toEqual(['doing', 'todo']);
});

test('Back to reading binds the default saved plan when the plan URL has no ID', async ({context}) => {
  const fixture = await crashPlanFixture();
  const started = testTime();
  const planId = '77777777-7777-4777-8777-000000000914';
  const blockId = 'default-formula-review';
  fixture.plans.set(planId, {id: planId, source_id: fixture.ids.latex, goal: 'skim', exam_id: null, version: 3,
    minutes: 120, ends_at: new Date(started + 120 * 60_000).toISOString(), blocks: [{
      id: blockId, title: fixture.formula.title, section_ids: [fixture.formula.id], minutes: 45, state: 'doing',
    }]});
  const page = await newReaderPage(context, fixture);
  await page.clock.setFixedTime(started);
  await page.goto(readerUrl(fixture.ids.latex, fixture.formula.id));
  await page.getByRole('link', {name: 'Crash plan'}).click();
  await expect(page.locator('[aria-current="step"]')).toContainText(fixture.formula.title);
  expect(new URLSearchParams(new URL(page.url()).hash.split('?')[1]).has('planId')).toBe(false);
  await page.getByRole('link', {name: 'Back to reading'}).click();
  const finish = page.getByRole('button', {name: 'Finish section', exact: true});
  await expect(finish).toBeVisible();
  const reading = new URLSearchParams(new URL(page.url()).hash.split('?')[1]);
  expect(reading.get('planId')).toBe(planId);
  expect(reading.get('blockId')).toBe(blockId);
  await finish.click();
  await expect.poll(() => fixture.plans.get(planId)?.blocks[0].state).toBe('done');
});

for (const previouslyRead of [false, true]) {
  test(`an untimed return section can lead to ${previouslyRead ? 'rereading' : 'reading'} the planned final section`, async ({context}) => {
    const fixture = await crashPlanFixture();
    for (const section of fixture.sections) if (section.id !== fixture.formula.id) section.minutes = {};
    const progressKey = `${fixture.formula.id}:original`;
    if (previouslyRead) fixture.progress.set(progressKey, {id: fixture.formula.id, source_id: fixture.ids.latex,
      section_id: fixture.formula.id, layer: 'original', version: 1, status: 'done', seconds_read: 60});
    const page = await newReaderPage(context, fixture);
    await page.clock.setFixedTime(testTime());
    await page.goto(readerUrl(fixture.ids.latex, fixture.example.id));
    await page.getByRole('link', {name: 'Crash plan'}).click();
    await page.getByRole('button', {name: 'Build plan'}).click();
    await expect(page.locator('[aria-current="step"]')).toContainText(fixture.formula.title);
    const plan = [...fixture.plans.values()][0];
    const readingQuery = () => new URLSearchParams(new URL(page.url()).hash.split('?')[1]);

    await page.getByRole('link', {name: 'Back to reading'}).click();
    await expect(page.getByText(/Begin outside the curve and follow it once/)).toBeVisible();
    expect(readingQuery().get('planId')).toBe(plan.id);
    expect(readingQuery().has('blockId')).toBe(false);
    await page.getByRole('link', {name: `Next section, ${fixture.formula.title}`}).click();
    const finish = page.getByRole('button', {name: previouslyRead ? 'Finish plan section' : 'Finish section', exact: true});
    await expect(finish).toBeVisible();
    expect(readingQuery().get('planId')).toBe(plan.id);
    await finish.click();
    await expect.poll(() => fixture.progress.get(progressKey)?.status).toBe('done');
    await expect.poll(() => fixture.plans.get(plan.id)?.blocks[0].state).toBe('done');
  });
}

test('consecutive reader links finish consecutive blocks and old links keep their original block', async ({context}) => {
  const fixture = await crashPlanFixture();
  const started = testTime();
  const planId = '77777777-7777-4777-8777-000000000910';
  const firstId = 'read-cauchy';
  const secondId = 'read-winding';
  const reviewId = 'review-winding';
  const reviewTitle = 'Review the winding number';
  fixture.plans.set(planId, {id: planId, source_id: fixture.ids.latex, goal: 'skim', exam_id: null, version: 3,
    minutes: 120, ends_at: new Date(started + 120 * 60_000).toISOString(), blocks: [
      {id: firstId, title: fixture.cauchy.title, section_ids: [fixture.cauchy.id], minutes: 35, state: 'doing'},
      {id: secondId, title: fixture.winding.title, section_ids: [fixture.winding.id], minutes: 45, state: 'todo'},
      {id: reviewId, title: reviewTitle, section_ids: [fixture.winding.id], minutes: 30, state: 'todo'},
    ]});
  const page = await newReaderPage(context, fixture);
  await page.clock.setFixedTime(started);
  await page.goto(readerUrl(fixture.ids.latex, fixture.cauchy.id, `?plan=1&planId=${planId}`));
  const current = page.locator('[aria-current="step"]');
  const boundBlock = () => new URLSearchParams(new URL(page.url()).hash.split('?')[1]).get('blockId');
  const states = () => fixture.plans.get(planId)?.blocks.map(block => block.state);
  const windingText = page.getByRole('region', {name: fixture.winding.title, exact: true})
    .getByText(/The integral measures the accumulated change of angle/);
  const exampleLink = page.getByRole('link', {name: `Next section, ${fixture.example.title}`});

  await current.getByRole('link', {name: 'Read Original'}).click();
  await expect.poll(boundBlock).toBe(firstId);
  await expect(page.getByRole('region', {name: fixture.cauchy.title, exact: true})
    .getByText(/If a function is holomorphic on a disk/)).toBeVisible();
  await page.getByRole('link', {name: `Next section, ${fixture.winding.title}`}).click();
  await expect(windingText).toBeVisible();
  // The URL retains the earlier context; the saved finish must bind this section to its own block.
  await expect.poll(boundBlock).toBe(firstId);
  const firstWindingVisit = page.url();
  await exampleLink.click();
  await expect.poll(states).toEqual(['done', 'done', 'doing']);

  const windingKey = `${fixture.winding.id}:original`;
  await page.goto(firstWindingVisit);
  await page.reload();
  await expect(windingText).toBeVisible();
  await expect.poll(boundBlock).toBe(firstId);
  const priorVersion = fixture.progress.get(windingKey)?.version ?? 0;
  await exampleLink.click();
  await expect.poll(() => fixture.progress.get(windingKey)?.version ?? 0).toBeGreaterThan(priorVersion);
  await page.getByRole('link', {name: 'Crash plan'}).click();
  await expect(page.getByRole('button', {name: 'Replan'})).toBeEnabled();
  await expect(current).toContainText(reviewTitle);
  expect(states()).toEqual(['done', 'done', 'doing']);

  await page.goto(firstWindingVisit);
  await page.getByRole('group', {name: 'Reading layer'}).getByRole('button', {name: 'Crash', exact: true}).click();
  await expect(page.getByText(crashParagraph, {exact: true})).toBeVisible();
  await expect.poll(boundBlock).toBe(firstId);
  await exampleLink.click();
  await expect.poll(() => fixture.progress.get(`${fixture.winding.id}:crash`)?.status).toBe('done');
  await page.getByRole('link', {name: 'Crash plan'}).click();
  await expect(page.getByRole('button', {name: 'Replan'})).toBeEnabled();
  await expect(current).toContainText(reviewTitle);
  expect(states()).toEqual(['done', 'done', 'doing']);
});

test('opening the ordinary Next href in a fresh tab keeps completion on its original plan block', async ({context}) => {
  const fixture = await crashPlanFixture();
  const started = testTime();
  const planId = '77777777-7777-4777-8777-000000002101';
  const firstId = 'read-cauchy';
  const secondId = 'read-winding';
  fixture.plans.set(planId, {id: planId, source_id: fixture.ids.latex, goal: 'skim', exam_id: null, version: 3,
    minutes: 120, ends_at: new Date(started + 120 * 60_000).toISOString(), blocks: [
      {id: firstId, title: fixture.cauchy.title, section_ids: [fixture.cauchy.id], minutes: 35, state: 'doing'},
      {id: secondId, title: fixture.winding.title, section_ids: [fixture.winding.id], minutes: 45, state: 'todo'},
      {id: 'review-winding', title: 'Review winding again', section_ids: [fixture.winding.id], minutes: 30, state: 'todo'},
    ]});
  const page = await newReaderPage(context, fixture);
  await page.clock.setFixedTime(started);
  await page.goto(readerUrl(fixture.ids.latex, fixture.cauchy.id, `?planId=${planId}&blockId=${firstId}`));
  const nextLink = page.getByRole('link', {name: `Next section, ${fixture.winding.title}`});
  await expect(nextLink).toBeVisible();
  const href = await nextLink.getAttribute('href');
  const nextUrl = new URL(href!, page.url()).href;
  // Opening the actual href in a new page has no in-memory router history or click handler from the first page.
  const other = await newReaderPage(context, fixture);
  await other.clock.setFixedTime(started);
  await other.goto(nextUrl);
  await expect(other.getByRole('heading', {level: 1, name: fixture.winding.title, exact: true})).toBeVisible();
  const passage = other.getByRole('region', {name: fixture.winding.title, exact: true})
    .getByText(/The integral measures the accumulated change of angle/);
  await expect(passage).toBeVisible();
  const query = new URLSearchParams(new URL(other.url()).hash.split('?')[1]);
  expect(query.get('planId')).toBe(planId);
  expect(query.get('blockId')).toBe(firstId);
  await other.getByRole('link', {name: `Next section, ${fixture.example.title}`}).click();
  await expect.poll(() => fixture.progress.get(`${fixture.winding.id}:original`)?.status).toBe('done');
  await expect.poll(() => fixture.plans.get(planId)?.blocks.map(block => block.state)).toEqual(['doing', 'done', 'todo']);
  await other.goto(nextUrl);
  await other.reload();
  await expect(passage).toBeVisible();
  await other.getByRole('link', {name: `Next section, ${fixture.example.title}`}).click();
  await other.getByRole('link', {name: 'Crash plan'}).click();
  await expect(other.getByRole('button', {name: 'Replan'})).toBeEnabled();
  expect(fixture.plans.get(planId)?.blocks.map(block => block.state)).toEqual(['doing', 'done', 'todo']);
});

test('finishing the next section uses its first matching block while the previous finish is still pending', async ({context}) => {
  const fixture = await crashPlanFixture();
  const started = testTime();
  const planId = '77777777-7777-4777-8777-000000000915';
  const originId = 'first-cauchy-pass';
  fixture.plans.set(planId, {id: planId, source_id: fixture.ids.latex, goal: 'skim', exam_id: null, version: 3,
    minutes: 120, ends_at: new Date(started + 120 * 60_000).toISOString(), blocks: [
      {id: originId, title: fixture.cauchy.title, section_ids: [fixture.cauchy.id], minutes: 35, state: 'doing'},
      {id: 'first-winding-pass', title: 'First winding pass', section_ids: [fixture.winding.id], minutes: 45, state: 'todo'},
      {id: 'second-winding-pass', title: 'Second winding pass', section_ids: [fixture.winding.id], minutes: 30, state: 'todo'},
    ]});
  const page = await newReaderPage(context, fixture);
  await page.clock.setFixedTime(started);
  let release!: () => void;
  let issued!: () => void;
  const held = new Promise<void>(resolve => {release = resolve;});
  const firstFinish = new Promise<void>(resolve => {issued = resolve;});
  await page.route('**/rest/v1/rpc/reader_command', async route => {
    const {p} = route.request().postDataJSON();
    if (p.resource === 'reader_progress' && p.target.section_id === fixture.cauchy.id && p.patch.status === 'done') {
      issued();
      await held;
    }
    return route.fallback();
  });
  const states = () => fixture.plans.get(planId)?.blocks.map(block => block.state);
  await page.goto(readerUrl(fixture.ids.latex, fixture.cauchy.id, `?plan=1&planId=${planId}`));
  await page.getByRole('link', {name: 'Read Original'}).click();
  await expect(page.getByRole('region', {name: fixture.cauchy.title, exact: true})
    .getByText(/If a function is holomorphic on a disk/)).toBeVisible();
  try {
    await page.getByRole('link', {name: `Next section, ${fixture.winding.title}`}).click();
    await firstFinish;
    await expect(page.getByRole('region', {name: fixture.winding.title, exact: true})
      .getByText(/The integral measures the accumulated change of angle/)).toBeVisible();
    expect(new URLSearchParams(new URL(page.url()).hash.split('?')[1]).get('blockId')).toBe(originId);
    await page.getByRole('link', {name: `Next section, ${fixture.example.title}`}).click();
    await expect.poll(states).toEqual(['doing', 'done', 'todo']);
  } finally {
    release();
  }
  await expect.poll(states).toEqual(['done', 'done', 'doing']);
});

for (const session of ['independent tabs', 'browser profiles']) {
  test(`two ${session} finish the sections of one unchecked group and save Done`, async ({browser, context, baseURL}) => {
    const fixture = await crashPlanFixture();
    const started = testTime();
    const planId = '77777777-7777-4777-8777-000000000916';
    const initialVersion = 3;
    const separateProfile = session === 'browser profiles';
    fixture.plans.set(planId, {id: planId, source_id: fixture.ids.latex, goal: 'skim', exam_id: null, version: initialVersion,
      minutes: 120, ends_at: new Date(started + 120 * 60_000).toISOString(), blocks: [{
        id: 'integrals-group', title: 'Integral techniques', section_ids: [fixture.cauchy.id, fixture.winding.id], minutes: 80, state: 'doing',
      }]});
    const page = await newReaderPage(context, fixture);
    await page.clock.setFixedTime(started);
    const planUrl = readerUrl(fixture.ids.latex, fixture.cauchy.id, `?plan=1&planId=${planId}`);
    await page.goto(planUrl);
    await page.getByRole('link', {name: `${fixture.cauchy.title} · Original`, exact: true}).click();
    await expect(page.getByRole('region', {name: fixture.cauchy.title, exact: true})
      .getByText(/If a function is holomorphic on a disk/)).toBeVisible();
    await page.getByRole('link', {name: `Next section, ${fixture.winding.title}`}).click();
    await expect.poll(() => fixture.progress.get(`${fixture.cauchy.id}:original`)?.status).toBe('done');
    if (separateProfile) {
      await expect.poll(() => fixture.plans.get(planId)?.version ?? 0).toBeGreaterThan(initialVersion);
    }
    expect(fixture.plans.get(planId)?.blocks[0].state).toBe('doing');

    // A separate context shares the fixture's server state and has its own browser storage.
    const nextContext = separateProfile ? await browser.newContext({baseURL, serviceWorkers: 'block'}) : context;
    try {
      const separatePage = await newReaderPage(nextContext, fixture);
      await separatePage.clock.setFixedTime(started);
      await separatePage.goto(planUrl);
      const copiedJournal = await separatePage.evaluate(() => Object.keys(sessionStorage).some(key => key.startsWith('lemma.reader.plan-reading.')));
      expect(copiedJournal).toBe(false);
      await separatePage.getByRole('link', {name: `${fixture.winding.title} · Crash`, exact: true}).click();
      await expect(separatePage.getByText(crashParagraph, {exact: true})).toBeVisible();
      await separatePage.getByRole('link', {name: `Next section, ${fixture.example.title}`}).click();
      await expect.poll(() => fixture.progress.get(`${fixture.winding.id}:crash`)?.status).toBe('done');
      await expect.poll(() => fixture.plans.get(planId)?.blocks[0].state).toBe('done');
    } finally {
      if (separateProfile) await nextContext.close();
    }
  });
}

test('replanning uses elapsed reading only for the opened block of two reviews of the same section', async ({context}) => {
  const fixture = await crashPlanFixture();
  const started = testTime();
  const planId = '77777777-7777-4777-8777-000000000917';
  const firstId = 'first-winding-review';
  const secondId = 'second-winding-review';
  for (const section of fixture.sections) {
    section.minutes = section.id === fixture.winding.id ? {original: 10, crash: 10}
      : section.id === fixture.formula.id ? {original: 5} : {};
  }
  fixture.plans.set(planId, {id: planId, source_id: fixture.ids.latex, goal: 'exam', exam_id: fixture.exam.id, version: 3,
    minutes: 20, ends_at: new Date(started + 20 * 60_000).toISOString(), blocks: [
      {id: firstId, title: 'First winding review', section_ids: [fixture.winding.id], minutes: 10, state: 'doing'},
      {id: secondId, title: 'Second winding review', section_ids: [fixture.winding.id], minutes: 10, state: 'todo'},
    ]});
  const page = await newReaderPage(context, fixture);
  await page.clock.install({time: started});
  await page.goto(readerUrl(fixture.ids.latex, fixture.winding.id, `?plan=1&planId=${planId}`));
  await page.locator('[aria-current="step"]').getByRole('link', {name: 'Read Crash'}).click();
  await expect(page.getByText(crashParagraph, {exact: true})).toBeVisible();
  await readWithClock(page, 6);
  await expect.poll(() => fixture.progress.get(`${fixture.winding.id}:crash`)?.seconds_read ?? 0).toBeGreaterThanOrEqual(300);
  await page.clock.setFixedTime(started + 5 * 60_000);
  await page.getByRole('link', {name: 'Crash plan'}).click();
  await expect(page.getByText('15 min left in this plan')).toBeVisible();
  await page.getByRole('button', {name: 'Replan'}).click();
  await expect.poll(() => fixture.plans.get(planId)?.blocks.map(({id, minutes}) => ({id, minutes}))).toEqual([
    {id: firstId, minutes: 5}, {id: secondId, minutes: 10},
  ]);
  await expect(page.getByRole('heading', {name: fixture.formula.title, exact: true})).toHaveCount(0);
});

test('elapsed rereading of an already read section reduces its own plan estimate', async ({context}) => {
  const fixture = await crashPlanFixture();
  const started = testTime();
  const planId = '77777777-7777-4777-8777-000000000918';
  const progressKey = `${fixture.formula.id}:original`;
  fixture.sections.find(section => section.id === fixture.formula.id)!.minutes = {original: 30};
  fixture.progress.set(progressKey, {id: fixture.formula.id, source_id: fixture.ids.latex,
    section_id: fixture.formula.id, layer: 'original', version: 1, status: 'done', seconds_read: 1800});
  fixture.plans.set(planId, {id: planId, source_id: fixture.ids.latex, goal: 'skim', exam_id: null, version: 3,
    minutes: 30, ends_at: new Date(started + 30 * 60_000).toISOString(), blocks: [{
      id: 'reread-formula', title: fixture.formula.title, section_ids: [fixture.formula.id], minutes: 30, state: 'doing',
    }]});
  const page = await newReaderPage(context, fixture);
  await page.clock.install({time: started});
  await page.goto(readerUrl(fixture.ids.latex, fixture.formula.id, `?plan=1&planId=${planId}`));
  await page.locator('[aria-current="step"]').getByRole('link', {name: 'Read Original'}).click();
  await expect(page.getByRole('button', {name: 'Section read', exact: true})).toBeDisabled();
  await readWithClock(page, 12);
  await expect.poll(() => fixture.progress.get(progressKey)?.seconds_read ?? 0).toBeGreaterThanOrEqual(2400);
  expect(fixture.progress.get(progressKey)?.status).toBe('done');
  await page.clock.setFixedTime(started + 10 * 60_000);
  await page.getByRole('link', {name: 'Crash plan'}).click();
  await expect(page.getByText('20 min left in this plan')).toBeVisible();
  await page.getByRole('button', {name: 'Replan'}).click();
  await expect.poll(() => fixture.plans.get(planId)?.blocks[0]).toMatchObject({id: 'reread-formula', minutes: 20, state: 'doing'});
});

test('replacing a partly read group retains the section credit and returns to its new block', async ({context}) => {
  const fixture = await crashPlanFixture();
  const started = testTime();
  const planId = '77777777-7777-4777-8777-000000000920';
  const oldBlockId = 'integral-reading-group';
  for (const section of fixture.sections) {
    section.minutes = section.id === fixture.cauchy.id ? {original: 35}
      : section.id === fixture.formula.id ? {original: 15} : {};
  }
  fixture.plans.set(planId, {id: planId, source_id: fixture.ids.latex, goal: 'skim', exam_id: null, version: 3,
    minutes: 50, ends_at: new Date(started + 20 * 60_000).toISOString(), blocks: [{
      id: oldBlockId, title: 'Integral reading group', section_ids: [fixture.cauchy.id, fixture.formula.id], minutes: 50, state: 'doing',
    }]});
  const page = await newReaderPage(context, fixture);
  await page.clock.install({time: started});
  await page.goto(readerUrl(fixture.ids.latex, fixture.formula.id, `?plan=1&planId=${planId}`));
  await page.getByRole('link', {name: `${fixture.formula.title} · Original`, exact: true}).click();
  await expect(page.getByText(/The value inside the contour can be written as an integral/)).toBeVisible();
  await readWithClock(page, 6);
  const progressKey = `${fixture.formula.id}:original`;
  await expect.poll(() => fixture.progress.get(progressKey)?.seconds_read ?? 0).toBeGreaterThanOrEqual(300);
  await page.clock.setFixedTime(started + 5 * 60_000);
  await page.getByRole('link', {name: 'Crash plan'}).click();
  const replan = page.getByRole('button', {name: 'Replan'});
  await expect(page.getByText('15 min left in this plan')).toBeVisible();
  await replan.click();
  const blocks = () => fixture.plans.get(planId)?.blocks;
  await expect.poll(blocks).toEqual([expect.objectContaining({section_ids: [fixture.formula.id], minutes: 10, state: 'doing'})]);
  const replacementId = fixture.plans.get(planId)!.blocks[0].id;
  expect(replacementId).not.toBe(oldBlockId);
  const version = fixture.plans.get(planId)!.version;
  await page.clock.setFixedTime(started + 10 * 60_000);
  await replan.click();
  await expect.poll(() => fixture.plans.get(planId)!.version).toBeGreaterThan(version);
  expect(blocks()).toEqual([expect.objectContaining({id: replacementId, minutes: 10, state: 'doing'})]);

  const back = page.getByRole('link', {name: 'Back to reading'});
  await expect.poll(async () => new URLSearchParams((await back.getAttribute('href'))?.split('?')[1]).get('blockId')).toBe(replacementId);
  await back.click();
  await page.getByRole('button', {name: 'Finish section', exact: true}).click();
  await expect.poll(blocks).toEqual([expect.objectContaining({id: replacementId, state: 'done'})]);
});

test('a mounted reader builds and opens a plan from the latest book structure', async ({context}) => {
  const fixture = await crashPlanFixture();
  const page = await newReaderPage(context, fixture);
  const started = testTime();
  await page.clock.setFixedTime(started);
  const firstMetadata = page.waitForResponse(response => {
    const url = new URL(response.url());
    return response.request().method() === 'GET' && url.pathname.endsWith('/reader_books') &&
      url.searchParams.get('source_id') === `eq.${fixture.ids.latex}`;
  });
  await page.goto(readerUrl(fixture.ids.latex, fixture.cauchy.id));
  await expect(page.getByRole('heading', {level: 1, name: fixture.cauchy.title, exact: true})).toBeVisible();
  const metadata = await (await firstMetadata).json();
  expect(Array.isArray(metadata) ? metadata[0] : metadata).toMatchObject({source_id: fixture.ids.latex, structure_version: 1});
  const revisedMetadata = Array.isArray(metadata) ? metadata.map(book => ({...book, structure_version: 2})) :
    {...metadata, structure_version: 2};
  const newSection = {...fixture.cauchy, id: '77777777-7777-4777-8777-000000000611', parent_id: null, ord: 1,
    anchor: 'new-residue-identity', label: '1', structure_version: 2, kind: 'section',
    title: 'The new residue identity', minutes: {original: 5}, body: 'The new residue identity follows from the contour integral.'};
  await page.route('**/rest/v1/**', route => {
    const url = new URL(route.request().url());
    if (url.searchParams.get('source_id') !== `eq.${fixture.ids.latex}`) return route.fallback();
    if (url.pathname.endsWith('/reader_books')) return route.fulfill({json: revisedMetadata});
    if (!url.pathname.endsWith('/reader_sections')) return route.fallback();
    const id = url.searchParams.get('id');
    const sections = !id || id === `eq.${newSection.id}` ? [newSection] : [];
    const single = route.request().headers().accept?.includes('vnd.pgrst.object');
    return route.fulfill({json: single ? sections[0] ?? null : sections});
  });

  // Read the updated API snapshot while the old book is still cached in this mounted reader.
  await page.clock.setFixedTime(started + 10_000);
  await page.getByRole('link', {name: 'Crash plan'}).click();
  await page.getByLabel('Hours available').fill('0.1');
  await page.getByRole('button', {name: 'Build plan'}).click();
  const current = page.locator('[aria-current="step"]');
  await expect(current).toContainText(newSection.title);
  expect([...fixture.plans.values()][0].blocks).toEqual([expect.objectContaining({section_ids: [newSection.id], minutes: 5})]);
  await current.getByRole('link', {name: 'Read Original'}).click();
  await expect(page.getByRole('heading', {level: 1, name: newSection.title, exact: true})).toBeVisible();
  await expect(page.getByText(newSection.body, {exact: true})).toBeVisible();
});

test('a mounted reader can open a restored section when Undo lowers the book revision', async ({context}) => {
  const fixture = await crashPlanFixture();
  const page = await newReaderPage(context, fixture);
  const started = testTime();
  await page.clock.setFixedTime(started);
  let revision = 2;
  const common = {...fixture.cauchy, parent_id: null, ord: 1, minutes: {original: 35}};
  const restored = {...fixture.formula, parent_id: null, ord: 2, minutes: {original: 5}, structure_version: 1};
  await page.route('**/rest/v1/**', route => {
    const url = new URL(route.request().url());
    if (url.searchParams.get('source_id') !== `eq.${fixture.ids.latex}`) return route.fallback();
    const single = route.request().headers().accept?.includes('vnd.pgrst.object');
    if (url.pathname.endsWith('/reader_books')) {
      const row = {source_id: fixture.ids.latex, project_id: '88888888-8888-4888-8888-000000000081',
        title: 'Complex Analysis', page_count: null, structure_version: revision};
      return route.fulfill({json: single ? row : [row]});
    }
    if (!url.pathname.endsWith('/reader_sections')) return route.fallback();
    const id = url.searchParams.get('id');
    const rows = [{...common, structure_version: revision}];
    if (revision === 1) rows.push(restored);
    const matching = rows.filter(row => !id || id === `eq.${row.id}`);
    return route.fulfill({json: single ? matching[0] ?? null : matching});
  });
  await page.goto(readerUrl(fixture.ids.latex, common.id));
  await expect(page.getByRole('heading', {level: 1, name: common.title, exact: true})).toBeVisible();
  // Undo reactivates the prior outline's Formula section while keeping the mounted Cauchy section.
  revision = 1;
  await page.clock.setFixedTime(started + 10_000);
  await page.getByRole('link', {name: 'Crash plan'}).click();
  await page.getByLabel('Hours available').fill('0.1');
  await page.getByRole('button', {name: 'Build plan'}).click();
  const current = page.locator('[aria-current="step"]');
  await expect(current).toContainText(restored.title);
  expect([...fixture.plans.values()][0].blocks).toEqual([expect.objectContaining({section_ids: [restored.id], minutes: 5})]);
  await current.getByRole('link', {name: 'Read Original'}).click();
  await expect(page.getByRole('heading', {level: 1, name: restored.title, exact: true})).toBeVisible();
  await expect(page.getByText(/The value inside the contour can be written as an integral/)).toBeVisible();
});

for (const denied of ['read', 'write'] as const) {
  test(`building and finishing a plan works when browser storage rejects a journal ${denied}`, async ({context}) => {
    const fixture = await crashPlanFixture();
    for (const section of fixture.sections) if (section.id !== fixture.formula.id) section.minutes = {};
    const page = await newReaderPage(context, fixture);
    await page.addInitScript(denied => {
      const journal = (storage: Storage, key: string) => storage === window.sessionStorage && key.startsWith('lemma.reader.plan-reading.');
      if (denied === 'read') {
        const getItem = Storage.prototype.getItem;
        Storage.prototype.getItem = function(this: Storage, key: string) {
          if (journal(this, key)) throw new DOMException('The test denied reading the plan journal.', 'SecurityError');
          return getItem.call(this, key);
        };
      } else {
        const setItem = Storage.prototype.setItem;
        Storage.prototype.setItem = function(this: Storage, key: string, value: string) {
          if (journal(this, key)) throw new DOMException('The test denied writing the plan journal.', 'QuotaExceededError');
          return setItem.call(this, key, value);
        };
      }
    }, denied);
    await page.clock.setFixedTime(testTime());
    await page.goto(readerUrl(fixture.ids.latex, fixture.formula.id, '?plan=1'));
    const errorName = await page.evaluate(denied => {
      const key = 'lemma.reader.plan-reading.fixture';
      try {
        if (denied === 'read') sessionStorage.getItem(key);
        else sessionStorage.setItem(key, 'fixture');
      } catch (error) {
        if (error instanceof DOMException) return error.name;
        throw error;
      }
      return null;
    }, denied);
    expect(errorName).toBe(denied === 'read' ? 'SecurityError' : 'QuotaExceededError');

    await page.getByRole('button', {name: 'Build plan'}).click();
    const current = page.locator('[aria-current="step"]');
    await expect(current).toContainText(fixture.formula.title);
    const plan = [...fixture.plans.values()][0];
    await current.getByRole('link', {name: 'Read Original'}).click();
    await page.getByRole('button', {name: 'Finish section'}).click();
    await expect.poll(() => fixture.progress.get(`${fixture.formula.id}:original`)?.status).toBe('done');
    await expect(page.getByText(/25% read/)).toBeVisible();
    await expect.poll(() => fixture.plans.get(plan.id)?.blocks[0].state).toBe('done');
    await page.getByRole('link', {name: 'Crash plan'}).click();
    await expect(page.getByRole('region', {name: 'Study blocks'}).getByRole('listitem')).toContainText('Done');
  });
}

for (const refresh of ['immediate', 'remount'] as const) {
test(`replaying an old answer receipt preserves the newer answer after ${refresh} retry`, async ({context}) => {
  const fixture = await crashPlanFixture({failAnswerResponseFor: 'loop'});
  const page = await newReaderPage(context, fixture);
  const started = testTime();
  await page.clock.setFixedTime(started);
  await page.goto(readerUrl(fixture.ids.latex, fixture.winding.id, '?plan=1'));
  await page.getByLabel('Link to exam').selectOption(fixture.exam.id);
  await page.getByRole('button', {name: 'Build plan'}).click();
  const several = page.getByRole('group', {name: checkPrompts.several});
  await several.getByRole('checkbox', {name: 'Positive double loop'}).check();
  await several.getByRole('checkbox', {name: 'Positive loop', exact: true}).check();
  await several.getByRole('button', {name: 'Check answer'}).click();
  await expect(page.getByText('Correct.', {exact: true})).toHaveCount(1);
  const short = page.getByRole('group', {name: checkPrompts.short});
  await short.getByRole('textbox', {name: 'Short answer'}).fill('Winding number');
  await short.getByRole('button', {name: 'Check answer'}).click();
  await expect(page.getByText('Correct.', {exact: true})).toHaveCount(2);
  const one = page.getByRole('group', {name: checkPrompts.one});
  await one.getByRole('radio', {name: 'Two', exact: true}).check();
  await one.getByRole('button', {name: 'Check answer'}).click();
  await expect(one.getByRole('button', {name: 'Retry answer'})).toBeVisible();
  const key = [...fixture.answers.keys()].find(key => key.endsWith(':loop'))!;
  const committed = fixture.answers.get(key)!;
  // A second device saves a later, wrong answer while the first device still awaits its old receipt.
  fixture.answers.set(key, {...committed, answer: 'One', version: committed.version + 1000});
  if (refresh === 'remount') {
    await page.getByRole('link', {name: 'Back to reading'}).click();
    await page.clock.setFixedTime(started + 31_000);
    const refreshed = page.waitForResponse(response => response.request().method() === 'GET' &&
      new URL(response.url()).pathname.endsWith('/reader_check_answers'));
    await page.getByRole('link', {name: 'Crash plan'}).click();
    expect(await (await refreshed).json()).toContainEqual(expect.objectContaining({question_id: 'loop', answer: 'One'}));
  }
  await one.getByRole('button', {name: 'Retry answer'}).click();
  await expect(one.getByRole('radio', {name: 'One', exact: true})).toBeChecked();
  await expect(page.getByText('Incorrect.', {exact: true})).toBeVisible();
  await expect(page.getByText('Correct.', {exact: true})).toHaveCount(2);
  const writes = fixture.writes.filter(write => write.resource === 'reader_check_answers' && write.target.question_id === 'loop');
  expect(writes).toHaveLength(2);
  expect(writes[0]).toEqual(writes[1]);
  expect([...fixture.progress.values()].some(row => row.status === 'done')).toBe(false);
  expect([...fixture.plans.values()][0].blocks.find(block => block.section_ids.includes(fixture.winding.id))?.state).toBe('doing');
});
}

test('a refined theorem block opens its available layer and replans using that layer time', async ({context}) => {
  const fixture = await crashPlanFixture({timedTheorem: true});
  const started = testTime();
  const planId = '77777777-7777-4777-8777-000000000902';
  fixture.plans.set(planId, {id: planId, source_id: fixture.ids.latex, goal: 'skim', exam_id: null, version: 3,
    minutes: 20, ends_at: new Date(started + 5 * 60_000).toISOString(), blocks: [{
      id: fixture.theorem.id, title: 'Theorem sprint', section_ids: [fixture.theorem.id], minutes: 20, state: 'doing',
    }]});
  const page = await newReaderPage(context, fixture);
  await page.clock.setFixedTime(started);
  await page.goto(readerUrl(fixture.ids.latex, fixture.winding.id, `?plan=1&planId=${planId}`));
  const block = page.getByRole('region', {name: 'Study blocks'}).getByRole('listitem');
  await expect(block.getByRole('link', {name: 'Read Original'})).toBeVisible();
  expect(fixture.layerReads).toContain(fixture.theorem.id);
  await block.getByRole('link', {name: 'Read Original'}).click();
  await expect(page.getByRole('button', {name: 'Original', exact: true})).toHaveAttribute('aria-pressed', 'true');
  await page.getByRole('link', {name: 'Crash plan'}).click();
  await page.getByRole('button', {name: 'Replan'}).click();
  await expect(block).toContainText('Skipped');
  await expect.poll(() => fixture.plans.get(planId)?.blocks[0].state).toBe('skipped');
});

test('replanning retains the saved duration of an untimed imported theorem', async ({context}) => {
  const fixture = await crashPlanFixture();
  const started = testTime();
  const planId = '77777777-7777-4777-8777-000000000903';
  const savedBlock = {id: fixture.theorem.id, title: 'Theorem review', section_ids: [fixture.theorem.id],
    minutes: 5, state: 'doing' as const};
  fixture.plans.set(planId, {id: planId, source_id: fixture.ids.latex, goal: 'skim', exam_id: null, version: 3,
    minutes: 40, ends_at: new Date(started + 12 * 60_000).toISOString(), blocks: [savedBlock, {
      id: fixture.cauchy.id, title: fixture.cauchy.title, section_ids: [fixture.cauchy.id], minutes: 35, state: 'todo',
    }]});
  const page = await newReaderPage(context, fixture);
  await page.clock.setFixedTime(started);
  await page.goto(readerUrl(fixture.ids.latex, fixture.winding.id, `?plan=1&planId=${planId}`));
  await expect(page.getByText('12 min left in this plan')).toBeVisible();
  const current = page.locator('[aria-current="step"]');
  await expect(current).toContainText(savedBlock.title);
  await page.getByRole('button', {name: 'Replan'}).click();
  await expect.poll(() => fixture.plans.get(planId)?.version ?? 0).toBeGreaterThan(3);
  expect(fixture.plans.get(planId)?.blocks).toEqual([savedBlock]);
  await expect(current).toContainText('5 min');
  await expect(current.getByRole('link', {name: 'Read Original'})).toHaveAttribute('href',
    new RegExp(`/${fixture.theorem.id}\\?layer=original`));
});

test('a first exam plan can review a completed book and records a new section finish', async ({context}) => {
  const fixture = await crashPlanFixture({autoAttachCheck: false});
  for (const section of fixture.sections) {
    fixture.progress.set(`${section.id}:original`, {id: section.id, source_id: section.source_id,
      section_id: section.id, layer: 'original', version: 1, status: 'done', seconds_read: 60});
  }
  const crashProgressKey = `${fixture.winding.id}:crash`;
  fixture.progress.set(crashProgressKey, {id: '77777777-7777-4777-8777-000000000904', source_id: fixture.ids.latex,
    section_id: fixture.winding.id, layer: 'crash', version: 1, status: 'done', seconds_read: 60});

  const page = await newReaderPage(context, fixture);
  const started = testTime();
  await page.clock.setFixedTime(started);
  await page.goto(readerUrl(fixture.ids.latex, fixture.winding.id, '?layer=crash'));
  await expect(page.getByText(/100% read/)).toBeVisible();
  await page.getByRole('link', {name: 'Crash plan'}).click();
  await page.getByLabel('Link to exam').selectOption(fixture.exam.id);
  await page.getByRole('button', {name: 'Build plan'}).click();

  const current = page.locator('[aria-current="step"]');
  const namedBlock = page.getByRole('region', {name: 'Study blocks'}).getByRole('listitem')
    .filter({has: page.getByRole('heading', {name: fixture.winding.title, exact: true})});
  await expect(current).toContainText(fixture.winding.title);
  const plan = [...fixture.plans.values()][0];
  expect(plan.exam_id).toBe(fixture.exam.id);
  expect(plan.blocks[0]).toMatchObject({section_ids: [fixture.winding.id], state: 'doing'});
  const otherPlanId = '77777777-7777-4777-8777-000000000907';
  fixture.plans.set(otherPlanId, {...plan, id: otherPlanId, goal: 'skim', exam_id: null, version: plan.version + 1,
    ends_at: new Date(started + 3 * 60 * 60_000).toISOString(), blocks: [{
      id: fixture.formula.id, title: 'Another study plan', section_ids: [fixture.formula.id], minutes: 45, state: 'doing',
    }]});

  await page.reload();
  await expect(current).toContainText(fixture.winding.title);
  await expect(page.getByLabel('Saved plan')).toHaveValue(plan.id);
  await page.clock.setFixedTime(started + 20 * 60_000);
  await page.getByRole('button', {name: 'Replan'}).click();
  await expect.poll(() => fixture.plans.get(plan.id)?.version ?? 0).toBeGreaterThan(plan.version);
  await expect(current).toContainText(fixture.winding.title);
  expect(fixture.plans.get(plan.id)?.blocks[0].state).toBe('doing');

  await current.getByRole('link', {name: 'Read Crash'}).click();
  await expect(page.getByText(crashParagraph, {exact: true})).toBeVisible();
  const planIdInReaderUrl = () => new URLSearchParams(new URL(page.url()).hash.split('?')[1]).get('planId');
  const readingLayer = page.getByRole('group', {name: 'Reading layer'});
  await readingLayer.getByRole('button', {name: 'Original', exact: true}).click();
  await expect(readingLayer.getByRole('button', {name: 'Original', exact: true})).toHaveAttribute('aria-pressed', 'true');
  await expect.poll(planIdInReaderUrl).toBe(plan.id);
  await readingLayer.getByRole('button', {name: 'Crash', exact: true}).click();
  await expect(page.getByText(crashParagraph, {exact: true})).toBeVisible();
  await expect.poll(planIdInReaderUrl).toBe(plan.id);
  await page.getByRole('link', {name: `Next section, ${fixture.example.title}`}).click();
  await expect.poll(planIdInReaderUrl).toBe(plan.id);
  await expect.poll(() => fixture.plans.get(plan.id)?.blocks[0].state).toBe('done');
  expect(fixture.progress.get(crashProgressKey)?.status).toBe('done');
  expect(fixture.progress.get(crashProgressKey)?.version ?? 0).toBeGreaterThan(1);
  await page.getByRole('link', {name: 'Crash plan'}).click();
  await expect(page.getByLabel('Saved plan')).toHaveValue(plan.id);
  await expect(namedBlock).toContainText('Done');
  await expect(current).toContainText(fixture.cauchy.title);
});

test('a new check follows the revised Crash paragraph while version one is still cached', async ({context}) => {
  const fixture = await crashPlanFixture();
  const started = testTime();
  const planId = '77777777-7777-4777-8777-000000000905';
  fixture.plans.set(planId, {id: planId, source_id: fixture.ids.latex, goal: 'exam', exam_id: fixture.exam.id, version: 3,
    minutes: 120, ends_at: new Date(started + 120 * 60_000).toISOString(), blocks: [{
      id: fixture.winding.id, title: fixture.winding.title, section_ids: [fixture.winding.id], minutes: 45, state: 'doing',
    }]});
  const page = await newReaderPage(context, fixture);
  await page.clock.setFixedTime(started);
  await page.goto(readerUrl(fixture.ids.latex, fixture.winding.id, `?layer=crash&planId=${planId}`));
  const target = page.locator('[data-reader-anchor]').filter({hasText: crashParagraph});
  await expect(target).toBeVisible();
  const oldAnchor = await target.getAttribute('data-reader-anchor');
  expect(oldAnchor).toBeTruthy();

  const inserted = 'Start by deciding which way the contour is oriented.';
  expect(fixture.prependCrashParagraph(inserted)).toBe(2);
  fixture.attachCheck(planId);
  // Keep the prior normal-reader query cached inside its 30-second freshness window.
  await page.clock.setFixedTime(started + 10_000);
  await page.getByRole('link', {name: 'Crash plan'}).click();
  const question = page.getByRole('group', {name: checkPrompts.one});
  await question.getByRole('radio', {name: 'One', exact: true}).check();
  await question.getByRole('button', {name: 'Check answer'}).click();
  await expect(page.getByText('Incorrect.', {exact: true})).toBeVisible();
  const paragraph = page.getByRole('link', {name: 'Read the paragraph'});
  await expect(paragraph).toHaveAttribute('href', /checkId=.+&questionId=loop/);
  await paragraph.click();
  await expect(page.getByText(inserted, {exact: true})).toBeVisible();
  await expect(target).toBeFocused();
  const revisedAnchor = await target.getAttribute('data-reader-anchor');
  expect(revisedAnchor).toBeTruthy();
  expect(revisedAnchor).not.toBe(oldAnchor);

  const layers = page.getByRole('group', {name: 'Reading layer'});
  await layers.getByRole('button', {name: 'Original', exact: true}).click();
  await expect(layers.getByRole('button', {name: 'Original', exact: true})).toHaveAttribute('aria-pressed', 'true');
  await layers.getByRole('button', {name: 'Crash', exact: true}).click();
  await expect(page.getByText(inserted, {exact: true})).toBeVisible();
  await expect(target).toHaveAttribute('data-reader-anchor', revisedAnchor!);
});

test('a quick-check link opened in a new tab resolves a moved paragraph and refuses removed text', async ({context}) => {
  const fixture = await crashPlanFixture();
  const started = testTime();
  const planId = '77777777-7777-4777-8777-000000000919';
  fixture.plans.set(planId, {id: planId, source_id: fixture.ids.latex, goal: 'exam', exam_id: fixture.exam.id, version: 3,
    minutes: 120, ends_at: new Date(started + 120 * 60_000).toISOString(), blocks: [{
      id: fixture.winding.id, title: fixture.winding.title, section_ids: [fixture.winding.id], minutes: 45, state: 'doing',
    }]});
  fixture.attachCheck(planId);
  // Install the fixture at context scope so the actual modified click has authentication and API routes from its first request.
  await fixture.install(context);
  const page = await context.newPage();
  await page.clock.setFixedTime(started);
  await page.goto(readerUrl(fixture.ids.latex, fixture.winding.id, `?layer=crash&planId=${planId}`));
  const original = page.locator('[data-reader-anchor]').filter({hasText: crashParagraph});
  await expect(original).toBeVisible();
  const oldAnchor = await original.getAttribute('data-reader-anchor');
  expect(oldAnchor).toBeTruthy();
  await page.getByRole('link', {name: 'Crash plan'}).click();
  const question = page.getByRole('group', {name: checkPrompts.one});
  await question.getByRole('radio', {name: 'One', exact: true}).check();
  await question.getByRole('button', {name: 'Check answer'}).click();
  const paragraph = page.getByRole('link', {name: 'Read the paragraph'});
  await expect(paragraph).toHaveAttribute('href', /checkId=.+&questionId=loop/);
  const revisedIntro = 'Begin by checking the contour orientation.';
  fixture.prependCrashParagraph(revisedIntro);

  const tabReady = context.waitForEvent('page');
  await paragraph.click({modifiers: ['ControlOrMeta']});
  const tab = await tabReady;
  await tab.bringToFront();
  const target = tab.locator('[data-reader-anchor]').filter({hasText: crashParagraph});
  await expect(tab.getByText(revisedIntro, {exact: true})).toBeVisible();
  await expect(target).toBeFocused();
  expect(await target.getAttribute('data-reader-anchor')).not.toBe(oldAnchor);
  const stableUrl = tab.url();
  await tab.getByRole('group', {name: 'Reading layer'}).getByRole('button', {name: 'Original', exact: true}).click();
  await expect(tab.getByRole('button', {name: 'Original', exact: true})).toHaveAttribute('aria-pressed', 'true');
  expect(new URLSearchParams(new URL(tab.url()).hash.split('?')[1]).has('checkId')).toBe(false);

  fixture.replaceCrashBody('The earlier quick-check passage was removed.');
  await tab.goto(stableUrl);
  await expect(tab.getByRole('alert')).toContainText('This paragraph is no longer available');
  await expect(tab.getByRole('button', {name: 'Try again'})).toBeVisible();
  await expect(tab.getByRole('link', {name: 'Back to crash plan'})).toBeVisible();
  await expect(tab.locator('.reader-view')).toHaveCount(0);
});

test('finishing the final section from a resolved check paragraph updates the same reading view', async ({context}) => {
  const fixture = await crashPlanFixture();
  const started = testTime();
  const planId = '77777777-7777-4777-8777-000000000921';
  const quote = 'The value inside the contour can be written as an integral.';
  fixture.plans.set(planId, {id: planId, source_id: fixture.ids.latex, goal: 'skim', exam_id: null, version: 3,
    minutes: 120, ends_at: new Date(started + 120 * 60_000).toISOString(), blocks: [{
      id: fixture.formula.id, title: fixture.formula.title, section_ids: [fixture.formula.id], minutes: 45, state: 'doing',
    }]});
  fixture.attachCheck(planId, {sectionId: fixture.formula.id, exact: quote});
  const page = await newReaderPage(context, fixture);
  await page.clock.setFixedTime(started);
  await page.goto(readerUrl(fixture.ids.latex, fixture.formula.id, `?plan=1&planId=${planId}`));
  const question = page.getByRole('group', {name: checkPrompts.one});
  await question.getByRole('radio', {name: 'One', exact: true}).check();
  await question.getByRole('button', {name: 'Check answer'}).click();
  await page.getByRole('link', {name: 'Read the paragraph'}).click();

  const target = page.getByRole('region', {name: fixture.formula.title, exact: true})
    .locator('[data-reader-anchor]').filter({hasText: quote});
  await expect(target).toBeFocused();
  const anchor = await target.getAttribute('data-reader-anchor');
  expect(anchor).toBeTruthy();
  const paragraphUrl = page.url();
  await expect(page.getByText(/25% read/)).toHaveCount(0);
  await page.getByRole('button', {name: 'Finish section', exact: true}).click();
  await expect.poll(() => fixture.progress.get(`${fixture.formula.id}:original`)?.status).toBe('done');
  await expect(page.getByRole('button', {name: 'Section read', exact: true})).toBeDisabled();
  await expect(page.getByText(/25% read/)).toBeVisible();
  await expect(target).toHaveAttribute('data-reader-anchor', anchor!);
  expect(page.url()).toBe(paragraphUrl);
  expect(fixture.plans.get(planId)?.blocks[0].state).toBe('doing');
});

test('a retained grouped check can complete after its outline retires one member', async ({context}) => {
  const fixture = await crashPlanFixture();
  const started = testTime();
  const planId = '77777777-7777-4777-8777-000000000922';
  const sectionIds = [fixture.cauchy.id, fixture.winding.id];
  fixture.plans.set(planId, {id: planId, source_id: fixture.ids.latex, goal: 'exam', exam_id: fixture.exam.id, version: 3,
    minutes: 120, ends_at: new Date(started + 120 * 60_000).toISOString(), blocks: [{
      id: 'integral-check-group', title: 'Integral techniques', section_ids: sectionIds, minutes: 80, state: 'doing',
    }]});
  fixture.attachCheck(planId);
  const checkId = fixture.plans.get(planId)!.blocks[0].check_id;
  expect(checkId).toBeTruthy();
  const page = await newReaderPage(context, fixture);
  await page.clock.setFixedTime(started);
  const firstMetadata = page.waitForResponse(response => {
    const url = new URL(response.url());
    return response.request().method() === 'GET' && url.pathname.endsWith('/reader_books') &&
      url.searchParams.get('source_id') === `eq.${fixture.ids.latex}`;
  });
  await page.goto(readerUrl(fixture.ids.latex, fixture.winding.id, `?plan=1&planId=${planId}`));
  const one = page.getByRole('group', {name: checkPrompts.one});
  await expect(one).toBeVisible();
  await expect(page.getByRole('link', {name: `${fixture.cauchy.title} · Original`, exact: true})).toBeVisible();

  const metadata = await (await firstMetadata).json();
  const revised = Array.isArray(metadata) ? metadata.map(row => ({...row, structure_version: 2})) : {...metadata, structure_version: 2};
  const retired = fixture.cauchy.id;
  const outline = fixture.sections.map(section => ({...section, active: section.id !== retired && section.parent_id !== retired,
    structure_version: 2}));
  let writesToRetired = 0;
  await page.route('**/rest/v1/**', route => {
    const request = route.request();
    const url = new URL(request.url());
    if (url.pathname.endsWith('/rpc/reader_command')) {
      const {p} = request.postDataJSON();
      if (p.resource === 'reader_progress' && p.target.section_id === retired) {
        writesToRetired++;
        return route.fulfill({status: 404, json: {code: 'P0002', message: 'Active reader section not found'}});
      }
      return route.fallback();
    }
    if (url.searchParams.get('source_id') !== `eq.${fixture.ids.latex}`) return route.fallback();
    if (url.pathname.endsWith('/reader_books')) return route.fulfill({json: revised});
    if (!url.pathname.endsWith('/reader_sections')) return route.fallback();
    const id = url.searchParams.get('id');
    const active = url.searchParams.get('active') === 'eq.true';
    const rows = outline.filter(section => (!id || id === `eq.${section.id}`) && (!active || section.active));
    const single = request.headers().accept?.includes('vnd.pgrst.object');
    return route.fulfill({json: single ? rows[0] ?? null : rows});
  });

  await one.getByRole('radio', {name: 'Two', exact: true}).check();
  await one.getByRole('button', {name: 'Check answer'}).click();
  await expect(page.getByText('Correct.', {exact: true})).toHaveCount(1);
  const several = page.getByRole('group', {name: checkPrompts.several});
  await several.getByRole('checkbox', {name: 'Positive loop', exact: true}).check();
  await several.getByRole('checkbox', {name: 'Positive double loop'}).check();
  await several.getByRole('button', {name: 'Check answer'}).click();
  await expect(page.getByText('Correct.', {exact: true})).toHaveCount(2);
  const short = page.getByRole('group', {name: checkPrompts.short});
  await short.getByRole('textbox', {name: 'Short answer'}).fill('Winding number');
  await short.getByRole('button', {name: 'Check answer'}).click();
  await expect(page.getByText('Correct.', {exact: true})).toHaveCount(3);
  await expect.poll(() => fixture.plans.get(planId)?.blocks[0]).toMatchObject({state: 'done', check_id: checkId, section_ids: sectionIds});
  expect(writesToRetired).toBe(0);
  expect(fixture.progress.get(`${fixture.winding.id}:crash`)?.status).toBe('done');
});

test('a check attached between snapshot reads cannot be bypassed as an unchecked block', async ({context}) => {
  const fixture = await crashPlanFixture({emptyAttachedCheckReads: 2});
  const page = await newReaderPage(context, fixture);
  await page.goto(readerUrl(fixture.ids.latex, fixture.winding.id, '?plan=1'));
  await page.getByLabel('Link to exam').selectOption(fixture.exam.id);
  await page.getByRole('button', {name: 'Build plan'}).click();
  await expect(page.getByText('This block’s quick check is still loading.', {exact: false})).toBeVisible();
  await expect(page.getByRole('button', {name: 'Finish block', exact: true})).toHaveCount(0);
  await expect(page.getByText('No quick check for this block.')).toHaveCount(0);
  expect([...fixture.progress.values()].some(row => row.status === 'done')).toBe(false);
  await page.getByRole('button', {name: 'Refresh check'}).click();
  await expect(page.getByRole('group', {name: checkPrompts.one})).toBeVisible();
  await expect(page.getByRole('button', {name: 'Finish block', exact: true})).toHaveCount(0);
  expect([...fixture.plans.values()][0].blocks[0].state).toBe('doing');
});
