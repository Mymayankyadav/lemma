import {QueryClient, QueryClientProvider} from '@tanstack/react-query';
import {act, type ReactNode} from 'react';
import {createRoot, type Root} from 'react-dom/client';
import {createMemoryRouter, RouterProvider} from 'react-router';
import {afterEach, beforeEach, describe, expect, it} from 'vitest';
import {LifePanel} from '../../../src/features/life/Layout';

let host: HTMLDivElement;
let root: Root;

function flags(list: string) {
  history.replaceState({}, '', `/?demo=1&flags=${list}`);
}

beforeEach(() => {
  Object.assign(globalThis, {IS_REACT_ACT_ENVIRONMENT: true});
  flags('v7Shell,v8Look,v12Look,life');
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

function show(element: ReactNode) {
  const router = createMemoryRouter([{path: '*', element}], {initialEntries: ['/life/web']});
  const client = new QueryClient({defaultOptions: {queries: {retry: false}}});
  act(() => root.render(<QueryClientProvider client={client}><RouterProvider router={router}/></QueryClientProvider>));
}

const bar = () => host.querySelector('header.v12-appbar')!;

describe('Life detail pages (frames life-mail-seminar, life-web-collection)', () => {
  it('names the place under Life, with the page’s own menu name', () => {
    show(<LifePanel page="mail" label="Indexed message" onBack={() => {}} menuLabel="Mail actions"
      menu={[{label: 'Dismiss', onClick: () => {}}]}>body</LifePanel>);
    expect(bar().getAttribute('data-tier')).toBe('detail');
    expect(bar().querySelector('.v12-title')?.textContent).toBe('Mail');
    expect(bar().querySelector('.v12-sub')?.textContent).toBe('Life');
    expect(bar().querySelector('button[aria-label="Back to Life"]')).not.toBeNull();
    expect(bar().querySelector('[aria-label="Mail actions"]')).not.toBeNull();
  });

  it('lets a collection title the bar over Web', () => {
    show(<LifePanel page="web" label="Web collection" onBack={() => {}} title="Analysis reading list" parent="Web"
      actions={[]} menu={[{label: 'Export CSV', onClick: () => {}}]} menuLabel="Collection actions">body</LifePanel>);
    expect(bar().querySelector('.v12-title')?.textContent).toBe('Analysis reading list');
    expect(bar().querySelector('.v12-sub')?.textContent).toBe('Web');
    expect(bar().querySelector('button[aria-label="Back to Web"]')).not.toBeNull();
    expect(bar().querySelector('[aria-label="Collection actions"]')).not.toBeNull();
  });

  it('keeps the v8 bar without v12Look', () => {
    flags('v7Shell,v8Look,life');
    document.documentElement.removeAttribute('data-v12');
    show(<LifePanel page="web" label="Web collection" onBack={() => {}} title="Analysis reading list" parent="Web">body</LifePanel>);
    expect(host.querySelector('header.v12-appbar')).toBeNull();
    expect(host.textContent).toContain('Web');
    expect(host.textContent).not.toContain('Analysis reading list');
  });
});
