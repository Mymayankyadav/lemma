import {act, useLayoutEffect, useRef, useState} from 'react';
import {createRoot, type Root} from 'react-dom/client';
import {afterEach, beforeEach, describe, expect, it, vi} from 'vitest';
import {canOpenBeside, externalLink, openBeside} from '../../../src/features/popout/browser';
import {IPadLinkHint, IPAD_HINT_KEY} from '../../../src/features/popout/IPadLinkHint';
import {PopOutSurface} from '../../../src/features/popout/PopOutSurface';
import {bootSurfaceBeta, setSurfaceBeta, SURFACE_BETA_KEY} from '../../../src/app/surfaceBeta';

const origin = window.location.href;
const popupFrames: HTMLIFrameElement[] = [];
let container: HTMLDivElement;
let root: Root;

function childWindow() {
  const frame = document.createElement('iframe');
  document.body.append(frame);
  popupFrames.push(frame);
  return frame.contentWindow!;
}
function browserWith(name: string, value: unknown) {
  const own = Object.getOwnPropertyDescriptor(window, name);
  Object.defineProperty(window, name, {configurable: true, value});
  return () => {
    if (own) Object.defineProperty(window, name, own);
    else Reflect.deleteProperty(window, name);
  };
}
const restore: Array<() => void> = [];

beforeEach(() => {
  Object.assign(globalThis, {IS_REACT_ACT_ENVIRONMENT: true});
  window.history.replaceState(null, '', '/?flags=popOut');
  container = document.body.appendChild(document.createElement('div'));
  root = createRoot(container);
  vi.spyOn(window, 'focus').mockImplementation(() => {});
});

afterEach(async () => {
  await act(async () => root.unmount());
  container.remove();
  popupFrames.splice(0).forEach(frame => frame.remove());
  restore.splice(0).reverse().forEach(reset => reset());
  document.documentElement.removeAttribute('data-theme');
  document.documentElement.removeAttribute('data-motion');
  localStorage.removeItem(IPAD_HINT_KEY);
  window.history.replaceState(null, '', origin);
  vi.restoreAllMocks();
});

function Note({button}: {button: React.ReactNode}) {
  const [count, setCount] = useState(0);
  return <section aria-label="Note">{button}
    <button type="button" className="increment" onClick={() => setCount(count + 1)}>Edits {count}</button>
  </section>;
}
async function mountNote() {
  await act(async () => root.render(<>
    <section aria-label="Money">Money is locked · private fixture 54321</section>
    <PopOutSurface title="Note">{({button}) => <Note button={button}/>}</PopOutSurface>
  </>));
}
async function click(element: Element | null) {
  expect(element).toBeTruthy();
  await act(async () => (element as HTMLElement).click());
}

describe('floating study views', () => {
  it('lets the mounted Tutor pop out with its edits after Beta is enabled in another tab', async () => {
    window.history.replaceState(null, '', '/');
    setSurfaceBeta(false);
    bootSurfaceBeta();
    restore.push(() => {setSurfaceBeta(false); localStorage.removeItem(SURFACE_BETA_KEY);});
    const child = childWindow();
    vi.spyOn(window, 'open').mockReturnValue(child);
    vi.spyOn(child, 'close').mockImplementation(() => {});
    await act(async () => root.render(<PopOutSurface title="Tutor" page={{'aria-label': 'Tutor'}}>
      {({button}) => <Note button={button}/>}
    </PopOutSurface>));
    const editor = container.querySelector('.increment');
    await click(editor);
    expect(container.querySelector('[aria-label="Pop out Tutor"]')).toBeNull();

    async function changeBeta(value: string) {
      localStorage.setItem(SURFACE_BETA_KEY, value);
      await act(async () => window.dispatchEvent(new StorageEvent('storage', {
        key: SURFACE_BETA_KEY, newValue: value, storageArea: localStorage,
      })));
    }
    await changeBeta('1');
    expect(document.documentElement.hasAttribute('data-v7-beta')).toBe(true);
    await click(container.querySelector('[aria-label="Pop out Tutor"]'));
    expect(child.document.querySelector('.increment')).toBe(editor);
    expect(editor?.textContent).toBe('Edits 1');
    await changeBeta('0');
    expect(child.close).toHaveBeenCalledOnce();
    expect(container.querySelector('.increment')).toBe(editor);
    expect(container.querySelector('[aria-label="Pop out Tutor"]')).toBeNull();
  });

  it('keeps the route main at the shell boundary and moves the same content into a popup main', async () => {
    const child = childWindow();
    vi.spyOn(window, 'open').mockReturnValue(child);
    vi.spyOn(child, 'close').mockImplementation(() => {});
    const clicked = vi.fn();
    const shellCapture = vi.fn();
    const shellClick = vi.fn();
    const layout = vi.fn();
    function Content({button, floating}: {button: React.ReactNode; floating: boolean}) {
      const ref = useRef<HTMLDivElement>(null);
      useLayoutEffect(() => {layout(ref.current?.closest('main'));}, [floating]);
      return <div ref={ref}><Note button={button}/></div>;
    }
    const render = (phase: string) => root.render(<div className="v7-shell" onClickCapture={shellCapture} onClick={shellClick}>
      <PopOutSurface title="Timer" page={{id: 'main-content', 'aria-label': 'Focus', 'data-word': phase}} pageEvents={{onClick: clicked}}>
        {controls => <Content {...controls}/>}
      </PopOutSurface>
    </div>);
    await act(async () => render('Focus'));
    const page = container.querySelector('.v7-shell > main');
    const state = page?.querySelector('.increment');
    expect(layout).toHaveBeenLastCalledWith(page);
    await click(page?.querySelector('[aria-label="Pop out Timer"]') ?? null);
    const floating = child.document.querySelector('main[aria-label="Focus"][data-word="Focus"]');
    expect(floating?.querySelector('.increment')).toBe(state);
    expect(layout).toHaveBeenLastCalledWith(floating);
    expect(container.querySelector('.v7-shell > main')).toBe(page);
    expect(page?.querySelector('.increment')).toBeNull();
    await act(async () => render('Paused'));
    expect(floating?.getAttribute('data-word')).toBe('Paused');
    clicked.mockClear();
    shellCapture.mockClear();
    shellClick.mockClear();
    await click(floating?.querySelector('.increment') ?? null);
    expect(clicked).toHaveBeenCalledOnce();
    expect(shellCapture).toHaveBeenCalledOnce();
    expect(shellClick).toHaveBeenCalledOnce();
    await click(child.document.querySelector('.lemma-popout-bar button'));
    expect(page?.querySelector('.increment')).toBe(state);
    expect(state?.textContent).toBe('Edits 1');
    expect(layout).toHaveBeenLastCalledWith(page);
  });

  it('uses document PiP, keeps the same live DOM and restores it on native close', async () => {
    const child = childWindow();
    const requestWindow = vi.fn().mockResolvedValue(child);
    restore.push(browserWith('documentPictureInPicture', {requestWindow}));
    const open = vi.spyOn(window, 'open').mockReturnValue(null);
    await mountNote();
    const identity = container.querySelector('.increment');
    expect(requestWindow).not.toHaveBeenCalled();
    await click(container.querySelector('[aria-label="Pop out Note"]'));
    expect(requestWindow).toHaveBeenCalledExactlyOnceWith({width: 480, height: 660});
    expect(open).not.toHaveBeenCalled();
    expect(container.querySelector('.increment')).toBeNull();
    expect(child.document.querySelector('.increment')).toBe(identity);
    expect(child.document.body.textContent).not.toContain('54321');
    await click(child.document.querySelector('.increment'));
    container.querySelector<HTMLButtonElement>('.lemma-popout-notice button')!.focus();
    await act(async () => child.dispatchEvent(new Event('pagehide')));
    expect(container.querySelector('.increment')).toBe(identity);
    expect(identity?.textContent).toBe('Edits 1');
    expect(document.activeElement).toBe(container.querySelector('[aria-label="Pop out Note"]'));
  });

  it('falls back to a small blank popup and Pop in restores focus, content, and styles', async () => {
    const child = childWindow();
    const open = vi.spyOn(window, 'open').mockReturnValue(child);
    const close = vi.spyOn(child, 'close').mockImplementation(() => {});
    document.documentElement.setAttribute('data-theme', 'graph');
    document.documentElement.setAttribute('data-motion', 'reduced');
    await mountNote();
    await click(container.querySelector('[aria-label="Pop out Note"]'));
    expect(open).toHaveBeenCalledExactlyOnceWith('about:blank', '_blank', 'popup,width=480,height=660');
    expect(child.opener).toBeNull();
    expect(child.document.documentElement.dataset.theme).toBe('graph');
    expect(child.document.documentElement.dataset.motion).toBe('reduced');
    expect(child.document.activeElement?.textContent).toBe('Pop in');
    await act(async () => document.documentElement.setAttribute('data-theme', 'graph-night'));
    expect(child.document.documentElement.dataset.theme).toBe('graph-night');
    await click(child.document.querySelector('.lemma-popout-bar button'));
    expect(close).toHaveBeenCalledOnce();
    expect(container.querySelector('.increment')).toBeTruthy();
    expect(document.activeElement).toBe(container.querySelector('[aria-label="Pop out Note"]'));
  });

  it('leaves the view mounted when the browser blocks the popup', async () => {
    vi.spyOn(window, 'open').mockReturnValue(null);
    await mountNote();
    const view = container.querySelector('.increment');
    await click(container.querySelector('[aria-label="Pop out Note"]'));
    expect(container.querySelector('.increment')).toBe(view);
    expect(container.querySelector('[role="status"]')?.textContent).toContain('Allow pop-ups');
  });

  it('closes the fallback popup when the opening page is left', async () => {
    const child = childWindow();
    vi.spyOn(window, 'open').mockReturnValue(child);
    const close = vi.spyOn(child, 'close').mockImplementation(() => {});
    await mountNote();
    await click(container.querySelector('[aria-label="Pop out Note"]'));
    await act(async () => window.dispatchEvent(new Event('pagehide')));
    expect(close).toHaveBeenCalledOnce();
    expect(child.document.querySelector('.increment')).toBeNull();
  });

  it('closes the current window when its account view unmounts', async () => {
    const child = childWindow();
    vi.spyOn(window, 'open').mockReturnValue(child);
    const close = vi.spyOn(child, 'close').mockImplementation(() => {});
    await mountNote();
    await click(container.querySelector('[aria-label="Pop out Note"]'));
    await act(async () => root.render(null));
    expect(close).toHaveBeenCalledOnce();
    expect(child.document.querySelector('.increment')).toBeNull();
  });

  it('closes a late PiP window after the current view unmounts', async () => {
    const child = childWindow();
    const close = vi.spyOn(child, 'close').mockImplementation(() => {});
    let finish!: (child: Window) => void;
    const requestWindow = vi.fn(() => new Promise<Window>(resolve => {finish = resolve;}));
    restore.push(browserWith('documentPictureInPicture', {requestWindow}));
    await mountNote();
    await click(container.querySelector('[aria-label="Pop out Note"]'));
    await act(async () => root.render(null));
    await act(async () => finish(child));
    expect(close).toHaveBeenCalledOnce();
    expect(child.document.querySelector('.increment')).toBeNull();
  });

  it.each(['disabled flag', 'no supported window API'])('hides the entry point with %s', async reason => {
    if (reason === 'disabled flag') window.history.replaceState(null, '', '/?flags=-popOut');
    else restore.push(browserWith('open', undefined));
    await mountNote();
    expect(container.querySelector('[aria-label="Pop out Note"]')).toBeNull();
    expect(container.querySelector('.lemma-popout-slot')).toBeNull();
    expect(container.querySelector('.increment')).toBeTruthy();
  });
});

describe('Open beside', () => {
  it.each(['available', 'absent', 'denied'] as const)('navigates once with Window Management %s', async availability => {
    const child = childWindow();
    let activated = true;
    const open = vi.spyOn(window, 'open').mockImplementation(() => {
      activated = false;
      return child;
    });
    const resize = vi.spyOn(child, 'resizeTo').mockImplementation(() => {});
    const move = vi.spyOn(child, 'moveTo').mockImplementation(() => {});
    const opened = vi.fn();
    child.document.body.addEventListener('click', event => {
      const link = event.target as HTMLAnchorElement;
      opened(link.href, link.getAttribute('referrerpolicy'), link.rel);
      event.preventDefault();
    });
    const currentScreen = {availLeft: 0, availTop: 0, availWidth: 1200, availHeight: 800};
    const second = {availLeft: -1280, availTop: 0, availWidth: 1280, availHeight: 850};
    const getScreenDetails = vi.fn(async () => {
      if (!activated || availability === 'denied') throw new DOMException('Denied', 'NotAllowedError');
      return {currentScreen, screens: [currentScreen, second]};
    });
    restore.push(browserWith('getScreenDetails', availability === 'absent' ? undefined : getScreenDetails));
    const anchor = document.createElement('a');
    anchor.rel = 'noreferrer';
    anchor.setAttribute('referrerpolicy', 'no-referrer');
    expect(getScreenDetails).not.toHaveBeenCalled();
    expect(openBeside(window, new URL('https://example.test/article'), anchor)).toBe(true);
    expect(open).toHaveBeenCalledExactlyOnceWith('about:blank', '_blank', 'popup');
    await vi.waitFor(() => expect(opened).toHaveBeenCalledExactlyOnceWith('https://example.test/article', 'no-referrer', 'noreferrer'));
    if (availability === 'available') {
      expect(resize).toHaveBeenCalledExactlyOnceWith(760, 760);
      expect(move).toHaveBeenCalledExactlyOnceWith(-1280, 0);
    } else {
      expect(resize).not.toHaveBeenCalled();
      expect(move).not.toHaveBeenCalled();
    }
  });

  it('opens beside from the window where the link was activated', () => {
    const floating = childWindow();
    const child = childWindow();
    const opener = vi.spyOn(window, 'open').mockReturnValue(null);
    const open = vi.spyOn(floating, 'open').mockReturnValue(child);
    const link = floating.document.createElement('a');
    link.href = 'https://example.test/reference';
    const destination = vi.fn();
    child.document.addEventListener('click', event => {
      destination((event.target as HTMLAnchorElement).href);
      event.preventDefault();
    });
    expect(openBeside(window, new URL(link.href), link)).toBe(true);
    expect(open).toHaveBeenCalledExactlyOnceWith('about:blank', '_blank', 'popup');
    expect(opener).not.toHaveBeenCalled();
    expect(destination).toHaveBeenCalledExactlyOnceWith(link.href);
  });

  it('leaves ordinary navigation available when its new window is blocked', () => {
    vi.spyOn(window, 'open').mockReturnValue(null);
    expect(openBeside(window, new URL('https://example.test/'))).toBe(false);
  });

  it.each(['altKey', 'ctrlKey', 'metaKey', 'shiftKey'] as const)('ignores %s on external links', modifier => {
    const link = document.createElement('a');
    link.href = 'https://example.test/';
    const event = {target: link, defaultPrevented: false, button: 0, altKey: false, ctrlKey: false,
      metaKey: false, shiftKey: false};
    expect(externalLink(event, window.location.origin)?.url.href).toBe(link.href);
    expect(externalLink({...event, [modifier]: true}, window.location.origin)).toBeNull();
    link.href = window.location.origin + '/settings';
    expect(externalLink(event, window.location.origin)).toBeNull();
  });

  it('hides the mounted iPad link hint when another tab dismisses it', async () => {
    vi.spyOn(navigator, 'userAgent', 'get').mockReturnValue('Mozilla/5.0 iPad Safari');
    await act(async () => root.render(<IPadLinkHint/>));
    expect(container.querySelector('[role="note"]')).toBeTruthy();
    localStorage.setItem(IPAD_HINT_KEY, '1');
    await act(async () => window.dispatchEvent(new StorageEvent('storage', {
      key: IPAD_HINT_KEY, newValue: '1', storageArea: localStorage,
    })));
    expect(container.querySelector('[role="note"]')).toBeNull();
  });

  it('keeps iPad Safari navigation and remembers dismissal of the hint on this device', async () => {
    const device = vi.spyOn(navigator, 'userAgent', 'get').mockReturnValue('Mozilla/5.0 iPad Safari');
    expect(canOpenBeside(window)).toBe(false);
    await act(async () => root.render(<IPadLinkHint key="first" floating/>));
    expect(container.textContent).toContain('Drag a link to the side of the screen to read it next to Lemma');
    expect(container.querySelector('[role="note"]')).toMatchObject({className: expect.stringContaining('v7-pinned-dock')});
    await click(container.querySelector('button'));
    expect(localStorage.getItem(IPAD_HINT_KEY)).toBe('1');
    await act(async () => root.render(<IPadLinkHint key="next"/>));
    expect(container.textContent).toBe('');
    device.mockRestore();
  });
});
