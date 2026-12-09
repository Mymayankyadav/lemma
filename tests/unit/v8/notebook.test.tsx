import {QueryClient, QueryClientProvider} from '@tanstack/react-query';
import {act} from 'react';
import {createRoot, type Root} from 'react-dom/client';
import {MemoryRouter} from 'react-router';
import {afterEach, beforeEach, expect, test, vi} from 'vitest';
import {getQuickCaptureApi, setQuickCaptureApiForTests} from '../../../src/data/quick-captures';
import Notebook from '../../../src/features/browser-hub/Notebook';

vi.mock('../../../src/ui/Toast', () => ({useToast: () => () => {}}));
let host: HTMLDivElement, root: Root, cache: QueryClient;
beforeEach(() => {
  Object.assign(globalThis, {IS_REACT_ACT_ENVIRONMENT: true});
  history.replaceState(null, '', '/?demo=1&flags=v7Shell,v8Look,osNav,padLocal');
  sessionStorage.removeItem('lemma.v7.demo.quick-captures.v1');
  setQuickCaptureApiForTests(null);
  host = document.body.appendChild(document.createElement('div'));
  root = createRoot(host);
  cache = new QueryClient({defaultOptions: {queries: {retry: false}}});
});
afterEach(async () => {
  await act(async () => root.unmount());
  cache.clear(); host.remove();
  sessionStorage.removeItem('lemma.v7.demo.quick-captures.v1');
  setQuickCaptureApiForTests(null);
  history.replaceState(null, '', '/');
});
const render = () => act(async () => root.render(<QueryClientProvider client={cache}><MemoryRouter><Notebook/></MemoryRouter></QueryClientProvider>));

test('Notebook does not offer a device Pad route when that feature is off', async () => {
  history.replaceState(null, '', '/?demo=1&flags=v7Shell,v8Look,osNav,-padLocal');
  await render();
  expect(host.querySelector('a[href="/pad"]')).toBeNull();
  expect(host.querySelector('a[href="/more"]')?.textContent).toBe('Back to More');
});

test('Notebook displays existing quick notes and preserves the separate device Pad link', async () => {
  await getQuickCaptureApi().save({id: 'ac46db5a-220d-493e-9b43-55aef194b676', body: 'Plants for the north window\nCheck the roots at the nursery.', files: []});
  await render();
  await vi.waitFor(() => expect(host.querySelector('article h2')?.textContent).toBe('Plants for the north window'));
  expect(host.querySelector('article p')?.textContent).toBe('Check the roots at the nursery.');
  expect(host.querySelector('a[href="/more"]')?.textContent).toBe('Back to More');
  expect(host.querySelector('a[href="/pad"]')?.textContent).toBe('Open device Pad');
});

test('New note saves through the existing quick-capture workflow and refreshes the overview', async () => {
  await render();
  await vi.waitFor(() => expect(host.textContent).toContain('No quick notes yet.'));
  await act(async () => host.querySelector<HTMLButtonElement>('.workspace-notebook-heading button')!.click());
  await vi.waitFor(() => expect(document.querySelector('textarea[aria-label="Quick capture text"]')).not.toBeNull());
  const input = document.querySelector<HTMLTextAreaElement>('textarea[aria-label="Quick capture text"]')!;
  await act(async () => {
    Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, 'value')!.set!.call(input, 'A new note\nKeep this thought.');
    input.dispatchEvent(new Event('input', {bubbles: true}));
  });
  const save = Array.from(document.querySelectorAll<HTMLButtonElement>('dialog button')).find(button => button.textContent === 'Save')!;
  await act(async () => save.click());
  await vi.waitFor(() => expect(host.querySelector('article h2')?.textContent).toBe('A new note'));
  expect(host.querySelector('article p')?.textContent).toBe('Keep this thought.');
  expect((await getQuickCaptureApi().listOpen()).total).toBe(1);
  expect(document.querySelector('dialog')).toBeNull();
});
