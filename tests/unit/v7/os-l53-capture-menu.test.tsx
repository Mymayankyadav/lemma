import {act, useRef, useState} from 'react';
import {createRoot} from 'react-dom/client';
import {MemoryRouter, useLocation} from 'react-router';
import {describe, expect, it, vi} from 'vitest';
import CaptureMenu from '../../../src/app/v7/CaptureMenu';
import {captureMenuItems, type CaptureMenuChoice} from '../../../src/app/v7/captureMenuModel';
import * as flags from '../../../src/flags';

function CaptureHarness({onPick}: {onPick: (choice: CaptureMenuChoice) => void}) {
  const location = useLocation();
  const opener = useRef<HTMLButtonElement>(null);
  const [open, setOpen] = useState(true);
  return <>
    <button ref={opener} type="button">Capture</button>
    <output>{JSON.stringify({path: location.pathname, search: location.search, state: location.state})}</output>
    {open && <CaptureMenu anchor={() => opener.current} items={captureMenuItems({money: true, supplies: true})}
      onClose={() => setOpen(false)} onPick={onPick}/>}
  </>;
}

describe('OS-L53 Capture menu', () => {
  it.each([
    ['/life?selected=private', '/life', '/money'],
    ['/money/bills', '/money/bills', '/money/bills'],
  ])('opens Log money and keeps the launcher route in navigation state from %s', async (start, returnTo, background) => {
    vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
    const flag = vi.spyOn(flags, 'isFlagOn').mockImplementation(name => name === 'v8Look');
    const host = document.createElement('div');
    document.body.append(host);
    const root = createRoot(host);
    const pick = vi.fn();
    try {
      await act(async () => root.render(<MemoryRouter initialEntries={[start]}><CaptureHarness onPick={pick}/></MemoryRouter>));
      const log = document.querySelector<HTMLButtonElement>('[role="menuitem"][data-capture-choice="spend"]');
      expect(log?.textContent).toBe('Log money');
      await act(async () => log!.click());
      expect(document.querySelector('[role="menu"]')).toBeNull();
      expect(pick).not.toHaveBeenCalled();
      expect(JSON.parse(host.querySelector('output')!.textContent!)).toEqual({
        path: '/money/log', search: '', state: {moneyReturnTo: returnTo, moneyBackground: background,
          moneyBackgroundLocation: {pathname: returnTo, search: start.includes('?') ? '?selected=private' : '', hash: '', key: 'default', state: null}},
      });
    } finally {
      await act(async () => root.unmount());
      host.remove();
      flag.mockRestore();
      vi.unstubAllGlobals();
    }
  });
});
