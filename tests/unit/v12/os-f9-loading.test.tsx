import {act, type ReactNode} from 'react';
import {createRoot, type Root} from 'react-dom/client';
import {createMemoryRouter, RouterProvider} from 'react-router';
import {afterEach, beforeEach, describe, expect, it} from 'vitest';
import {RouteSkeleton} from '../../../src/app/RouteError';

// OS-F9 (frame today-loading): a route that is still loading has its app bar from the first frame (the Owner saw "a
// full-screen grey skeleton with no app bar"), and with v12Look off nothing is added.
let host: HTMLDivElement;
let root: Root;

function mount(flags: string, element: ReactNode) {
  history.replaceState({}, '', '/?demo=1&flags=' + flags);
  if (flags.includes('v12Look')) {document.documentElement.setAttribute('data-v8', ''); document.documentElement.setAttribute('data-v12', '');}
  const router = createMemoryRouter([{path: '*', element}], {initialEntries: ['/']});
  act(() => root.render(<RouterProvider router={router}/>));
}

beforeEach(() => {
  Object.assign(globalThis, {IS_REACT_ACT_ENVIRONMENT: true});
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

describe('route skeleton', () => {
  it('draws the hub bar under v12Look', () => {
    mount('v7Shell,v8Look,v12Look', <RouteSkeleton path="/"/>);
    const bar = host.querySelector('header.v12-appbar');
    expect(bar?.getAttribute('data-tier')).toBe('hub');
    expect(bar?.querySelector('.v12-title')?.textContent).toBe('Today');
    expect(host.querySelector('.lemma-route-skeleton')?.firstElementChild?.className).toBe('lemma-route-skeleton-heading');
  });
  it('names Study, Calendar and Progress hubs as the frames do', () => {
    for (const [path, title] of [['/projects', 'Study'], ['/review', 'Study'], ['/calendar', 'Calendar'], ['/insights', 'Progress']] as const) {
      mount('v7Shell,v8Look,v12Look', <RouteSkeleton path={path}/>);
      expect(host.querySelector('header.v12-appbar .v12-title')?.textContent, path).toBe(title);
    }
  });
  it('adds nothing with v12Look off', () => {
    mount('v7Shell', <RouteSkeleton path="/"/>);
    expect(host.querySelector('header')).toBeNull();
    expect(host.querySelector('.lemma-route-skeleton')).not.toBeNull();
  });
});
