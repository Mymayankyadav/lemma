import { expect, test, type Page, type TestInfo } from '@playwright/test';
import { setBetaTesting } from '../helpers/beta';
import { liveTutorFixtureResponse, prepareLiveTutor } from '../helpers/live-tutor';
import { expectDockClearance, V8_FLAGS } from '../helpers/v8-foundation';

const date = '2026-12-05T12:00:00Z';
const topology = '41340000-0000-4000-8000-000000000001';
const scan = '41340000-0000-4000-8000-000000000002';
const complex = '41340000-0000-4000-8000-000000000003';
const problem = '41340000-0000-4000-8000-000000000004';
const covers = '51340000-0000-4000-8000-000000000001';
const compactness = '51340000-0000-4000-8000-000000000002';
const scannedPages = '51340000-0000-4000-8000-000000000003';
const winding = '51340000-0000-4000-8000-000000000004';
const position = '61340000-0000-4000-8000-000000000001';
const read = '71340000-0000-4000-8000-000000000001';
const reading = '71340000-0000-4000-8000-000000000002';

async function fixture(page: Page, mode: 'day' | 'night') {
  const { owner, projectId, payload } = await prepareLiveTutor(page);
  const path = { id: projectId, user_id: owner, slug: 'topology', title: 'Topology', status: 'active', system: false };
  const original = { user_id: owner, project_id: projectId, projects: path, status: 'ready',
    has_text: true, kind: 'book', page_count: 3, outline: [], created_at: date };
  payload['rpc/project_summaries'] = [path];
  payload.sources = [
    { ...original, id: topology, title: 'Topology notes', short: 'topology-notes', filename: 'Topology notes.md' },
    { ...original, id: scan, title: 'Principles of Mathematical Analysis', short: 'analysis-scan', filename: 'analysis.pdf', has_text: false, page_count: 6 },
    { ...original, id: complex, title: 'Complex Analysis', short: 'complex-analysis', filename: 'Complex Analysis.md' },
    { ...original, id: problem, title: 'Compactness problem sheet', short: 'compactness-problems', filename: 'problems.pdf', kind: 'problems', page_count: 6 },
  ];
  const section = { parent_id: null, active: true, kind: 'section', structure_version: 1, ord: 1 };
  payload.reader_sections = [
    { ...section, id: covers, source_id: topology, title: 'Open covers', minutes: { original: 12 } },
    { ...section, id: compactness, source_id: topology, title: 'Compactness', ord: 2, minutes: { original: 37, explained: 20 } },
    { ...section, id: scannedPages, source_id: scan, title: 'Original pages', page_from: 1, page_to: 6, anchor: 'lemma:scanned-pdf:section:0:original', minutes: { original: 0 } },
    { ...section, id: winding, source_id: complex, title: 'The winding number', minutes: { original: 14, explained: 8, crash: 3 } },
  ];
  payload.reader_layers = [
    { section_id: compactness, layer: 'explained', author: 'claude', stale: false },
    { section_id: winding, layer: 'explained', author: 'claude', stale: false },
    { section_id: winding, layer: 'crash', author: 'claude', stale: false },
  ];
  payload.reader_positions = [{ id: position, source_id: topology, section_id: compactness, layer: 'original' }];
  payload.reader_progress = [
    { id: read, source_id: topology, section_id: covers, layer: 'original', status: 'done', seconds_read: 240 },
    { id: reading, source_id: topology, section_id: compactness, layer: 'original', status: 'reading', seconds_read: 120 },
  ];
  const searchTarget = { book_id: topology, book_title: 'Topology notes', section_id: compactness, section_title: 'Compactness' };
  payload['rpc/reader_search'] = [
    { ...searchTarget, hit_id: 'search-original', layer: 'original', kind: 'section', snippet: 'Choose a finite subcover.', rank: 3 },
    { ...searchTarget, hit_id: 'search-explained', layer: 'explained', kind: 'layer', snippet: 'Think of a finite subcover as a smaller collection.', rank: 2 },
    { ...searchTarget, hit_id: 'search-answer', layer: 'original', kind: 'answer', snippet: 'The answer uses compactness.', rank: 1 },
  ];
  await setBetaTesting(page, true);
  await page.addInitScript(theme => localStorage.setItem('lemma.ui', JSON.stringify({ mode: theme })), mode);
  await page.route('**/rest/v1/**', async route => {
    const request = route.request(), url = new URL(request.url()), key = url.pathname.replace('/rest/v1/', '');
    if (key === 'action_changes') {
      const id = url.searchParams.get('table_name') === 'eq.reader_positions' ? position : reading;
      return route.fulfill({ json: [{ row_pk: { id }, actions: { created_at: date } }] });
    }
    return route.fulfill({ json: liveTutorFixtureResponse(payload, key, request.headers().accept) });
  });
  return { payload, projectId };
}

async function capture(page: Page, info: TestInfo, family: string) {
  await page.evaluate(() => document.fonts.ready);
  const path = info.outputPath(`${family}.png`);
  await page.screenshot({ path, animations: 'disabled', caret: 'hide' });
  await info.attach(family, { path, contentType: 'image/png' });
}

for (const viewport of [{ width: 390, height: 844 }, { width: 1180, height: 820 }]) {
  for (const mode of ['day', 'night'] as const) {
    test.describe(`v8 Library ${viewport.width}×${viewport.height} ${mode}`, () => {
      test.use({ viewport, deviceScaleFactor: 1, colorScheme: mode === 'day' ? 'light' : 'dark', reducedMotion: 'reduce', serviceWorkers: 'block' });

      test('shows a single resume action, real row metadata, a dock-safe list, and the import sheet', async ({ page }, info) => {
        await fixture(page, mode);
        await page.goto(`/lemma/?demo=0&flags=${V8_FLAGS},-v12Look#/read`);
        await expect(page.locator('html')).toHaveAttribute('data-v8', '');
        const library = page.locator('#main-content');
        await expect(library.locator('.v8-primary')).toHaveCount(1);
        await expect(library.getByRole('link', { name: 'Resume reading' })).toHaveAttribute('href', `#/read/${topology}`);
        const rows = library.getByRole('region', { name: 'Your books' });
        const row = rows.getByRole('button', { name: /^Topology notes/ });
        await expect(row).toContainText('Compactness');
        await expect(row).toContainText('Original');
        await expect(row).toContainText('Explained');
        await expect(row).toContainText('~35 min left');
        await capture(page, info, 'reader-library');
        await expectDockClearance(page);

        await library.getByRole('button', { name: 'Add material', exact: true }).click();
        const sheet = page.getByRole('dialog', { name: 'Add reading material' });
        await expect(sheet.getByRole('button', { name: 'Choose a file' })).toBeVisible();
        await expect(sheet.locator('.v8-primary')).toHaveCount(1);
        await expect(sheet.getByRole('button', { name: 'Add and prepare' })).toBeDisabled();
        await capture(page, info, 'reader-import');
        await sheet.getByRole('button', { name: 'Cancel' }).click();
        await expect(sheet).toHaveCount(0);
        await expect(library.getByRole('button', { name: 'Add material', exact: true })).toBeFocused();

        await library.getByRole('button', { name: 'Search the Library' }).click();
        const search = page.getByRole('dialog', { name: 'Search the Library' });
        await search.getByRole('searchbox').fill('Topology');
        await expect(search.getByRole('region', { name: 'Books', exact: true }).getByText('Topology notes')).toBeVisible();
        const textResults = search.getByRole('region', { name: 'In text', exact: true });
        const original = textResults.getByRole('link').filter({ hasText: 'Choose a finite subcover.' });
        await expect(original).toBeVisible();
        await expect(original.getByText('Written by Claude')).toHaveCount(0);
        for (const snippet of ['Think of a finite subcover', 'The answer uses compactness.']) {
          await expect(textResults.getByRole('link').filter({ hasText: snippet }).getByText('Written by Claude')).toBeVisible();
        }
        await expect(search.getByRole('link', { name: /Search the web for/ })).toBeVisible();
        await capture(page, info, 'reader-library-search');
        await search.getByRole('button', { name: 'Close', exact: true }).click();

        await rows.getByRole('button', { name: /^Principles of Mathematical Analysis/ }).click();
        const pending = library.getByRole('article', { name: 'Principles of Mathematical Analysis preparation' });
        await expect(pending.getByText('Awaiting transcription')).toBeVisible();
        await expect(pending.getByRole('link', { name: 'Transcribe with Claude' })).toHaveAttribute('href', /^https:\/\/claude\.ai\/new\?q=/);
        await expect(library.locator('.v8-primary')).toHaveCount(1);
        await page.evaluate(() => window.scrollTo(0, 0));
        await capture(page, info, 'reader-source-pending');
        expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(viewport.width);
      });

      test('shows an empty Library with an in-place arXiv entry and one primary action', async ({ page }, info) => {
        const { payload } = await fixture(page, mode);
        payload.sources = [];
        payload.reader_sections = [];
        payload.reader_layers = [];
        payload.reader_positions = [];
        payload.reader_progress = [];
        await page.goto(`/lemma/?demo=0&flags=${V8_FLAGS},-v12Look#/read`);
        await expect(page.getByRole('heading', { name: 'No reading material yet' })).toBeVisible();
        await expect(page.locator('#main-content .v8-primary')).toHaveCount(1);
        await expect(page.getByRole('link', { name: /Manage path sources/ })).toBeVisible();
        await capture(page, info, 'reader-empty');
        const field = page.getByLabel('arXiv link or ID', { exact: true });
        await field.fill('2411.04120');
        await page.getByRole('button', { name: 'Add material', exact: true }).click();
        const sheet = page.getByRole('dialog', { name: 'Add reading material' });
        await expect(sheet.getByLabel('arXiv ID or document URL')).toHaveValue('2411.04120');
        await expect(sheet.getByRole('radio', { name: 'arXiv / URL' })).toBeChecked();
      });
    });
  }
}

test('imports a public Markdown URL through the existing file and structure flow', async ({ page }) => {
  const url = 'https://files.example.invalid/linked-notes.md';
  let downloads = 0;
  await page.route(url, route => {
    downloads++;
    return route.fulfill({ headers: { 'access-control-allow-origin': '*', 'content-type': 'text/markdown' },
      body: '# Linked reading\n\nA finite subcover can cover the space.' });
  });
  await page.goto(`/lemma/?demo=1&flags=${V8_FLAGS},-v12Look#/read`);
  await page.getByRole('button', { name: 'Add material', exact: true }).click();
  const sheet = page.getByRole('dialog', { name: 'Add reading material' });
  await sheet.getByText('arXiv / URL', { exact: true }).click();
  await sheet.getByLabel('arXiv ID or document URL').fill('javascript:alert(1)');
  await sheet.getByRole('button', { name: 'Add and prepare' }).click();
  await expect(sheet.getByRole('alert')).toContainText('Enter an arXiv ID or a direct HTTPS document link.');
  await sheet.getByLabel('arXiv ID or document URL').fill(url);
  expect(downloads).toBe(0);
  await sheet.getByRole('button', { name: 'Add and prepare' }).click();
  await expect(sheet).toHaveCount(0);
  const item = page.getByRole('article', { name: 'linked-notes preparation' });
  await expect(item.getByText('Prepared', { exact: true })).toBeVisible();
  await item.getByText('Contents', { exact: true }).click();
  await expect(item.getByText('Linked reading', { exact: true })).toBeVisible();
  expect(downloads).toBe(1);
});

test('retains the existing Library, navigation and inline import with the v8 flag off', async ({ page }, info) => {
  await fixture(page, 'day');
  await page.goto(`/lemma/?demo=0&flags=${V8_FLAGS},-v8Look#/read`);
  await expect(page.locator('html')).not.toHaveAttribute('data-v8', '');
  await expect(page.getByRole('region', { name: 'Add something to read' })).toBeVisible();
  await expect(page.getByRole('region', { name: 'Continue' }).getByRole('link', { name: /Topology notes/ })).toBeVisible();
  await expect(page.getByRole('region', { name: 'All books' }).getByRole('link', { name: /Topology notes/ })).toBeVisible();
  await expect(page.getByRole('dialog')).toHaveCount(0);
  await capture(page, info, 'reader-library-flag-off');
});
