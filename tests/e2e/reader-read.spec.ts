import {expect, test, type Page} from '@playwright/test';
import axe from 'axe-core';
import {newReaderPage, readerFixture, readerUrl} from './reader/fixture';
import {positionPdfOffset} from '../../src/features/reader/shared/positionCache';

const section = (page: Page) => page.getByRole('region', {name: /The winding number|Reading the example|Cauchy|Compactness/});
const layer = (page: Page, name: string) => page.getByRole('group', {name: 'Reading layer'}).getByRole('button', {name});

const originalPdfFrame = (page: Page) => page.locator('[data-reader-pdf-page]').first();
async function displayedPdfOffset(page: Page) {
  return originalPdfFrame(page).evaluate(frame => {
    const pane = frame.closest<HTMLElement>('[data-reader-scroll]')!;
    const header = pane.querySelector<HTMLElement>(':scope > [data-reader-scroll-heading]');
    const top = Math.max(pane.getBoundingClientRect().top + pane.clientTop, header?.getBoundingClientRect().bottom ?? 0);
    const bounds = frame.getBoundingClientRect();
    return Math.max(0, (top - bounds.top) / bounds.height);
  });
}

async function audit(page: Page) {
  await page.addScriptTag({content: axe.source});
  const violations = await page.evaluate(async () => (await window.axe.run('.reader-frame', {
    runOnly: ['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa'],
  })).violations.map(({id, nodes}) => ({id, nodes: nodes.map(node => node.target)})));
  expect(violations).toEqual([]);
}

const modes = [
  {name: 'phone', viewport: {width: 390, height: 844}, hasTouch: true, layout: 'phone'},
  {name: 'ipad', viewport: {width: 1180, height: 820}, hasTouch: true, layout: 'wide'},
  {name: 'desktop', viewport: {width: 1440, height: 900}, hasTouch: false, layout: 'wide'},
] as const;

test.describe('wide v8 split view', () => {
  test.use({viewport: {width: 1180, height: 820}, hasTouch: false, serviceWorkers: 'block', deviceScaleFactor: 1});

  test('a wheel scroll in Original keeps the PDF offset and reading time after Explained follows', async ({page}) => {
    const fixture = await readerFixture({tallScan: true, textbookTools: true,
      pdfExplanationBody: 'Every compact metric space is complete. A Cauchy sequence converges to its cluster point.\n\n'.repeat(32)});
    await page.clock.install();
    await fixture.install(page);
    await page.goto(readerUrl(fixture.ids.pdf, fixture.pdfSection.id, '?layer=explained')
      .replace('flags=reader,', 'flags=reader,v8Look,'));
    await page.getByRole('button', {name: 'Show original', exact: true}).click();
    const original = page.getByRole('complementary', {name: 'Original PDF beside the text'});
    const explained = page.locator('.reader-section-scroll');
    await expect(original.locator('[data-reader-pdf-page]')).toBeVisible();
    for (const pane of [original, explained]) {
      await expect.poll(() => pane.evaluate(el => el.scrollHeight - el.clientHeight)).toBeGreaterThan(440);
    }
    const seconds = (layer: string) => [...fixture.progress.values()]
      .find(row => row.source_id === fixture.ids.pdf && row.layer === layer)?.seconds_read ?? 0;
    // Flush setup time before measuring the next ten seconds of reading.
    await page.clock.fastForward(10_000);
    await expect.poll(() => seconds('explained')).toBeGreaterThanOrEqual(9);
    const originalBefore = seconds('original'), explainedBefore = seconds('explained');
    const textStart = await explained.evaluate(el => el.scrollTop);
    await original.hover();
    await page.mouse.wheel(0, 440);
    await expect.poll(() => original.evaluate(el => el.scrollTop)).toBeGreaterThan(0);
    await expect.poll(() => explained.evaluate(el => el.scrollTop)).toBeGreaterThan(textStart);
    await page.evaluate(() => new Promise<void>(resolve => requestAnimationFrame(() => requestAnimationFrame(() => resolve()))));
    const offset = await displayedPdfOffset(page);
    expect(offset).toBeGreaterThan(0);
    await page.clock.fastForward(10_000);
    await expect.poll(() => seconds('original') - originalBefore).toBeGreaterThanOrEqual(9);
    expect(seconds('explained') - explainedBefore).toBeLessThanOrEqual(1);
    await expect.poll(() => positionPdfOffset(fixture.positionOperations.get(fixture.ids.pdf) ?? '')).toBeCloseTo(offset, 3);
  });
});

for (const mode of modes) test.describe(mode.name, () => {
  test.describe.configure({timeout: 60_000});
  test.use({viewport: mode.viewport, hasTouch: mode.hasTouch, serviceWorkers: 'block', deviceScaleFactor: 1});

  if (mode.layout === 'phone') test('keeps a keyboard-opened reference peek above the Ask Claude footer', async ({page}) => {
    const fixture = await readerFixture({textbookTools: true});
    await fixture.install(page);
    await page.goto(readerUrl(fixture.ids.latex, fixture.winding.id));
    const theorem = section(page).getByRole('link', {name: 'Theorem 1.1', exact: true});
    const footer = page.locator('.reader-askbar');
    await expect(footer.getByRole('button', {name: 'Ask Claude', exact: true})).toBeInViewport({ratio: 1});
    await theorem.focus();
    await page.keyboard.press('Enter');

    const peek = page.getByRole('dialog', {name: 'Reference peek'});
    await expect(peek.getByText(/If a function is holomorphic on a disk/)).toBeVisible();
    await expect(peek).toBeInViewport({ratio: 1});
    const footerTop = await footer.evaluate(element => element.getBoundingClientRect().top);
    await expect.poll(() => peek.evaluate(element => element.getBoundingClientRect().bottom)).toBeLessThanOrEqual(footerTop);
    await page.keyboard.press('Escape');
    await expect(theorem).toBeFocused();
  });

  test('reads a LaTeX book, follows references, opens an original PDF and resumes', async ({page, browser, baseURL}) => {
    const fixture = await readerFixture({localFigureAnchor: true, storedText: true, extensionlessPdf: true});
    await fixture.install(page);
    await page.goto(readerUrl(fixture.ids.latex));
    await expect(page.getByRole('heading', {level: 1, name: 'The winding number'})).toBeVisible();
    await expect(page.locator('.reader-view')).toHaveAttribute('data-layout', mode.layout);
    const search = page.getByRole('button', {name: 'Search book'});
    const click = async (control: ReturnType<Page['getByRole']>) => mode.hasTouch ? control.tap() : control.click();
    expect((await search.boundingBox())?.height).toBeGreaterThanOrEqual(44);
    if (mode.layout === 'phone') {
      await click(page.getByRole('button', {name: 'Contents'}));
      await expect(page.getByRole('navigation', {name: 'Book contents'})).toBeVisible();
      await click(page.getByRole('button', {name: 'Close contents'}));
      await expect(page.getByRole('button', {name: 'Ask Claude about this section…'})).toBeVisible();
    } else {
      await expect(page.getByRole('navigation', {name: 'Book contents'})).toBeVisible();
      await expect(page.getByRole('complementary', {name: 'Original'})).toBeVisible();
    }
    await expect(section(page).locator('.katex-mathml math').first()).toBeAttached();
    await expect(section(page).locator('.reader-equation-number').first()).toHaveText('(1.1)');
    await expect(section(page).locator(`[data-reader-anchor="${fixture.originalEquationBlock}"]`)
      .getByText('Original equation figure')).toBeAttached();
    await click(section(page).locator('summary'));
    await expect(section(page).getByText('A small movement', {exact: false})).toBeVisible();
    await click(section(page).getByRole('link', {name: 'Footnote 1'}));
    await expect(section(page).getByRole('note', {name: 'Footnote 1'})).toBeVisible();

    await click(section(page).getByRole('link', {name: 'Theorem 1', exact: true}));
    const peek = page.getByRole(mode.layout === 'phone' ? 'dialog' : 'complementary', {name: 'Reference peek'});
    await expect(peek.getByText(/If a function is holomorphic on a disk/)).toBeVisible();
    await click(peek.getByRole('link', {name: 'Go to reference'}));
    await expect(page.getByRole('heading', {level: 1, name: "Cauchy's theorem"})).toBeVisible();
    await expect(section(page).locator('[data-reader-anchor]:focus')).toContainText('Integrals around a small loop');
    await page.keyboard.press('ArrowRight');
    await expect(page.getByRole('heading', {level: 1, name: 'The winding number'})).toBeVisible();

    await click(layer(page, 'Explained'));
    await expect(layer(page, 'Explained')).toHaveAttribute('aria-pressed', 'true');
    await expect(section(page).getByText(/Written by Claude/)).toContainText(/2026/);
    await expect(section(page).locator('.reader-attribution time')).toHaveAttribute('datetime', '2026-12-05T10:00:00.000Z');
    await expect(section(page).locator(`[data-reader-anchor="${fixture.originalEquationBlock}"]`)).toBeAttached();
    await expect(section(page).getByText('Original equation figure')).toHaveCount(0);
    const figureHeading = section(page).getByRole('heading', {name: 'Moving the origin between the loops', exact: true});
    const plot = figureHeading.locator('..').getByRole('img', {name: 'The winding number'});
    await expect(plot).toBeVisible();
    const preset = section(page).getByRole('button', {name: 'Outside'});
    await click(preset);
    await expect(preset).toHaveAttribute('aria-pressed', 'true');
    await preset.focus();
    await page.keyboard.press('/');
    await expect(page.getByRole('dialog', {name: 'Search book'})).toBeVisible();
    await page.keyboard.press('Escape');
    await expect(preset).toBeFocused();
    await page.keyboard.press('l');
    await expect(layer(page, 'Crash')).toHaveAttribute('aria-pressed', 'true');
    await click(layer(page, 'Explained'));
    const horizontalAreas = [section(page).getByRole('region', {name: 'Table'}), section(page).locator('pre.reader-code')];
    const focusedOffset = () => page.evaluate(() => document.activeElement?.scrollLeft ?? 0);
    for (const area of horizontalAreas) {
      await area.focus();
      await page.keyboard.press('ArrowRight');
      await expect.poll(focusedOffset).toBeGreaterThan(0);
      await page.keyboard.press('ArrowLeft');
      await expect.poll(focusedOffset).toBe(0);
      await expect(area).toBeFocused();
    }
    await click(section(page).getByRole('link', {name: 'Footnote 1'}));
    await expect(layer(page, 'Explained')).toHaveAttribute('aria-pressed', 'true');
    await expect(section(page).getByRole('note', {name: 'Footnote 1'}))
      .toContainText('This explanation uses the continuous choice of an angle along the curve.');
    await click(page.getByRole('navigation', {name: 'Original citations'}).getByRole('link', {name: 'p. ' + fixture.textCitationPage, exact: true}));
    await expect(layer(page, 'Original')).toHaveAttribute('aria-pressed', 'true');
    await expect(page.getByRole('heading', {level: 1, name: "Cauchy's theorem"})).toBeVisible();
    await expect(section(page).locator('[data-reader-anchor]:focus')).toContainText("Cauchy's theorem");
    await page.keyboard.press('ArrowRight');
    await click(layer(page, 'Explained'));
    await click(page.getByRole('navigation', {name: 'Original citations'}).getByRole('link', {name: /Cauchy's theorem/}));
    await expect(layer(page, 'Original')).toHaveAttribute('aria-pressed', 'true');
    await page.keyboard.press('/');
    await expect(page.getByRole('dialog', {name: 'Search book'})).toBeVisible();
    await page.keyboard.press('Escape');
    await expect(page.getByRole('dialog', {name: 'Search book'})).toHaveCount(0);

    await click(layer(page, 'Crash'));
    await expect(section(page).getByText('Crash hasn’t been written for this section yet.')).toBeVisible();
    await click(section(page).getByRole('button', {name: 'Ask Claude', exact: true}));
    await expect(page.getByRole(mode.layout === 'wide' ? 'complementary' : 'dialog', {name: 'Ask Claude'})).toBeVisible();
    await page.keyboard.press('Escape');
    await page.keyboard.press('ArrowRight');
    await expect(page.getByRole('heading', {name: 'The winding number', level: 1})).toBeVisible();
    expect([...fixture.progress.values()].some(row => row.layer === 'crash' && row.status === 'done')).toBe(false);
    await page.keyboard.press('l');
    await expect(layer(page, 'Original')).toHaveAttribute('aria-pressed', 'true');

    await page.goto(readerUrl(fixture.ids.pdf, fixture.pdfSection.id, '?layer=original&page=2'));
    await expect(page.getByRole('heading', {level: 1, name: 'Compactness'})).toBeVisible();
    const canvas = page.getByRole('img', {name: 'Original PDF page 2'});
    await expect(canvas).toBeVisible();
    const text = page.getByRole('region', {name: 'Selectable text for PDF page 2'});
    await expect(text).toContainText(/A com-?\s*pact set admits a finite subcover/);
    await expect(text).toHaveAttribute('data-main-rotation', '90');
    const title = await text.locator('span').first().boundingBox();
    const bounds = await canvas.boundingBox();
    expect(title!.height).toBeGreaterThan(title!.width);
    expect(title!.x).toBeGreaterThan(bounds!.x + bounds!.width / 2);
    expect(title!.x + title!.width).toBeLessThanOrEqual(bounds!.x + bounds!.width);
    const selected = await text.locator('span').first().evaluate(span => {
      const range = document.createRange();
      range.selectNodeContents(span);
      const selection = window.getSelection()!;
      selection.removeAllRanges();
      selection.addRange(range);
      return {text: selection.toString(), userSelect: getComputedStyle(span).userSelect};
    });
    expect(selected.text).toContain('Compactness');
    expect(selected.userSelect).toBe('text');
    await click(page.getByRole('button', {name: 'Next page'}));
    await expect(page.getByRole('img', {name: 'Original PDF page 3'})).toBeVisible();
    await expect.poll(() => fixture.positions.get(fixture.ids.pdf)?.anchor?.page).toBe(3);
    await page.reload();
    await expect(page.getByRole('img', {name: 'Original PDF page 3'})).toBeVisible();
    if (mode.layout === 'phone') await click(page.getByRole('button', {name: 'Close original page'}));
    await click(page.getByRole('button', {name: 'Finish section'}));
    await expect.poll(() => [...fixture.progress.values()]
      .find(row => row.source_id === fixture.ids.pdf && row.section_id === fixture.pdfSection.id)?.status).toBe('done');
    await expect(page.getByRole('button', {name: 'Section read'})).toHaveAttribute('aria-disabled', 'true');
    await expect(page.locator('.reader-meta')).toContainText('100% read');

    await page.goto(readerUrl(fixture.ids.latex, fixture.example.id));
    const reading = section(page);
    await expect(reading.getByText('A curve can be traversed twice.', {exact: false})).toBeAttached();
    await reading.evaluate(element => {
      const paragraph = [...element.querySelectorAll('p')].find(p => p.textContent?.startsWith('A curve can be traversed twice.'));
      if (!paragraph) throw new Error('Missing position fixture paragraph');
      element.scrollTop = paragraph.getBoundingClientRect().top - element.getBoundingClientRect().top + 8;
    });
    await expect.poll(() => {
      const saved = fixture.positions.get(fixture.ids.latex);
      return saved?.section_id === fixture.example.id && !!saved.anchor?.exact;
    }).toBe(true);
    await page.reload();
    await expect(page.getByRole('heading', {level: 1, name: 'Reading the example'})).toBeAttached();
    await expect.poll(() => reading.evaluate(element => element.scrollTop)).toBeGreaterThan(100);
    expect([...fixture.progress.values()].some(row => row.source_id === fixture.ids.latex && row.status === 'done')).toBe(true);

    if (mode.name === 'desktop') {
      const other = await browser.newContext({viewport: {width: 390, height: 844}, baseURL, serviceWorkers: 'block'});
      try {
        const nextDevice = await newReaderPage(other, fixture);
        await nextDevice.goto(readerUrl(fixture.ids.latex));
        await expect(nextDevice.getByRole('heading', {level: 1, name: 'Reading the example'})).toBeAttached();
        await expect.poll(() => section(nextDevice).evaluate(element => element.scrollTop)).toBeGreaterThan(100);
        // Keep the laptop's query cache while the other device reads elsewhere.
        await page.evaluate(() => {window.location.hash = '/projects';});
        await expect(page.locator('.reader-frame')).toHaveCount(0);
        await nextDevice.goto(readerUrl(fixture.ids.latex, fixture.winding.id));
        await expect.poll(() => fixture.positions.get(fixture.ids.latex)?.section_id).toBe(fixture.winding.id);
        await page.evaluate(book => {window.location.hash = '/read/' + book;}, fixture.ids.latex);
        await expect(page.getByRole('heading', {level: 1, name: 'The winding number'})).toBeVisible();
      } finally {await other.close();}
    }
  });

  test('restores a point within a scanned PDF page after reload and on another viewport', async ({page, browser, baseURL}) => {
    const fixture = await readerFixture({tallScan: true});
    await fixture.install(page);
    const visits = mode.layout === 'phone' ? [{query: '', offset: .4}, {query: '?layer=original&page=1', offset: .6}] : [{query: '', offset: .4}];
    for (const visit of visits) {
      await page.goto(readerUrl(fixture.ids.pdf, visit.query ? fixture.pdfSection.id : undefined, visit.query));
      await expect(originalPdfFrame(page)).toBeVisible();
      if (visit.query) await expect(page.getByRole('dialog', {name: 'Original page'})).toBeVisible();
      const geometry = await originalPdfFrame(page).evaluate((frame, offset) => {
        const pane = frame.closest<HTMLElement>('[data-reader-scroll]')!;
        const header = pane.querySelector<HTMLElement>(':scope > [data-reader-scroll-heading]');
        const top = Math.max(pane.getBoundingClientRect().top + pane.clientTop, header?.getBoundingClientRect().bottom ?? 0);
        const bounds = frame.getBoundingClientRect();
        pane.scrollTop += bounds.top - top + bounds.height * offset;
        return {height: bounds.height, viewport: pane.clientHeight, selectable: frame.querySelector('.textLayer')?.textContent};
      }, visit.offset);
      expect(geometry.height).toBeGreaterThan(geometry.viewport * 2);
      expect(geometry.selectable).toBe('');
      await expect.poll(() => positionPdfOffset(fixture.positionOperations.get(fixture.ids.pdf) ?? '')).toBeCloseTo(visit.offset, 3);
      await page.reload();
      await expect(originalPdfFrame(page)).toBeVisible();
      await expect.poll(() => displayedPdfOffset(page)).toBeCloseTo(visit.offset, 2);
    }
    const other = await browser.newContext({viewport: mode.layout === 'phone' ? {width: 1440, height: 900} : {width: 390, height: 844},
      hasTouch: mode.layout !== 'phone', baseURL, serviceWorkers: 'block'});
    try {
      const device = await newReaderPage(other, fixture);
      await device.goto(readerUrl(fixture.ids.pdf));
      await expect(originalPdfFrame(device)).toBeVisible();
      await expect.poll(() => displayedPdfOffset(device)).toBeCloseTo(visits.at(-1)!.offset, 2);
    } finally {await other.close();}
  });

  test('typesets the saved native upload and follows its page citation', async ({page}) => {
    const fixture = await readerFixture({pdfFigure: true});
    await fixture.install(page);
    await page.goto(readerUrl(fixture.ids.latex));
    await expect(section(page).locator('.reader-theorem').first()).toBeVisible();
    await expect(section(page).locator('.katex-mathml math').first()).toBeAttached();
    const figure = section(page).locator('figure').filter({hasText: 'Embedded PDF plot'});
    await expect(figure.getByRole('img', {name: 'Embedded PDF figure'})).toBeVisible();
    await expect(figure.locator('figcaption')).toContainText('Embedded PDF plot');
    await expect(figure.locator('.reader-pdf-bar')).toHaveCount(0);
    await expect(figure.locator('[data-reader-pdf-page]')).toHaveCount(0);
    await layer(page, 'Explained').click();
    await page.getByRole('link', {name: 'p. ' + fixture.textCitationPage, exact: true}).click();
    await expect(layer(page, 'Original')).toHaveAttribute('aria-pressed', 'true');
    await expect(page.getByRole('heading', {name: "Cauchy's theorem", level: 1})).toBeVisible();
    await page.goto(readerUrl(fixture.ids.latex, fixture.theorem.id));
    await expect(page.locator('.reader-section .reader-theorem-label')).toContainText('Integrals around a small loop');
  });

  test('counts PDF reading time after the page can be read', async ({page}) => {
    const fixture = await readerFixture({tallScan: true});
    let available = false;
    await page.clock.install();
    await fixture.install(page);
    await page.route('**/storage/v1/**', route => !available && route.request().method() === 'GET'
      ? route.fulfill({status: 404, headers: {'access-control-allow-origin': '*'}}) : route.fallback());
    await page.goto(readerUrl(fixture.ids.pdf, fixture.pdfSection.id, mode.layout === 'wide' ? '?layer=crash' : ''));
    await expect(page.getByText('The original PDF could not be opened.')).toBeVisible();
    await expect(page.getByRole('button', {name: 'Finish section'})).toHaveCount(0);
    await page.clock.runFor(20_000);
    available = true;
    await page.getByRole('button', {name: 'Try again'}).click();
    await expect(originalPdfFrame(page)).toBeVisible();
    await page.clock.runFor(10_000);
    const seconds = () => [...fixture.progress.values()].find(row => row.layer === 'original')?.seconds_read ?? 0;
    await expect.poll(seconds).toBeGreaterThan(0);
    expect(seconds()).toBeLessThanOrEqual(12);
    expect([...fixture.progress.values()].some(row => row.layer === 'crash')).toBe(false);
  });

  if (mode.layout === 'wide') {
    test('restores the Original text pane beside an unwritten Crash layer', async ({page}) => {
      const fixture = await readerFixture({storedText: true});
      await fixture.install(page);
      await page.goto(readerUrl(fixture.ids.latex, fixture.example.id, '?layer=crash'));
      await expect(section(page).getByText('Crash hasn’t been written for this section yet.')).toBeVisible();
      const original = page.getByRole('complementary', {name: 'Original', exact: true});
      const paragraph = original.getByText('A curve can be traversed twice.', {exact: false});
      await expect(paragraph).toBeAttached();
      await paragraph.evaluate(element => {
        const pane = element.closest<HTMLElement>('[data-reader-scroll]')!;
        pane.scrollTop += element.getBoundingClientRect().top - pane.getBoundingClientRect().top + 8;
      });
      await expect.poll(() => fixture.positions.get(fixture.ids.latex)?.anchor?.exact).toBeTruthy();
      expect(fixture.positions.get(fixture.ids.latex)?.layer).toBe('crash');
      const before = await original.evaluate(pane => pane.scrollTop);
      expect(before).toBeGreaterThan(100);
      await page.reload();
      await expect(layer(page, 'Crash')).toHaveAttribute('aria-pressed', 'true');
      await expect.poll(() => original.evaluate(pane => pane.scrollTop)).toBeGreaterThan(100);
      expect(Math.abs(await original.evaluate(pane => pane.scrollTop) - before)).toBeLessThan(32);
    });

    test('credits scrolling the Original PDF to Original beside a written Explained layer', async ({page}) => {
      const fixture = await readerFixture({tallScan: true, textbookTools: true});
      await page.clock.install();
      await fixture.install(page);
      await page.goto(readerUrl(fixture.ids.pdf, fixture.pdfSection.id, '?layer=explained'));
      await expect(section(page).getByText(/Every compact metric space is complete/)).toBeVisible();
      await expect(originalPdfFrame(page)).toBeVisible();
      await originalPdfFrame(page).evaluate(frame => {
        const pane = frame.closest<HTMLElement>('[data-reader-scroll]')!;
        pane.scrollTop = 300;
        pane.dispatchEvent(new Event('scroll'));
      });
      const seconds = (readingLayer: string) => [...fixture.progress.values()]
        .find(row => row.source_id === fixture.ids.pdf && row.layer === readingLayer)?.seconds_read ?? 0;
      const explainedBefore = seconds('explained');
      await page.clock.runFor(10_000);
      await expect.poll(() => seconds('original')).toBeGreaterThanOrEqual(9);
      expect(seconds('explained') - explainedBefore).toBeLessThanOrEqual(1);
      expect([...fixture.progress.values()].some(row => row.source_id === fixture.ids.pdf && row.status === 'done')).toBe(false);
    });
  }

  if (mode.layout === 'phone') test('resumes extracted text after closing the cited PDF page', async ({page}) => {
    const fixture = await readerFixture();
    fixture.pdfSection.body = Array.from({length: 40}, (_, index) => 'Extracted paragraph ' + (index + 1) +
      '. The finite subcover is an important construction in this section of the compactness notes.').join('\n\n');
    await fixture.install(page);
    await page.goto(readerUrl(fixture.ids.pdf, fixture.pdfSection.id, '?layer=original&page=2'));
    await expect(page.getByRole('img', {name: 'Original PDF page 2'})).toBeVisible();
    await page.getByRole('button', {name: 'Close original page'}).click();
    const scroller = section(page);
    await scroller.getByText(/Extracted paragraph 12\./).evaluate(paragraph => {
      const pane = paragraph.closest<HTMLElement>('[data-reader-scroll]')!;
      pane.scrollTop = paragraph.getBoundingClientRect().top - pane.getBoundingClientRect().top + 8;
    });
    await expect.poll(() => fixture.positions.get(fixture.ids.pdf)?.anchor?.exact).toBeTruthy();
    const before = await scroller.evaluate(pane => pane.scrollTop);
    await page.reload();
    await expect(scroller.getByText(/Extracted paragraph 12\./)).toBeInViewport();
    await expect(page.getByRole('dialog', {name: 'Original page'})).toHaveCount(0);
    expect(Math.abs(await scroller.evaluate(pane => pane.scrollTop) - before)).toBeLessThan(16);
  });

  test('keeps search and layer shortcuts available from the original PDF controls', async ({page}) => {
    const fixture = await readerFixture({nativeNamedPdf: true});
    await fixture.install(page);
    await page.goto(readerUrl(fixture.ids.pdf, fixture.pdfSection.id, '?layer=original&page=2'));
    const nextPage = page.getByRole('button', {name: 'Next page'});
    await expect(nextPage).toBeEnabled();
    await nextPage.focus();
    await page.keyboard.press('l');
    await expect(layer(page, 'Explained')).toHaveAttribute('aria-pressed', 'true');
    await layer(page, 'Original').click();
    await expect(nextPage).toBeEnabled();
    await nextPage.focus();
    await page.keyboard.press('/');
    const search = page.getByRole('dialog', {name: 'Search book'});
    await expect(search).toBeVisible();
    await expect(search.getByRole('button', {name: 'Close search book'})).toBeFocused();
    await page.keyboard.press('Escape');
    await expect(search).toHaveCount(0);
  });

  for (const theme of ['light', 'dark'] as const) test('captures and audits ' + theme, async ({page}, info) => {
    const fixture = await readerFixture();
    await page.emulateMedia({colorScheme: theme});
    await fixture.install(page);
    await page.goto(readerUrl(fixture.ids.latex, fixture.winding.id, '?layer=explained'));
    await expect(section(page).getByText(/Written by Claude/)).toBeVisible();
    await expect(section(page).getByRole('img', {name: 'The winding number'})).toBeVisible();
    await audit(page);
    await page.evaluate(() => document.fonts.ready);
    const screenshot = await page.screenshot({animations: 'disabled', scale: 'css'});
    await info.attach('reader-' + mode.name + '-' + theme, {body: screenshot, contentType: 'image/png'});
    if (process.env.LEMMA_READER_CAPTURES) {
      await page.screenshot({path: 'tests/fixtures/reader/screens/reader-' + mode.name + '-' + theme + '.png',
        animations: 'disabled', scale: 'css'});
    }
  });
});
