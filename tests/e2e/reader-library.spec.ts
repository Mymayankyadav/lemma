import { readFile, truncate, writeFile } from 'node:fs/promises';
import { expect, test } from '@playwright/test';
import { liveTutorFixtureResponse, prepareLiveTutor } from './helpers/live-tutor';

const viewports = [{ width: 390, height: 844 }, { width: 1180, height: 820 }];
const flags = 'v7Shell,reader';

for (const viewport of viewports) {
  test.describe(`Reader Library at ${viewport.width} × ${viewport.height}`, () => {
    test.use({ viewport, hasTouch: true, serviceWorkers: 'block' });

    test('opens from navigation and imports LaTeX ZIP and Markdown into the chosen Path', async ({ page }, testInfo) => {
      await page.goto(`./?demo=1&flags=${flags}#/`);
      await page.getByRole('navigation', { name: 'Main navigation' }).getByRole('link', { name: 'Library', exact: true }).click();
      await expect(page.getByRole('heading', { name: 'Library', exact: true })).toBeVisible();
      const path = page.getByLabel('Add to Path');
      await expect(path).toBeVisible();
      const options = await path.getByRole('option').count();
      const chosen = options > 1 ? 1 : 0;
      const pathName = await path.getByRole('option').nth(chosen).textContent();
      await path.selectOption({ index: chosen });
      const pathId = await path.inputValue();

      await page.getByLabel('LaTeX file', { exact: true }).setInputFiles('tests/fixtures/reader/two-files.zip');
      await page.getByRole('button', { name: 'Add to Library' }).click();
      const latex = page.getByRole('article', { name: 'two-files preparation' });
      await expect(latex.getByText('Structure found', { exact: true })).toBeVisible();
      await expect(latex.getByText('Archive', { exact: true })).toBeVisible();
      await expect(page.getByRole('region', { name: 'All books' }).getByRole('link', { name: /two-files/ })).toContainText(pathName!);
      await expect(path).toHaveValue(pathId);

      await page.getByLabel('Markdown file', { exact: true }).setInputFiles('tests/fixtures/reader/book.md');
      await page.getByRole('button', { name: 'Add to Library' }).click();
      const markdown = page.getByRole('article', { name: 'book preparation' });
      await expect(markdown.getByText('Foundations', { exact: true })).toBeVisible();
      await expect(page.getByRole('region', { name: 'All books' }).getByRole('link', { name: /^book Markdown/ })).toContainText(pathName!);
      expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(viewport.width);
      await page.screenshot({ path: testInfo.outputPath('library.png'), fullPage: true });
    });

    test('shows oversized, unreadable and offline failures without adding a book', async ({ page, context }, testInfo) => {
      await page.goto(`./?demo=1&flags=${flags}#/read`);
      await expect(page.getByLabel('Add to Path')).toBeVisible();
      const status = page.getByRole('article', { name: 'Import status' });
      const file = testInfo.outputPath('large.zip');
      await writeFile(file, '');
      await truncate(file, 50 * 1024 * 1024 + 1);
      await page.getByLabel('LaTeX file', { exact: true }).setInputFiles(file);
      await page.getByRole('button', { name: 'Add to Library' }).click();
      await expect(status.getByRole('alert')).toHaveText('Choose a file no larger than 50 MB.');

      await page.getByLabel('LaTeX file', { exact: true }).setInputFiles({ name: 'broken.zip', mimeType: 'application/zip', buffer: Buffer.from('unreadable') });
      await page.getByRole('button', { name: 'Add to Library' }).click();
      await expect(status.getByRole('alert')).toContainText('This file could not be read.');

      await page.getByLabel('Markdown file', { exact: true }).setInputFiles('tests/fixtures/reader/book.md');
      await context.setOffline(true);
      await page.getByRole('button', { name: 'Add to Library' }).click();
      await expect(status.getByRole('alert')).toContainText('You’re offline.');
      await expect(page.getByRole('region', { name: 'All books' }).getByRole('link', { name: /large|broken|^book Markdown/ })).toHaveCount(0);
    });

    test('imports an arXiv link through the function and saves the real parsed structure', async ({ page }) => {
      const { owner, projectId, payload } = await prepareLiveTutor(page);
      const sourceId = '7450f258-e26b-4b67-b2ff-ae663e5c7bd0', id = '2411.04120';
      const filename = `arXiv ${id}.zip`, object = `${owner}/${sourceId}.zip`;
      const zip = await readFile('tests/fixtures/reader/two-files.zip');
      const path = { id: projectId, title: 'Logic', slug: 'logic', status: 'active', system: false };
      payload['rpc/project_summaries'] = [path];
      payload.sources = [];
      payload.reader_sections = [];
      payload.reader_books = [];
      let paperCalls = 0, downloaded = 0;
      const saved: { resource: string; operation: string; expectedVersion: number; target: { source_id: string }; patch: { sections: Array<{ title: string }> } }[] = [];
      await page.route('**/functions/v1/reader-import', async route => {
        ++paperCalls;
        expect(route.request().postDataJSON()).toEqual({ arxiv: `https://arxiv.org/abs/${id}`, pathId: projectId });
        payload.sources = [{ id: sourceId, user_id: owner, project_id: projectId, title: `arXiv ${id}`, short: 'paper',
          filename, bytes: zip.length, storage_path: object, page_count: null, status: 'ready', has_text: false,
          outline: [], created_at: '2026-12-05T00:00:00Z', projects: path }];
        await route.fulfill({ status: 201, json: { sourceId } });
      });
      await page.route('**/storage/v1/**', async route => {
        expect(new URL(route.request().url()).pathname).toBe(`/storage/v1/object/sources/${object}`);
        ++downloaded;
        await route.fulfill({ contentType: 'application/zip', body: zip });
      });
      await page.route('**/rest/v1/**', async route => {
        const request = route.request(), key = new URL(request.url()).pathname.replace('/rest/v1/', '');
        if (key === 'rpc/reader_command') {
          const { p } = request.postDataJSON();
          saved.push(p);
          payload.reader_sections = p.patch.sections.map((row: object) => ({ ...row, source_id: sourceId }));
          payload.reader_books = [{ source_id: sourceId, structure_version: 1 }];
          return route.fulfill({ json: { status: 'ok', actionNo: 1, changed: p.patch.sections } });
        }
        if (key === 'sources' && request.method() === 'PATCH') {
          const [row] = payload.sources as object[];
          payload.sources = [{ ...row, ...request.postDataJSON() }];
        }
        if (key === 'source_pages' && request.method() === 'POST') return route.fulfill({ status: 201, body: '' });
        return route.fulfill({ json: liveTutorFixtureResponse(payload, key, request.headers().accept) });
      });

      await page.goto(`./?demo=0&flags=${flags}#/read`);
      await page.getByRole('button', { name: 'arXiv ID or link' }).click();
      await page.getByLabel('arXiv ID or link', { exact: true }).fill(`https://arxiv.org/abs/${id}`);
      await page.getByRole('button', { name: 'Add to Library' }).click();
      const card = page.getByRole('article', { name: `arXiv ${id} preparation` });
      await expect(card.getByText('Archive', { exact: true })).toBeVisible();
      expect(paperCalls).toBe(1);
      expect(downloaded).toBe(1);
      expect(saved).toHaveLength(1);
      expect(saved[0]).toMatchObject({ resource: 'reader_sections', operation: 'replace', target: { source_id: sourceId }, expectedVersion: 0 });
      expect(saved[0].patch.sections.map(section => section.title)).toEqual(['Archive', 'Sets']);
    });
  });
}

test('hides the Library when the reader flag is off', async ({ page }) => {
  await page.goto('./?demo=1&flags=v7Shell,-reader#/read');
  await expect(page).toHaveURL(/#\/$/);
  await expect(page.getByRole('link', { name: 'Library', exact: true })).toHaveCount(0);
});

test('first Read from a Path structures an existing source', async ({ page }) => {
  await page.goto(`./?demo=1&flags=${flags}#/p/real-analysis?tab=sources`);
  await page.getByRole('link', { name: 'Read Compactness problem sheet', exact: true }).click();
  await expect(page).toHaveURL(/#\/read\?book=/);
  const preparation = page.getByRole('article', { name: 'Compactness problem sheet preparation' });
  await expect(preparation.getByText('Structure found', { exact: true })).toBeVisible();
});

test('hands page photos to the existing transcription flow with the chosen Path', async ({ page }) => {
  await page.goto(`./?demo=1&flags=${flags}#/read`);
  const select = page.getByLabel('Add to Path');
  await select.selectOption('project-topology');
  const pixels = await page.evaluate(() => {
    const canvas = document.createElement('canvas');
    canvas.width = 4;
    canvas.height = 6;
    return canvas.toDataURL('image/png').split(',')[1];
  });
  await page.getByLabel('Photos of pages file', { exact: true }).setInputFiles({
    name: 'page.png', mimeType: 'image/png',
    buffer: Buffer.from(pixels, 'base64'),
  });
  await page.getByRole('button', { name: 'Save photos' }).click();
  const chat = page.getByRole('link', { name: 'Open Claude to transcribe' });
  await expect(chat).toBeVisible();
  const book = page.getByRole('article', { name: 'Photos of pages preparation' });
  await expect(book.getByText('Original pages ready')).toBeVisible();
  await expect(book.getByText('PDF · 1 page · 1 section')).toBeVisible();
  const url = new URL((await chat.getAttribute('href'))!);
  expect(url.origin).toBe('https://claude.ai');
  expect(url.searchParams.get('q')).toMatch(/quick_capture_file.*save_pages for source photos on the Path topology/);
  expect(url.searchParams.get('q')).toContain('Set client to claude');
});
