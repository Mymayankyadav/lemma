import {expect, test, type JSHandle, type Locator, type Page, type TestInfo} from '@playwright/test';
import {fakeReaderConnector} from './ask-connector';
import {readerFixture, readerUrl} from './fixture';
import {collapseReaderChrome, select, settleReaderScroll} from './selection';

const phrase = 'The total number of turns is the winding number.';
const compactness = 'A compact set admits a finite subcover.';
const v8Url = (book: string, section?: string, query = '') => readerUrl(book, section, query).replace('flags=reader,', 'flags=reader,v8Look,');
const layoutCases = [{name: 'phone', width: 390, height: 844}, {name: 'wide', width: 1180, height: 820}] as const;

async function capture(page: Page, testInfo: TestInfo, family: string, layout: string, mode: string) {
  const name = `${family}-${layout}-${mode}.png`;
  const path = testInfo.outputPath(name);
  await page.screenshot({path, animations: 'disabled'});
  await testInfo.attach(name, {path, contentType: 'image/png'});
}

async function attachClaude(page: Page, connector: ReturnType<typeof fakeReaderConnector>) {
  const context = page.context();
  await context.route('https://claude.ai/**', route =>
    route.fulfill({contentType: 'text/html', body: '<title>Claude fixture</title>'}));
  // The Reader opens a blank tab and clears its opener before the handoff request completes.
  const [chat] = await Promise.all([
    context.waitForEvent('page'),
    page.getByRole('button', {name: 'Read with Claude', exact: true}).click(),
  ]);
  await expect(chat).toHaveURL(/^https:\/\/claude\.ai\/new\?/);
  await expect(chat).toHaveTitle('Claude fixture');
  await chat.close();
  connector.attach();
  const sharing = page.getByRole('dialog', {name: 'Read with Claude', exact: true});
  await expect(sharing.getByText('Claude is reading with you')).toBeVisible({timeout: 10_000});
  await sharing.getByRole('button', {name: 'Close', exact: true}).click();
}

async function revealControls(page: Page) {
  const reveal = page.getByRole('button', {name: 'Show reader controls'});
  if (await reveal.count()) await reveal.click();
}

async function expectHalfHeightAsk(ask: Locator, reading: Locator, selection: JSHandle<Range>) {
  await expect(ask).toBeVisible();
  await expect(ask).toHaveAttribute('data-v8-detent', 'half');
  const viewport = ask.page().viewportSize()!;
  await expect(async () => {
    const sheet = (await ask.boundingBox())!;
    const reader = (await reading.boundingBox())!;
    expect(sheet.y).toBeCloseTo(viewport.height * 0.46, 0);
    expect(sheet.y + sheet.height).toBeCloseTo(viewport.height, 0);
    const range = await selection.evaluate(range => range.getBoundingClientRect().toJSON());
    expect(range.top).toBeGreaterThanOrEqual(reader.y - 1);
    expect(range.bottom).toBeLessThanOrEqual(sheet.y);
    expect(sheet.x).toBeCloseTo(viewport.width >= 900 ? reader.x : 0, 0);
    expect(sheet.width).toBeCloseTo(viewport.width >= 900 ? reader.width : viewport.width, 0);
  }).toPass({timeout: 5000});
  await selection.dispose();
}

for (const layout of layoutCases) for (const mode of ['day', 'night'] as const) test.describe(`OS-L55 ${layout.name} ${mode}`, () => {
  test.use({viewport: {width: layout.width, height: layout.height}, hasTouch: layout.name === 'phone',
    colorScheme: mode === 'day' ? 'light' : 'dark', reducedMotion: 'reduce', serviceWorkers: 'block', deviceScaleFactor: 1});

  test('fixture reader toolbar, Ask, margin answer, chrome, Contents and capture matrix', async ({page}, testInfo) => {
    test.setTimeout(120_000);
    const fixture = await readerFixture({localFigureAnchor: true, textbookTools: true, storedText: true});
    const connector = fakeReaderConnector(fixture.ids.latex, fixture.winding.id, fixture.cauchy.id, {citationPage: fixture.textCitationPage});
    await fixture.install(page); await connector.install(page);
    await page.addInitScript(mode => localStorage.setItem('lemma.ui', JSON.stringify({mode, family: 'warm'})), mode);
    try {
      await page.goto(v8Url(fixture.ids.latex, fixture.winding.id));
      const reading = page.locator('.reader-section-scroll');
      const passage = reading.getByText(phrase, {exact: false}).first();
      await expect(page.locator('.reader-v8')).toBeVisible();
      await expect(page.getByRole('heading', {name: 'The winding number', exact: true})).toBeVisible();
      await expect(passage).toBeVisible();
      await expect(page.getByRole('radiogroup', {name: 'Reading layer'})).toBeVisible();
      await expect(page.getByRole('navigation', {name: 'Book contents'})).toHaveCount(layout.name === 'wide' ? 1 : 0);
      expect(connector.turns()).toHaveLength(0);
      await capture(page, testInfo, 'reader-reading', layout.name, mode);

      await page.getByRole('button', {name: 'Find', exact: true}).click();
      await page.getByRole('searchbox', {name: 'Find text'}).fill('bound continuity');
      await expect(page.getByRole('button', {name: 'Next match'})).toBeEnabled();
      await page.getByRole('button', {name: 'Next match'}).click();
      await expect(page.getByRole('searchbox', {name: 'Find text'})).toHaveValue('bound continuity');
      await expect(reading.locator('[data-reader-passage="explained"]')).toBeVisible();
      await expect(reading.locator('[data-reader-search-match]')).toContainText('The bound holds and continuity follows.');
      await capture(page, testInfo, 'reader-tools', layout.name, mode);
      await page.getByRole('button', {name: 'Close find'}).click();
      await revealControls(page);
      await expect(page.getByRole('radio', {name: 'Explained', exact: true})).toBeChecked();
      await reading.evaluate(element => {element.scrollTop = 0;});
      await settleReaderScroll(page);
      await expect(reading.locator('.reader-attribution')).toBeInViewport({ratio: 1});
      await expect(reading.locator('.reader-attribution')).toContainText('Written by Claude');
      await capture(page, testInfo, 'reader-explained', layout.name, mode);
      const explainedUrl = page.url();
      const explained = reading.locator('[data-reader-passage="explained"]');
      await reading.getByRole('button', {name: 'Show original', exact: true}).click();
      await expect(reading.getByRole('region', {name: 'Original text', exact: true})).toContainText(phrase);
      await expect(reading.getByRole('region', {name: 'Original text', exact: true})
        .getByText('Original equation figure', {exact: true})).toBeAttached();
      await expect(explained).toBeVisible();
      await expect(page.getByRole('radio', {name: 'Explained', exact: true})).toBeChecked();
      await expect(page).toHaveURL(explainedUrl);
      await reading.getByRole('button', {name: 'Hide original', exact: true}).click();
      await expect(reading.getByRole('region', {name: 'Original text', exact: true})).toHaveCount(0);
      const lowerQuote = 'Take a Cauchy sequence in the compact space.';
      const lowerPassage = reading.getByText(lowerQuote, {exact: true});
      // The global action must reveal the comparison from deep in Explained,
      // both when opening it and when it is already open above the viewport.
      for (const opened of [false, true]) {
        await lowerPassage.scrollIntoViewIfNeeded();
        await settleReaderScroll(page);
        await revealControls(page);
        const originalText = reading.getByRole('region', {name: 'Original text', exact: true});
        if (opened) await expect(originalText).not.toBeInViewport();
        else await expect(originalText).toHaveCount(0);
        await page.getByRole('button', {name: 'More actions', exact: true}).click();
        await page.getByRole('menuitem', {name: 'Show original', exact: true}).click();
        await expect(originalText).toBeInViewport({ratio: 1});
        const originalBounds = (await originalText.boundingBox())!;
        const paneBounds = (await reading.boundingBox())!;
        expect(originalBounds.y).toBeGreaterThanOrEqual(paneBounds.y);
        expect(originalBounds.y + originalBounds.height).toBeLessThanOrEqual(paneBounds.y + paneBounds.height);
        await expect(page.getByRole('radio', {name: 'Explained', exact: true})).toBeChecked();
        await expect(page).toHaveURL(explainedUrl);
      }
      await reading.getByRole('button', {name: 'Hide original', exact: true}).click();
      // Reproduce the collapsed, deeply scrolled state left by a Find result.
      await collapseReaderChrome(reading);
      await expect(page.locator('.reader-v8')).toHaveAttribute('data-chrome-collapsed', 'true');
      const lowerSelection = await select(lowerPassage, lowerQuote, true);
      const lowerScroll = await reading.evaluate(element => element.scrollTop);
      expect(await lowerSelection.evaluate(range => range.getBoundingClientRect().top)).toBeGreaterThan(layout.height / 2);
      const lowerBounds = await lowerSelection.evaluate(range => range.getBoundingClientRect().toJSON());
      const readingBounds = (await reading.boundingBox())!;
      expect(lowerBounds.top).toBeGreaterThanOrEqual(readingBounds.y);
      expect(lowerBounds.bottom).toBeLessThanOrEqual(readingBounds.y + readingBounds.height);
      const lowerAction = page.getByRole('group', {name: 'Selected passage actions'}).getByRole('button', {name: 'Ask', exact: true});
      await expect(lowerAction).toBeVisible();
      await lowerAction.click();
      const lowerAsk = page.getByRole('dialog', {name: 'Ask Claude', exact: true});
      await expectHalfHeightAsk(lowerAsk, reading, lowerSelection);
      expect(await reading.evaluate(element => element.scrollTop)).toBeGreaterThan(lowerScroll);
      await lowerAsk.getByRole('button', {name: 'Back to reading'}).click();
      expect(await reading.evaluate(element => element.scrollTop)).toBe(lowerScroll);
      await revealControls(page);
      await page.getByRole('radiogroup', {name: 'Reading layer'}).getByText('Original', {exact: true}).click();
      await expect(page.getByRole('radio', {name: 'Original', exact: true})).toBeChecked();
      await expect(page.getByRole('heading', {name: 'The winding number', exact: true})).toBeVisible();

      await attachClaude(page, connector);

      const selection = await select(passage, phrase);
      const toolbar = page.getByRole('group', {name: 'Selected passage actions'});
      for (const name of ['Ask', 'Explain', 'Highlight', 'Make a card']) await expect(toolbar.getByRole('button', {name, exact: true})).toBeVisible();
      await expect(toolbar.getByRole('link', {name: 'Look up'})).toHaveAttribute('href', /https:\/\/en\.wikipedia\.org\//);
      await page.keyboard.press('Shift+F10');
      await expect(toolbar.getByRole('button', {name: 'Ask', exact: true})).toBeFocused();
      const scroll = await reading.evaluate(element => element.scrollTop);
      const toolbarBox = await toolbar.boundingBox();
      const passageBox = await passage.boundingBox();
      expect(toolbarBox!.y + toolbarBox!.height).toBeLessThanOrEqual(passageBox!.y + passageBox!.height + 8);
      await capture(page, testInfo, 'reader-selection', layout.name, mode);
      await toolbar.getByRole('button', {name: 'Explain', exact: true}).click();
      const ask = page.getByRole('dialog', {name: 'Ask Claude', exact: true});
      await expectHalfHeightAsk(ask, reading, selection);
      await expect(ask.locator('blockquote')).toHaveText(phrase);
      expect(connector.turns()).toHaveLength(0);
      await ask.getByRole('button', {name: 'Why is this true?', exact: true}).click();
      expect(connector.turns()).toHaveLength(0);
      await capture(page, testInfo, 'reader-ask', layout.name, mode);
      await ask.getByRole('button', {name: 'Send', exact: true}).click();
      await expect.poll(() => connector.turns().length).toBe(1);
      const turn = connector.turns()[0];
      expect(turn.anchor.exact).toBe(phrase);
      connector.reply(turn.id);
      await expect(ask.getByRole('button', {name: 'Return to the passage and answer'})).toBeVisible({timeout: 10_000});
      await ask.getByRole('button', {name: 'Back to reading'}).click();
      expect(await reading.evaluate(element => element.scrollTop)).toBe(scroll);
      const answer = layout.name === 'phone' ? page.getByRole('dialog', {name: 'Passage answer'})
        : page.getByRole('complementary', {name: 'Margin answers'});
      if (layout.name === 'phone') await page.getByRole('button', {name: /^1 passage answer:/}).click();
      await expect(answer.getByText('Written by Claude', {exact: true})).toBeVisible();
      await expect(answer.getByText('The winding count is locally constant.')).toBeVisible();
      for (const name of ['Follow up', 'Save as note', 'Make a card']) await expect(answer.getByRole('button', {name, exact: true})).toBeVisible();
      await expect(answer.getByRole('navigation', {name: 'Answer citations'})).toContainText('p.');
      await capture(page, testInfo, 'reader-ask-reply', layout.name, mode);
      if (layout.name === 'phone') await answer.getByRole('button', {name: 'Back to reading'}).click();

      await reading.evaluate(element => {element.scrollTop = 0;});
      // Let the chrome see the reset before starting the separate downward scroll.
      await settleReaderScroll(page);
      await expect(page.locator('.reader-v8')).toHaveAttribute('data-chrome-collapsed', 'false');
      await reading.evaluate(element => {element.scrollTop = Math.min(360, element.scrollHeight - element.clientHeight);});
      await expect(page.locator('.reader-v8')).toHaveAttribute('data-chrome-collapsed', 'true');
      await capture(page, testInfo, 'reader-collapsed', layout.name, mode);
      await reading.evaluate(element => {element.scrollTop -= 20;});
      await expect(page.locator('.reader-v8')).toHaveAttribute('data-chrome-collapsed', 'false');
      await page.getByRole('button', {name: 'Contents', exact: true}).click();
      const contents = page.getByRole('navigation', {name: 'Book contents'});
      await expect(contents).toContainText("Cauchy's theorem");
      await expect(contents).toContainText('Reading the example');
      await capture(page, testInfo, 'reader-contents', layout.name, mode);
      if (layout.name === 'phone') await page.getByRole('dialog', {name: 'Contents', exact: true}).getByRole('button', {name: 'Close', exact: true}).click();

      await select(passage, phrase);
      await page.getByRole('group', {name: 'Selected passage actions'}).getByRole('button', {name: 'Highlight', exact: true}).click();
      const colours = page.getByRole('dialog', {name: 'Highlight passage'});
      for (const name of ['Yellow', 'Pink', 'Green', 'Blue']) await expect(colours.getByRole('button', {name, exact: true})).toBeVisible();
      const swatches = await colours.locator('[data-mark-colour]').evaluateAll(elements =>
        elements.map(element => getComputedStyle(element).backgroundColor));
      expect(new Set(swatches).size).toBe(4);
      expect(swatches).not.toContain('rgba(0, 0, 0, 0)');
      await colours.getByRole('button', {name: 'Blue', exact: true}).click();
      await expect(colours).toHaveCount(0);
      await revealControls(page);
      await page.getByRole('button', {name: 'Marks', exact: true}).click();
      const marks = page.getByRole('dialog', {name: 'Marks', exact: true});
      await expect(marks).toContainText(phrase);
      await capture(page, testInfo, 'reader-marks', layout.name, mode);
      await marks.getByRole('button', {name: 'Close', exact: true}).click();
      await page.getByRole('button', {name: 'Display', exact: true}).click();
      const display = page.getByRole('dialog', {name: 'Display', exact: true});
      await display.getByRole('button', {name: 'Larger text'}).click();
      await display.getByRole('radiogroup', {name: 'Font'}).getByText('Sans', {exact: true}).click();
      await expect(display.getByRole('radio', {name: 'Sans', exact: true})).toBeChecked();
      await expect(display.locator('output')).toHaveText('19 px');
      await capture(page, testInfo, 'reader-display', layout.name, mode);
      await display.getByRole('button', {name: 'Done', exact: true}).click();

      for (const [family, sectionId] of [['reader-previous', fixture.cauchy.id], ['reader-next', fixture.example.id]]) {
        await page.goto(v8Url(fixture.ids.latex, sectionId));
        await expect(page.locator('.reader-section-heading h1')).toBeVisible();
        await expect(reading.locator('.reader-mark-blocks > *').first()).toBeVisible();
        await capture(page, testInfo, family, layout.name, mode);
      }
      await page.goto(v8Url(fixture.ids.pdf, fixture.pdfSection.id, '?layer=original'));
      await expect(page.getByRole('heading', {name: 'Compactness', exact: true})).toBeVisible();
      await expect(reading.getByText(compactness, {exact: true})).toBeVisible();
      await capture(page, testInfo, 'reader', layout.name, mode);
      await page.getByRole('button', {name: 'Original page', exact: true}).click();
      await expect(page.getByRole('img', {name: 'Original PDF page 2'})).toBeVisible();
      await capture(page, testInfo, 'reader-original-pdf', layout.name, mode);
      expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(layout.width);
    } finally {connector.close();}
  });

  test('Topology captures cover previous/next, Ask, returned answer, Contents, Marks and native PDF Find', async ({page}, testInfo) => {
    test.setTimeout(120_000);
    const quote = compactness;
    const fixture = await readerFixture({textbookTools: true, topologySections: true});
    const connector = fakeReaderConnector(fixture.ids.pdf, fixture.pdfSection.id, fixture.pdfSection.id,
      {citationPage: 2, attachments: false, answer: 'Compactness lets us select finitely many sets from any covering family.'});
    await fixture.install(page); await connector.install(page);
    await page.addInitScript(mode => localStorage.setItem('lemma.ui', JSON.stringify({mode, family: 'warm'})), mode);
    try {
      await page.goto(v8Url(fixture.ids.pdf, fixture.pdfSection.id));
      const reading = page.locator('.reader-section-scroll');
      await expect(page.getByRole('heading', {name: 'Compactness', exact: true})).toBeVisible();
      await page.getByRole('link', {name: 'Previous section, Open sets', exact: true}).click();
      await expect(page.getByRole('heading', {name: 'Open sets', exact: true})).toBeVisible();
      await expect(reading.getByText('A topology specifies which sets are open.', {exact: false})).toBeVisible();
      await capture(page, testInfo, 'reader-topology-previous', layout.name, mode);
      await page.getByRole('link', {name: 'Next section, Compactness', exact: true}).click();
      await expect(page.getByRole('heading', {name: 'Compactness', exact: true})).toBeVisible();
      await page.getByRole('link', {name: 'Next section, Continuity', exact: true}).click();
      await expect(page.getByRole('heading', {name: 'Continuity', exact: true})).toBeVisible();
      await expect(reading.getByText('Continuous images of compact spaces are compact.', {exact: false})).toBeVisible();
      await capture(page, testInfo, 'reader-topology-next', layout.name, mode);
      await page.getByRole('link', {name: 'Previous section, Compactness', exact: true}).click();
      await expect(page.getByRole('heading', {name: 'Compactness', exact: true})).toBeVisible();
      await attachClaude(page, connector);
      const passage = reading.getByText(quote, {exact: false}).first();
      const selection = await select(passage, quote);
      await page.getByRole('group', {name: 'Selected passage actions'}).getByRole('button', {name: 'Ask', exact: true}).click();
      const ask = page.getByRole('dialog', {name: 'Ask Claude', exact: true});
      await expectHalfHeightAsk(ask, reading, selection);
      await ask.getByRole('button', {name: 'Why is this true?', exact: true}).click();
      expect(connector.turns()).toHaveLength(0);
      await capture(page, testInfo, 'reader-topology-ask', layout.name, mode);
      await ask.getByRole('button', {name: 'Send', exact: true}).click();
      await expect.poll(() => connector.turns().length).toBe(1);
      connector.reply(connector.turns()[0].id);
      await ask.getByRole('button', {name: 'Return to the passage and answer'}).click({timeout: 10_000});
      const answer = layout.name === 'phone' ? page.getByRole('dialog', {name: 'Passage answer'})
        : page.getByRole('complementary', {name: 'Margin answers'});
      await expect(answer.getByText('Written by Claude', {exact: true})).toBeVisible();
      await expect(answer.getByRole('navigation', {name: 'Answer citations'})).toContainText('p. 2');
      await capture(page, testInfo, 'reader-topology-ask-reply', layout.name, mode);
      if (layout.name === 'phone') await answer.getByRole('button', {name: 'Back to reading'}).click();

      await revealControls(page);
      await page.getByRole('button', {name: 'Contents', exact: true}).click();
      await expect(page.getByRole('navigation', {name: 'Book contents'})).toContainText('Compactness');
      await capture(page, testInfo, 'reader-topology-contents', layout.name, mode);
      if (layout.name === 'phone') await page.getByRole('dialog', {name: 'Contents', exact: true}).getByRole('button', {name: 'Close', exact: true}).click();
      await select(passage, quote);
      await page.getByRole('group', {name: 'Selected passage actions'}).getByRole('button', {name: 'Highlight', exact: true}).click();
      await page.getByRole('dialog', {name: 'Highlight passage'}).getByRole('button', {name: 'Pink', exact: true}).click();
      await revealControls(page);
      await page.getByRole('button', {name: 'Marks', exact: true}).click();
      const marks = page.getByRole('dialog', {name: 'Marks', exact: true});
      await expect(marks).toContainText(quote);
      await capture(page, testInfo, 'reader-topology-marks', layout.name, mode);
      await marks.getByRole('button', {name: 'Close', exact: true}).click();

      await page.getByRole('button', {name: 'Find', exact: true}).click();
      await page.getByRole('searchbox', {name: 'Find text'}).fill('compact');
      await expect(page.getByRole('button', {name: 'View search matches, 0 of 4 matches', exact: true})).toBeVisible();
      await page.getByRole('button', {name: 'Next match'}).click();
      await expect(reading.locator('[data-reader-search-match]')).toContainText('A compact set');
      await capture(page, testInfo, 'reader-topology-tools', layout.name, mode);
      await page.getByRole('searchbox', {name: 'Find text'}).fill('compact set');
      await expect(page.getByRole('button', {name: 'Next match'})).toBeEnabled();
      await page.getByRole('button', {name: 'Next match'}).click();
      await expect(reading.locator('[data-reader-search-match]')).toContainText('A compact set');
      await expect(page.getByRole('dialog', {name: 'Original page', exact: true})).toHaveCount(0);
      await expect(page.getByRole('searchbox', {name: 'Find text'})).toHaveValue('compact set');
      await page.getByRole('searchbox', {name: 'Find text'}).fill('every open cover');
      await expect(page.getByRole('button', {name: 'Next match'})).toBeEnabled();
      await page.getByRole('button', {name: 'Next match'}).click();
      const pdf = layout.name === 'phone' ? page.getByRole('dialog', {name: 'Original page', exact: true})
        : page.getByRole('complementary', {name: 'Original PDF beside the text'});
      await expect(pdf.getByRole('img', {name: 'Original PDF page 2'})).toBeVisible({timeout: 15_000});
      await expect(pdf.locator('.textLayer[data-reader-search-match]')).toContainText('every open cover');
      await expect(page.getByRole('searchbox', {name: 'Find text'})).toHaveValue('every open cover');
      const queryFits = await page.getByRole('searchbox', {name: 'Find text'}).evaluate((input: HTMLInputElement) => {
        const style = getComputedStyle(input);
        const canvas = document.createElement('canvas');
        const context = canvas.getContext('2d')!;
        context.font = style.font;
        return context.measureText(input.value).width <= input.clientWidth - parseFloat(style.paddingLeft) - parseFloat(style.paddingRight);
      });
      expect(queryFits).toBe(true);
      for (const name of ['Previous match', 'Next match', 'Close find']) {
        await expect(page.getByRole('button', {name})).toBeInViewport({ratio: 1});
      }
      expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(layout.width);
      if (layout.name === 'wide') {
        await expect(page.getByRole('dialog', {name: 'Original page', exact: true})).toHaveCount(0);
        await expect(reading).toBeVisible();
      }
      await capture(page, testInfo, 'reader-topology-native-find', layout.name, mode);
    } finally {connector.close();}
  });

  test('legacy Ask redirects without dispatch and flag-off retains the existing reading capture', async ({page}, testInfo) => {
    const fixture = await readerFixture({storedText: true});
    await fixture.install(page);
    const writes: string[] = [];
    page.on('request', request => {if (request.url().includes('/reader_handoff_ask')) writes.push(request.url());});
    await page.addInitScript(mode => localStorage.setItem('lemma.ui', JSON.stringify({mode, family: 'warm'})), mode);
    await page.goto(v8Url(fixture.ids.latex, fixture.winding.id + '/ask', '?layer=original'));
    await expect(page).toHaveURL(/ask=1/);
    await expect(page.getByRole('dialog', {name: 'Ask Claude', exact: true})).toBeVisible();
    expect(writes).toEqual([]);
    await page.goto(readerUrl(fixture.ids.latex, fixture.winding.id).replace('flags=reader,', 'flags=reader,-v8Look,'));
    await expect(page.locator('.reader-top')).toBeVisible();
    await expect(page.locator('.reader-v8')).toHaveCount(0);
    await expect(page.getByRole('group', {name: 'Reading layer'})).toBeVisible();
    await capture(page, testInfo, 'reader-flag-off', layout.name, mode);
  });
});
