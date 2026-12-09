import {act} from 'react';
import {createRoot} from 'react-dom/client';
import {MemoryRouter, Route, Routes} from 'react-router';
import {afterEach, expect, test, vi} from 'vitest';
import Availability from '../../../src/features/browser-hub/Availability';

afterEach(() => history.replaceState(null, '', '/'));
test.each(['money', 'reader'] as const)('%s offers Beta settings while off and resumes its destination while on', async feature => {
  Object.assign(globalThis, {IS_REACT_ACT_ENVIRONMENT: true});
  history.replaceState(null, '', '/?demo=1&flags=v7Shell,v8Look,osNav,-' + feature);
  const host = document.body.appendChild(document.createElement('div'));
  const root = createRoot(host), destination = feature === 'money' ? '/money' : '/read';
  const render = (key: string) => root.render(<MemoryRouter key={key} initialEntries={['/more/availability/' + feature]}><Routes>
    <Route path="/more/availability/:feature" element={<Availability/>}/>
    <Route path={destination} element={<h1>Feature destination</h1>}/>
  </Routes></MemoryRouter>);
  try {
    await act(async () => render('off'));
    expect(host.textContent).toContain('is turned off on this device.');
    expect(host.querySelector('a[href="/settings?section=advanced&setting=beta-testing"]')?.textContent).toBe('Open Beta settings');
    expect(host.querySelectorAll('main a')).toHaveLength(1);
    expect(host.querySelector('header button[aria-label="Back"]')).not.toBeNull();
    history.replaceState(null, '', '/?demo=1&flags=v7Shell,v8Look,osNav,' + feature);
    await act(async () => render('on'));
    await vi.waitFor(() => expect(host.querySelector('h1')?.textContent).toBe('Feature destination'));
  } finally {
    await act(async () => root.unmount()); host.remove();
  }
});
