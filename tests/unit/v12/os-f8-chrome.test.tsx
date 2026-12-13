import {QueryClient, QueryClientProvider} from '@tanstack/react-query';
import {act, type ReactNode} from 'react';
import {createRoot, type Root} from 'react-dom/client';
import {createMemoryRouter, RouterProvider} from 'react-router';
import {afterEach, beforeEach, describe, expect, it} from 'vitest';
import {DetailHeader, v12BackLabel, v12ParentFor} from '../../../src/app/v7/PageHeaders';
import NotFoundV7 from '../../../src/app/v7/NotFoundV7';
import {lifeRangeWords} from '../../../src/features/life/Progress';
import {V12Bar} from '../../../src/ui/v12/AppBar';
import {StudyTabs} from '../../../src/app/v7/StudyTabs';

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

function show(element: ReactNode, path = '/') {
  const router = createMemoryRouter([{path: '*', element}], {initialEntries: [path]});
  const client = new QueryClient({defaultOptions: {queries: {retry: false}}});
  act(() => root.render(<QueryClientProvider client={client}><RouterProvider router={router}/></QueryClientProvider>));
}

describe('V12 detail bar (frames: parent line, Back names its place, no default Search)', () => {
  it('names the parent page after the Back target', () => {
    expect(['/projects', '/cards', '/review', '/practice', '/atlas', '/proposals', '/settings', '/more', '/calendar/week',
      '/tasks', '/life', '/money', '/insights', '/', undefined].map(v12ParentFor))
      .toEqual(['Paths', 'Cards', 'Study', 'Study', 'Study', 'Inbox', 'Settings', 'More', 'Calendar', 'Calendar', 'Life',
        'Money', 'Progress', undefined, undefined]);
    expect(v12BackLabel('Paths')).toBe('Back to Paths');
    expect(v12BackLabel(undefined)).toBe('Back');
    expect(v12BackLabel('  ')).toBe('Back');
  });

  it('draws the parent line and a named Back, and no Search unless the page gives one', () => {
    show(<DetailHeader title="Compactness" back="/projects"/>);
    const bar = host.querySelector('header.v12-appbar')!;
    expect(bar.getAttribute('data-tier')).toBe('detail');
    expect(bar.querySelector('.v12-sub')?.textContent).toBe('Paths');
    expect(bar.querySelector('button[aria-label="Back to Paths"]')).not.toBeNull();
    expect([...bar.querySelectorAll('button')].map(button => button.getAttribute('aria-label'))).not.toContain('Search');
  });

  it('can name its own parent, or none', () => {
    show(<DetailHeader title="Compactness" back="/p/1" parent="Real Analysis"/>);
    expect(host.querySelector('.v12-sub')?.textContent).toBe('Real Analysis');
    expect(host.querySelector('button[aria-label="Back to Real Analysis"]')).not.toBeNull();
    act(() => root.unmount());
    root = createRoot(host);
    show(<DetailHeader title="Inbox" back="/projects" parent={null}/>);
    expect(host.querySelector('.v12-sub')).toBeNull();
    expect(host.querySelector('button[aria-label="Back"]')).not.toBeNull();
  });

  it('labels Back after the sub line on a V12Bar too', () => {
    show(<V12Bar tier="detail" title="Component kit" sub="Settings" onBack={() => {}}/>);
    expect(host.querySelector('button[aria-label="Back to Settings"]')).not.toBeNull();
  });

  it('links the hub mark to Today inside the router', () => {
    show(<V12Bar tier="hub" title="Life"/>);
    const mark = host.querySelector('a.v12-slot-mark');
    expect(mark?.getAttribute('aria-label')).toBe('Lemma, go to Today');
    expect(mark?.getAttribute('href')).toBe('/');
  });
});

describe('V12 not found (frame not-found)', () => {
  it('is a detail page with Back, a card, Go to Today and Search', () => {
    show(<NotFoundV7/>, '/nowhere');
    const bar = host.querySelector('header.v12-appbar')!;
    expect(bar.getAttribute('data-tier')).toBe('detail');
    expect(bar.querySelector('.v12-title')?.textContent).toBe('Page not found');
    expect(bar.querySelector('button[aria-label="Back"]')).not.toBeNull();
    expect(host.querySelector('h2')?.textContent).toBe('This page isn’t in the notebook');
    expect(host.querySelector('a[href="/"]')?.textContent).toContain('Go to Today');
    expect(host.querySelector('button[aria-label="Search workspace"]')).not.toBeNull();
  });
});

describe('V12 Life progress (frame life-progress)', () => {
  it('writes the week as a day range', () => {
    expect(lifeRangeWords('2026-11-03', '2026-11-09')).toBe('3–9 November');
    expect(lifeRangeWords('2026-10-28', '2026-11-03')).toBe('28 October – 3 November');
  });
});

describe('V12 Study tabs (frame reader-library)', () => {
  it('has no Study tab row under v12 (OS-F10 R1: Study is a landing); the old look still marks Library as current', () => {
    history.replaceState({}, '', '/?demo=1&flags=v7Shell,v8Look,v12Look,reader');
    show(<StudyTabs current="library"/>, '/read');
    expect(host.querySelector('nav[aria-label="Study sections"]')).toBeNull();
    history.replaceState({}, '', '/?demo=1&flags=v7Shell,v8Look,reader');
    show(<StudyTabs current="library"/>, '/read');
    const tabs = [...host.querySelectorAll('nav[aria-label="Study sections"] a')];
    expect(tabs.map(tab => tab.textContent?.replace(/\s+\d+$/, ''))).toEqual(['Review', 'Paths', 'Cards', 'Atlas', 'Practice', 'Library']);
    expect(tabs.filter(tab => tab.getAttribute('aria-current') === 'page').map(tab => tab.textContent)).toEqual(['Library']);
  });
});

describe('Focus bar step line (frames focus, focus-running, focus-paused)', () => {
  it('names the timer’s state and its subject', async () => {
    const {focusStepLine} = await import('../../../src/features/focus/v7/FocusV7');
    expect(focusStepLine('Focus', 'Real Analysis')).toBe('Running · Real Analysis');
    expect(focusStepLine('Paused', 'Real Analysis')).toBe('Paused · Real Analysis');
    expect(focusStepLine('Break', null)).toBe('On a break');
    expect(focusStepLine('Focus', null)).toBe('Running');
  });
});
