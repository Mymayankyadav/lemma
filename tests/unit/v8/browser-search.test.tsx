import {act} from 'react';
import {createRoot} from 'react-dom/client';
import {MemoryRouter, Route, Routes, useNavigate} from 'react-router';
import {expect, test, vi} from 'vitest';
import LazyOverlay from '../../../src/app/v7/LazyOverlay';
import BrowserSearch from '../../../src/features/browser-hub/Search';

vi.mock('../../../src/data/money/queries', () => ({useMoneySnapshot: () => ({})}));
vi.mock('../../../src/features/money/appLock', () => ({useMoneyLocked: () => false}));
vi.mock('../../../src/data/StudyUiRelease', () => ({useStudyUi: () => false}));
vi.mock('../../../src/data/hooks', () => {
  const data = {projects: [{slug: 'reading', title: 'Compact spaces', subject: {name: 'Topology'}}]};
  return {useHome: () => ({data}), useAtlas: () => ({})};
});
vi.mock('../../../src/data', () => ({getApi: () => ({getProject: async () => null, searchCards: async () => []})}));
vi.mock('../../../src/data/tasks', () => ({getTaskApi: () => ({listTasks: async () => ({items: []})})}));

const source = {peek: () => ({default: BrowserSearch}), read: async () => ({default: BrowserSearch})};

function SearchDialog() {
  const navigate = useNavigate();
  return <LazyOverlay title="Search" source={source} onClose={() => {}} bodyProps={{onPick: item => navigate(item.to)}}/>;
}

test('Browser search sends only the explicit web action to a separate tab and picks a Lemma result in place', async () => {
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
  const open = vi.spyOn(window, 'open').mockReturnValue(null);
  const host = document.body.appendChild(document.createElement('div'));
  const root = createRoot(host);

  try {
    await act(async () => root.render(<MemoryRouter initialEntries={['/browser']}>
      <Routes>
        <Route path="/browser" element={<SearchDialog/>}/>
        <Route path="/p/reading" element={<h1>Reading path</h1>}/>
      </Routes>
    </MemoryRouter>));
    const dialog = host.querySelector('dialog')!;
    const field = dialog.querySelector<HTMLInputElement>('input[role="combobox"]')!;
    const web = dialog.querySelector<HTMLButtonElement>('footer button')!;
    const setValue = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!;
    expect(web.textContent?.trim()).toBe('Search the web');

    await act(async () => web.click());
    expect(open).not.toHaveBeenCalled();
    expect(document.activeElement).toBe(field);
    await act(async () => {
      setValue.call(field, ' compact & Hausdorff ');
      field.dispatchEvent(new Event('input', {bubbles: true}));
    });
    expect(open).not.toHaveBeenCalled();
    await act(async () => web.click());
    expect(open).toHaveBeenCalledExactlyOnceWith('https://www.google.com/search?q=compact+%26+Hausdorff', '_blank', 'noopener,noreferrer');
    expect(dialog.isConnected).toBe(true);

    await act(async () => field.dispatchEvent(new KeyboardEvent('keydown', {key: 'Escape', bubbles: true, cancelable: true})));
    await act(async () => web.click());
    expect(open).toHaveBeenCalledTimes(1);

    await act(async () => {
      setValue.call(field, 'Compact spaces');
      field.dispatchEvent(new Event('input', {bubbles: true}));
    });
    const result = Array.from(dialog.querySelectorAll<HTMLButtonElement>('[role="option"]'))
      .find(button => button.textContent?.includes('Compact spaces'));
    expect(result).toBeDefined();
    await act(async () => result!.click());
    expect(host.querySelector('h1')?.textContent).toBe('Reading path');
    expect(host.querySelector('dialog')).toBeNull();
    expect(open).toHaveBeenCalledTimes(1);
  } finally {
    await act(async () => root.unmount());
    host.remove();
    open.mockRestore();
    vi.unstubAllGlobals();
  }
});
