import { readFile, truncate, writeFile } from 'node:fs/promises';
import { expect, test } from '@playwright/test';
import { readerOriginal, sourcePdf } from '../../supabase/functions/reader-import/original';
import { liveTutorFixtureResponse, prepareLiveTutor } from './helpers/live-tutor';

const viewports = [{ width: 390, height: 844 }, { width: 1180, height: 820 }];
const flags = 'v7Shell,reader';

test('BUG2102: the classic dock remeasures Library after the live Beta toggle', async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  // Beta now defaults to the OS dock; keep the classic layout from the report explicit.
  await page.goto('./?demo=1&flags=v7Shell,-v8Look,-osNav#/settings?section=advanced');
  const nav = page.getByRole('navigation', { name: 'Main navigation', exact: true });
  const beta = page.getByRole('switch', { name: 'Beta testing', exact: true });
  await expect(beta).not.toBeChecked();
  await expect(nav.getByRole('link')).toHaveCount(5);
  await expect(nav).toHaveAttribute('data-labels', 'all');
  await beta.click();
  await expect(beta).toBeChecked();
  await nav.getByRole('link', { name: 'Library', exact: true }).click();
  await expect(page.getByRole('heading', { name: 'Library', exact: true })).toBeVisible();
  await expect(nav.getByRole('link')).toHaveCount(6);
  await expect(nav).toHaveAttribute('data-labels', 'selected');
  const library = nav.getByRole('link', { name: 'Library', exact: true });
  await expect(library).toHaveAttribute('aria-current', 'page');
  const label = await library.locator('.v7-tab-label').boundingBox();
  expect(label).not.toBeNull();
  expect(label!.x).toBeGreaterThanOrEqual(0);
  expect(label!.x + label!.width).toBeLessThanOrEqual(390);

  await page.evaluate(() => { window.location.hash = '/settings?section=advanced'; });
  await beta.click();
  await expect(beta).not.toBeChecked();
  await expect(nav.getByRole('link')).toHaveCount(5);
  await expect(nav).toHaveAttribute('data-labels', 'all');
});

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
      await expect(latex.getByText('Sets', { exact: true })).toBeVisible();
      const latexRow = page.getByRole('region', { name: 'All books' }).getByRole('link', { name: /two-files/ });
      await expect(latexRow).toContainText(pathName!);
      await expect(path).toHaveValue(pathId);

      await page.getByLabel('Markdown file', { exact: true }).setInputFiles('tests/fixtures/reader/book.md');
      await page.getByRole('button', { name: 'Add to Library' }).click();
      const markdown = page.getByRole('article', { name: 'book preparation' });
      await expect(markdown.getByText('Foundations', { exact: true })).toBeVisible();
      await expect(page.getByRole('region', { name: 'All books' }).getByRole('link', { name: /^book Markdown/ })).toContainText(pathName!);
      if (viewport.width === 390) {
        await page.evaluate(() => window.scrollTo(0, document.documentElement.scrollHeight));
        await expect(markdown.getByRole('heading', { name: 'book', exact: true })).not.toBeInViewport();
      }
      await latexRow.click();
      await expect(latex.getByRole('heading', { name: 'two-files', exact: true })).toBeInViewport();
      await expect(page.getByRole('group', { name: 'two-files', exact: true })).toBeFocused();
      expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(viewport.width);
      await page.screenshot({ path: testInfo.outputPath('library.png'), fullPage: true });
    });

    test('shows oversized, unreadable and offline failures without adding a book', async ({ page, context }, testInfo) => {
      await page.goto(`./?demo=1&flags=${flags}#/read`);
      await expect(page.getByLabel('Add to Path')).toBeVisible();
      const books = page.getByRole('region', { name: 'All books' });
      await books.getByRole('link', { name: /^Compactness problem sheet/ }).click();
      await expect(page.getByRole('article', { name: 'Compactness problem sheet preparation' }).getByText('Structure found', { exact: true })).toBeVisible();
      const status = page.getByRole('region', { name: 'Add something to read' }).getByRole('article', { name: 'Import status' });
      const alert = status.getByRole('alert');
      const file = testInfo.outputPath('large.zip');
      await writeFile(file, '');
      await truncate(file, 50 * 1024 * 1024 + 1);
      await page.getByLabel('LaTeX file', { exact: true }).setInputFiles(file);
      await page.getByRole('button', { name: 'Add to Library' }).click();
      await expect(alert).toHaveText('Choose a file no larger than 50 MB.');
      await expect(alert).toBeInViewport();
      await expect(status.getByRole('link', { name: 'Open Path Sources' })).toHaveCount(0);

      await page.getByLabel('LaTeX file', { exact: true }).setInputFiles({ name: 'broken.zip', mimeType: 'application/zip', buffer: Buffer.from('unreadable') });
      await page.getByRole('button', { name: 'Add to Library' }).click();
      await expect(alert).toContainText('This file could not be read.');
      await expect(alert).toBeInViewport();

      await page.getByLabel('Markdown file', { exact: true }).setInputFiles('tests/fixtures/reader/book.md');
      await context.setOffline(true);
      await page.getByRole('button', { name: 'Add to Library' }).click();
      await expect(alert).toContainText('You’re offline.');
      await expect(alert).toBeInViewport();
      await expect(books.getByRole('link', { name: /large|broken|^book Markdown/ })).toHaveCount(0);
    });

    test('retries a failed book when reopened after another book is imported', async ({ page, context }) => {
      await page.goto(`./?demo=1&flags=${flags}#/read`);
      await expect(page.getByLabel('Add to Path')).toBeVisible();
      const first = page.getByRole('region', { name: 'All books' }).getByRole('link', { name: /^Compactness problem sheet/ });
      await context.setOffline(true);
      await first.click();
      await expect(page.getByRole('alert')).toContainText('You’re offline.');
      await expect(page.getByRole('button', { name: 'Try again' })).toBeVisible();
      await context.setOffline(false);

      await page.getByLabel('Markdown file', { exact: true }).setInputFiles('tests/fixtures/reader/book.md');
      await page.getByRole('button', { name: 'Add to Library' }).click();
      await expect(page.getByRole('article', { name: 'book preparation', exact: true }).getByText('Structure found', { exact: true })).toBeVisible();
      await first.click();
      const recovered = page.getByRole('article', { name: 'Compactness problem sheet preparation', exact: true });
      await expect(recovered.getByText('Structure found', { exact: true })).toBeVisible();
      await expect(page.getByRole('alert')).toHaveCount(0);
    });

    test('repairs a first structure after reloading past a lost write response', async ({ page }) => {
      const { owner, projectId, payload } = await prepareLiveTutor(page);
      await page.clock.install();
      const project = { id: projectId, slug: 'logic', title: 'Logic', status: 'active', system: false };
      const source = { id: '59340000-0000-4000-8000-000000000008', user_id: owner, project_id: projectId,
        title: 'Corrected scan', filename: 'scan.pdf', short: 'scan', status: 'ready', page_count: 1,
        sha256: 'a'.repeat(64), has_text: true, outline: [], projects: project, created_at: '2026-12-06T00:00:00Z' };
      const original = 'Chapter 1 Foundations\n\nA finite set has infinitely many elements.';
      const corrected = 'Chapter 1 Foundations\n\nA finite set has finitely many elements.';
      payload['rpc/project_summaries'] = [project];
      payload.sources = [source];
      payload.source_pages = [{ page: 1, label: '1', body: original, transcribed_at: '2026-12-06T00:00:00Z' }];
      const writes: { expectedVersion: number; operationId: string; patch: { sections: { body: string }[] } }[] = [];
      const receipts = new Map<string, object>();
      await page.route('**/rest/v1/**', async route => {
        const request = route.request(), url = new URL(request.url()), key = url.pathname.replace('/rest/v1/', '');
        if (key === 'command_receipts') return route.fulfill({ json: { result: receipts.get(url.searchParams.get('operation_id')!.slice(3)) } });
        if (key === 'rpc/reader_command') {
          const { p } = request.postDataJSON();
          writes.push(p);
          const version = writes.length === 1 ? 73 : 190;
          const receipt = { operationId: p.operationId, status: 'ok', actionNo: version, changed: [{ id: source.id, version }] };
          receipts.set(p.operationId, receipt);
          payload.reader_sections = p.patch.sections.map((row: object) => ({ ...row, source_id: source.id, structure_version: version, active: true }));
          payload.reader_books = [{ source_id: source.id, structure_version: version }];
          payload.source_pages = [{ page: 1, label: '1', body: corrected, transcribed_at: '2026-12-06T00:00:01Z' }];
          if (writes.length === 1) return route.abort('failed');
          return route.fulfill({ json: receipt });
        }
        return route.fulfill({ json: liveTutorFixtureResponse(payload, key, request.headers().accept) });
      });

      await page.goto(`./?demo=0&flags=${flags}#/read?book=${source.id}`);
      await expect(page.getByRole('article', { name: 'Import status' }).getByRole('alert')).toBeVisible();
      expect(writes).toHaveLength(1);
      expect(writes[0].patch.sections[0].body).toContain('has infinitely many elements');
      await page.reload();
      await expect.poll(() => writes.length).toBe(2);
      const book = page.getByRole('article', { name: 'Corrected scan preparation' });
      await expect(book.getByText('Structure found', { exact: true })).toBeVisible();
      await expect(page.getByRole('alert')).toHaveCount(0);
      expect(writes[1].expectedVersion).toBe(73);
      expect(writes[1].operationId).not.toBe(writes[0].operationId);
      expect(writes[1].patch.sections[0].body).toContain('has finitely many elements');
    });

    test('imports an arXiv link through the function and saves the real parsed structure', async ({ page }) => {
      const { owner, projectId, payload } = await prepareLiveTutor(page);
      const sourceId = '7450f258-e26b-4b67-b2ff-ae663e5c7bd0', id = '2411.04120';
      const filename = `arXiv ${id}.zip`, object = `${owner}/${sourceId}.pdf`;
      const zip = await readFile('tests/fixtures/reader/two-files.zip');
      const pdf = Buffer.from(await sourcePdf(new Blob([zip]), 'zip').arrayBuffer());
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
          filename, bytes: pdf.length, storage_path: object, page_count: null, status: 'ready', has_text: false,
          outline: [], created_at: '2026-12-05T00:00:00Z', projects: path }];
        await route.fulfill({ status: 201, json: { sourceId } });
      });
      await page.route('**/storage/v1/**', async route => {
        expect(new URL(route.request().url()).pathname).toBe(`/storage/v1/object/sources/${object}`);
        ++downloaded;
        await route.fulfill({ contentType: 'application/pdf', body: pdf });
      });
      await page.route('**/rest/v1/**', async route => {
        const request = route.request(), key = new URL(request.url()).pathname.replace('/rest/v1/', '');
        if (key === 'rpc/reader_command') {
          const { p } = request.postDataJSON();
          saved.push(p);
          payload.reader_sections = p.patch.sections.map((row: object) => ({ ...row, source_id: sourceId, structure_version: 1, active: true }));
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

for (const recovery of ['the next poll', 'Try again'] as const) {
  test(`prepares an opened source after its upload finishes via ${recovery}`, async ({ page }) => {
    const { owner, projectId, payload } = await prepareLiveTutor(page);
    await page.clock.install();
    const project = { id: projectId, slug: 'logic', title: 'Logic', status: 'active', system: false };
    const source = { id: '59340000-0000-4000-8000-000000000001', user_id: owner, project_id: projectId,
      title: 'Queued book', filename: 'queued.pdf', short: 'queued', status: 'extracting', page_count: 1,
      has_text: true, outline: [], projects: project, created_at: '2026-12-06T00:00:00Z' };
    payload['rpc/project_summaries'] = [project];
    payload.sources = [source];
    payload.source_pages = [{ page: 1, label: '1', body: 'Chapter 1 Foundations\n\nThe finished upload has text.' }];
    const prepared: string[] = [];
    await page.route('**/rest/v1/**', async route => {
      const request = route.request(), key = new URL(request.url()).pathname.replace('/rest/v1/', '');
      if (key === 'rpc/reader_command') {
        const { p } = request.postDataJSON();
        prepared.push(p.target.source_id);
        payload.reader_sections = p.patch.sections.map((row: object) => ({ ...row, source_id: source.id, structure_version: 1, active: true }));
        payload.reader_books = [{ source_id: source.id, structure_version: 1 }];
        return route.fulfill({ json: { status: 'ok', actionNo: 1, changed: p.patch.sections } });
      }
      return route.fulfill({ json: liveTutorFixtureResponse(payload, key, request.headers().accept) });
    });

    await page.goto(`./?demo=0&flags=${flags}#/read?book=${source.id}`);
    const importStatus = page.getByRole('article', { name: 'Import status' });
    await expect(importStatus.getByRole('alert')).toContainText('The source upload hasn’t completed.');
    expect(prepared).toHaveLength(0);
    source.status = 'ready';
    if (recovery === 'Try again') await importStatus.getByRole('button', { name: 'Try again' }).click();
    else await page.clock.fastForward(8_001);

    const book = page.getByRole('article', { name: 'Queued book preparation' });
    await expect(book.getByText('Foundations', { exact: true })).toBeVisible();
    expect(prepared).toEqual([source.id]);
  });
}

test('uploads an EPUB original to the private PDF bucket and prepares its chapters', async ({ page }) => {
  const { owner, projectId, payload } = await prepareLiveTutor(page);
  const project = { id: projectId, slug: 'logic', title: 'Logic', status: 'active', system: false };
  const filename = 'book.epub', local = `tests/fixtures/reader/${filename}`;
  let sourceId = '', stored: Blob | undefined;
  payload['rpc/project_summaries'] = [project];
  await page.route('**/storage/v1/**', async route => {
    const request = route.request();
    const path = new URL(request.url()).pathname;
    expect(path).toBe(`/storage/v1/object/sources/${owner}/${sourceId}.pdf`);
    const body = await new Response(new Uint8Array(request.postDataBuffer()!), {
      headers: { 'Content-Type': request.headers()['content-type'] },
    }).formData();
    stored = [...body.values()].find(value => value instanceof Blob);
    expect(stored?.type).toBe('application/pdf');
    return route.fulfill({ status: 201, json: { Key: path } });
  });
  await page.route('**/rest/v1/**', async route => {
    const request = route.request(), key = new URL(request.url()).pathname.replace('/rest/v1/', '');
    if (key === 'sources' && request.method() === 'POST') {
      const row = request.postDataJSON();
      expect(row).toMatchObject({ user_id: owner, project_id: projectId, filename, status: 'uploading' });
      sourceId = row.id;
      payload.sources = [{ ...row, version: 1, storage_path: null, page_count: null, short: 'book', outline: [], projects: project }];
    }
    if (key === 'sources' && request.method() === 'PATCH') {
      const [row] = payload.sources as object[];
      payload.sources = [{ ...row, ...request.postDataJSON() }];
    }
    if (key === 'source_pages' && request.method() === 'POST') return route.fulfill({ status: 201, body: '' });
    if (key === 'rpc/reader_command') {
      const { p } = request.postDataJSON();
      payload.reader_sections = p.patch.sections.map((row: object) => ({ ...row, source_id: sourceId, structure_version: 1, active: true }));
      return route.fulfill({ json: { status: 'ok', actionNo: 1, changed: p.patch.sections } });
    }
    return route.fulfill({ json: liveTutorFixtureResponse(payload, key, request.headers().accept) });
  });

  await page.goto(`./?demo=0&flags=${flags}#/read`);
  await page.getByLabel('PDF or EPUB file', { exact: true }).setInputFiles(local);
  await page.getByRole('button', { name: 'Add to Library' }).click();
  const book = page.getByRole('article', { name: 'book preparation' });
  await expect(book.getByText('First chapter', { exact: true })).toBeVisible();
  expect(payload.sources).toEqual([expect.objectContaining({ status: 'ready', storage_path: `${owner}/${sourceId}.pdf`, bytes: stored?.size })]);
  const original = await readerOriginal(stored!, filename);
  expect(Buffer.from(await original.arrayBuffer()).equals(await readFile(local))).toBe(true);

  await page.goto(`./?demo=0&flags=${flags}#/p/logic?tab=sources`);
  await page.getByRole('button', { name: 'Manage sources', exact: true }).click();
  const storage = page.getByRole('group', { name: 'Source storage', exact: true });
  const storedSize = Math.ceil(stored!.size / 1024) + ' KB';
  await expect(storage).toContainText(`${storedSize} of 1 GB`);
  await expect(storage.getByRole('progressbar', { name: 'PDF storage used' })).toHaveAttribute('aria-valuetext', `${storedSize} of 1 GB`);
});

test('uses saved reading progress for Continue even without a position', async ({ page }) => {
  const { owner, projectId, payload } = await prepareLiveTutor(page);
  const project = { id: projectId, slug: 'logic', title: 'Logic', status: 'active', system: false };
  const sources = [
    { id: '10000000-0000-4000-8000-000000000001', title: 'Progress only' },
    { id: '10000000-0000-4000-8000-000000000002', title: 'Earlier position' },
  ];
  const [progressSource, positionSource] = sources;
  const sectionIds = ['30000000-0000-4000-8000-000000000001', '30000000-0000-4000-8000-000000000002', '30000000-0000-4000-8000-000000000003'];
  const progressIds = ['40000000-0000-4000-8000-000000000001', '40000000-0000-4000-8000-000000000002'];
  const positionId = '50000000-0000-4000-8000-000000000001';
  const progressDate = '2026-12-05T12:30:00+00:00', positionDate = '2026-12-04T12:30:00+00:00';
  payload['rpc/project_summaries'] = [project];
  payload.sources = sources.map(source => ({ ...source, user_id: owner, project_id: projectId, filename: `${source.title}.pdf`,
    projects: project, page_count: 2, status: 'ready', has_text: true, outline: [], created_at: positionDate }));
  payload.reader_sections = sectionIds.map((id, index) => ({ id, source_id: index < 2 ? progressSource.id : positionSource.id,
    parent_id: null, ord: index, kind: 'section', title: 'Introduction', structure_version: 1, active: true }));
  payload.reader_progress = progressIds.map((id, index) => ({ id, source_id: progressSource.id, section_id: sectionIds[index],
    layer: 'original', status: 'done' }));
  payload.reader_positions = [{ id: positionId, source_id: positionSource.id, layer: 'original' }];
  await page.route('**/rest/v1/**', async route => {
    const request = route.request(), url = new URL(request.url()), key = url.pathname.replace('/rest/v1/', '');
    if (key === 'action_changes') {
      expect(url.searchParams.get('actions.user_id')).toBe(`eq.${owner}`);
      const progress = url.searchParams.get('table_name') === 'eq.reader_progress';
      if (progress) expect(url.searchParams.get('row_pk->>id')).toBe(`in.(${progressIds.join(',')})`);
      else expect(url.searchParams.get('row_pk')).toBe(`eq.${JSON.stringify({ user_id: owner, id: positionId })}`);
      return route.fulfill({ json: [{ row_pk: { id: progress ? progressIds[1] : positionId },
        actions: { created_at: progress ? progressDate : positionDate } }] });
    }
    return route.fulfill({ json: liveTutorFixtureResponse(payload, key, request.headers().accept) });
  });

  await page.goto(`./?demo=0&flags=${flags}#/read`);
  const recent = page.getByRole('region', { name: 'Continue' }).getByRole('link');
  await expect(recent.nth(0)).toContainText(progressSource.title);
  await expect(recent.nth(1)).toContainText(positionSource.title);
  const row = page.getByRole('region', { name: 'All books' }).getByRole('link', { name: /Progress only/ });
  await expect(row).toContainText('100% read');
  await expect(row.locator('time')).toHaveAttribute('datetime', progressDate);
});

test('hands page photos to the existing transcription flow with the chosen Path', async ({ page }) => {
  await page.goto(`./?demo=1&flags=${flags}#/read`);
  const select = page.getByLabel('Add to Path');
  await select.selectOption('project-topology');
  const photoInput = page.getByLabel('Photos of pages file', { exact: true });
  const largeJpegBytes = await photoInput.evaluate(async (input: HTMLInputElement) => {
    const canvas = document.createElement('canvas');
    canvas.width = canvas.height = 2400;
    const context = canvas.getContext('2d')!;
    const pixels = context.createImageData(canvas.width, canvas.height);
    let seed = 19;
    for (let i = 0; i < pixels.data.length; i += 4) {
      seed ^= seed << 13; seed ^= seed >>> 17; seed ^= seed << 5;
      pixels.data[i] = seed & 255;
      pixels.data[i + 1] = (seed >>> 8) & 255;
      pixels.data[i + 2] = (seed >>> 16) & 255;
      pixels.data[i + 3] = 255;
    }
    context.putImageData(pixels, 0, 0);
    const photo = await new Promise<Blob>(resolve => canvas.toBlob(file => resolve(file!), 'image/png'));
    const transfer = new DataTransfer();
    transfer.items.add(new File([photo], 'page.png', { type: 'image/png' }));
    input.files = transfer.files;
    input.dispatchEvent(new Event('change', { bubbles: true }));
    const jpeg = await new Promise<Blob>(resolve => canvas.toBlob(file => resolve(file!), 'image/jpeg', .9));
    return jpeg.size;
  });
  expect(largeJpegBytes).toBeGreaterThan(4 * 1024 * 1024);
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
  const [capture] = await page.evaluate(() => JSON.parse(sessionStorage.getItem('lemma.v7.demo.quick-captures.v1') ?? '[]'));
  expect(url.searchParams.get('q')).toContain(`${capture.id}.${capture.attachments[0].id}`);
  expect(capture.attachments[0].mime).toBe('image/jpeg');
  expect(capture.attachments[0].bytes).toBeLessThanOrEqual(4 * 1024 * 1024);
});
