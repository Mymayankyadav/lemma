import {act} from 'react';
import {createRoot, type Root} from 'react-dom/client';
import {createMemoryRouter, RouterProvider} from 'react-router';
import {afterEach, beforeEach, describe, expect, it} from 'vitest';
import {ComingSoonGoalScreen, ComingSoonMindfulScreen} from '../../../src/features/v12preview/ComingSoonScreens';
import {GOAL_SCREENS, MINDFUL_SCREENS} from '../../../src/features/v12preview/screens';

let host: HTMLDivElement;
let root: Root;

beforeEach(() => {
  Object.assign(globalThis, {IS_REACT_ACT_ENVIRONMENT: true});
  history.replaceState({}, '', '/?demo=1&flags=v7Shell,v8Look,v12Look');
  document.documentElement.setAttribute('data-v8', '');
  document.documentElement.setAttribute('data-v12', '');
  host = document.createElement('div');
  document.body.append(host);
  root = createRoot(host);
});

afterEach(() => {
  act(() => root.unmount());
  host.remove();
  document.documentElement.removeAttribute('data-v8');
  document.documentElement.removeAttribute('data-v12');
  history.replaceState({}, '', '/');
});

function show(path: string) {
  const router = createMemoryRouter([
    {path: '/goals/:screen', element: <ComingSoonGoalScreen/>},
    {path: '/mindful/:screen', element: <ComingSoonMindfulScreen/>},
    {path: '*', element: <p>elsewhere</p>},
  ], {initialEntries: [path]});
  act(() => root.render(<RouterProvider router={router}/>));
  return router;
}

const enabled = () => [...host.querySelectorAll<HTMLButtonElement | HTMLInputElement | HTMLSelectElement | HTMLTextAreaElement>('main button, main input, main select, main textarea')]
  .filter(control => !control.closest('header.v12-appbar') && !control.disabled);

describe('Goals and habits sub-screens (frames v92-goals-*)', () => {
  for (const [name, screen] of Object.entries(GOAL_SCREENS)) {
    it(`${name}: a detail bar named ${screen.bar.title}, Coming soon, every control off`, () => {
      show(`/goals/${name}`);
      const bar = host.querySelector('header.v12-appbar')!;
      expect(bar.getAttribute('data-tier')).toBe('detail');
      expect(bar.querySelector('.v12-title')?.textContent).toBe(screen.bar.title);
      expect(bar.querySelector('.v12-sub')?.textContent).toBe('Goals and habits');
      expect(host.querySelector('[role="status"]')?.textContent).toContain('Coming soon');
      expect(enabled()).toEqual([]);
    });
  }

  it('every link on every screen leads to a screen that exists', () => {
    const known = new Set(['/goals', '/insights', ...Object.keys(GOAL_SCREENS).map(name => `/goals/${name}`)]);
    for (const name of Object.keys(GOAL_SCREENS)) {
      show(`/goals/${name}`);
      for (const link of host.querySelectorAll<HTMLAnchorElement>('main a[href]')) expect(known.has(link.getAttribute('href')!), `${name} -> ${link.getAttribute('href')}`).toBe(true);
      act(() => root.render(<span/>));
    }
  });

  it('an unknown name goes back to the overview', () => {
    const router = show('/goals/nothing');
    expect(router.state.location.pathname).toBe('/goals');
  });
});

describe('Mindful practice sub-screens (frames v92-mindful-*)', () => {
  for (const [name, screen] of Object.entries(MINDFUL_SCREENS)) {
    it(`${name}: ${screen.bar.title}, Coming soon, every control off`, () => {
      show(`/mindful/${name}`);
      const bar = host.querySelector('header.v12-appbar')!;
      expect(bar.getAttribute('data-tier')).toBe(screen.bar.tier ?? 'detail');
      expect(bar.querySelector('.v12-title')?.textContent).toBe(screen.bar.title);
      expect(host.querySelector('[role="status"]')?.textContent).toContain('Coming soon');
      expect(enabled()).toEqual([]);
    });
  }

  it('every link leads to a screen that exists', () => {
    const known = new Set(['/mindful', ...Object.keys(MINDFUL_SCREENS).map(name => `/mindful/${name}`)]);
    for (const name of Object.keys(MINDFUL_SCREENS)) {
      show(`/mindful/${name}`);
      for (const link of host.querySelectorAll<HTMLAnchorElement>('main a[href]')) expect(known.has(link.getAttribute('href')!), `${name} -> ${link.getAttribute('href')}`).toBe(true);
      act(() => root.render(<span/>));
    }
  });
});
