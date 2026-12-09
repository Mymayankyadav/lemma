import {GraduationCap,Ellipsis} from 'lucide-react';
import {flushSync} from 'react-dom';
import {createRoot,type Root} from 'react-dom/client';
import {createMemoryRouter,RouterProvider,type NavigateFunction} from 'react-router';
import {afterEach,beforeEach,describe,expect,it,vi} from 'vitest';
import {moneyDockShortcuts,studyDockShortcuts} from '../../../src/app/TabBar';
import {Dock,WorkspaceDockTab,type DockShortcut} from '../../../src/ui/v7/Dock';
import {hasOpenLayer} from '../../../src/ui/v7/layers';

let host: HTMLDivElement, root: Root;
const picked = vi.fn();
const choices: DockShortcut[] = [
  {label: 'Start review', onChoose: () => picked('review')},
  {label: 'Cards', onChoose: () => picked('cards')},
  {label: 'Atlas', onChoose: () => picked('atlas')},
];

function render(options: {wide?: boolean;v8?: boolean} = {}) {
  vi.stubGlobal('matchMedia', (query: string) => ({
    media: query, matches: options.wide ?? false,
    addEventListener: vi.fn(), removeEventListener: vi.fn(),
  }));
  const router = createMemoryRouter([{path:'*', element:<Dock workspaceNavigation>
    <nav aria-label="Main navigation" className="v7-tabbar" data-os-navigation="B">
      <WorkspaceDockTab to="/review" label="Study" Icon={GraduationCap} named due={123} v8={options.v8 ?? true} choices={choices}/>
      <WorkspaceDockTab to="/more" label="More" Icon={Ellipsis} named attention={2} v8={options.v8 ?? true}/>
    </nav>
  </Dock>}], {initialEntries: ['/']});
  flushSync(() => root.render(<RouterProvider router={router}/>));
  return router;
}

const study = () => host.querySelector<HTMLAnchorElement>('a[aria-label="Study"]')!;
const menu = () => document.querySelector<HTMLElement>('[role="menu"][aria-label="Study shortcuts"]');
const trigger = () => host.querySelector<HTMLButtonElement>('button[aria-label="Study shortcuts"]')!;
const rows = () => Array.from(menu()?.querySelectorAll<HTMLButtonElement>('[role="menuitem"]') ?? []);

function key(target: HTMLElement, name: string, options: KeyboardEventInit = {}) {
  flushSync(() => target.dispatchEvent(new KeyboardEvent('keydown', {...options, key:name, bubbles:true, cancelable:true})));
}

function pointer(target: HTMLElement, name: string, options: PointerEventInit = {}) {
  flushSync(() => target.dispatchEvent(new PointerEvent(name, {
    pointerId:1, pointerType:'touch', isPrimary:true, button:0, bubbles:true, ...options,
  })));
}

function click(target: HTMLElement, detail = 0) {
  flushSync(() => target.dispatchEvent(new MouseEvent('click', {button:0, detail, bubbles:true, cancelable:true})));
}

beforeEach(() => {
  picked.mockClear();
  host = document.createElement('div');
  document.body.append(host);
  root = createRoot(host);
});

afterEach(() => {
  flushSync(() => root.unmount());
  host.remove();
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

describe('OS-L51 dock shortcuts', () => {
  it('keeps the menu button separate from its link and hands off to the first action in the mobile sheet', async () => {
    render();
    const button = trigger();
    expect(button.closest('a')).toBeNull();
    expect(button.nextElementSibling).toBeNull();
    expect(study().nextElementSibling).toBe(button);
    expect(button.tabIndex).toBe(0);
    expect(button.getAttribute('aria-haspopup')).toBe('menu');
    expect(button.getAttribute('aria-expanded')).toBe('false');
    expect(getComputedStyle(button).opacity).toBe('0');
    expect(study().querySelector('.v7-tab-pip')?.textContent).toBe('99+');
    expect(study().getAttribute('aria-description')).toBe('123 cards due');
    const more = host.querySelector<HTMLAnchorElement>('a[aria-label="More"]')!;
    expect(more.querySelector('.workspace-dock-attention')?.textContent).toBe('2');
    expect(more.getAttribute('aria-description')).toBe('2 items need you');

    button.focus();
    expect(getComputedStyle(button).opacity).toBe('1');
    click(button);
    expect(button.getAttribute('aria-expanded')).toBe('true');
    expect(menu()?.closest('dialog[open]')).not.toBeNull();
    expect(rows().map(row => row.textContent)).toEqual(['Start review', 'Cards', 'Atlas']);
    expect(document.activeElement).toBe(rows()[0]);
    key(rows()[0], 'ArrowDown');
    expect(document.activeElement).toBe(rows()[1]);
    key(rows()[1], 'End');
    expect(document.activeElement).toBe(rows()[2]);
    key(rows()[2], 'Escape');
    expect(menu()).toBeNull();
    expect(button.getAttribute('aria-expanded')).toBe('false');
    expect(hasOpenLayer()).toBe(false);
    await Promise.resolve();
    expect(document.activeElement).toBe(button);
  });

  it('uses the same actions in the rail and supports the link context-menu key', async () => {
    render({wide:true});
    study().focus();
    key(study(), 'F10', {shiftKey:true});
    expect(menu()).not.toBeNull();
    expect(menu()?.closest('dialog')).toBeNull();
    expect(document.activeElement).toBe(rows()[0]);
    key(rows()[0], 'ArrowUp');
    click(rows()[2]);
    expect(picked).toHaveBeenCalledExactlyOnceWith('atlas');
    expect(menu()).toBeNull();
    await Promise.resolve();
    expect(document.activeElement).toBe(trigger());
  });

  it('consumes the click after a hold and keeps a following quick tap available for navigation', () => {
    vi.useFakeTimers();
    const router = render();
    pointer(study(), 'pointerdown');
    flushSync(() => vi.advanceTimersByTime(450));
    expect(menu()).not.toBeNull();
    pointer(study(), 'pointerup');
    click(study(), 1);
    expect(router.state.location.pathname).toBe('/');
    expect(menu()).not.toBeNull();
    key(rows()[0], 'Escape');
    pointer(study(), 'pointerdown');
    pointer(study(), 'pointerup');
    click(study(), 1);
    expect(router.state.location.pathname).toBe('/review');
    expect(menu()).toBeNull();
  });

  it('suppresses a hold release retargeted to the menu and accepts the next intentional tap', () => {
    vi.useFakeTimers();
    render();
    pointer(study(), 'pointerdown');
    flushSync(() => vi.advanceTimersByTime(450));
    const atlas = rows()[2];
    expect(atlas).toBeDefined();

    pointer(atlas, 'pointerup');
    const mouseDown = new MouseEvent('mousedown', {button:0, detail:1, bubbles:true, cancelable:true});
    flushSync(() => atlas.dispatchEvent(mouseDown));
    expect(mouseDown.defaultPrevented).toBe(true);
    click(atlas, 1);
    expect(picked).not.toHaveBeenCalled();
    expect(menu()).not.toBeNull();
    expect(document.activeElement).toBe(rows()[0]);

    pointer(atlas, 'pointerdown');
    pointer(atlas, 'pointerup');
    click(atlas, 1);
    expect(picked).toHaveBeenCalledExactlyOnceWith('atlas');
    expect(menu()).toBeNull();
  });

  it.each(['pointercancel','pointermove'] as const)('cancels a pending hold on %s', (event) => {
    vi.useFakeTimers();
    render();
    pointer(study(), 'pointerdown', {clientX:20, clientY:20});
    pointer(study(), event, {clientX:40, clientY:20});
    flushSync(() => vi.advanceTimersByTime(500));
    expect(menu()).toBeNull();
    expect(study().hasAttribute('data-dock-held')).toBe(false);
  });

  it('keeps the v7 destination as an ordinary link when v8 shortcuts are off', () => {
    vi.useFakeTimers();
    const router = render({v8:false});
    expect(trigger()).toBeNull();
    pointer(study(), 'pointerdown');
    flushSync(() => vi.advanceTimersByTime(500));
    expect(menu()).toBeNull();
    pointer(study(), 'pointerup');
    click(study(), 1);
    expect(router.state.location.pathname).toBe('/review');
  });

  it('opens the existing review, cards, atlas, log and purchase flows', () => {
    const navigate = vi.fn<NavigateFunction>();
    const shortcuts = [...studyDockShortcuts(navigate), ...moneyDockShortcuts(navigate)];
    expect(shortcuts.map(item => item.label)).toEqual(['Start review','Cards','Atlas','Log money','Check a purchase']);
    for (const item of shortcuts) item.onChoose();
    expect(navigate.mock.calls).toEqual([
      ['/review?start=1'],['/cards'],['/atlas'],['/money/log'],['/money/ask'],
    ]);
  });
});
