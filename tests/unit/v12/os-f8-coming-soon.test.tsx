import {act, type ReactNode} from 'react';
import {createRoot, type Root} from 'react-dom/client';
import {createMemoryRouter, RouterProvider} from 'react-router';
import {afterEach, beforeEach, describe, expect, it} from 'vitest';
import ComingSoonGoals, {weekOf} from '../../../src/features/goals/ComingSoonGoals';
import ComingSoonMindful from '../../../src/features/mindful/ComingSoonMindful';
import {ProgressTabs} from '../../../src/features/insights/v7/ProgressV7';

let host: HTMLDivElement;
let root: Root;

function flags(list: string) {
  history.replaceState({}, '', `/?demo=1&flags=${list}`);
}

beforeEach(() => {
  Object.assign(globalThis, {IS_REACT_ACT_ENVIRONMENT: true});
  flags('v7Shell,v8Look,v12Look');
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
  const router = createMemoryRouter([{path: '*', element}], {initialEntries: ['/']});
  act(() => root.render(<RouterProvider router={router}/>));
}

const bar = () => host.querySelector('header.v12-appbar')!;
const enabledControls = () => [...host.querySelectorAll<HTMLButtonElement | HTMLInputElement>('main button, main input, main select')]
  .filter(control => !control.closest('header.v12-appbar') && !control.disabled);

describe('Goals and habits preview (VP21, Q5/Q16: "Coming soon", no data, no writes)', () => {
  it('lists the Monday-first week that holds a day', () => {
    const days = weekOf(new Date(2026, 11, 10)).map(day => day.getDate());
    expect(days).toEqual([7, 8, 9, 10, 11, 12, 13]);
    expect(weekOf(new Date(2026, 11, 13))[0].getDate()).toBe(7);
    expect(weekOf(new Date(2026, 11, 14))[0].getDate()).toBe(14);
  });

  it('draws the frame: detail bar over Progress, today’s practice, the week and the goals, every control off', () => {
    show(<ComingSoonGoals today={new Date(2026, 11, 10)}/>);
    expect(bar().getAttribute('data-tier')).toBe('detail');
    expect(bar().querySelector('.v12-title')?.textContent).toBe('Goals and habits');
    expect(bar().querySelector('.v12-sub')?.textContent).toBe('Progress');
    expect(bar().querySelector('button[aria-label="Back to Progress"]')).not.toBeNull();
    expect(bar().querySelector<HTMLButtonElement>('button[aria-label="Create a goal"]')?.disabled).toBe(true);
    expect(host.querySelector('[role="status"]')?.textContent).toContain('Coming soon');
    expect(host.querySelector('[aria-label="Today’s practice"] h2')?.textContent).toBe('Batch my inbox');
    expect(host.querySelector('#goals-week-title')?.textContent).toBe('This week');
    const days = [...host.querySelectorAll('.v12-week-day')];
    expect(days).toHaveLength(7);
    expect(days.filter(day => day.getAttribute('aria-current') === 'date').map(day => day.getAttribute('aria-label')))
      .toEqual(['Thu, Dec 10 · Unscheduled']);
    expect([...host.querySelectorAll('.v12-goal-rows .v12-row-title')].map(title => title.textContent))
      .toEqual(['Return to the proof', 'Batch my inbox', 'Keep a reading window clear', 'Finish Real Analysis']);
    expect(enabledControls()).toEqual([]);
    expect(host.querySelector('a[href="/insights"]')?.textContent).toBe('Analytics overview');
  });
});

describe('Mindful practice preview (VP22, Q16: "Coming soon", no data, no writes)', () => {
  it('draws the library frame under Life with every control off', () => {
    show(<ComingSoonMindful/>);
    expect(bar().getAttribute('data-tier')).toBe('detail');
    expect(bar().querySelector('.v12-title')?.textContent).toBe('Mindful practice');
    expect(bar().querySelector('.v12-sub')?.textContent).toBe('Life');
    expect(bar().querySelector('button[aria-label="Back to Life"]')).not.toBeNull();
    expect(host.querySelector('[role="status"]')?.textContent).toContain('Coming soon');
    expect(host.querySelector('#mindful-feature-title')?.textContent).toBe('At your desk');
    expect([...host.querySelectorAll('.v12-row-title')].map(title => title.textContent))
      .toEqual(['Room tone', 'Between tasks', 'An ordinary object']);
    expect(enabledControls()).toEqual([]);
  });
});

describe('Progress tabs (frames add Goals & habits under v12 only)', () => {
  it('ends the row with Goals & habits under v12', () => {
    show(<ProgressTabs current="overview"/>);
    const links = [...host.querySelectorAll('nav.v7-hub-tabs a')];
    expect(links.at(-1)?.textContent).toBe('Goals & habits');
    expect(links.at(-1)?.getAttribute('href')).toBe('/goals');
  });

  it('leaves the row as it was without v12Look', () => {
    flags('v7Shell,v8Look');
    show(<ProgressTabs current="overview"/>);
    expect([...host.querySelectorAll('nav.v7-hub-tabs a')].map(link => link.textContent)).not.toContain('Goals & habits');
  });
});
