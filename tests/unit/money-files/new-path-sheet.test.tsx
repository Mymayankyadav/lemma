import {act} from 'react';
import {createRoot} from 'react-dom/client';
import {MemoryRouter} from 'react-router';
import {afterEach, beforeEach, expect, it, vi} from 'vitest';
import {publishAuth} from '../../../src/data/authBoundary';
import {stageReview} from '../../../src/data/attachments/fileReview';
import {getIntake, rememberIntake, webInputs} from '../../../src/data/attachments/intake';
import NewPathSheet from '../../../src/features/projects/v7/NewPathSheet';

const f = vi.hoisted(() => ({
  create: vi.fn(async (input: {title: string}) => ({id: 'new', slug: 'chapter', title: input.title})),
  add: vi.fn(async (_input: {file: File}) => {}),
}));
vi.mock('../../../src/flags', () => ({isFlagOn: () => true}));
vi.mock('../../../src/data', () => ({getApi: () => ({listProjects: async () => []})}));
vi.mock('../../../src/app/v7/LazyOverlay', () => ({
  OverlayFrame: ({children, footer}: {children: React.ReactNode; footer: React.ReactNode}) => <>{children}{footer}</>,
}));
vi.mock('../../../src/features/new-project/useNewPath', () => ({
  bytes: String,
  useNewPath: () => ({name: '', setName: vi.fn(), items: [], saving: false, enqueue: vi.fn(), remove: vi.fn(), submit: vi.fn(),
    createDraft: f.create, addFile: f.add}),
}));

let host: HTMLDivElement, root: ReturnType<typeof createRoot>;
beforeEach(() => {
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
  publishAuth({id: 'owner-one'});
  document.body.append(host = document.createElement('div')); root = createRoot(host);
});
afterEach(async () => {
  await act(async () => root.unmount()); host.remove(); publishAuth(null); vi.unstubAllGlobals(); vi.clearAllMocks();
});
const button = (name: string) => [...host.querySelectorAll('button')].find(b => b.textContent?.trim() === name);

it('creates the path from Search files after the app was away and Money locked', async () => {
  const draft = getIntake(); rememberIntake(draft);
  const files = [new File(['# Rings'], 'Chapter.md', {type: 'text/markdown'})];
  draft.add(webInputs(files));
  stageReview('newPath', draft, draft.get().revision, files);
  await act(async () => root.render(<MemoryRouter><NewPathSheet/></MemoryRouter>));
  expect(host.textContent).toContain('Chapter.md');
  // Two minutes in another app: a Money lock the owner set clears the Search selection.
  await act(async () => {window.dispatchEvent(new Event('lemma:locked'));});
  expect(draft.get().items).toHaveLength(0);
  await act(async () => button('Create path')!.click());
  await act(async () => {await vi.waitFor(() => expect(host.textContent).toContain('Added'));});
  expect(f.create).toHaveBeenCalledExactlyOnceWith({title: 'Chapter'});
  expect(f.add.mock.calls.map(([input]) => input.file.name)).toEqual(['Chapter.md']);
  expect(button('Open path')).toBeTruthy();
});
it('drops the files of one owner before another owner sees the sheet', async () => {
  const draft = getIntake(); rememberIntake(draft);
  const files = [new File(['# Rings'], 'Chapter.md', {type: 'text/markdown'})];
  draft.add(webInputs(files));
  stageReview('newPath', draft, draft.get().revision, files);
  await act(async () => root.render(<MemoryRouter><NewPathSheet/></MemoryRouter>));
  await act(async () => {publishAuth({id: 'owner-two'});});
  expect(host.textContent).not.toContain('Chapter');
  expect(f.create).not.toHaveBeenCalled();
});
