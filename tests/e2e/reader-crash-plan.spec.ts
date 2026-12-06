import {expect, test} from '@playwright/test';
import {checkPrompts, crashParagraph, crashPlanFixture} from './reader/crash-plan-fixture';
import {newReaderPage, readerUrl} from './reader/fixture';

test.use({serviceWorkers: 'block'});

function testTime() {
  return Math.floor((Date.now() - 30 * 60_000) / 60_000) * 60_000;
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
      await expect(paragraph).toHaveAttribute('href', /layer=crash&anchor=.+/);
      const anchor = new URLSearchParams((await paragraph.getAttribute('href'))!.split('?')[1]).get('anchor');
      expect(anchor).toBeTruthy();
      await paragraph.click();
      await expect(page.getByRole('button', {name: 'Crash', exact: true})).toHaveAttribute('aria-pressed', 'true');
      const target = page.locator(`[data-reader-anchor="${anchor}"]`).filter({hasText: crashParagraph});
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

test('uses an end time and retries the exact plan after an interrupted response', async ({context}) => {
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
  // A route remount must recover the command, rather than rebuild its time-dependent draft.
  await page.getByRole('link', {name: 'Back to reading'}).click();
  await page.clock.setFixedTime(started + 10 * 60_000);
  await page.getByRole('link', {name: 'Crash plan'}).click();
  await expect(retry).toBeVisible();
  await expect(page.getByRole('button', {name: 'New plan'})).toBeDisabled();
  await retry.click();
  await expect(page.getByRole('region', {name: 'Study blocks'})).toBeVisible();
  await expect(retry).toHaveCount(0);
  const writes = fixture.writes.filter(write => write.resource === 'reader_plans' && write.operation === 'create');
  expect(writes).toHaveLength(2);
  expect(writes[0]).toEqual(writes[1]);
  expect([...fixture.plans.values()]).toEqual([expect.objectContaining({minutes: 120, exam_id: null, ends_at: deadline.toISOString()})]);
});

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
  const fixture = await crashPlanFixture();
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
