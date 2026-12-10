import { expect, test, type Locator, type Page } from '@playwright/test';
import axe from 'axe-core';
import { fakeReaderConnector } from './reader/ask-connector';
import { readerFixture, readerPdf, readerUrl } from './reader/fixture';

test.use({ serviceWorkers: 'block' });

const title = 'The winding number';
const originalQuote = 'The total number of turns is the winding number.';
const explainedQuote = 'A small move inside one region leaves the number unchanged.';
const opening = (page: Page) => page.getByRole('button', { name: 'Read with Claude' });
const actions = (page: Page) => page.getByRole('group', { name: 'Selected passage actions' });

async function select(loc: Locator, phrase: string) {
  await loc.evaluate((element, text) => {
    const walker = document.createTreeWalker(element, NodeFilter.SHOW_TEXT);
    for (let node = walker.nextNode(); node; node = walker.nextNode()) {
      const start = node.textContent?.indexOf(text) ?? -1;
      if (start < 0) continue;
      const range = document.createRange();
      range.setStart(node, start);
      range.setEnd(node, start + text.length);
      window.getSelection()?.removeAllRanges();
      window.getSelection()?.addRange(range);
      return;
    }
    throw new Error(`Missing selected fixture text: ${text}`);
  }, phrase);
}

async function audit(page: Page) {
  await page.addScriptTag({ content: axe.source });
  const findings = await page.evaluate(async () => (await window.axe.run('.reader-frame', {
    runOnly: ['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa'],
  })).violations.map(({ id, nodes }) => ({ id, nodes: nodes.map(node => node.target) })));
  expect(findings).toEqual([]);
}

const layouts = [
  { name: 'phone', viewport: { width: 390, height: 844 }, hasTouch: true, colorScheme: 'light' },
  { name: 'wide', viewport: { width: 1440, height: 900 }, hasTouch: false, colorScheme: 'dark' },
] as const;

for (const layout of layouts) test.describe(layout.name, () => {
  test.use({ viewport: layout.viewport, hasTouch: layout.hasTouch, colorScheme: layout.colorScheme,
    serviceWorkers: 'block', deviceScaleFactor: 1 });

  test('attaches Claude, pins a SQL reply, makes study material and stops sharing', async ({ page, context }) => {
    test.setTimeout(65_000);
    const fixture = await readerFixture({storedText: !layout.hasTouch});
    const connector = fakeReaderConnector(fixture.ids.latex, fixture.winding.id, fixture.cauchy.id,
      { chapter: fixture.chapter.id, citationPage: layout.hasTouch ? undefined : fixture.textCitationPage });
    await fixture.install(page);
    await connector.install(page);
    await context.route('https://claude.ai/**', route => route.fulfill({ contentType: 'text/html', body: '<title>Claude fixture</title>' }));
    const press = (loc: Locator) => layout.hasTouch ? loc.tap() : loc.click();
    try {
      await page.goto(`./?demo=0&flags=reader,v7Shell,v6Shell#/read?book=${fixture.ids.latex}`);
      const preparation = page.getByRole('article', { name: 'Complex Analysis preparation' });
      await expect(preparation).toContainText('Explained · 0 of 1 chapter');
      await expect(preparation).toContainText('Crash · 0 of 1 chapter');
      await press(preparation.getByRole('link', { name: 'Open book' }));
      const section = page.getByRole('region', { name: title, exact: true });
      await expect(section.getByText(originalQuote, { exact: false })).toBeVisible();

      const opened = page.waitForEvent('popup');
      await press(opening(page));
      const sharing = page.getByRole('dialog', { name: 'Read with Claude' });
      await expect(sharing.getByText('Waiting for Claude', { exact: true })).toBeVisible();
      const chat = await opened;
      await chat.waitForURL('https://claude.ai/new?**');
      expect(new URL(chat.url()).searchParams.get('q')).toBe(`Read along with me in Lemma · ${connector.code}`);
      await chat.close();
      connector.attach();
      connector.standaloneWrite('reader_figures', connector.code);
      connector.standaloneWrite('reader_figures');
      await expect(sharing.getByText('Claude is reading with you')).toBeVisible();
      await expect(sharing.getByText('Following you at')).toBeVisible();
      await expect(sharing.locator('.reader-following')).toContainText(title);
      await expect(sharing.getByRole('list', {name: 'Writes from this chat'}).getByRole('button', {name: /^Undo Figure/})).toBeVisible();
      await expect(sharing.getByRole('list', {name: 'Recent book updates'})).toContainText('Figure');
      await expect(sharing.getByText('Nothing written yet.', {exact: true})).toHaveCount(0);
      await audit(page);
      await press(sharing.getByRole('button', { name: 'Close read with claude' }));

      const layer = page.getByRole('group', { name: 'Reading layer' });
      if (!layout.hasTouch) await press(layer.getByRole('button', { name: 'Explained' }));
      const quote = layout.hasTouch ? originalQuote : explainedQuote;
      await select(section.getByText(quote, { exact: false }).first(), quote);
      for (const label of ['Explain', 'Example', 'Visualise', 'Highlight', 'Note', 'Card', 'Quiz me']) {
        await expect(actions(page).getByRole('button', { name: label, exact: true })).toBeVisible();
      }
      let releaseAsk: (() => void) | undefined;
      if (!layout.hasTouch) {
        const held = new Promise<void>(resolve => {releaseAsk = resolve;});
        let first = true;
        await page.route('**/rest/v1/rpc/reader_handoff_ask', async route => {
          if (first) {first = false; await held;}
          await route.fallback();
        });
      }
      await press(actions(page).getByRole('button', { name: 'Explain', exact: true }));
      const ask = page.getByRole(layout.hasTouch ? 'dialog' : 'complementary', { name: 'Ask Claude' });
      const pin = ask.getByRole('group', { name: 'Pinned to this passage' });
      await expect(pin).toContainText(quote);
      if (releaseAsk) {
        await expect(ask.getByText('Sending question…', {exact: true})).toBeVisible();
        await select(section.getByText(quote, {exact: false}).first(), 'leaves the number unchanged.');
        for (const name of ['Explain', 'Example', 'Visualise', 'Quiz me']) {
          await expect(actions(page).getByRole('button', {name, exact: true})).toBeDisabled();
        }
        await expect(actions(page).getByRole('status')).toContainText('Wait before asking about another passage');
        await expect(pin).toContainText(quote);
        expect(connector.turns()).toHaveLength(0);
        releaseAsk();
        await page.evaluate(() => window.getSelection()?.removeAllRanges());
      }
      await expect(ask.getByText('Waiting for Claude…', { exact: true })).toBeVisible();
      const [turn] = connector.turns();
      expect(turn).toMatchObject({ request_kind: 'explain', section_id: fixture.winding.id, layer: layout.hasTouch ? 'original' : 'explained',
        anchor: { exact: quote }, question: 'Explain this passage.', state: 'waiting' });

      const seenPolls = connector.polls();
      connector.reply(turn.id);
      connector.independentWrites();
      await expect(ask.getByText('The winding count is locally constant.')).toBeVisible({ timeout: 10_000 });
      expect(connector.polls()).toBeGreaterThan(seenPolls);
      await expect(pin).toContainText(quote);
      await expect(ask.locator('.reader-turn-answer .katex-mathml math')).toBeAttached();
      await expect(ask.getByRole('img', { name: title })).toBeVisible();
      await expect(ask.getByRole('heading', { name: 'Quick check' })).toBeVisible();
      await ask.getByRole('radio', { name: 'At a crossing' }).check();
      await press(ask.getByRole('button', { name: 'Check answer' }));
      await expect(ask.getByText('Correct.', { exact: true })).toBeVisible();
      expect(connector.checkAnswers[0]?.answer).toBe('At a crossing');
      await audit(page);

      await press(ask.getByRole('button', { name: 'Save as note' }));
      const note = page.getByRole('dialog', { name: 'Note on this passage' });
      await expect(note.getByRole('textbox', { name: 'Note' })).toHaveValue(connector.answer);
      await press(note.getByRole('button', { name: 'Save note' }));
      await expect(note).toHaveCount(0);
      expect(connector.marks).toContainEqual(expect.objectContaining({ kind: 'note', anchor: turn.anchor, note: connector.answer }));

      await press(ask.getByRole('button', { name: 'Make a card' }));
      const card = page.getByRole('dialog', { name: 'Make a card' });
      await expect(card.getByRole('textbox', { name: 'Front' })).toHaveValue(turn.question);
      await expect(card.getByRole('textbox', { name: 'Back' })).toHaveValue(connector.answer);
      await press(card.getByRole('button', { name: 'Save card' }));
      await expect(card).toHaveCount(0);
      expect(connector.cards).toContainEqual(expect.objectContaining({ front: turn.question, back: connector.answer }));

      await ask.getByRole('textbox', { name: 'Ask a follow-up' }).fill('What if the point crosses twice?');
      if (!layout.hasTouch) {
        await select(section.getByText(quote, {exact: false}).first(), 'leaves the number unchanged.');
        await press(actions(page).getByRole('button', {name: 'Example', exact: true}));
        await expect(pin).toContainText('leaves the number unchanged.');
        await expect(ask.getByRole('textbox')).toHaveValue('');
        await ask.getByText('Other passage conversations', {exact: true}).click();
        await ask.getByRole('button', {name: 'Explained · ' + quote, exact: true}).click();
        await expect(ask.getByRole('textbox', {name: 'Ask a follow-up'})).toHaveValue('What if the point crosses twice?');
      }
      await press(ask.getByRole('button', { name: 'Send question' }));
      await expect(ask.getByText('What if the point crosses twice?')).toBeVisible();
      expect(connector.turns()).toContainEqual(expect.objectContaining({ request_kind: 'question', anchor: turn.anchor,
        question: 'What if the point crosses twice?' }));

      await press(ask.getByRole('navigation', { name: 'Answer citations' }).getByRole('link',
        { name: layout.hasTouch ? /Cauchy's theorem/ : `p. ${fixture.textCitationPage}` }));
      await expect(page.getByRole('heading', { level: 1, name: "Cauchy's theorem" })).toBeVisible();
      await expect(layer.getByRole('button', { name: 'Original' })).toHaveAttribute('aria-pressed', 'true');
      if (!layout.hasTouch) await expect(page.locator('[data-reader-anchor]:focus')).toContainText("Cauchy's theorem");
      await press(opening(page));
      await expect(sharing.getByRole('heading', { name: 'Written in this session' })).toBeVisible();
      await expect(sharing.getByText(/Crash ·/)).toBeVisible();
      const attributed = sharing.getByRole('list', {name: 'Writes from this chat'});
      await expect(attributed.getByRole('listitem')).toHaveCount(3);
      await expect(attributed.getByText('Crash plan', {exact: true})).toHaveCount(0);
      await expect(attributed.getByRole('listitem').filter({hasText: 'Quick check'})).toHaveCount(1);
      await expect(sharing.getByRole('list', {name: 'Recent book updates'}).getByRole('listitem')).toHaveCount(4);
      await expect(sharing.getByText('These updates may come from this chat or another Claude chat.')).toBeVisible();
      expect(connector.startCount()).toBe(1);
      if (layout.hasTouch) await press(sharing.getByRole('button', { name: 'Stop sharing', exact: true }));
      else connector.supersedeDuringJournal();
      await expect(sharing.getByText('Sharing stopped')).toBeVisible();
      expect(connector.state()).toBe('stopped');
      if (!layout.hasTouch) {
        expect(connector.turns().some(turn => turn.anchor.page === 97)).toBe(true);
        await expect(sharing.getByText('Answer pinned to p. 97')).toHaveCount(0);
        await expect(sharing.getByRole('button', { name: 'Undo Answer pinned to p. 97' })).toHaveCount(0);
      } else {
        const undo = sharing.getByRole('button', { name: /Undo Crash/ });
        await press(undo);
        await expect(undo).toHaveCount(0);
      }
      await press(sharing.getByRole('link', { name: 'View Library progress' }));
      await expect(page.getByRole('button', { name: 'Search Library' })).toBeVisible();
      await expect(preparation).toContainText('Explained · 1 of 1 chapter');
      await expect(preparation).toContainText(`Crash · ${layout.hasTouch ? 0 : 1} of 1 chapter`);
    } finally {
      await page.close();
      connector.close();
    }
  });

  test('highlights a selected passage and opens the no-chat question in Claude', async ({ page, context }) => {
    const longPassage = originalQuote + ' ' + 'Following a point around the loop preserves its winding count. '.repeat(10).trim();
    const fixture = await readerFixture({longPassage});
    const connector = fakeReaderConnector(fixture.ids.latex, fixture.winding.id, fixture.cauchy.id);
    await fixture.install(page);
    await connector.install(page);
    await context.route('https://claude.ai/**', route => route.fulfill({ contentType: 'text/html', body: '<title>Claude fixture</title>' }));
    try {
      await page.goto(readerUrl(fixture.ids.latex, fixture.winding.id));
      const paragraph = page.getByRole('region', { name: title, exact: true }).getByText(originalQuote, { exact: false });
      await select(paragraph, longPassage);
      await expect(actions(page).getByRole('button', {name: 'Highlight', exact: true})).toBeDisabled();
      await expect(actions(page).getByRole('status')).toHaveText('Select up to 500 characters to highlight.');
      expect(connector.marks).toHaveLength(0);
      await select(paragraph, originalQuote);
      await actions(page).getByRole('button', { name: 'Highlight', exact: true }).click();
      await expect(page.getByText('Passage highlighted.')).toBeVisible();
      expect(connector.marks[0]).toMatchObject({ kind: 'highlight', section_id: fixture.winding.id, anchor: { exact: originalQuote } });
      await page.reload();
      await expect.poll(() => page.evaluate(() => CSS.highlights.get('reader-mark-yellow')?.size ?? 0)).toBeGreaterThan(0);

      await select(paragraph, originalQuote);
      const opened = page.waitForEvent('popup');
      await actions(page).getByRole('button', { name: 'Example', exact: true }).click();
      const chat = await opened;
      await chat.waitForURL('https://claude.ai/new?**');
      expect(new URL(chat.url()).searchParams.get('q')).toBe(
        `Give me a worked example of the idea in this passage.\n\nFrom Complex Analysis · Original\n\n“${originalQuote}”`);
      expect(connector.turns()).toEqual([]);
      expect(connector.startCount()).toBe(0);
      await chat.close();
    } finally {
      await page.close();
      connector.close();
    }
  });
});

test('Open the chat recovers the same handoff when the first tab closes during start', async ({ page, context }) => {
  const fixture = await readerFixture();
  const connector = fakeReaderConnector(fixture.ids.latex, fixture.winding.id, fixture.cauchy.id);
  await fixture.install(page);
  await connector.install(page);
  await context.route('https://claude.ai/**', route => route.fulfill({ contentType: 'text/html', body: '<title>Claude fixture</title>' }));
  const startRequested = Promise.withResolvers<void>();
  const releaseStart = Promise.withResolvers<void>();
  await page.route('**/rest/v1/rpc/reader_handoff_command', async route => {
    if (route.request().postDataJSON().p.operation === 'start') {
      startRequested.resolve();
      await releaseStart.promise;
    }
    await route.fallback();
  });
  try {
    const url = readerUrl(fixture.ids.latex, fixture.winding.id).replace('flags=reader,', 'flags=reader,v8Look,');
    await page.goto(url);
    const [blank] = await Promise.all([context.waitForEvent('page'), opening(page).click(), startRequested.promise]);
    await expect(blank).toHaveURL('about:blank');
    await blank.close();
    releaseStart.resolve();

    const sharing = page.getByRole('dialog', { name: 'Read with Claude' });
    await expect(sharing.getByText('Waiting for Claude', { exact: true })).toBeVisible();
    await expect(sharing.getByRole('alert')).toHaveCount(0);
    const [reopened] = await Promise.all([
      context.waitForEvent('page'),
      sharing.getByRole('link', { name: 'Open the chat', exact: true }).click(),
    ]);
    await expect(reopened).toHaveURL(/^https:\/\/claude\.ai\/new\?/);
    await expect(reopened).toHaveTitle('Claude fixture');
    expect(new URL(reopened.url()).searchParams.get('q')).toBe(`Read along with me in Lemma · ${connector.code}`);
    connector.attach();
    await expect(sharing.getByText('Claude is reading with you', { exact: true })).toBeVisible({ timeout: 10_000 });
    expect(connector.startCount()).toBe(1);
  } finally {
    releaseStart.resolve();
    await page.close();
    connector.close();
  }
});

test('keeps Stop sharing available when the device clock is ahead, including after reload', async ({ page, context }) => {
  const fixture = await readerFixture();
  const connector = fakeReaderConnector(fixture.ids.latex, fixture.winding.id, fixture.cauchy.id);
  await page.clock.setFixedTime(new Date(Date.now() + 21 * 60_000));
  await fixture.install(page);
  await connector.install(page);
  await context.route('https://claude.ai/**', route => route.fulfill({ contentType: 'text/html', body: '<title>Claude fixture</title>' }));
  try {
    await page.goto(readerUrl(fixture.ids.latex, fixture.winding.id));
    const opened = page.waitForEvent('popup');
    await opening(page).click();
    const chat = await opened;
    await chat.waitForURL('https://claude.ai/new?**');
    await chat.close();
    const sharing = page.getByRole('dialog', { name: 'Read with Claude' });
    const stop = sharing.getByRole('button', { name: 'Stop sharing', exact: true });
    await expect(sharing.getByText('Waiting for Claude', { exact: true })).toBeVisible();
    await expect(stop).toBeVisible();

    connector.attach();
    await expect(sharing.getByText('Claude is reading with you')).toBeVisible();
    await page.reload();
    await opening(page).click();
    await expect(sharing.getByText('Claude is reading with you')).toBeVisible();
    expect(connector.startCount()).toBe(1);
    await stop.click();
    await expect(sharing.getByText('Sharing stopped')).toBeVisible();
    expect(connector.state()).toBe('stopped');
  } finally {
    await page.close();
    connector.close();
  }
});

test('stops the original Claude handoff after reopening the book in a new tab', async ({ page, context }) => {
  const fixture = await readerFixture();
  const connector = fakeReaderConnector(fixture.ids.latex, fixture.winding.id, fixture.cauchy.id);
  const url = readerUrl(fixture.ids.latex, fixture.winding.id);
  await fixture.install(page);
  await connector.install(page);
  await context.route('https://claude.ai/**', route => route.fulfill({ contentType: 'text/html', body: '<title>Claude fixture</title>' }));
  const reopened = await context.newPage();
  await fixture.install(reopened);
  await connector.install(reopened);
  try {
    await page.goto(url);
    const opened = page.waitForEvent('popup');
    await opening(page).click();
    const chat = await opened;
    await chat.waitForURL('https://claude.ai/new?**');
    connector.attach();
    await expect(page.getByText('Claude is reading with you')).toBeVisible();
    await page.close();
    expect(connector.state()).toBe('listening');

    await reopened.goto(url);
    await opening(reopened).click();
    const sharing = reopened.getByRole('dialog', { name: 'Read with Claude' });
    await expect(sharing.getByText('Claude is reading with you')).toBeVisible();
    expect(connector.startCount()).toBe(1);
    await sharing.getByRole('button', { name: 'Stop sharing', exact: true }).click();
    await expect(sharing.getByText('Sharing stopped')).toBeVisible();
    expect(connector.state()).toBe('stopped');
    await chat.close();

    const replacementAttempts: string[] = [];
    await reopened.route('**/rest/v1/rpc/reader_handoff_command', async route => {
      const { p } = route.request().postDataJSON();
      if (p.operation === 'start') {
        replacementAttempts.push(p.operationId);
        if (replacementAttempts.length === 1) {
          return route.fulfill({ status: 503, json: { message: 'Could not receive the sharing response.' } });
        }
      }
      await route.fallback();
    });
    await sharing.getByRole('button', { name: 'Start a new session' }).click();
    await expect(sharing.getByRole('alert')).toContainText('Could not receive the sharing response.');
    await reopened.reload();
    await opening(reopened).click();
    await expect(sharing.getByText('Waiting for Claude', { exact: true })).toBeVisible();
    expect(replacementAttempts).toHaveLength(2);
    expect(replacementAttempts[1]).toBe(replacementAttempts[0]);
  } finally {
    await reopened.close();
    connector.close();
  }
});

test('a beta reader can opt in to account connector access before the first handoff', async ({ page, context }) => {
  const fixture = await readerFixture();
  const connector = fakeReaderConnector(fixture.ids.latex, fixture.winding.id, fixture.cauchy.id, { needsEnable: true });
  const second = await context.newPage();
  await fixture.install(page);
  await connector.install(page);
  await context.route('https://claude.ai/**', route => route.fulfill({ contentType: 'text/html', body: '<title>Claude fixture</title>' }));
  try {
    await page.addInitScript(() => localStorage.setItem('lemma.v7.beta-testing', '1'));
    await page.goto(`./?demo=0&flags=v7Shell,v6Shell#/read/${fixture.ids.latex}/${fixture.winding.id}`);
    await expect(opening(page)).toBeVisible();
    await opening(page).click();
    const sharing = page.getByRole('dialog', { name: 'Read with Claude' });
    await expect(sharing.getByText('Enable Reader access for your connector')).toBeVisible();
    expect(connector.settings()).toEqual({ flags: { reader: false, anotherFlag: true }, flagWrites: 0 });
    expect(connector.startCount()).toBe(0);
    await fixture.install(second);
    await connector.install(second);
    await second.goto(page.url());
    await opening(second).click();
    const otherPanel = second.getByRole('dialog', {name: 'Read with Claude'});
    const explanation = otherPanel.getByText(/This lets your Lemma connector read books/);
    await expect(explanation).toBeVisible();
    const opened = page.waitForEvent('popup');
    await sharing.getByRole('button', { name: 'Enable Reader and open Claude' }).click();
    const chat = await opened;
    await chat.waitForURL('https://claude.ai/new?**');
    expect(new URL(chat.url()).searchParams.get('q')).toBe(`Read along with me in Lemma · ${connector.code}`);
    await expect(sharing.getByText('Waiting for Claude', { exact: true })).toBeVisible();
    expect(connector.settings()).toEqual({ flags: { reader: true, anotherFlag: true }, flagWrites: 1 });
    connector.attach();
    await expect(otherPanel.getByText('Claude is reading with you')).toBeVisible();
    await expect(explanation).toHaveCount(0);
    expect(connector.startCount()).toBe(1);
    await chat.close();
  } finally {
    await second.close();
    await page.close();
    connector.close();
  }
});

for (const reopen of ['reload', 'fresh tab'] as const) {
  test(`restores a stopped session’s Undo and saved long selection after ${reopen}`, async ({page, context}) => {
    const longPassage = originalQuote + ' ' + 'Following a point around the loop preserves its winding count. '.repeat(10) + 'The final point returns.';
    const fixture = await readerFixture({longPassage});
    const connector = fakeReaderConnector(fixture.ids.latex, fixture.winding.id, fixture.cauchy.id);
    const url = readerUrl(fixture.ids.latex, fixture.winding.id);
    const releaseStatus = Promise.withResolvers<void>();
    let restored = page;
    try {
      await fixture.install(page);
      await connector.install(page);
      await context.route('https://claude.ai/**', route => route.fulfill({body: '<title>Claude fixture</title>'}));
      await page.goto(url);
      const sharing = page.getByRole('dialog', {name: 'Read with Claude'});
      await opening(page).click();
      await expect(sharing.getByText('Waiting for Claude', {exact: true})).toBeVisible();
      connector.attach();
      await expect(sharing.getByText('Claude is reading with you')).toBeVisible();
      await sharing.getByRole('button', {name: 'Close read with claude'}).click();
      await select(page.getByRole('region', {name: title, exact: true}).getByText(originalQuote, {exact: false}), longPassage);
      await actions(page).getByRole('button', {name: 'Explain', exact: true}).click();
      const ask = page.getByRole('dialog', {name: 'Ask Claude'});
      await expect(ask.getByText('Waiting for Claude…')).toBeVisible();
      connector.reply(connector.turns()[0].id);
      connector.standaloneWrite('reader_figures', connector.code);
      await ask.getByRole('button', {name: 'Close ask claude'}).click();
      await opening(page).click();
      await expect(sharing.getByRole('button', {name: /Undo Crash/})).toBeVisible();
      await sharing.getByRole('button', {name: 'Stop sharing', exact: true}).click();
      await expect(sharing.getByText('Sharing stopped')).toBeVisible();

      if (reopen === 'fresh tab') {
        await page.close();
        restored = await context.newPage();
        await fixture.install(restored);
        await connector.install(restored);
      }
      await restored.route('**/rest/v1/rpc/reader_handoff_command', async route => {
        if (route.request().postDataJSON().p.operation === 'status') await releaseStatus.promise;
        await route.fallback();
      });
      if (reopen === 'reload') await restored.reload();
      else await restored.goto(url);
      await opening(restored).click();
      const stopped = restored.getByRole('dialog', {name: 'Read with Claude'});
      await expect(stopped.getByText('Checking sharing…')).toBeVisible();
      releaseStatus.resolve();
      await expect(stopped.getByText('Sharing stopped')).toBeVisible();
      await expect(stopped.getByRole('list', {name: 'Writes from this chat'})).toContainText('Answer pinned');
      await expect(stopped.getByRole('button', {name: /^Undo Figure/})).toBeVisible();
      await stopped.getByRole('button', {name: /Undo Crash/}).click();
      await expect(stopped.getByRole('button', {name: /Undo Crash/})).toHaveCount(0);
      expect(connector.startCount()).toBe(1);

      await stopped.getByRole('button', {name: 'Close read with claude'}).click();
      await restored.getByRole('button', {name: 'Ask Claude', exact: true}).click();
      const thread = restored.getByRole('dialog', {name: 'Ask Claude'});
      await thread.getByText('Other passage conversations').click();
      await thread.getByRole('button', {name: 'Original · ' + connector.turns()[0].anchor.exact, exact: true}).click();
      await thread.getByRole('textbox', {name: 'Ask a follow-up'}).fill('Where does the final point go?');
      const popup = restored.waitForEvent('popup');
      await thread.getByRole('button', {name: 'Open question in Claude'}).click();
      const chat = await popup;
      await chat.waitForURL('https://claude.ai/new?**');
      expect(new URL(chat.url()).searchParams.get('q')).toContain('“' + longPassage + '”');
    } finally {
      releaseStatus.resolve();
      await restored.close();
      connector.close();
    }
  });
}

test('restores a legacy long PDF selection for a follow-up in the wide Reader', async ({page, context}) => {
  test.setTimeout(45_000);
  await page.setViewportSize({width: 1440, height: 900});
  const lines = Array.from({length: 12}, (_, i) => `Step ${i + 1} keeps the same winding count around the loop.`);
  lines.push('The final point returns to the starting position.');
  const passage = lines.join(' ');
  const exact = passage.slice(0, 500).trimEnd();
  const anchor = {page: 2, start: 0, end: passage.length, exact, prefix: '', suffix: passage.slice(exact.length, exact.length + 64).trim()};
  const fixture = await readerFixture({pdfOverride: readerPdf([[], lines, []])});
  await fixture.install(page);
  await page.route('**/rest/v1/reader_turns?**', route => route.fulfill({json: [{
    id: '88888888-8888-4888-8888-000000000085', source_id: fixture.ids.pdf, section_id: fixture.pdfSection.id,
    layer: 'original', anchor, passage_text: null, question: 'Where does the loop end?', requested_at: '2026-12-01T00:00:00Z',
    version: 1, state: 'answered', answer: 'At its starting position.', answer_refs: [], figure_id: null, check_id: null,
  }]}));
  await context.route('https://claude.ai/**', route => route.fulfill({contentType: 'text/html', body: '<title>Claude fixture</title>'}));
  await page.goto(readerUrl(fixture.ids.pdf, fixture.pdfSection.id, '?page=2'));
  await page.getByRole('region', {name: 'Selectable text for PDF page 2'}).waitFor();
  await page.getByRole('button', {name: 'Ask the book'}).click();
  const ask = page.getByRole('complementary', {name: 'Ask Claude'});
  await ask.getByText('Other passage conversations').click();
  await ask.getByRole('button', {name: 'Original · p. 2 · ' + exact}).click();
  const question = 'Why does the final point return?';
  await ask.getByRole('textbox', {name: 'Ask a follow-up'}).fill(question);
  await ask.getByRole('button', {name: 'Open question in Claude'}).click();
  await expect.poll(() => context.pages().map(tab => new URL(tab.url())).find(url => url.hostname === 'claude.ai')?.searchParams.get('q'))
    .toBe(`${question}\n\nFrom Topology notes · Original · p. 2\n\n“${passage}”`);
});

test('opens a question from the phone’s original PDF sheet with its physical page', async ({ page, context }) => {
  test.setTimeout(45_000);
  const fixture = await readerFixture();
  await fixture.install(page);
  await context.route('https://claude.ai/**', route => route.fulfill({ contentType: 'text/html', body: '<title>Claude fixture</title>' }));
  await page.goto(readerUrl(fixture.ids.pdf, fixture.pdfSection.id, '?page=2'));
  const original = page.getByRole('dialog', { name: 'Original page' });
  const text = original.getByRole('region', { name: 'Selectable text for PDF page 2' });
  await expect(text).toBeVisible();
  await select(text, 'Compactness');
  const popup = page.waitForEvent('popup');
  await original.getByRole('button', { name: 'Quiz me' }).click();
  const chat = await popup;
  await chat.waitForURL('https://claude.ai/new?**');
  const ask = page.getByRole('dialog', { name: 'Ask Claude' });
  await expect(ask.getByRole('group', { name: 'Pinned to this passage' })).toContainText('Original · p. 2');
  expect(new URL(chat.url()).searchParams.get('q')).toContain('Topology notes · Original · p. 2\n\n“Compactness”');
  await chat.close();
});

test('a phone Ask citation opens saved transcription text when there is no PDF attachment', async ({page, context}) => {
  await page.setViewportSize({width: 390, height: 844});
  const secondPassage = 'Second saved passage from this book. ' + 'The same local argument applies at every point. '.repeat(12).trim();
  const fixture = await readerFixture({transcriptionOnly: true,
    pdfTranscription: ['2 Compactness\nFirst saved passage.', secondPassage]});
  const connector = fakeReaderConnector(fixture.ids.pdf, fixture.pdfSection.id, fixture.pdfSection.id, {citationPage: 2});
  await fixture.install(page);
  await connector.install(page);
  await context.route('https://claude.ai/**', route => route.fulfill({contentType: 'text/html', body: '<title>Claude fixture</title>'}));
  try {
    await page.goto(readerUrl(fixture.ids.pdf, fixture.pdfSection.id));
    const reading = page.getByRole('region', {name: 'Compactness', exact: true});
    await expect(reading.getByText('First saved passage.', {exact: true})).toBeVisible();
    const opened = page.waitForEvent('popup');
    await opening(page).click();
    const chat = await opened;
    await chat.waitForURL('https://claude.ai/new?**');
    await chat.close();
    connector.attach();
    const sharing = page.getByRole('dialog', {name: 'Read with Claude'});
    await expect(sharing.getByText('Claude is reading with you')).toBeVisible();
    await sharing.getByRole('button', {name: 'Close read with claude'}).click();
    await select(reading.getByText('First saved passage.', {exact: true}), 'First saved passage.');
    await actions(page).getByRole('button', {name: 'Explain', exact: true}).click();
    const ask = page.getByRole('dialog', {name: 'Ask Claude'});
    await expect(ask.getByText('Waiting for Claude…', {exact: true})).toBeVisible();
    connector.reply(connector.turns()[0].id);
    await ask.getByRole('link', {name: 'p. 2', exact: true}).click();
    await expect(page.getByRole('dialog', {name: 'Original page'})).toHaveCount(0);
    await expect(page.getByText('The original PDF file is unavailable.')).toHaveCount(0);
    await expect(reading.locator('[data-reader-anchor]:focus')).toContainText('Second saved passage from this book.');

    await select(reading.getByText(secondPassage, {exact: true}), secondPassage);
    await actions(page).getByRole('button', {name: 'Explain', exact: true}).click();
    await expect(ask.getByRole('group', {name: 'Pinned to this passage'})).toContainText('Original · p. 2');
    await expect(ask.getByText('Waiting for Claude…', {exact: true})).toBeVisible();
    expect(connector.turns().at(-1)?.anchor).toMatchObject({page: 2, start: 0, end: secondPassage.length});
  } finally {
    await page.close();
    connector.close();
  }
});
