import {expect, test, type Locator, type Page} from '@playwright/test';
import {fakeReaderConnector} from './reader/ask-connector';
import {readerFixture, readerUrl} from './reader/fixture';
import {at, NOW} from './v7-scenes';
import {liveTutorFixtureResponse, prepareLiveTutor} from './helpers/live-tutor';
import type {SavedTutorTurn, TutorThreadView} from '../../src/data/tutor/manual-api';

test.use({viewport: {width: 1180, height: 820}, deviceScaleFactor: 1, serviceWorkers: 'block'});

test.beforeEach(async ({page}) => {
  // Exercise real browser popups irrespective of the Chromium build's PiP support.
  await page.addInitScript(() => {
    Object.defineProperty(window, 'documentPictureInPicture', {value: undefined, configurable: true});
    Object.defineProperty(window, 'getScreenDetails', {value: undefined, configurable: true});
  });
});

async function popOut(page: Page, name: string) {
  const [popup] = await Promise.all([
    page.waitForEvent('popup'),
    page.getByRole('button', {name: 'Pop out ' + name, exact: true}).click(),
  ]);
  await expect(popup.getByRole('button', {name: 'Pop in', exact: true})).toBeFocused();
  return popup;
}

async function expectReaderTheme(opener: Page, popup: Page) {
  const reader = opener.locator('.reader-frame');
  const floating = popup.locator('.reader-frame');
  await expect(floating).toHaveAttribute('data-v7', '');
  await expect(floating).toHaveAttribute('data-theme', (await reader.getAttribute('data-theme'))!);
  await expect(floating).toHaveAttribute('data-colour-theme', (await reader.getAttribute('data-colour-theme'))!);
}

test('turning on Beta in Settings lets an open Tutor pop out its draft', async ({page, context}) => {
  const flags = '/lemma/?demo=1&flags=v7Shell,v6Shell,-tutorScratch,-v12Look';
  await page.goto(flags + '#/p/real-analysis/cp/CP4/tutor');
  await page.getByRole('button', {name: 'Write a question', exact: true}).click();
  const editor = page.getByRole('textbox', {name: 'Your answer', exact: true});
  await editor.fill('Keep my question open.');
  await expect(page.getByRole('button', {name: 'Pop out Tutor'})).toHaveCount(0);

  const settings = await context.newPage();
  await settings.goto(flags + '#/settings?section=advanced');
  await settings.getByRole('switch', {name: 'Beta testing', exact: true}).click();
  await expect(page.locator('html')).toHaveAttribute('data-v7-beta', '');
  await settings.close();
  const popup = await popOut(page, 'Tutor');
  await expect(popup.getByRole('textbox', {name: 'Your answer', exact: true})).toHaveValue('Keep my question open.');
});

test('dismissing the iPad link hint hides it in another open tab', async ({page, context}) => {
  await context.addInitScript(() => {
    Object.defineProperty(navigator, 'userAgent', {get: () => 'Mozilla/5.0 iPad Safari'});
  });
  const second = await context.newPage();
  const url = '/lemma/?demo=1&flags=v7Shell,v6Shell,popOut#/settings';
  const dismiss = (tab: Page) => tab.getByRole('button', {name: 'Dismiss link hint'});
  await Promise.all([page.goto(url), second.goto(url)]);
  await expect(dismiss(page)).toBeVisible();
  await expect(dismiss(second)).toBeVisible();
  await dismiss(page).click();
  await expect(dismiss(second)).toHaveCount(0);
});

for (const mode of ['tutorScratch', '-tutorScratch']) test(`Tutor moves the ${mode === 'tutorScratch' ? 'rich' : 'plain'} editor into a popup and returns the same draft`, async ({page}) => {
  await page.goto(`/lemma/?demo=1&flags=v7Shell,v6Shell,popOut,${mode}#/p/real-analysis/cp/CP4/tutor`);
  await page.getByRole('button', {name: 'Write a question', exact: true}).click();
  const answer = (page: Page) => page.getByRole('textbox', {name: 'Your answer', exact: true});
  const expectAnswer = async (window: Page, text: string) => {
    if (mode === 'tutorScratch') await expect(answer(window)).toHaveText(text);
    else await expect(answer(window)).toHaveValue(text);
  };
  await answer(page).fill('An open cover of the interval');
  const popup = await popOut(page, 'Tutor');
  await expect(answer(page)).toHaveCount(0);
  await expectAnswer(popup, 'An open cover of the interval');
  await expect(popup.locator('html')).toHaveAttribute('data-motion', 'reduced');
  const theme = await page.locator('html').getAttribute('data-colour-theme');
  expect(theme).toBeTruthy();
  await expect(popup.locator('html')).toHaveAttribute('data-colour-theme', theme!);
  expect(await popup.evaluate(() => window.opener)).toBeNull();
  await expect(popup.getByRole('navigation', {name: 'Main navigation'})).toHaveCount(0);
  await answer(popup).fill('Every open cover has a finite subcover.');

  await popup.getByRole('button', {name: 'Pop in', exact: true}).click();
  await expect.poll(() => popup.isClosed()).toBe(true);
  await expectAnswer(page, 'Every open cover has a finite subcover.');
  await expect(page.getByRole('button', {name: 'Pop out Tutor'})).toBeFocused();
});

test('the floating rich Tutor edits equations and returns an open dialog as a native modal', async ({page}) => {
  await page.goto('/lemma/?demo=1&flags=v7Shell,v6Shell,popOut,tutorScratch#/p/real-analysis/cp/CP4/tutor');
  await page.getByRole('button', {name: 'Write a question', exact: true}).click();
  const popup = await popOut(page, 'Tutor');
  const answer = popup.getByRole('textbox', {name: 'Your answer', exact: true});
  await answer.fill('Try $x^2+y^2=1$ here.');
  await answer.getByRole('button', {name: 'Edit equation x^2+y^2=1'}).click();
  const equation = popup.getByRole('dialog', {name: 'Equation'});
  const latex = equation.getByRole('textbox', {name: 'LaTeX'});
  await expect(latex).toHaveValue('x^2+y^2=1');
  await latex.fill('x^2+y^2=4');
  await equation.getByRole('button', {name: 'Done', exact: true}).click();
  await expect(answer.getByRole('button', {name: 'Edit equation x^2+y^2=4'})).toBeVisible();
  await popup.getByRole('button', {name: 'Session actions', exact: true}).click();
  await expect(popup.getByRole('dialog', {name: 'Study session'})).toBeVisible();
  await popup.evaluate(() => window.close());
  const restored = page.getByRole('dialog', {name: 'Study session'});
  await expect(restored).toBeVisible();
  expect(await restored.evaluate(dialog => dialog.matches(':modal'))).toBe(true);
  await page.keyboard.press('Escape');
  await expect(restored).toBeHidden();
  await expect(page.getByRole('button', {name: 'Edit equation x^2+y^2=4'})).toBeVisible();
});

test('Timer pause follows the running session back after a native window close', async ({page}) => {
  await page.clock.install({time: NOW});
  await page.goto(at('/').replace('-v8Look', '-v8Look,popOut'));
  await page.getByRole('button', {name: /^(Start now|Start focus)$/}).first().click();
  const popup = await popOut(page, 'Timer');
  await expect(popup.getByTestId('focus-clock')).toBeVisible();
  await expect(page.getByTestId('focus-clock')).toHaveCount(0);
  await popup.getByRole('button', {name: 'Timer details'}).click();
  const menu = popup.getByRole('dialog', {name: 'Timer', exact: true});
  await expect(menu.getByRole('button', {name: /Take control on this device/})).toBeVisible();
  await expect(page.getByRole('dialog', {name: 'Timer', exact: true})).toHaveCount(0);
  await popup.keyboard.press('Escape');
  await expect(menu).toBeHidden();
  await expect(popup.getByRole('button', {name: 'Timer details'})).toBeFocused();
  await popup.getByRole('button', {name: 'Pause', exact: true}).click();
  await expect(popup.getByRole('button', {name: 'Resume', exact: true})).toBeVisible();
  await popup.evaluate(() => window.close());
  await expect(page.getByRole('button', {name: 'Resume', exact: true})).toBeVisible();
  await expect(page.getByTestId('focus-clock')).toBeVisible();
});

const phrase = 'The total number of turns is the winding number.';
async function selectPassage(passage: Locator) {
  await passage.evaluate((element, quote) => {
    const walker = document.createTreeWalker(element, NodeFilter.SHOW_TEXT);
    for (let node = walker.nextNode(); node; node = walker.nextNode()) {
      const offset = node.textContent?.indexOf(quote) ?? -1;
      if (offset < 0) continue;
      const range = document.createRange();
      range.setStart(node, offset);
      range.setEnd(node, offset + quote.length);
      const selection = document.getSelection()!;
      selection.removeAllRanges();
      selection.addRange(range);
      document.dispatchEvent(new Event('selectionchange'));
      return;
    }
    throw new Error('Missing Reader passage');
  }, phrase);
}

test('Reader Ask keeps its draft in the popup and opens an external link in a separate window', async ({page, context}) => {
  const fixture = await readerFixture({storedText: true});
  await fixture.install(page);
  await context.route('https://claude.ai/**', route => route.fulfill({contentType: 'text/html', body: '<h1>Claude fixture</h1>'}));
  await context.route('https://en.wikipedia.org/**', route => route.fulfill({contentType: 'text/html', body: '<h1>Reference fixture</h1>'}));
  await page.goto(readerUrl(fixture.ids.latex, fixture.winding.id).replace('flags=reader,', 'flags=reader,v8Look,popOut,'));
  const passage = page.getByText(phrase, {exact: false}).first();
  const selected = page.getByRole('group', {name: 'Selected passage actions'});
  await selectPassage(passage);
  await page.evaluate(() => {
    const open = window.open.bind(window);
    window.open = (...args) => {
      if (args[2] === 'popup') document.body.dataset.besideOpened = '1';
      return open(...args);
    };
  });
  const beside = context.waitForEvent('page');
  await selected.getByRole('link', {name: 'Look up'}).click();
  const external = await beside;
  await expect(external.getByRole('heading', {name: 'Reference fixture'})).toBeVisible();
  expect(await external.evaluate(() => window.opener)).toBeNull();
  await expect(page.locator('body')).toHaveAttribute('data-beside-opened', '1');
  await external.close();
  await expect(page.getByRole('heading', {name: 'The winding number', exact: true})).toBeVisible();

  await selectPassage(passage);
  await selected.getByRole('button', {name: 'Ask', exact: true}).click();
  const question = (page: Page) => page.getByRole('textbox', {name: 'Ask about this passage'});
  await question(page).fill('Why is this invariant?');
  const popup = await popOut(page, 'Reader Ask');
  await expect(question(popup)).toHaveValue('Why is this invariant?');
  await expectReaderTheme(page, popup);
  await question(popup).fill('When does the winding number change?');
  await popup.getByRole('button', {name: 'Pop in', exact: true}).click();
  await expect(question(page)).toHaveValue('When does the winding number change?');
  const reopened = await popOut(page, 'Reader Ask');
  const [claude] = await Promise.all([
    reopened.waitForEvent('popup'),
    reopened.getByRole('button', {name: 'Open Claude', exact: true}).click(),
  ]);
  await expect(claude.getByRole('heading', {name: 'Claude fixture'})).toBeVisible();
  expect(new URL(claude.url()).searchParams.get('q')).toContain('When does the winding number change?');
  await claude.close();
  await reopened.evaluate(() => {
    const open = window.open.bind(window);
    window.open = (...args) => {
      if (args[2] === 'popup') document.body.dataset.besideActivation = String(navigator.userActivation.isActive);
      return open(...args);
    };
  });
  const [openedBesidePopup] = await Promise.all([
    reopened.waitForEvent('popup'),
    reopened.getByRole('link', {name: 'Open the question in Claude again'}).click(),
  ]);
  await expect(openedBesidePopup.getByRole('heading', {name: 'Claude fixture'})).toBeVisible();
  await expect(reopened.locator('body')).toHaveAttribute('data-beside-activation', 'true');
  await openedBesidePopup.close();
});

async function hideOpener(page: Page) {
  await page.evaluate(() => {
    Object.defineProperty(document, 'visibilityState', {configurable: true, value: 'hidden'});
    document.dispatchEvent(new Event('visibilitychange'));
  });
}

test('the floating Timer refreshes changes from another device while the opener is hidden', async ({page}) => {
  await page.addInitScript(() => {
    const open = window.open.bind(window);
    window.open = (...args) => {
      const popup = open(...args);
      if (popup) {
        const setInterval = popup.setInterval.bind(popup);
        popup.setInterval = (handler, delay, ...params) => setInterval(handler, delay === 30_000 ? 50 : delay, ...params);
      }
      return popup;
    };
  });
  const {payload, owner} = await prepareLiveTutor(page);
  const start = new Date(Date.now() - 10_000).toISOString();
  let entry = {
    id: '88888888-8888-4888-8888-000000000002', user_id: owner, source: 'timer', status: 'running',
    intent: 'Read a proof', created_at: start, updated_at: start, version: 1, mode: 'open',
    study_intervals: [{id: '88888888-8888-4888-8888-000000000003', kind: 'focus', started_at: start, ended_at: null as string | null}],
  };
  await page.route('**/rest/v1/**', route => {
    const request = route.request();
    const resource = new URL(request.url()).pathname.split('/rest/v1/')[1];
    return route.fulfill({json: liveTutorFixtureResponse({...payload, study_entries: [entry]}, resource, request.headers().accept)});
  });
  await page.goto('/lemma/?demo=0&flags=v7Shell,v6Shell,popOut#/focus');
  const popup = await popOut(page, 'Timer');
  await expect(popup.getByRole('button', {name: 'Pause', exact: true})).toBeVisible();
  await hideOpener(page);
  entry = {...entry, status: 'paused', version: 2, study_intervals: [
    {...entry.study_intervals[0], ended_at: new Date().toISOString()},
  ]};
  await expect(popup.getByRole('button', {name: 'Resume', exact: true})).toBeVisible();
});

test('the floating live Tutor receives a reply while the opener is hidden', async ({page}) => {
  const {threadId, payload} = await prepareLiveTutor(page);
  const pending: SavedTutorTurn = {
    id: '88888888-8888-4888-8888-000000000001', threadId, sequence: 1, version: 1, status: 'awaiting-tutor',
    snapshot: {question: 'What is the converse?', selectedContext: []},
  };
  let thread: TutorThreadView = {
    head: {threadId, pendingTurnId: pending.id, lastSequence: 1},
    turns: [pending], recoveredDrafts: [], canSubmit: false, canConnect: false,
  };
  await page.route('**/rest/v1/**', route => {
    const request = route.request();
    const resource = new URL(request.url()).pathname.split('/rest/v1/')[1];
    return route.fulfill({json: resource === 'rpc/tutor_thread_state' ? thread
      : liveTutorFixtureResponse(payload, resource, request.headers().accept)});
  });
  await page.goto('/lemma/?demo=0&flags=v7Shell,v6Shell,popOut#/p/logic/cp/CP1/tutor');
  await expect(page.getByRole('log', {name: 'Conversation'})).toContainText(pending.snapshot.question);
  const popup = await popOut(page, 'Tutor');
  await hideOpener(page);
  const reply = 'The converse switches hypothesis and conclusion.';
  thread = {...thread, head: {...thread.head, pendingTurnId: null}, turns: [{
    ...pending, status: 'completed', version: 2, finalReply: {
      turnId: pending.id, messageId: 'fixture-reply', body: reply, citations: [], suggestions: [],
      provenance: {kind: 'connector', reportedHost: 'claude', hostVerified: false},
    },
  }]};
  await expect(popup.getByRole('log', {name: 'Conversation'})).toContainText(reply, {timeout: 9000});
  await popup.evaluate(() => {
    Object.defineProperty(navigator, 'clipboard', {
      value: {writeText: async (text: string) => {document.body.dataset.copiedReply = text;}},
    });
  });
  await popup.getByRole('button', {name: 'Copy reply', exact: true}).click();
  await expect(popup.locator('body')).toHaveAttribute('data-copied-reply', reply);
});

test('floating Reader Ask receives its live answer while the opener is hidden', async ({page, context}) => {
  const fixture = await readerFixture({storedText: true});
  const connector = fakeReaderConnector(fixture.ids.latex, fixture.winding.id, fixture.cauchy.id, {attachments: false});
  await fixture.install(page);
  await connector.install(page);
  const releaseStart = Promise.withResolvers<void>();
  await page.route('**/rest/v1/rpc/reader_handoff_command', async route => {
    if (route.request().postDataJSON().p.operation === 'start') await releaseStart.promise;
    await route.fallback();
  });
  await context.route('https://claude.ai/**', route => route.fulfill({contentType: 'text/html', body: '<title>Claude fixture</title>'}));
  await page.goto(readerUrl(fixture.ids.latex, fixture.winding.id).replace('flags=reader,', 'flags=reader,popOut,'));
  const [chat] = await Promise.all([
    context.waitForEvent('page').then(async opening => {
      await expect(opening).toHaveURL('about:blank');
      return opening;
    }),
    page.getByRole('button', {name: 'Read with Claude', exact: true}).click(),
  ]).finally(releaseStart.resolve);
  await expect(chat).toHaveURL(/^https:\/\/claude\.ai\/new\?/);
  await expect(chat).toHaveTitle('Claude fixture');
  await chat.close();
  connector.attach();
  const sharing = page.getByRole('dialog', {name: 'Read with Claude'});
  await expect(sharing.getByText('Claude is reading with you')).toBeVisible({timeout: 10000});
  await sharing.getByRole('button', {name: 'Close read with claude'}).click();
  await selectPassage(page.getByText(phrase, {exact: false}).first());
  await page.getByRole('group', {name: 'Selected passage actions'}).getByRole('button', {name: 'Explain', exact: true}).click();
  await expect.poll(() => connector.turns().length).toBe(1);
  const popup = await popOut(page, 'Reader Ask');
  await hideOpener(page);
  connector.reply(connector.turns()[0].id);
  await expect(popup.getByText('The winding count is locally constant.', {exact: true})).toBeVisible({timeout: 9000});
  await popup.close();
  connector.close();
});

test('saves the current Reader note from the popup with the existing account and operation', async ({page}) => {
  const fixture = await readerFixture({storedText: true});
  const connector = fakeReaderConnector(fixture.ids.latex, fixture.winding.id, fixture.cauchy.id);
  await fixture.install(page);
  await connector.install(page);
  await page.goto(readerUrl(fixture.ids.latex, fixture.winding.id).replace('flags=reader,', 'flags=reader,popOut,'));
  await selectPassage(page.getByText(phrase, {exact: false}).first());
  await page.getByRole('group', {name: 'Selected passage actions'}).getByRole('button', {name: 'Note', exact: true}).click();
  const note = (page: Page) => page.getByRole('textbox', {name: 'Note', exact: true});
  await note(page).fill('The argument starts with the total turn.');
  const popup = await popOut(page, 'Note');
  await expect(note(popup)).toHaveValue('The argument starts with the total turn.');
  await expectReaderTheme(page, popup);
  await page.locator('html').evaluate(root => {
    root.setAttribute('data-theme', 'graph');
    root.setAttribute('data-colour-theme', 'catppuccin-latte');
    root.setAttribute('data-contrast', 'high');
  });
  const floatingReader = popup.locator('.reader-frame');
  await expect(floatingReader).toHaveAttribute('data-theme', 'graph');
  await expect(floatingReader).toHaveAttribute('data-colour-theme', 'catppuccin-latte');
  await expect(floatingReader).toHaveAttribute('data-contrast', 'high');
  await note(popup).fill('The turn count is independent of the starting point.');
  await popup.getByRole('button', {name: 'Save note', exact: true}).click();
  await expect(page.getByText('Note saved to this passage.')).toBeVisible();
  await expect.poll(() => popup.isClosed()).toBe(true);
  expect(connector.marks).toHaveLength(1);
  expect(JSON.stringify(connector.marks[0])).toContain('The turn count is independent of the starting point.');
  connector.close();
});
