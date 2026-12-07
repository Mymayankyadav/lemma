import {readFile} from 'node:fs/promises';
import {expect, test, type Locator, type Page} from '@playwright/test';
import {readerFixture, readerUrl} from './fixture';

const reading = (page: Page) => page.getByRole('region', {name: /The winding number|Cauchy's theorem|Compactness/});
const selectedQuote = 'Each small change in angle adds to the count.';
const noteText = 'Review how the change in angle builds the winding number.';

function searchPdf(pages: readonly (readonly string[])[], {height = 792, y = height - 72} = {}) {
  const font = 3 + pages.length * 2;
  const kids = pages.map((_, index) => (3 + index * 2) + ' 0 R').join(' ');
  const objects = ['<< /Type /Catalog /Pages 2 0 R >>', '<< /Type /Pages /Kids [' + kids + '] /Count ' + pages.length + ' >>'];
  for (const [index, lines] of pages.entries()) {
    const stream = 'BT /F1 14 Tf 72 ' + y + ' Td\n' + lines.map((line, at) =>
      (at ? '0 -22 Td\n' : '') + '(' + line.replace(/[\\()]/g, '\\$&') + ') Tj\n').join('') + 'ET\n';
    objects.push('<< /Type /Page /Parent 2 0 R /MediaBox [0 0 612 ' + height + '] /Resources << /Font << /F1 ' + font + ' 0 R >> >> /Contents ' +
      (4 + index * 2) + ' 0 R >>', '<< /Length ' + stream.length + ' >>\nstream\n' + stream + 'endstream');
  }
  objects.push('<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>');
  let pdf = '%PDF-1.7\n';
  const offsets = [0];
  objects.forEach((object, index) => {offsets.push(pdf.length); pdf += (index + 1) + ' 0 obj\n' + object + '\nendobj\n';});
  const start = pdf.length;
  pdf += 'xref\n0 ' + offsets.length + '\n0000000000 65535 f \n' + offsets.slice(1).map(at => String(at).padStart(10, '0') + ' 00000 n \n').join('') +
    'trailer\n<< /Size ' + offsets.length + ' /Root 1 0 R >>\nstartxref\n' + start + '\n%%EOF\n';
  return Buffer.from(pdf);
}

async function expectSearchRangeInPane(native: Locator) {
  await expect.poll(() => native.evaluate(element => {
    const range = [...(CSS.highlights.get('reader-search-result') ?? [])]
      .find(item => element.contains(item.startContainer)) as Range | undefined;
    const pane = element.closest<HTMLElement>('.reader-section-scroll,.reader-original-pane,dialog');
    if (!range || !pane) return false;
    const bounds = range.getBoundingClientRect(), visible = pane.getBoundingClientRect();
    const header = pane.querySelector(':scope > header,:scope > h2')?.getBoundingClientRect();
    return bounds.height > 0 && bounds.top >= Math.max(visible.top, header?.bottom ?? 0, 0) &&
      bounds.bottom <= Math.min(visible.bottom, window.innerHeight) &&
      bounds.left >= Math.max(visible.left, 0) && bounds.right <= Math.min(visible.right, window.innerWidth);
  })).toBe(true);
}

async function selectQuote(page: Page) {
  const paragraph = reading(page).locator('.reader-paragraph').filter({hasText: selectedQuote});
  const selection = await paragraph.evaluate((element, exact) => {
    const walker = document.createTreeWalker(element, NodeFilter.SHOW_TEXT);
    for (let node = walker.nextNode(); node; node = walker.nextNode()) {
      const start = node.textContent?.indexOf(exact) ?? -1;
      if (start < 0) continue;
      const range = new Range();
      range.setStart(node, start);
      range.setEnd(node, start + exact.length);
      const selected = window.getSelection()!;
      selected.removeAllRanges();
      selected.addRange(range);
      return selected.toString();
    }
    return null;
  }, selectedQuote);
  expect(selection).toBe(selectedQuote);
}

const layouts = [
  {name: 'phone', viewport: {width: 390, height: 844}, touch: true},
  {name: 'wide', viewport: {width: 1366, height: 900}, touch: false},
] as const;

for (const layout of layouts) test.describe(layout.name, () => {
  test.use({viewport: layout.viewport, hasTouch: layout.touch, serviceWorkers: 'block', deviceScaleFactor: 1});
  const press = (control: Locator) => layout.touch ? control.tap() : control.click();

  async function openBook(page: Page) {
    const fixture = await readerFixture({textbookTools: true});
    await fixture.install(page);
    await page.goto(readerUrl(fixture.ids.latex, fixture.winding.id));
    await expect(reading(page).getByText(/The integral measures the accumulated change of angle/)).toBeVisible();
    await expect(page.locator('.reader-view')).toHaveAttribute('data-layout', layout.name);
    return fixture;
  }

  async function openSearch(page: Page, term: string, library = false) {
    await press(page.getByRole('button', {name: 'Search book', exact: true}));
    const search = page.getByRole('dialog', {name: 'Search book'});
    if (library) await press(search.getByRole('button', {name: 'Library', exact: true}));
    await search.getByRole('searchbox', {name: 'Search reader'}).fill(term);
    await press(search.getByRole('button', {name: 'Search', exact: true}));
    return search;
  }

  test('jumps to a formula label and highlights book and library matches in the reading view', async ({page}) => {
    const fixture = await openBook(page);

    const labelSearch = await openSearch(page, '(1.1)');
    await press(labelSearch.getByRole('button', {name: /Jump to label.*\(1\.1\)/}));
    await expect.poll(() => new URLSearchParams(new URL(page.url()).hash.split('?')[1]).get('anchor')).toBe(fixture.originalEquationBlock);
    await expect(reading(page).locator('[data-reader-search-match]')).toContainText('(1.1)');

    const titleSearch = await openSearch(page, 'Reading the example');
    await press(titleSearch.getByRole('button', {name: /Original.*Reading the example/}));
    await expect(page.getByRole('heading', {level: 1, name: 'Reading the example'})).toHaveAttribute('data-reader-search-match', 'text');

    const bookSearch = await openSearch(page, 'closed curve in the disk');
    await expect(bookSearch.getByText("Cauchy's theorem", {exact: true})).toBeVisible();
    await press(bookSearch.getByRole('button', {name: /closed curve in the disk/}));
    await expect(page.getByRole('heading', {level: 1, name: "Cauchy's theorem"})).toBeVisible();
    await expect(reading(page).locator('[data-reader-search-match]')).toContainText('closed curve in the disk');
    expect(fixture.searches).toContainEqual(expect.objectContaining({p_book: fixture.ids.latex, p_query: 'closed curve in the disk'}));

    const library = await openSearch(page, 'finite subcover', true);
    await expect(library.getByText('Topology notes', {exact: true})).toBeVisible();
    await press(library.getByRole('button', {name: /finite subcover/}));
    await expect(page).toHaveURL(new RegExp('/read/' + fixture.ids.pdf + '/' + fixture.pdfSection.id + '.*page=2'));
    if (layout.touch) await press(page.getByRole('button', {name: 'Close original page'}));
    await expect(page.locator('[data-reader-search-match]')).toContainText(/finite\s*subcover/);
    expect(fixture.searches).toContainEqual(expect.objectContaining({p_book: null, p_query: 'finite subcover'}));

    // The SQL fixture deliberately has no hit for this original-file-only text.
    // Search it from another book so Library must read and route the source file.
    const originalLibrary = await openSearch(page, 'closed curve in the disk', true);
    await expect(originalLibrary.getByText('Complex Analysis', {exact: true})).toBeVisible();
    await press(originalLibrary.getByRole('button', {name: /closed curve in the disk/}));
    await expect(page.getByRole('heading', {level: 1, name: "Cauchy's theorem"})).toBeVisible();
    await expect(reading(page).locator('[data-reader-search-match]')).toContainText('closed curve in the disk');
  });

  test('keeps a dehyphenated PDF search match visible when Original opens', async ({page}) => {
    const fixture = await openBook(page);
    const search = await openSearch(page, 'compact set', true);
    await press(search.getByRole('button', {name: /Original · Page 2.*compact set/}));
    await expect(page).toHaveURL(new RegExp('/read/' + fixture.ids.pdf + '/' + fixture.pdfSection.id + '.*page=2'));
    if (layout.touch) {
      // Native page 2 says "com- pact". The transcription match must be visible
      // inside the modal, without closing it to uncover the reading article.
      const original = page.getByRole('dialog', {name: 'Original page', exact: true});
      await expect(original.getByRole('heading', {name: 'Search match', exact: true})).toBeVisible();
      const match = original.locator('[data-reader-search-excerpt] mark');
      await expect(match).toHaveText('compact set');
      await expect(match).toBeInViewport();
      await expect(original.locator('.reader-pdf-page .textLayer')).toBeAttached();
      await expect(match).toBeInViewport();
    } else {
      await expect(reading(page).locator('[data-reader-search-match]')).toContainText('compact set');
    }
  });

  test('searches selectable PDF text absent from saved pages in both scopes', async ({page}) => {
    const fixture = await openBook(page);
    // This phrase exists only in the real PDF fixture, not in the SQL rows or
    // saved Original transcription. Library must scan and route the file.
    for (const library of [true, false]) {
      const search = await openSearch(page, 'every open cover', library);
      const result = search.getByRole('button', {name: /Original · Page 2.*every open cover/});
      await expect(result).toHaveCount(1);
      await press(result);
      await expect(page).toHaveURL(new RegExp('/read/' + fixture.ids.pdf + '/' + fixture.pdfSection.id + '.*page=2'));
      const surface = layout.touch ? page.getByRole('dialog', {name: 'Original page', exact: true}) : page;
      const native = surface.locator('.reader-pdf-page .textLayer[data-reader-search-match]');
      await expect(native).toContainText('every open cover');
      await expectSearchRangeInPane(native);
      expect(fixture.searches).toContainEqual(expect.objectContaining({
        p_book: library ? null : fixture.ids.pdf, p_query: 'every open cover',
      }));
      if (layout.touch) await press(page.getByRole('button', {name: 'Close original page'}));
    }
  });

  test('reveals the exact native search range near the bottom of a tall PDF page', async ({page}) => {
    await page.setViewportSize({...layout.viewport, height: 390});
    const fixture = await readerFixture({textbookTools: true, pdfOverride: searchPdf(
      [['First page.'], ['Bottommost native search passage.'], ['Last page.']], {height: 1800, y: 72},
    )});
    await fixture.install(page);
    await page.goto(readerUrl(fixture.ids.pdf, fixture.pdfSection.id));
    await expect(page.getByRole('heading', {level: 1, name: 'Compactness'})).toBeVisible();
    const search = await openSearch(page, 'Bottommost native search passage');
    await press(search.getByRole('button', {name: /Original · Page 2.*Bottommost native search passage/}));
    const surface = layout.touch ? page.getByRole('dialog', {name: 'Original page', exact: true}) : page;
    const native = surface.locator('.reader-pdf-page .textLayer[data-reader-search-match]');
    await expect(native).toContainText('Bottommost native search passage');
    await expectSearchRangeInPane(native);
  });

  for (const target of [{query: 'Theorem 3.2', painted: 'Theorem 3.2', pages: [
      ['Theorem 3.2 is used again in Chapter 4.'],
      ['Theorem 3.2 implies the following fact.', 'Theorem 3.2', 'Every compact space has the stated property.'],
    ]}, {query: 'Figure 2.3', painted: 'Figure 2.3. The boundary curve.', pages: [
      ['Figure 2.3 shows how the boundary is oriented.'], ['Figure 2.3. The boundary curve.'],
    ]}, {query: '(4.12)', painted: 'x^2 + y^2 = 1 (4.12)', pages: [
      ['With x = 1, we obtain (4.12)'], ['x^2 + y^2 = 1 (4.12)'],
    ]}]) test('jumps to native PDF ' + target.query + ' ahead of earlier mentions in both scopes', async ({page}) => {
    const fixture = await readerFixture({textbookTools: true, pdfOverride: searchPdf(target.pages)});
    await fixture.install(page);
    await page.goto(readerUrl(fixture.ids.pdf, fixture.pdfSection.id));
    await expect(page.getByRole('heading', {level: 1, name: 'Compactness'})).toBeVisible();
    for (const library of [false, true]) {
      const search = await openSearch(page, target.query, library);
      const first = search.locator('.reader-search-results button').first();
      await expect(first).toContainText('Jump to label');
      await press(first);
      await expect(page).toHaveURL(new RegExp('/read/' + fixture.ids.pdf + '/' + fixture.pdfSection.id + '.*page=2'));
      const surface = layout.touch ? page.getByRole('dialog', {name: 'Original page', exact: true}) : page;
      const native = surface.locator('.reader-pdf-page .textLayer[data-reader-search-match]');
      await expectSearchRangeInPane(native);
      await expect.poll(() => native.evaluate(element => {
        const ranges = [...(CSS.highlights.get('reader-search-result') ?? [])].filter(range => element.contains(range.startContainer));
        return ranges.map(range => range.toString());
      })).toEqual([target.painted]);
      expect(fixture.searches).toContainEqual(expect.objectContaining({
        p_book: library ? null : fixture.ids.pdf, p_query: target.query,
      }));
      if (layout.touch) await press(page.getByRole('button', {name: 'Close original page'}));
    }
  });

  for (const target of [{query: 'Theorem 3.2', declaration: 'Theorem 3.2 (Compactness).', pages: [
      '2 Compactness\nTheorem 3.2 follows from the next argument.', 'Theorem 3.2 (Compactness).',
    ]}, {query: 'Figure 2.3', declaration: 'Figure 2.3. The boundary curve.', pages: [
      '2 Compactness\nFigure 2.3 shows how the boundary is oriented.', 'Figure 2.3. The boundary curve.',
    ]}, {query: '(4.12)', declaration: 'x^2 + y^2 = 1 (4.12)', pages: [
      '2 Compactness\nWith x = 1, we obtain (4.12)', 'x^2 + y^2 = 1 (4.12)',
    ]}]) test('jumps to OCR-only ' + target.query + ' ahead of a sentence mention in both scopes', async ({page}) => {
    const fixture = await readerFixture({textbookTools: true, pdfOverride: searchPdf([[], []]), pdfTranscription: target.pages});
    await fixture.install(page);
    await page.goto(readerUrl(fixture.ids.pdf, fixture.pdfSection.id));
    for (const library of [false, true]) {
      const search = await openSearch(page, target.query, library);
      const first = search.locator('.reader-search-results button').first();
      await expect(first).toContainText('Jump to label');
      await press(first);
      await expect(page).toHaveURL(new RegExp('/read/' + fixture.ids.pdf + '/' + fixture.pdfSection.id + '.*page=2'));
      if (layout.touch) {
        const original = page.getByRole('dialog', {name: 'Original page', exact: true});
        await expect(original.locator('[data-reader-search-excerpt]')).toContainText(target.declaration);
        await expect(original.locator('[data-reader-search-excerpt] mark')).toHaveText(target.query);
        await press(page.getByRole('button', {name: 'Close original page'}));
      } else await expect(reading(page).locator('[data-reader-search-match]')).toContainText(target.query);
      expect(fixture.searches).toContainEqual(expect.objectContaining({p_book: library ? null : fixture.ids.pdf, p_query: target.query}));
    }
  });

  test('resolves a printed Markdown heading from a remote result and a local label jump', async ({page}) => {
    const fixture = await readerFixture({textbookTools: true});
    await fixture.install(page);
    for (const library of [false, true]) {
      await page.goto(readerUrl(fixture.ids.latex, fixture.cauchy.id));
      await expect(reading(page).getByText('See Theorem 9.7 for details.', {exact: true})).toBeVisible();
      const remote = await openSearch(page, 'Theorem 9.7', library);
      const first = remote.locator('.reader-search-results button').first();
      await expect(first).toContainText('Explained');
      await press(first);
      await expect(page).toHaveURL(new RegExp('/' + fixture.winding.id + '.*layer=explained'));
      await expect(reading(page).locator('[data-reader-search-match] h2')).toHaveText('Theorem 9.7');
    }
    const local = await openSearch(page, 'Theorem 9.7');
    const first = local.locator('.reader-search-results button').first();
    await expect(first).toContainText('Jump to label');
    await press(first);
    await expect(page).toHaveURL(/layer=explained.*anchor=/);
    await expect(reading(page).locator('[data-reader-search-match] h2')).toHaveText('Theorem 9.7');
  });

  test('peeks at numbered Markdown headings and keeps ordinary headings as navigation', async ({page}) => {
    const fixture = await readerFixture({textbookTools: true});
    await fixture.install(page);
    await page.goto(readerUrl(fixture.ids.latex, fixture.winding.id, '?layer=explained'));
    const url = page.url();
    const peek = page.getByRole(layout.touch ? 'dialog' : 'complementary', {name: 'Reference peek'});
    for (const [link, title, body] of [
      ['local theorem', 'Theorem 9.7', 'Every compact metric space is complete.'],
      ['local equation', 'Equation (8.21)', ''],
      ['local figure', 'Figure 2.3', 'The boundary curve'],
    ]) {
      await press(reading(page).getByRole('link', {name: link, exact: true}));
      await expect(peek.getByRole('heading', {name: title, exact: true})).toBeVisible();
      if (body) await expect(peek.getByText(body, {exact: true})).toBeVisible();
      else await expect(peek.locator('.katex-mathml math')).toBeAttached();
      await expect(peek.getByText('This note is outside the numbered declarations.', {exact: true})).toHaveCount(0);
      if (link === 'local theorem') await expect(peek.getByText('Take a Cauchy sequence in the compact space.', {exact: true})).toBeVisible();
      await expect(page).toHaveURL(url);
      await press(peek.getByRole('button', {name: 'Close reference peek'}));
    }
    await press(reading(page).getByRole('link', {name: 'review notes', exact: true}));
    await expect(peek).toHaveCount(0);
    await expect(page).toHaveURL(/layer=explained.*anchor=/);
    await expect(reading(page).getByRole('heading', {name: 'Review notes', exact: true}).locator('..')).toBeFocused();
  });

  if (!layout.touch) test('restores and focuses the wide PDF pane from a reference peek', async ({page}) => {
    const fixture = await readerFixture({textbookTools: true});
    await fixture.install(page);
    await page.goto(readerUrl(fixture.ids.pdf, fixture.pdfSection.id, '?layer=explained'));
    const url = page.url();
    const original = page.getByRole('complementary', {name: 'Original page'});
    const heading = original.getByRole('heading', {name: 'Original page'});
    const pdfPage = original.getByRole('img', {name: 'Original PDF page 2'});
    const showOriginal = page.getByRole('button', {name: 'Show original'});
    await expect(pdfPage).toBeVisible();
    await showOriginal.click();
    await expect(heading).toBeFocused();

    await reading(page).getByRole('link', {name: 'local theorem', exact: true}).click();
    const peek = page.getByRole('complementary', {name: 'Reference peek'});
    await expect(peek.getByText('Every compact metric space is complete.')).toBeVisible();
    await expect(original).toHaveCount(0);

    await showOriginal.click();
    await expect(peek).toHaveCount(0);
    await expect(pdfPage).toBeVisible();
    await expect(heading).toBeFocused();
    await expect(page).toHaveURL(url);
  });

  test('shows layer estimates and progress and peeks at a theorem, equation, and figure in place', async ({page}) => {
    const fixture = await openBook(page);
    if (layout.touch) await press(page.getByRole('button', {name: 'Contents'}));
    const contents = page.getByRole('navigation', {name: 'Book contents'});
    const current = contents.getByRole('link', {name: /The winding number/});
    await expect(current).toHaveAttribute('aria-current', 'location');
    const row = current.locator('..');
    await expect(row.locator('dt')).toHaveText(['Original', 'Explained', 'Crash']);
    await expect(row.locator('dd')).toHaveText([/\d+ min · Reading/, /\d+ min · Skimmed/, /\d+ min · Skipped/]);
    await expect(contents.getByRole('link', {name: /Cauchy's theorem/}).locator('..').locator('dd').first()).toContainText('Done');
    const stored = contents.getByRole('link', {name: '3.2 · Compactness lemma', exact: true});
    await expect(stored).toHaveAttribute('href', new RegExp('/read/' + fixture.ids.latex + '/' + fixture.storedTheorem.id + '\\?layer=original$'));
    await expect(stored.locator('..').locator('dd')).toHaveText([/\d+ min · Unread/, /\d+ min · Unread/, /\d+ min · Unread/]);
    await expect(contents.getByRole('progressbar', {name: 'Original progress'})).toHaveAttribute('value', /^[1-9]\d?$/);
    if (layout.touch) await press(page.getByRole('button', {name: 'Close contents'}));

    const peek = page.getByRole(layout.touch ? 'dialog' : 'complementary', {name: 'Reference peek'});
    const originalUrl = page.url();
    const theorem = reading(page).getByRole('link', {name: 'Theorem 1.1', exact: true});
    await press(theorem);
    await expect(peek.getByText(/If a function is holomorphic on a disk/)).toBeVisible();
    if (layout.touch) {
      await expect(peek).toBeInViewport({ratio: 1});
      await expect(peek.getByRole('button', {name: 'Close reference peek'})).toBeFocused();
    }
    await expect(page).toHaveURL(originalUrl);
    await page.keyboard.press('Escape');
    await expect(peek).toHaveCount(0);
    await expect(theorem).toBeFocused();

    await press(reading(page).getByRole('link', {name: '(1.1)', exact: true}));
    await expect(peek.locator('.reader-equation-number')).toHaveText('(1.1)');
    await expect(peek.locator('.katex-mathml math')).toBeAttached();
    await expect(page).toHaveURL(originalUrl);
    await press(peek.getByRole('button', {name: 'Close reference peek'}));

    await press(reading(page).getByRole('link', {name: /^Figure \d+(\.\d+)*$/}));
    await expect(peek.getByText(/Moving the origin between the loops/)).toBeVisible();
    await expect(peek.getByRole('img', {name: 'The winding number'})).toBeVisible();
    await expect(page).toHaveURL(originalUrl);
    await press(peek.getByRole('button', {name: 'Close reference peek'}));
    await press(page.getByRole('group', {name: 'Reading layer'}).getByRole('button', {name: 'Explained'}));
    const explainedUrl = page.url();
    await press(reading(page).getByRole('link', {name: 'stored theorem', exact: true}));
    await expect(peek.getByText('Every compact metric space is complete.')).toBeVisible();
    await expect(page).toHaveURL(explainedUrl);
    await press(peek.getByRole('button', {name: 'Close reference peek'}));
    await press(reading(page).getByRole('navigation', {name: 'Original citations'}).getByRole('link', {name: /Compactness lemma/}));
    await expect(peek.getByText('Every compact metric space is complete.')).toBeVisible();
    await expect(page).toHaveURL(explainedUrl);
  });

  test('keeps saved-layer full-text context and hidden Markdown matches reviewable', async ({page}) => {
    await openBook(page);
    const context = await openSearch(page, 'bound continuity');
    await press(context.getByRole('button', {name: /Explained.*bound holds and continuity/}));
    await expect(reading(page).locator('[data-reader-search-match]')).toHaveText('The bound holds and continuity follows.');
    const hidden = await openSearch(page, 'hilbert-space');
    await press(hidden.getByRole('button', {name: /Explained.*hilbert-space/}));
    await expect(reading(page).getByRole('heading', {name: 'Search match', exact: true})).toBeVisible();
    await expect(reading(page).locator('[data-reader-search-excerpt] mark')).toHaveText('hilbert-space');
  });

  test('finds bare TeX, highlights across paragraphs and jumps past an equation label mention', async ({page}) => {
    await openBook(page);
    const bare = await openSearch(page, 'ab');
    await press(bare.getByRole('button', {name: /Explained.*product/}));
    await expect(reading(page).locator('.lemma-math[data-reader-search-match] annotation')).toHaveText('a{b}');

    const spanning = await openSearch(page, 'become continuous');
    await press(spanning.getByRole('button', {name: /Explained.*eigenvalues/}));
    await expect(reading(page).locator('[data-reader-search-match]')).toContainText('The eigenvalues become');
    await expect.poll(() => page.evaluate(() => {
      const range = [...(CSS.highlights.get('reader-search-result') ?? [])][0];
      return range ? [range.startContainer.textContent, range.endContainer.textContent] : null;
    })).toEqual(['The eigenvalues become', 'continuous across the limiting interval.']);
    await expect(reading(page).getByRole('heading', {name: 'Search match', exact: true})).toHaveCount(0);

    const tagged = await openSearch(page, '(4.13)');
    await press(tagged.getByRole('button', {name: /Jump to label.*\(4\.13\)/}));
    await expect(reading(page).locator('[data-reader-search-match] .reader-equation')).toBeVisible();
    await expect(reading(page).locator('[data-reader-search-match] annotation')).toHaveText('x=2\\tag{4.13}');
    const code = await openSearch(page, '(4.15)');
    await expect(code.getByRole('button', {name: /Jump to label/})).toHaveCount(0);
    await press(code.getByRole('button', {name: /Explained.*tag/}));
    await expect(reading(page).locator('[data-reader-search-match] pre code')).toContainText('\\tag{4.15}');
  });

  test('highlights a virtual source page in a text-only book', async ({page}) => {
    const fixture = await readerFixture({textbookTools: true, textOnly: true});
    let fileRequests = 0;
    page.on('request', request => {if (request.url().includes('/storage/v1/')) fileRequests++;});
    await fixture.install(page);
    await page.goto(readerUrl(fixture.ids.latex, fixture.cauchy.id));
    await expect(page.getByRole('heading', {level: 1, name: "Cauchy's theorem"})).toBeVisible();
    const search = await openSearch(page, 'accumulated change of angle');
    expect(fixture.virtualPage).toBe(3);
    await expect(search.getByRole('heading', {name: 'The winding number', exact: true})).toBeVisible();
    await press(search.getByRole('button', {name: /Original.*Page 3.*accumulated/}));
    await expect(page).toHaveURL(new RegExp('/read/' + fixture.ids.latex + '/' + fixture.winding.id + '.*page=3'));
    await expect(page.getByRole('heading', {level: 1, name: 'The winding number'})).toBeVisible();
    await expect(reading(page).locator('[data-reader-search-match]')).toContainText('accumulated change of angle');
    await expect(reading(page).getByRole('heading', {name: 'Search match', exact: true})).toHaveCount(0);
    expect(fileRequests).toBe(0);
  });

  test('retains a mark on a fallback Original heading after visiting another section', async ({page}) => {
    const fixture = await openBook(page);
    await page.goto(readerUrl(fixture.ids.latex, fixture.storedTheorem.id));
    const heading = page.getByRole('heading', {level: 1, name: 'Compactness lemma'});
    await expect(reading(page).getByText('Every compact metric space is complete.', {exact: true})).toBeVisible();
    await heading.evaluate(element => {
      const range = document.createRange(); range.selectNodeContents(element);
      const selection = window.getSelection()!; selection.removeAllRanges(); selection.addRange(range);
    });
    await press(reading(page).getByRole('button', {name: 'Highlight green', exact: true}));
    await expect.poll(() => [...fixture.marks.values()][0]?.anchor.exact).toBe('Compactness lemma');
    await page.goto(readerUrl(fixture.ids.latex, fixture.winding.id));
    await press(page.getByRole('button', {name: 'Marks', exact: true}));
    const marks = page.getByRole('dialog', {name: 'Marks'});
    const saved = marks.getByRole('link', {name: 'Compactness lemma', exact: true});
    await expect(saved).toBeVisible();
    await expect(saved.locator('..')).toHaveAttribute('data-reader-mark-status', 'found');
    await expect(marks.getByText('Quote no longer found.', {exact: true})).toHaveCount(0);
  });

  test('marks the primary Original heading and a passage spanning its first paragraph', async ({page}) => {
    const fixture = await openBook(page);
    await page.getByRole('heading', {level: 1, name: 'The winding number'}).evaluate(element => {
      const range = document.createRange(); range.selectNodeContents(element);
      const selection = window.getSelection()!; selection.removeAllRanges(); selection.addRange(range);
    });
    await press(reading(page).getByRole('button', {name: 'Highlight yellow', exact: true}));
    await expect.poll(() => [...fixture.marks.values()].find(mark => mark.kind === 'highlight')?.anchor.exact).toBe('The winding number');

    await page.locator('.reader-section').evaluate(element => {
      const heading = element.querySelector('h1')!;
      const paragraph = element.querySelector('.reader-paragraph')!;
      const walker = document.createTreeWalker(paragraph, NodeFilter.SHOW_TEXT);
      const end = walker.nextNode()!;
      const range = document.createRange(); range.setStart(heading, 0); range.setEnd(end, 8);
      const selection = window.getSelection()!; selection.removeAllRanges(); selection.addRange(range);
    });
    await press(reading(page).getByRole('group', {name: 'Mark selected text'}).getByRole('button', {name: 'Bookmark', exact: true}));
    await expect.poll(() => [...fixture.marks.values()].find(mark => mark.kind === 'bookmark')?.anchor.exact)
      .toBe('The winding number Definition 1.2 Winding number For a cl');
    if (!layout.touch) await page.setViewportSize({width: 390, height: 844});
    await page.reload();
    await expect.poll(() => page.evaluate(() => {
      const heading = document.querySelector('.reader-section h1')!;
      return [...(CSS.highlights.get('reader-mark-yellow') ?? [])].some(range => heading.contains(range.startContainer));
    })).toBe(true);
  });

  test('persists highlighted text, a bookmark and a note, then opens the highlight as a card proposal', async ({page}) => {
    const fixture = await openBook(page);
    await press(page.getByRole('group', {name: 'Reading layer'}).getByRole('button', {name: 'Explained'}));
    await expect(reading(page).getByText(selectedQuote, {exact: false})).toBeVisible();

    const selected = reading(page).getByRole('group', {name: 'Mark selected text'});
    await selectQuote(page);
    const highlight = selected.getByRole('button', {name: 'Highlight blue', exact: true});
    await expect(highlight).toBeEnabled();
    await press(highlight);
    await expect.poll(() => [...fixture.marks.values()].find(row => row.kind === 'highlight')).toMatchObject({
      section_id: fixture.winding.id, layer: 'explained', colour: 'blue', anchor: {exact: selectedQuote},
    });
    await expect.poll(() => page.evaluate(() => CSS.highlights.get('reader-mark-blue')?.size ?? 0)).toBeGreaterThan(0);

    await selectQuote(page);
    await press(selected.getByRole('button', {name: 'Bookmark', exact: true}));
    await expect.poll(() => [...fixture.marks.values()].find(row => row.kind === 'bookmark')).toMatchObject({
      section_id: fixture.winding.id, layer: 'explained', anchor: {exact: selectedQuote},
    });
    await expect(reading(page).getByText('Bookmark saved.', {exact: true})).toBeVisible();

    await selectQuote(page);
    await press(selected.getByRole('button', {name: 'Add note', exact: true}));
    const note = page.getByRole('dialog', {name: 'Add note'});
    await note.getByRole('textbox', {name: 'Note', exact: true}).fill(noteText);
    await press(note.getByRole('button', {name: 'Save note', exact: true}));
    await expect.poll(() => [...fixture.marks.values()].find(row => row.kind === 'note')).toMatchObject({
      section_id: fixture.winding.id, layer: 'explained', anchor: {exact: selectedQuote}, note: noteText,
    });
    await expect(note).toHaveCount(0);

    await page.reload();
    await expect.poll(() => page.evaluate(() => CSS.highlights.get('reader-mark-blue')?.size ?? 0)).toBeGreaterThan(0);
    await selectQuote(page);
    await press(selected.getByRole('button', {name: 'Bookmark', exact: true}));
    await expect(reading(page).getByText('Bookmark already saved.', {exact: true})).toBeVisible();
    expect([...fixture.marks.values()].filter(mark => mark.kind === 'bookmark')).toHaveLength(1);
    await page.evaluate(() => window.getSelection()?.removeAllRanges());
    await press(page.getByRole('button', {name: 'Marks', exact: true}));
    const marks = page.getByRole('dialog', {name: 'Marks'});
    await expect(marks.getByText(noteText, {exact: true})).toBeVisible();
    const exported = page.waitForEvent('download');
    await press(marks.getByRole('button', {name: 'Export Markdown', exact: true}));
    const markdown = await readFile((await (await exported).path())!, 'utf8');
    expect(markdown).toContain(noteText);
    expect(markdown).toContain(selectedQuote);

    await marks.getByLabel('Mark kind').selectOption('highlight');
    await marks.getByLabel('Mark colour').selectOption('blue');
    await expect(marks.getByText(noteText, {exact: true})).toHaveCount(0);
    await press(marks.getByRole('button', {name: 'Make a card', exact: true}));
    await expect.poll(() => [...fixture.proposals.values()][0]).toMatchObject({
      kind: 'card', status: 'pending', payload: {back: expect.stringContaining(selectedQuote), type: 'basic'},
    });
    const proposal = [...fixture.proposals.values()][0];
    await expect(page).toHaveURL(new RegExp('/proposals\\?tab=cards&card=' + proposal.id));
    await expect(page.getByRole('article', {name: /Proposed card/})).toContainText(selectedQuote);
  });

  if (layout.touch) test('docks selected-text actions above the phone reader footer and supports keyboard marking', async ({page}) => {
    const fixture = await openBook(page);
    await press(page.getByRole('group', {name: 'Reading layer'}).getByRole('button', {name: 'Explained'}));
    await expect(page.locator('html[data-v7]')).toHaveCount(0);
    const bottomChrome = () => page.locator('html').evaluate(root => root.style.getPropertyValue('--v7-bottom-chrome'));
    const emptyNotice = page.locator('.reader-view .v7-pinned-dock.sr-only[role="status"]');
    await expect(emptyNotice).toHaveText('');
    await expect(emptyNotice).not.toHaveCSS('position', 'fixed');
    await expect.poll(bottomChrome).toBe('0px');
    const initialClearance = await bottomChrome();
    await selectQuote(page);

    const selected = reading(page).getByRole('group', {name: 'Mark selected text', exact: true});
    const passage = page.getByRole('group', {name: 'Selected passage actions', exact: true});
    const footer = page.locator('.reader-askbar');
    await expect(selected).toHaveClass(/\bv7-pinned-dock\b/);
    await expect(selected).toHaveCSS('position', 'fixed');
    await expect(selected).toBeInViewport({ratio: 1});
    await expect(passage).toHaveClass(/\bv7-pinned-dock\b/);
    await expect(passage).toHaveCSS('position', 'fixed');
    await expect(passage).toBeInViewport({ratio: 1});
    await expect(footer).toBeInViewport({ratio: 1});
    await expect(footer.getByRole('button', {name: 'Ask Claude', exact: true})).toBeInViewport({ratio: 1});
    await expect.poll(async () => {
      const bar = await selected.boundingBox();
      const bottom = await footer.boundingBox();
      return bar !== null && bottom !== null && bar.y + bar.height <= bottom.y;
    }).toBe(true);
    await expect.poll(async () => {
      const bar = await passage.boundingBox();
      const mark = await selected.boundingBox();
      const bottom = await footer.boundingBox();
      return bar !== null && mark !== null && bottom !== null &&
        bar.y + bar.height <= mark.y && bar.y + bar.height <= bottom.y;
    }).toBe(true);
    await expect.poll(() => page.locator('.v7-pinned-dock:visible').evaluateAll(elements => {
      const tops = elements.filter(element => getComputedStyle(element).position === 'fixed')
        .map(element => element.getBoundingClientRect())
        .filter(box => box.top < innerHeight && box.bottom > 0)
        .map(box => box.top);
      const clearance = document.documentElement.style.getPropertyValue('--v7-bottom-chrome');
      return clearance === Math.ceil(innerHeight - Math.min(innerHeight, ...tops)) + 'px';
    })).toBe(true);

    await reading(page).getByRole('button', {name: 'View marks', exact: true}).focus();
    await page.keyboard.press('Tab');
    const highlight = selected.getByRole('group', {name: 'Highlight selection', exact: true})
      .getByRole('button', {name: 'Highlight yellow', exact: true});
    await expect(highlight).toBeFocused();
    await page.keyboard.press('Enter');
    await expect.poll(() => [...fixture.marks.values()][0]).toMatchObject({
      kind: 'highlight', colour: 'yellow', layer: 'explained', anchor: {exact: selectedQuote},
    });
    await expect(selected).toHaveCount(0);
    await expect(passage).toHaveCount(0);
    await expect.poll(bottomChrome).toBe(initialClearance);
  });

  test('bookmarks and notes the displayed PDF page without a text selection', async ({page}) => {
    const fixture = await readerFixture();
    await fixture.install(page);
    await page.goto(readerUrl(fixture.ids.pdf, fixture.pdfSection.id));
    await expect(page.getByRole('img', {name: 'Original PDF page 2'})).toBeVisible();
    await press(page.getByRole('button', {name: 'Next page', exact: true}));
    await expect(page.getByRole('img', {name: 'Original PDF page 3'})).toBeVisible();
    await press(reading(page).getByRole('button', {name: 'Bookmark', exact: true}));
    await expect.poll(() => [...fixture.marks.values()].find(mark => mark.kind === 'bookmark')?.anchor.page).toBe(3);
    await press(reading(page).getByRole('button', {name: 'Add note', exact: true}));
    const note = page.getByRole('dialog', {name: 'Add note'});
    await note.getByRole('textbox', {name: 'Note', exact: true}).fill('Return to page three.');
    await press(note.getByRole('button', {name: 'Save note', exact: true}));
    await expect.poll(() => [...fixture.marks.values()].find(mark => mark.kind === 'note')?.anchor.page).toBe(3);
    await press(page.getByRole('button', {name: 'Marks', exact: true}));
    const marks = page.getByRole('dialog', {name: 'Marks'});
    await expect(marks.locator('.reader-mark-label')).toHaveText([/Bookmark.*p\. 3/, /Note.*p\. 3/]);
    await press(marks.getByRole('link').first());
    await expect(page.getByRole('img', {name: 'Original PDF page 3'})).toBeVisible();
  });

  if (layout.touch) test('reveals a marked OCR passage inside the phone Original dialog', async ({page}) => {
    const fixture = await readerFixture({textbookTools: true});
    const id = '88888888-8888-4888-8888-000000000391';
    const quote = 'compact set';
    fixture.marks.set(id, {id, source_id: fixture.ids.pdf, section_id: fixture.pdfSection.id,
      layer: 'original', kind: 'highlight', colour: 'blue', note: null, version: 1,
      anchor: {exact: quote, prefix: 'A ', suffix: ' admits a finite subcover.', page: 2}});
    await fixture.install(page);
    await page.goto(readerUrl(fixture.ids.pdf, fixture.pdfSection.id));
    await expect(reading(page).getByText('A compact set admits a finite subcover.', {exact: true})).toBeVisible();
    await press(page.getByRole('button', {name: 'Marks', exact: true}));
    const marks = page.getByRole('dialog', {name: 'Marks'});
    const link = marks.getByRole('link', {name: quote, exact: true});
    await expect(link.locator('..')).toHaveAttribute('data-reader-mark-status', 'found');
    await press(link);

    const original = page.getByRole('dialog', {name: 'Original page', exact: true});
    await expect(original.getByRole('img', {name: 'Original PDF page 2', exact: true})).toBeVisible();
    await expect(original.getByRole('region', {name: 'Selectable text for PDF page 2'})).not.toContainText(quote);
    const passage = original.locator('[data-reader-mark-passage] mark');
    await expect(passage).toHaveText(quote);
    await expect(passage).toBeInViewport({ratio: 1});
    expect(await passage.evaluate(element => !!element.closest('[data-reader-mark-layer]'))).toBe(false);

    await press(original.getByRole('button', {name: 'Next page', exact: true}));
    await expect(original.getByRole('img', {name: 'Original PDF page 3', exact: true})).toBeVisible();
    await expect(passage).toHaveCount(0);
  });

  test('flags a removed PDF quote without visiting every page in its section', async ({page}) => {
    const fixture = await readerFixture({textbookTools: true});
    const id = '88888888-8888-4888-8888-000000000380';
    fixture.marks.set(id, {id, source_id: fixture.ids.pdf, section_id: fixture.pdfSection.id,
      layer: 'original', kind: 'highlight', colour: 'yellow', note: null, version: 1,
      anchor: {exact: 'This native quotation was removed.', prefix: '', suffix: '', page: 2}});
    await fixture.install(page);
    await page.goto(readerUrl(fixture.ids.pdf, fixture.pdfSection.id));
    await press(page.getByRole('button', {name: 'Marks', exact: true}));
    const marks = page.getByRole('dialog', {name: 'Marks'});
    await expect(marks.getByText('Quote no longer found.', {exact: true})).toBeVisible();
    await expect(marks.locator('.reader-mark-list li')).toHaveAttribute('data-reader-mark-status', 'missing');
    await press(page.getByRole('button', {name: 'Close marks'}));
    if (!layout.touch) await expect(page.getByRole('img', {name: 'Original PDF page 2'})).toBeVisible();
    expect(fixture.positions.get(fixture.ids.pdf)?.anchor?.page ?? 2).toBe(2);
  });

  test('exports and makes a card with the current page of a relocated PDF highlight', async ({page}) => {
    const quote = 'Every compact set has a finite subcover.';
    const fixture = await readerFixture({textbookTools: true, pdfOverride: searchPdf([
      ['Preface.'], ['The original statement has moved.'], [quote],
    ])});
    const id = '88888888-8888-4888-8888-000000000389';
    fixture.marks.set(id, {id, source_id: fixture.ids.pdf, section_id: fixture.pdfSection.id,
      layer: 'original', kind: 'highlight', colour: 'blue', note: null, version: 1,
      anchor: {exact: quote, prefix: '', suffix: '', page: 2}});
    await fixture.install(page);
    await page.goto(readerUrl(fixture.ids.pdf, fixture.pdfSection.id));
    await press(page.getByRole('button', {name: 'Marks', exact: true}));
    const marks = page.getByRole('dialog', {name: 'Marks'});
    await expect(marks.locator('.reader-mark-label')).toContainText('p. 3');
    await expect(marks.getByRole('link', {name: quote, exact: true})).toHaveAttribute('href', /page=3/);
    expect(fixture.marks.get(id)?.anchor.page).toBe(2);
    const downloaded = page.waitForEvent('download');
    await press(marks.getByRole('button', {name: 'Export Markdown', exact: true}));
    const markdown = await readFile((await (await downloaded).path())!, 'utf8');
    expect(markdown).toContain('### Blue highlight · Original · p. 3');
    expect(markdown).toContain(quote);
    await press(marks.getByRole('button', {name: 'Make a card', exact: true}));
    await expect.poll(() => [...fixture.proposals.values()][0]).toMatchObject({
      kind: 'card', status: 'pending', payload: {back: quote, page: '3'},
    });
    const proposal = [...fixture.proposals.values()][0];
    await expect(page).toHaveURL(new RegExp('/proposals\\?tab=cards&card=' + proposal.id));
    await expect(page.getByRole('article', {name: /Proposed card/})).toContainText(quote);
  });

  test('paints each page of a repaginated PDF quote without changing its saved anchor', async ({page}) => {
    const fixture = await readerFixture({textbookTools: true, pdfOverride: searchPdf([
      ['Preface.'], ['A continuous example. The continuous'], ['function is bounded. Another function.'],
    ])});
    const id = '88888888-8888-4888-8888-000000000390';
    const anchor = {exact: 'continuous function', prefix: 'The ', suffix: ' is bounded.', page: 2};
    fixture.marks.set(id, {id, source_id: fixture.ids.pdf, section_id: fixture.pdfSection.id,
      layer: 'original', kind: 'highlight', colour: 'blue', note: null, version: 1, anchor});
    await fixture.install(page);
    await page.goto(readerUrl(fixture.ids.pdf, fixture.pdfSection.id));
    await press(page.getByRole('button', {name: 'Marks', exact: true}));
    const marks = page.getByRole('dialog', {name: 'Marks'});
    await expect(marks.locator('.reader-mark-list li')).toHaveAttribute('data-reader-mark-status', 'found');
    await press(marks.getByRole('link', {name: 'continuous function', exact: true}));
    const pane = layout.touch ? page.getByRole('dialog', {name: 'Original page', exact: true}) : page;
    if (layout.touch) await expect(pane).toBeVisible();
    await expect(pane.getByRole('img', {name: 'Original PDF page 2', exact: true})).toBeVisible();
    for (const [number, text] of [[2, 'continuous'], [3, 'function']] as const) {
      const native = pane.getByRole('region', {name: 'Selectable text for PDF page ' + number});
      await expect(native).toBeVisible();
      await expect.poll(() => native.evaluate(element => [...(CSS.highlights.get('reader-mark-blue') ?? [])]
        .filter(range => element.contains(range.startContainer) && element.contains(range.endContainer))
        .map(range => range.toString()))).toEqual([text]);
      if (number === 2) await press(pane.getByRole('button', {name: 'Next page', exact: true}));
    }
    expect(fixture.marks.get(id)?.anchor).toEqual(anchor);
  });

  test('keeps detached book marks accessible and exportable after retiring the last section', async ({page}) => {
    const fixture = await readerFixture({textbookTools: true});
    const id = '88888888-8888-4888-8888-000000000381';
    fixture.marks.set(id, {id, source_id: fixture.ids.latex, section_id: fixture.winding.id,
      layer: 'explained', kind: 'note', colour: null, note: 'Keep this observation.', version: 1,
      anchor: {exact: 'The saved quotation.', prefix: '', suffix: ''}});
    fixture.retireSections([fixture.winding.id]);
    await fixture.install(page);
    await page.goto(readerUrl(fixture.ids.latex, fixture.winding.id));
    await expect(page.getByText('This section is no longer in the book.', {exact: true})).toBeVisible();
    await press(page.getByRole('button', {name: 'Marks', exact: true}));
    await expect(page.getByRole('dialog', {name: 'Marks'}).getByText('Keep this observation.', {exact: true})).toBeVisible();
    fixture.retireSections();
    await page.reload();
    await expect(page.getByText('This book has no reading sections yet.', {exact: true})).toBeVisible();
    await press(page.getByRole('button', {name: 'Marks', exact: true}));
    const marks = page.getByRole('dialog', {name: 'Marks'});
    await expect(marks.getByText('Section no longer available.', {exact: true})).toBeVisible();
    await expect(marks.getByText('Keep this observation.', {exact: true})).toBeVisible();
    const downloaded = page.waitForEvent('download');
    await press(marks.getByRole('button', {name: 'Export Markdown', exact: true}));
    const markdown = await readFile((await (await downloaded).path())!, 'utf8');
    expect(markdown).toContain('The saved quotation.');
    expect(markdown).toContain('Keep this observation.');
    await press(marks.getByRole('button', {name: 'Remove note', exact: true}));
    await expect.poll(() => fixture.marks.size).toBe(0);
    expect(fixture.positions.get(fixture.ids.latex)?.version).toBe(1);
  });
});
