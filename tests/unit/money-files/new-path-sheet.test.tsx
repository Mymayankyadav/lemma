import {act} from 'react';
import {createRoot} from 'react-dom/client';
import {MemoryRouter} from 'react-router';
import {afterEach, beforeEach, expect, it, vi} from 'vitest';
import {publishAuth} from '../../../src/data/authBoundary';
import {stageReview} from '../../../src/data/attachments/fileReview';
import {getIntake, propose, rememberIntake, webInputs} from '../../../src/data/attachments/intake';
import NewPathSheet from '../../../src/features/projects/v7/NewPathSheet';

const f = vi.hoisted(() => ({
  submit: vi.fn(async () => ({kind: 'idle'})),
  create: vi.fn(async (input: {title: string}) => ({id: 'new', slug: 'chapter', title: input.title})),
  add: vi.fn(async (_input: {file: File}) => {}),
}));
vi.mock('../../../src/flags', () => ({isFlagOn: () => true}));
vi.mock('../../../src/data', () => ({getApi: () => ({listProjects: async () => [], getProject: async () => ({project: {id: 'new', slug: 'chapter'}, sources: []})})}));
vi.mock('../../../src/app/v7/LazyOverlay', () => ({
  OverlayFrame: ({children, footer}: {children: React.ReactNode; footer: React.ReactNode}) => <>{children}{footer}</>,
}));
vi.mock('../../../src/features/new-project/useNewPath', async () => {
  const {useState} = await import('react');
  return {
    bytes: String,
    useNewPath: () => {
      const [name, setName] = useState('');
      return {name, setName, items: [], saving: false, enqueue: vi.fn(), remove: vi.fn(), submit: f.submit, createDraft: f.create, addFile: f.add};
    },
  };
});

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

const files = (...names: string[]) => names.map(name => new File([name], name, {type: name.endsWith('.png') ? 'image/png' : 'text/markdown'}));
const sheet = () => act(async () => root.render(<MemoryRouter><NewPathSheet/></MemoryRouter>));
const nameField = () => host.querySelector<HTMLInputElement>('input[maxlength="100"]')!;
const listed = () => [...host.querySelectorAll('.v7-newpath-files li strong')].map(row => row.textContent);
const press = (name: string) => act(async () => {
  (button(name) ?? host.querySelector<HTMLButtonElement>('button[aria-label="' + name + '"]')!).click();
});
async function add(...names: string[]) {
  const input = host.querySelector<HTMLInputElement>('input[type="file"]')!;
  await act(async () => {
    Object.defineProperty(input, 'files', {configurable: true, value: files(...names)});
    input.dispatchEvent(new Event('change', {bubbles: true}));
  });
}
async function name(value: string) {
  await act(async () => {
    Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!.call(nameField(), value);
    nameField().dispatchEvent(new Event('input', {bubbles: true}));
  });
}
/** Files chosen in Search and sent to New path, as the chooser does it. */
async function fromSearch(draft = getIntake(), ...names: string[]) {
  rememberIntake(draft);
  if (names.length) draft.add(webInputs(files(...names)));
  const {items, revision} = draft.get();
  stageReview('newPath', draft, revision, await draft.resolve('newPath', revision, propose(items, 'newPath').acceptedRefs));
  await sheet();
  return draft;
}

it('adds and removes files in the review, then creates the path from what is left', async () => {
  await sheet();
  await add('one.md', 'figure.png', 'two.md');
  await add('three.md', 'four.md');
  await press('Remove two.md');
  expect(listed()).toEqual(['one.md', 'three.md', 'four.md']);
  await press('Create path');
  await act(async () => {await vi.waitFor(() => expect(f.add).toHaveBeenCalledTimes(3));});
  expect(f.add.mock.calls.map(([input]) => input.file.name)).toEqual(['one.md', 'three.md', 'four.md']);
  expect(host.querySelector('[aria-label^="Remove"]')).toBeNull();
});
it('keeps the name and the files on Back, and creates one path from the same draft', async () => {
  await sheet();
  await add('one.md', 'two.md', 'three.md');
  await name('Ring theory');
  await press('Back');
  expect(nameField().value).toBe('Ring theory');
  expect(listed()).toEqual(['one.md', 'two.md', 'three.md']);
  await press('Remove two.md');
  await name('Rings');
  await add('four.md');
  expect(listed()).toEqual(['one.md', 'three.md', 'four.md']);
  await press('Back');
  await act(async () => host.querySelector('form')!.dispatchEvent(new Event('submit', {bubbles: true, cancelable: true})));
  await act(async () => {await vi.waitFor(() => expect(f.add).toHaveBeenCalledTimes(3));});
  expect(f.create).toHaveBeenCalledExactlyOnceWith({title: 'Rings'});
  expect(f.submit).not.toHaveBeenCalled();
  expect(button('Open path')).toBeTruthy();
});
it('keeps the name when the last file is removed after Back', async () => {
  await sheet();
  await add('one.md');
  await name('Ring theory');
  await press('Back');
  await press('Remove one.md');
  expect(nameField().value).toBe('Ring theory');
  await act(async () => host.querySelector('form')!.dispatchEvent(new Event('submit', {bubbles: true, cancelable: true})));
  expect(f.submit).toHaveBeenCalledOnce();
  expect(f.create).not.toHaveBeenCalled();
});
it('leaves the added files and the typed name with the Search selection', async () => {
  const draft = await fromSearch(undefined, 'one.md', 'figure.png', 'two.md');
  await add('three.md', 'four.md', 'five.md');
  await press('Remove two.md');
  await name('Ring theory');
  // Back and Close both end the sheet and show Search again.
  await act(async () => root.render(null));
  expect(draft.get().items.map(item => item.displayName)).toEqual(['one.md', 'figure.png', 'three.md', 'four.md', 'five.md']);
  await fromSearch(draft);
  expect(nameField().value).toBe('Ring theory');
  expect(listed()).toEqual(['one.md', 'three.md', 'four.md', 'five.md']);
});
it('takes only the files the path has out of the Search selection', async () => {
  const draft = await fromSearch(undefined, 'one.md', 'figure.png', 'two.md');
  f.add.mockImplementationOnce(async () => {}).mockRejectedValueOnce(new Error());
  await press('Create path');
  await act(async () => {await vi.waitFor(() => expect(host.textContent).toContain('Failed'));});
  expect(draft.get().items.map(item => item.displayName)).toEqual(['figure.png', 'two.md']);
  await press('Retry two.md');
  await act(async () => {await vi.waitFor(() => expect(draft.get().items.map(item => item.displayName)).toEqual(['figure.png']));});
});
