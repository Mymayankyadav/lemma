import {act} from 'react';
import {createRoot, type Root} from 'react-dom/client';
import {Link, MemoryRouter, Route, Routes, useLocation} from 'react-router';
import {afterEach, beforeEach, expect, test, vi} from 'vitest';
import More from '../../../src/features/browser-hub/More';
import {openBrowser} from '../../../src/platform/browser';
import {toast} from '../../../src/ui/Toast';

vi.mock('../../../src/features/browser-hub/navigationAttention', () => ({
  useNavigationAttention: () => ({life: 0, security: 0, failed: false}),
  attentionText: (count: number) => String(count),
}));
vi.mock('../../../src/platform/browser', () => ({browserLastTabAvailable: () => true, openBrowser: vi.fn()}));
vi.mock('../../../src/ui/Toast', () => ({toast: vi.fn()}));

let host: HTMLDivElement, root: Root;
function CurrentRoute() {
  const location = useLocation();
  return <output data-route>{location.pathname + location.search}</output>;
}

beforeEach(async () => {
  Object.assign(globalThis, {IS_REACT_ACT_ENVIRONMENT: true});
  history.replaceState(null, '', '/?demo=1&flags=v7Shell,v8Look,osNav,browserLinks');
  host = document.body.appendChild(document.createElement('div'));
  root = createRoot(host);
  await act(async () => root.render(<MemoryRouter initialEntries={['/more']}>
    <Link to="/review" data-next="study">Study</Link>
    <Link to="/more?section=spaces" data-next="more">More spaces</Link>
    <CurrentRoute/>
    <Routes>
      <Route path="/more" element={<More/>}/>
      <Route path="/browser" element={<h1>Browser destination</h1>}/>
      <Route path="/review" element={<h1>Study destination</h1>}/>
    </Routes>
  </MemoryRouter>));
});

afterEach(async () => {
  await act(async () => root.unmount());
  host.remove();
  history.replaceState(null, '', '/');
  vi.resetAllMocks();
});

const currentRoute = () => host.querySelector('[data-route]')?.textContent;
const open = () => host.querySelector<HTMLAnchorElement>('.workspace-more-open')!.click();

test.each(['unsupported', 'failed'] as const)('handles a current %s response normally', async result => {
  vi.mocked(openBrowser).mockResolvedValueOnce(result);
  await act(async () => open());
  expect(openBrowser).toHaveBeenCalledExactlyOnceWith();
  if (result === 'unsupported') {
    expect(currentRoute()).toBe('/browser');
    expect(toast).not.toHaveBeenCalled();
  } else {
    expect(currentRoute()).toBe('/more');
    expect(toast).toHaveBeenCalledExactlyOnceWith('Could not open Lemma’s browser. Try again.', {tone: 'danger'});
  }
});

test.each([
  ['unsupported', 'a[data-next="study"]', '/review'],
  ['failed', 'a[data-next="study"]', '/review'],
  ['unsupported', 'a[href="/browser?section=drive"]', '/browser?section=drive'],
  ['failed', 'a[href="/browser?section=drive"]', '/browser?section=drive'],
  ['unsupported', 'a[data-next="more"]', '/more?section=spaces'],
  ['failed', 'a[data-next="more"]', '/more?section=spaces'],
] as const)('ignores a delayed %s response after navigating to %s', async (result, selector, destination) => {
  let respond!: (result: 'unsupported' | 'failed') => void;
  vi.mocked(openBrowser).mockImplementationOnce(() => new Promise(resolve => {respond = resolve;}));
  await act(async () => open());
  expect(openBrowser).toHaveBeenCalledExactlyOnceWith();
  await act(async () => host.querySelector<HTMLAnchorElement>(selector)!.click());
  expect(currentRoute()).toBe(destination);
  await act(async () => respond(result));
  expect(currentRoute()).toBe(destination);
  expect(toast).not.toHaveBeenCalled();
});
