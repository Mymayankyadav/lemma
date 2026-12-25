import type {ComponentType} from 'react';
import {flushSync} from 'react-dom';
import {createRoot} from 'react-dom/client';
import {QueryClient, QueryClientProvider} from '@tanstack/react-query';
import {MemoryRouter} from 'react-router';
import LineFrame from '../../../src/app/line/Frame';
import {Icon} from '../../../src/ui/line';
import {LinePage} from '../../../src/app/line/Page';
import {PageHead} from '../../../src/ui/line';
import '../../../src/ui/v7/components.css';
import '../../../src/styles/line-tokens.css';

/** A fixture uses the real view with made-up facts and actions. Most entries need only the component. */
export type ScreenFixture = ComponentType | {view: ComponentType; path?: string; now?: string};
type ScreenModule = {screens: Record<string, ScreenFixture>};
type ShowOptions = {night?: boolean};
type Harness = {
  show: (id: string, options?: ShowOptions) => boolean;
  lineScreenGroups: Record<string, string[]>;
};

const modules = import.meta.glob<ScreenModule>('./screens/*.tsx', {eager: true});
const paths: Record<string, string> = {day: '/', bar: '/', needs: '/proposals', calendar: '/calendar', tasks: '/tasks', goals: '/goals'};
const fixtures = new Map<string, {view: ComponentType; path: string; now?: string}>();
const groups: Record<string, string[]> = {};
for (const [file, module] of Object.entries(modules).sort(([a], [b]) => a.localeCompare(b))) {
  const area = file.slice(file.lastIndexOf('/') + 1, -4);
  groups[area] = [];
  for (const [id, entry] of Object.entries(module.screens)) {
    if (fixtures.has(id) || id === '__frame') throw new Error('Screen fixture identifiers must be unique');
    const fixture = typeof entry === 'object' && 'view' in entry ? entry : {view: entry as ComponentType};
    fixtures.set(id, {...fixture, path: fixture.path ?? paths[area] ?? '/'});
    groups[area].push(id);
  }
}

function EmptyFrame() {
  return <LinePage label="Empty page"><PageHead title="Empty page"/></LinePage>;
}
fixtures.set('__frame', {view: EmptyFrame, path: '/'});

// Freeze only the civil clock. Timers and animation frames still run normally.
const NativeDate = Date;
let clock = NativeDate.parse('2026-12-23T09:41:00+05:30');
const FixtureDate = function (...args: unknown[]) {
  return new.target ? Reflect.construct(NativeDate, args.length ? args : [clock], new.target) : new NativeDate(clock).toString();
} as unknown as DateConstructor;
Object.setPrototypeOf(FixtureDate, NativeDate);
Object.defineProperty(FixtureDate, 'prototype', {value: NativeDate.prototype});
FixtureDate.now = () => clock;
window.Date = FixtureDate;

const host = document.body.appendChild(document.createElement('div'));
host.className = 'v7-shell';
const root = createRoot(host);
const client = new QueryClient({defaultOptions: {queries: {retry: false, staleTime: Infinity}, mutations: {retry: false}}});
try { sessionStorage.setItem('lemma.demo', '1'); } catch { /* The pure fixture views do not need persisted data. */ }

const show: Harness['show'] = (id, {night = false} = {}) => {
  const fixture = fixtures.get(id);
  if (!fixture) return false;
  clock = NativeDate.parse(fixture.now ?? '2026-12-23T09:41:00+05:30');
  if (!Number.isFinite(clock)) throw new Error('Screen fixture clock must be an ISO instant');
  flushSync(() => root.render(null));
  client.clear();
  document.documentElement.dataset.colourTheme = night ? 'warm-graphite' : 'warm-paper';
  document.body.dataset.v8Theme = night ? 'warm-graphite' : 'warm-paper';
  document.documentElement.style.colorScheme = night ? 'dark' : 'light';
  host.dataset.screen = id;
  const View = fixture.view;
  flushSync(() => root.render(<QueryClientProvider client={client}>
    <MemoryRouter initialEntries={[fixture.path]}><View/><LineFrame capture={
      <button type="button" className="ln-bar-clip" aria-label="Add a photo or file" data-part="bar-clip"><Icon name="clip"/></button>
    }/></MemoryRouter>
  </QueryClientProvider>));
  window.scrollTo(0, 0);
  return true;
};

Object.assign(window, {show, lineScreenGroups: groups} satisfies Harness);
