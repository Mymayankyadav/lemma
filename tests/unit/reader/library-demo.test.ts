// @vitest-environment jsdom
import { File as NodeFile } from 'node:buffer';
import { readFile } from 'node:fs/promises';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { DemoAdapter } from '../../../src/data/demo/adapter';
import type { DemoStore } from '../../../src/data/demo/model';
import { addToLibrary, loadLibrary, prepareExisting } from '../../../src/features/reader/library/data';
import { importTitle, libraryBooks } from '../../../src/features/reader/library/model';

let api: DemoAdapter;
vi.mock('../../../src/data', async importOriginal => ({
  ...await importOriginal<typeof import('../../../src/data')>(), getApi: () => api,
}));
vi.mock('../../../src/data/mode', () => ({ getMode: () => 'demo', getDemoProfile: () => 'default' }));
vi.mock('../../../src/data/deviceSession', async importOriginal => ({
  ...await importOriginal<typeof import('../../../src/data/deviceSession')>(), readDeviceSession: () => null,
}));
vi.mock('../../../src/pdf/ingest', async () => {
  const { readTextSource } = await import('../../../src/pdf/text-source');
  const { textKind } = await import('../../../src/pdf/validate');
  return { ingest: (file: File) => readTextSource(file, textKind(file) ?? 'md') };
});

beforeEach(() => {
  api = new DemoAdapter();
  vi.stubGlobal('File', NodeFile);
  vi.stubGlobal('navigator', { onLine: true });
});
afterEach(() => { vi.unstubAllGlobals(); vi.restoreAllMocks(); });

it.each(['book.md', 'article.tex', 'two-files.zip', 'book.tar.gz', 'book.epub'])(
  'preserves a renamed demo Source when %s is added again', async name => {
  const path = (await api.listProjects()).find(project => project.slug === 'real-analysis')!;
  const bytes = new Uint8Array(await readFile(`tests/fixtures/reader/${name}`));
  const file = new File([bytes], name);
  const first = await addToLibrary({ kind: 'file', path, file }, vi.fn());
  const added = (await api.getProject(path.slug)).sources.find(source => source.id === first.sourceId)!;
  expect(added.title).toBe(importTitle(name));
  await api.updateSource(first.sourceId, { title: 'Renamed by the reader' });
  const changed = vi.spyOn(api, 'updateSource');
  const second = await addToLibrary({ kind: 'file', path, file }, vi.fn());
  expect(second.sourceId).toBe(first.sourceId);
  expect(changed).not.toHaveBeenCalled();
  expect((await api.getProject(path.slug)).sources.find(source => source.id === first.sourceId)?.title).toBe('Renamed by the reader');
  const book = libraryBooks(await loadLibrary()).books.find(book => book.source.id === first.sourceId)!;
  expect(book.source.title).toBe('Renamed by the reader');
  expect(book.sections.length).toBeGreaterThan(0);
});

it('opens archived demo Path sources while keeping Deleted and system Path sources hidden', async () => {
  const fixture = JSON.parse(await readFile('src/data/demo/fixture.json', 'utf8')) as DemoStore;
  fixture.projects.find(project => project.slug === 'topology')!.system = true;
  api = new DemoAdapter({ fixture });
  const paths = await api.listProjects();
  const archived = paths.find(project => project.slug === 'real-analysis')!;
  const deleted = paths.find(project => project.slug === 'linear-algebra')!;
  const original = (await api.getProject(archived.slug)).sources[0];
  await api.updateProject(archived.id, { status: 'archived' });
  await api.trashProject(deleted.id, deleted.title);
  expect((await api.getProject(archived.slug)).sources[0].id).toBe(original.id);
  const library = await loadLibrary();
  const source = library.sources.find(row => row.id === original.id)!;
  expect(source.path.id).toBe(archived.id);
  expect(library.sources.every(row => row.path.id === archived.id)).toBe(true);
  await prepareExisting(source, vi.fn());
  const book = libraryBooks(await loadLibrary()).books.find(row => row.source.id === original.id)!;
  expect(book.sections.length).toBeGreaterThan(0);
  expect(book.source.title).toBe(original.title);
});
