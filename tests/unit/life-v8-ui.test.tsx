import {readFileSync} from 'node:fs';
import {QueryClient, QueryClientProvider} from '@tanstack/react-query';
import {act, type ReactElement} from 'react';
import {createRoot, type Root} from 'react-dom/client';
import {MemoryRouter} from 'react-router';
import {afterEach, beforeEach, describe, expect, it, vi} from 'vitest';
import {dayKey} from '../../src/features/calendar/model';
import {nextLifeSnooze} from '../../src/data/life/rowActions';
import * as feed from '../../src/data/life/feed';
import {getMoneyApi} from '../../src/data/money/api';
import {getStudyApi, setStudyApiForTests} from '../../src/data/study';
import {emptyStudyApi} from '../../src/data/study/contract';
import {lifeSnoozeOptions} from '../../src/features/life/LifeActionSheets';
import Mail from '../../src/features/life/Mail';
import LifeActivity from '../../src/features/life/Page';
import ProgressV7 from '../../src/features/insights/v7/ProgressV7';
import {getApi} from '../../src/data';
import LifeMoney from '../../src/features/life/Money';
import LifeMemory from '../../src/features/life/memory/Page';
import {loadMemories, listMemoryProposals} from '../../src/features/life/memory/memories';
import {saveLifeAction} from '../../src/data/life/createAction';
import {SavedLifeCalendar} from '../../src/features/life/SavedCalendar';
import {WeeklyBriefV8} from '../../src/features/life/brief/View';
import {getGoalApi, setGoalApiForTests} from '../../src/data/study-goals';
import {SnackbarProvider} from '../../src/ui/v8';
import LifeWeb from '../../src/features/life/web/Page';
import {listCollections} from '../../src/features/life/web/collections';
import * as moneyLock from '../../src/features/money/appLock';

const now = new Date('2026-12-08T08:00:00Z');

let root: Root;
let host: HTMLDivElement;
let queries: QueryClient;

async function settle(milliseconds = 10) {
  await act(async () => {await vi.advanceTimersByTimeAsync(milliseconds);});
}

async function renderLife(path: string, surface: ReactElement) {
  await act(async () => {
    root.render(<QueryClientProvider client={queries}>
      <MemoryRouter initialEntries={[path]}>{surface}</MemoryRouter>
    </QueryClientProvider>);
  });
  await settle();
}

function renderMail() {
  return renderLife('/life/mail', <Mail/>);
}

function row(title: string) {
  return host.querySelector<HTMLButtonElement>(`button[aria-label="Actions for ${title}"]`)?.closest('.v8-list-row');
}

function dialog(title: string) {
  return [...document.querySelectorAll('dialog[open]')]
    .find(element => element.querySelector('h2')?.textContent === title);
}

function button(container: ParentNode, label: string) {
  const control = [...container.querySelectorAll<HTMLButtonElement>('button')].find(item => item.textContent?.trim() === label);
  if (!control) throw new Error(`Button ${label} is missing`);
  return control;
}

async function click(control: HTMLElement) {
  await act(async () => {
    control.dispatchEvent(new MouseEvent('click', {bubbles: true, cancelable: true, detail: 1}));
  });
  await settle();
}

function pointer(target: Element, event: string, x: number, y = 100) {
  target.dispatchEvent(new PointerEvent(event, {
    pointerId: 1, isPrimary: true, pointerType: 'touch', button: 0,
    clientX: x, clientY: y, bubbles: true, cancelable: true,
  }));
}

async function swipe(title: string, dx: number) {
  const target = row(title)!.querySelector('.v8-list-main')!;
  await act(async () => {
    pointer(target, 'pointerdown', 160);
    pointer(target, 'pointermove', 160 + dx);
    pointer(target, 'pointerup', 160 + dx);
  });
  await settle();
}

beforeEach(() => {
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
  vi.useFakeTimers({now});
  window.history.replaceState(null, '', '/?demo=1&flags=life,v8Look');
  document.documentElement.setAttribute('data-v8', '');
  host = document.createElement('div');
  document.body.append(host);
  root = createRoot(host);
  queries = new QueryClient({defaultOptions: {queries: {retry: false, gcTime: Infinity, networkMode: 'always'}}});
  queries.setQueryData(['settings'], {timeZone: 'UTC'});
});

afterEach(async () => {
  await act(async () => root.unmount());
  queries.clear();
  setGoalApiForTests(null);
  setStudyApiForTests(null);
  host.remove();
  document.documentElement.removeAttribute('data-v8');
  window.history.replaceState(null, '', '/');
  localStorage.clear();
  sessionStorage.clear();
  vi.useRealTimers();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

describe('Life landing settles once', () => {
  it.each([false, true])('waits for the important-mail count before rendering activity (v12=%s)', async v12 => {
    if (v12) window.history.replaceState(null, '', '/?demo=1&flags=life,v8Look,v12Look');
    let finish!: (rows: Awaited<ReturnType<typeof feed.listMail>>) => void;
    vi.spyOn(feed, 'listMail').mockImplementationOnce(() => new Promise(resolve => {finish = resolve;}));
    await renderLife('/life', <LifeActivity/>);
    expect(host.querySelector('#life-needs-you')).toBeNull();
    expect(host.querySelector('#life-this-week')).toBeNull();
    expect(host.textContent).not.toContain('You’re caught up.');
    expect(host.querySelector('.v8-skeleton')?.textContent).toContain('Loading Life activity');
    await act(async () => finish([]));
    await settle();
    expect(host.querySelector('#life-needs-you')).not.toBeNull();
    expect(host.querySelector('.v8-skeleton')).toBeNull();
    if (v12) expect(host.querySelector('[aria-label="Life sections"] a[aria-label="Mail"]')?.textContent).toContain('0 important messages');
  });

  it('shows one retryable error instead of an incomplete V12 landing', async () => {
    window.history.replaceState(null, '', '/?demo=1&flags=life,v8Look,v12Look');
    vi.spyOn(feed, 'listMail').mockRejectedValueOnce(new Error('Mail unavailable'));
    await renderLife('/life', <LifeActivity/>);
    expect(host.textContent).toContain('Some activity could not be loaded');
    expect(host.querySelector('#life-needs-you')).toBeNull();
    expect(host.querySelector('[aria-label="Life sections"] a[aria-label="Mail"]')?.textContent).toContain('Important message count unavailable');
    await click(button(host, 'Retry'));
    expect(host.querySelector('#life-needs-you')).not.toBeNull();
    expect(host.querySelector('[aria-label="Life sections"]')).not.toBeNull();
  });
});

describe('Progress landing query state', () => {
  it.each([false, true])('shows a retryable Learning error instead of an endless skeleton (v12=%s)', async v12 => {
    if (v12) window.history.replaceState(null, '', '/?demo=1&flags=life,v8Look,v12Look');
    const read = vi.spyOn(getApi(), 'getInsightData').mockRejectedValue(new Error('Insights unavailable'));
    await renderLife('/insights?tab=learning', <ProgressV7/>);
    expect(host.querySelector('.v7-progress-error')?.textContent).toContain('didn’t load');
    expect(host.textContent).not.toContain('No reviews yet');
    const calls = read.mock.calls.length;
    await click(button(host.querySelector('.v7-progress-error')!, 'Retry'));
    expect(read.mock.calls.length).toBeGreaterThan(calls);
  });
});

describe('v8 Life mail actions', () => {
  it('renders the full pending Memory count and its inline Review independently of newer capture rows', async () => {
    const key = ['life-needs-review', true, 'v8'];
    queries.setQueryDefaults(key, {staleTime: Infinity});
    queries.setQueryData(key, {memoryCount: 13, collectionCount: 14, otherCount: 12, items: [
      ...Array.from({length: 10}, (_, i) => ({id: 'capture' + i, title: 'New capture ' + i, kind: 'capture'})),
      {id: 'older-memory', title: 'Earlier memory suggestion', kind: 'memory'},
    ]});
    await renderLife('/life', <LifeActivity/>);
    expect(host.querySelector('nav[aria-label="Life pages"] a[aria-label="Memory"]')?.textContent).toBe('Memory13');
    const memory = [...host.querySelectorAll('.life-v8-inline-row')].find(item => item.textContent?.includes('Earlier memory suggestion'));
    expect(memory?.querySelector('a')?.getAttribute('href')).toBe('/life/memory');
    expect(host.textContent).toContain('Review all pending items');
  });

  it('commits swipe Done and restores the indexed row with Undo', async () => {
    await renderMail();
    expect(row('Problem set 6')).toBeTruthy();
    await swipe('Problem set 6', 89);
    expect(row('Problem set 6')).toBeUndefined();
    expect(host.querySelector('.v8-snackbar')?.textContent).toContain('Marked done');
    expect(row('Algebraic topology seminar')).toBeTruthy();
    await click(button(host, 'Undo'));
    expect(row('Problem set 6')).toBeTruthy();
  });

  it.each([89, -89])('keeps a %s-pixel touch swipe when implicit capture transfers from the label', async distance => {
    await renderMail();
    const title = 'Problem set 6';
    const gesture = row(title)!.closest<HTMLElement>('.life-v8-gesture')!;
    const label = row(title)!.querySelector('.v8-list-title')!;
    gesture.setPointerCapture = vi.fn();
    gesture.hasPointerCapture = () => true;
    // Losing the container's own capture still cancels the operation.
    await act(async () => {
      pointer(label, 'pointerdown', 160);
      pointer(label, 'pointermove', 160 + distance);
      pointer(gesture, 'lostpointercapture', 160 + distance);
      pointer(gesture, 'pointerup', 160 + distance);
    });
    await settle();
    expect(row(title)).toBeTruthy();
    expect(dialog('Snooze')).toBeUndefined();
    expect(host.querySelector('.v8-snackbar')?.textContent ?? '').not.toContain('Marked done');

    await act(async () => {
      pointer(label, 'pointerdown', 160);
      pointer(label, 'pointermove', 160 + distance);
      pointer(label, 'lostpointercapture', 160 + distance);
      pointer(gesture, 'pointerup', 160 + distance);
    });
    await settle();
    expect(gesture.setPointerCapture).toHaveBeenCalledWith(1);
    if (distance < 0) {
      const chooser = dialog('Snooze');
      expect(chooser).toBeTruthy();
      const tomorrow = [...chooser!.querySelectorAll('button')].find(item => item.querySelector('span')?.textContent === 'Tomorrow')!;
      await click(tomorrow);
    }
    expect(row(title)).toBeUndefined();
    await click(button(host, 'Undo'));
    expect(row(title)).toBeTruthy();
  });

  it('chooses Snooze before applying it and restores the item exactly when it is due', async () => {
    await renderMail();
    await swipe('Notebook delivery', -89);
    expect(dialog('Snooze')).toBeTruthy();
    expect(row('Notebook delivery')).toBeTruthy();
    expect(host.querySelector('.v8-snackbar')?.textContent).not.toContain('Snoozed');
    const tomorrow = [...dialog('Snooze')!.querySelectorAll('button')].find(item => item.querySelector('span')?.textContent === 'Tomorrow')!;
    await click(tomorrow);
    expect(row('Notebook delivery')).toBeUndefined();
    expect(host.querySelector('.v8-snackbar')?.textContent).toMatch(/Snoozed until tomorrow/i);
    expect(await nextLifeSnooze(true)).toBe('2026-12-09T09:00:00.000Z');
    const wake = Date.parse('2026-12-09T09:00:00Z');
    await settle(wake - Date.now() - 1);
    expect(row('Notebook delivery')).toBeUndefined();
    await settle(20);
    expect(row('Notebook delivery')).toBeTruthy();
  });

  it('schedules defaults in the owner’s zone across daylight saving', () => {
    expect(lifeSnoozeOptions(new Date('2026-11-01T01:00:00Z'), 'America/New_York').choices).toEqual([
      '2026-11-01T03:59:00.000Z',
      '2026-11-01T14:00:00.000Z',
      '2026-11-07T14:00:00.000Z',
    ]);
  });

  it('bounds a provider Snooze by retention and labels an early wake honestly', () => {
    const now = new Date('2026-12-08T08:00:00Z');
    const options = (expiry: string) => lifeSnoozeOptions(now, 'UTC', Date.parse(expiry));
    expect(options('2026-12-14T12:00:00Z')).toEqual({
      choices: ['2026-12-08T11:00:00.000Z', '2026-12-09T09:00:00.000Z', '2026-12-14T11:00:00.000Z'],
      retentionLimited: true, beforeNextWeek: false,
    });
    expect(options('2026-12-12T12:00:00Z')).toMatchObject({retentionLimited: true, beforeNextWeek: true});
    expect(options('2026-12-08T08:15:00Z').choices[2]).toBeNull();
  });

  it('opens the same menu by long press and keyboard and makes a real calendar block with Undo', async () => {
    await renderMail();
    const title = 'Algebraic topology seminar';
    const target = row(title)!.querySelector<HTMLButtonElement>('.v8-list-main')!;
    await act(async () => pointer(target, 'pointerdown', 160));
    await settle(510);
    expect(host.querySelector('[role="menu"]')?.getAttribute('aria-label')).toBe(`Actions for ${title}`);
    await act(async () => pointer(target, 'pointerup', 160));
    await click(button(host.querySelector('[role="menu"]')!, 'Add to calendar'));
    const sheet = dialog('Add to calendar')!;
    expect(sheet.querySelector<HTMLInputElement>('label:has(input[type="text"]) input')?.value).toBe(title);
    expect([...sheet.querySelectorAll<HTMLInputElement>('input')].map(field => field.value)).toContain('Room 327');
    const date = sheet.querySelector<HTMLInputElement>('input[type="date"]')!.value;
    const range = {start: date + 'T00:00:00Z', end: '2026-12-10T00:00:00Z'};
    expect(dayKey(new Date(range.start), 'UTC')).toBe(date);
    const api = getStudyApi();
    await act(async () => {
      expect((await api.listCalendarBlocks(range)).some(block => block.title === title)).toBe(false);
    });
    await click(button(sheet, 'Add to calendar'));
    await vi.waitFor(async () => {
      await settle();
      expect(dialog('Add to calendar')).toBeUndefined();
    });
    expect(host.querySelector('.v8-snackbar')?.textContent).toContain('Added to calendar');
    expect((await api.listCalendarBlocks(range)).some(block => block.title === title)).toBe(true);
    await click(button(host, 'Undo'));
    await vi.waitFor(async () => {
      await settle();
      expect((await api.listCalendarBlocks(range)).some(block => block.title === title)).toBe(false);
    });
    await act(async () => {
      target.focus();
      target.dispatchEvent(new KeyboardEvent('keydown', {key: 'F10', shiftKey: true, bubbles: true, cancelable: true}));
    });
    expect([...host.querySelectorAll('[role="menuitem"]')].map(action => action.textContent))
      .toEqual(['Done', 'Snooze', 'Dismiss', 'Add as task', 'Add to calendar', 'Open']);
  });

  it('keeps cached mail offline and disables writes while preserving Open', async () => {
    await renderMail();
    vi.spyOn(navigator, 'onLine', 'get').mockReturnValue(false);
    await act(async () => window.dispatchEvent(new Event('offline')));
    expect(host.querySelector('.v8-banner')?.textContent).toContain('Offline');
    expect(row('Problem set 6')).toBeTruthy();
    const trigger = host.querySelector<HTMLButtonElement>('button[aria-label="Actions for Problem set 6"]')!;
    await click(trigger);
    const menu = host.querySelector('[role="menu"]')!;
    expect(button(menu, 'Done').disabled).toBe(true);
    expect(button(menu, 'Snooze').disabled).toBe(true);
    expect(button(menu, 'Open').disabled).toBe(false);
    await click(button(menu, 'Open'));
    expect(host.querySelector('h2.life-v8-title')?.textContent).toBe('Problem set 6');
    expect(host.querySelector('.v8-banner')?.textContent).toContain('message already loaded');
  });

  it('shows one action when the mail index is empty', async () => {
    window.history.replaceState(null, '', '/?demo=first-use&flags=life,v8Look');
    await renderMail();
    const empty = host.querySelector('.life-v8-empty');
    expect(empty?.textContent).toContain('No indexed mail');
    expect(empty?.querySelectorAll('a,button')).toHaveLength(1);
    expect(host.querySelectorAll('.v8-list-row')).toHaveLength(0);
  });

  it('maintains the legacy mail path when v8Look is off', async () => {
    window.history.replaceState(null, '', '/?demo=1&flags=life,-v8Look');
    document.documentElement.removeAttribute('data-v8');
    await renderMail();
    expect(host.querySelector('h1')?.textContent).toBe('Life · Mail');
    expect(host.querySelector('button[aria-label="Add Algebraic topology seminar to calendar"]')).toBeTruthy();
    expect(host.querySelector('.v8-list-row')).toBeNull();
    // The header reads Home lazily. Finish that request while Mail's flag settings still apply. A query's promise
    // exists only while it is in flight; on a busy runner the demo request can already have finished, so read its data.
    const home = queries.getQueryCache().find({queryKey: ['home'], exact: true});
    expect(home).toBeDefined();
    await expect(home!.promise ?? Promise.resolve(home!.state.data)).resolves.toMatchObject({pendingProposals: expect.any(Number)});
  });
});

describe('v8 Life Money glance', () => {
  beforeEach(() => window.history.replaceState(null, '', '/?demo=1&flags=life,v8Look,money'));

  it('reads two upcoming bills and conceals their amounts again after ten seconds', async () => {
    await renderLife('/life/money', <LifeMoney/>);
    const rows = [...host.querySelectorAll('.life-v8-bill')];
    expect(rows.map(bill => bill.querySelector('strong')?.textContent)).toEqual(['Electricity', 'Mobile']);
    expect(rows.every(bill => bill.querySelector('a')?.getAttribute('href') === '/money/bills')).toBe(true);
    expect([...host.querySelectorAll('a')].some(link => link.textContent === 'Open Money' &&
      link.getAttribute('href') === '/money')).toBe(true);
    expect(host.textContent).not.toContain('₹1,240');
    await click(host.querySelector<HTMLButtonElement>('button[aria-label="Show amounts for 10 seconds"]')!);
    expect(host.textContent).toContain('₹1,240');
    expect(host.textContent).toContain('₹349');
    await settle(9_900);
    expect(host.textContent).toContain('₹1,240');
    await settle(200);
    expect(host.textContent).not.toContain('₹1,240');
    expect(host.textContent).not.toContain('₹349');
  });

  it('keeps Money locked and offers one action without reading the Money snapshot', async () => {
    vi.spyOn(moneyLock, 'useMoneyLocked').mockReturnValue(true);
    const snapshot = vi.spyOn(getMoneyApi(), 'snapshot');
    await renderLife('/life/money', <LifeMoney/>);
    expect(snapshot).not.toHaveBeenCalled();
    const empty = host.querySelector('.life-v8-empty')!;
    expect(empty.textContent).toContain('Money is locked');
    expect(empty.querySelectorAll('a,button')).toHaveLength(1);
    expect(empty.querySelector('a')?.getAttribute('href')).toBe('/money');
    expect(host.querySelector('.life-v8-bill')).toBeNull();
  });

  it('offers one route to the Money workspace when there are no upcoming bills', async () => {
    window.history.replaceState(null, '', '/?demo=first-use&flags=life,v8Look,money');
    await renderLife('/life/money', <LifeMoney/>);
    const empty = host.querySelector('.life-v8-empty')!;
    expect(empty.textContent).toContain('No upcoming bills');
    expect(empty.querySelectorAll('a,button')).toHaveLength(1);
    expect(empty.querySelector('a')?.getAttribute('href')).toBe('/money/bills');
  });
});

describe('v8 saved Life content', () => {
  const reading = 'Analysis reading list';
  const first = 'Sequences and limits';
  const second = 'Compactness notes';
  const memory = 'A note on limits';

  async function renderCollection() {
    localStorage.setItem('lemma.example.life-collections.v1', JSON.stringify([{
      id: 'reading-list', title: reading, rows: [
        {position: 1, title: first, url: 'https://arxiv.org/abs/2601.00001', note: 'Course reading'},
        {position: 3, title: second, url: 'https://www.imsc.res.in/notes', note: 'Seminar preparation'},
      ],
    }]));
    await renderLife('/life/web', <LifeWeb/>);
    const entry = [...host.querySelectorAll<HTMLButtonElement>('.v8-list-main')].find(control => control.textContent?.includes(reading))!;
    await click(entry);
  }

  it.each([true, false])('opens the collection named by a search hit beyond the first page (v8=%s)', async v8 => {
    window.history.replaceState(null, '', '/?demo=1&flags=life,' + (v8 ? 'v8Look' : '-v8Look'));
    const records = Array.from({length: 25}, (_, i) => ({id: 'list-' + i, title: 'Collection ' + i,
      rows: [{position: 1, title: 'Reference ' + i, url: null, note: ''}]}));
    localStorage.setItem('lemma.example.life-collections.v1', JSON.stringify(records));
    await renderLife('/life/web?collection=list-24', <LifeWeb/>);
    expect(host.textContent).toContain('Collection 24');
    expect(host.textContent).toContain('Reference 24');
    expect(host.textContent).not.toContain('Collection 0');
    if (v8) {
      expect(host.querySelector('[aria-label="Web collection"]')).toBeTruthy();
      await click(host.querySelector<HTMLButtonElement>('button[aria-label="Back"]')!);
      expect(host.textContent).toContain('Collection 0');
    }
  });

  async function storedReferences() {
    return (await listCollections(true, 0, true))[0].rows.map(item => [item.position, item.title]);
  }

  it('keeps collection details and their reference count current through removal and Undo', async () => {
    await renderCollection();
    const details = () => host.querySelector('[aria-labelledby="life-collection-details"]');
    const count = () => [...(details()?.querySelectorAll('dl > div') ?? [])]
      .find(value => value.querySelector('dt')?.textContent === 'References')?.querySelector('dd')?.textContent;
    expect(details()?.textContent).toContain('Collection details');
    expect(count()).toBe('2');
    await swipe(first, -89);
    expect(count()).toBe('1');
    await click(button(host, 'Undo'));
    expect(count()).toBe('2');
  });

  it('opens a saved memory by tapping its row and undoes the persisted edit', async () => {
    await renderLife('/life/memory', <LifeMemory/>);
    const [before] = await loadMemories(true, 0, true);
    await click(row(memory)!.querySelector<HTMLButtonElement>('.v8-list-main')!);
    const editor = dialog('Edit memory')!;
    const title = editor.querySelector('input')!;
    expect(title.value).toBe(memory);
    await act(async () => {
      Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!.call(title, 'Limits notes');
      title.dispatchEvent(new Event('input', {bubbles: true}));
    });
    await click(button(editor, 'Save changes'));
    expect(dialog('Edit memory')).toBeUndefined();
    expect(row('Limits notes')).toBeTruthy();
    expect((await loadMemories(true, 0, true))[0]).toMatchObject({id: before.id, title: 'Limits notes', body: before.body});
    await click(button(host, 'Undo'));
    expect(row(memory)).toBeTruthy();
    expect((await loadMemories(true, 0, true))[0]).toMatchObject({id: before.id, title: before.title, body: before.body});
  });

  it.each(['', '  '])('preserves an existing 8000-character Unicode body during a title-only edit, with surrounding %j', async padding => {
    const body = padding + '🙂' + 'a'.repeat(7999) + padding;
    localStorage.setItem('lemma.example.life-memories.v1', JSON.stringify({categories: [], memories: [
      {id: 'unicode-memory', title: 'Unicode notes', body, category_id: null},
    ]}));
    await renderLife('/life/memory', <LifeMemory/>);
    await click(row('Unicode notes')!.querySelector<HTMLButtonElement>('.v8-list-main')!);
    const editor = dialog('Edit memory')!;
    expect(editor.querySelector('textarea')!.value).toBe(body);
    const title = editor.querySelector('input')!;
    await act(async () => {
      Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!.call(title, 'Renamed Unicode notes');
      title.dispatchEvent(new Event('input', {bubbles: true}));
    });
    await click(button(editor, 'Save changes'));
    expect(dialog('Edit memory')).toBeUndefined();
    expect((await loadMemories(true, 0, true))[0]).toMatchObject({title: 'Renamed Unicode notes', body});
    await click(button(host, 'Undo'));
    expect((await loadMemories(true, 0, true))[0]).toMatchObject({title: 'Unicode notes', body});
  });

  it('does not claim a categorized memory is private while its category access is unavailable', async () => {
    localStorage.setItem('lemma.example.life-memories.v1', JSON.stringify({categories: [], memories: [
      {id: 'access-memory', title: 'Shared notes', body: 'Saved text', category_id: 'shared'},
    ]}));
    await renderLife('/life/memory', <LifeMemory/>);
    expect(row('Shared notes')?.textContent).toContain('Chat access unavailable');
    expect(row('Shared notes')?.textContent).not.toContain('Only you');
    await act(async () => {queries.setQueryData(['life-memory-categories', true], [{id: 'shared', label: 'Study', chat_readable: true}]);});
    await settle();
    expect(row('Shared notes')?.textContent).toContain('Chats can read this');
    await act(async () => {queries.setQueryData(['life-memory-categories', true], [{id: 'shared', label: 'Study', chat_readable: false}]);});
    await settle();
    expect(row('Shared notes')?.textContent).toContain('Only you');
  });

  it('finds a saved collection beyond the first page without loading earlier unrelated pages', async () => {
    localStorage.setItem('lemma.example.life-collections.v1', JSON.stringify(Array.from({length: 25}, (_, i) =>
      ({id: 'collection' + i, title: i === 24 ? 'Unique theorem collection' : 'Other collection ' + i, rows: []}))));
    await renderLife('/life/web', <LifeWeb/>);
    expect(host.textContent).not.toContain('Unique theorem collection');
    const search = host.querySelector('input[type="search"]')!;
    await act(async () => {
      Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!.call(search, 'Unique theorem');
      search.dispatchEvent(new Event('input', {bubbles: true}));
    });
    await settle();
    expect(host.textContent).toContain('Unique theorem collection');
    expect(host.textContent).not.toContain('No matching collections');
    expect(host.textContent).not.toContain('Other collection 0');
  });

  it('deletes a saved memory from the long-press menu and restores it with Undo', async () => {
    await renderLife('/life/memory', <LifeMemory/>);
    const trigger = row(memory)!.querySelector<HTMLButtonElement>('.v8-list-main')!;
    await act(async () => pointer(trigger, 'pointerdown', 160));
    await settle(510);
    await act(async () => pointer(trigger, 'pointerup', 160));
    await click(trigger);
    expect(dialog('Edit memory')).toBeUndefined();
    const menu = host.querySelector('[role="menu"]')!;
    await click(button(menu, 'Delete memory'));
    expect(row(memory)).toBeUndefined();
    expect(await loadMemories(true, 0, true)).toEqual([]);
    await click(button(host, 'Undo'));
    expect(row(memory)).toBeTruthy();
    expect((await loadMemories(true, 0, true))[0].title).toBe(memory);
    const restored = row(memory)!.querySelector<HTMLButtonElement>('.v8-list-main')!;
    await act(async () => restored.dispatchEvent(new KeyboardEvent('keydown', {key: 'F10', shiftKey: true, bubbles: true, cancelable: true})));
    expect(host.querySelector('[role="menu"]')?.textContent).toContain('Delete memory');
  });

  it('reorders references with the keyboard, starts at the first link, and undoes the persisted order', async () => {
    await renderCollection();
    const grip = host.querySelector<HTMLButtonElement>(`[aria-label="Reorder ${first}"]`)!;
    await act(async () => {
      grip.focus();
      grip.dispatchEvent(new KeyboardEvent('keydown', {key: 'ArrowDown', bubbles: true, cancelable: true}));
    });
    await settle();
    expect(await storedReferences()).toEqual([[1, second], [3, first]]);
    expect(document.activeElement?.getAttribute('aria-label')).toBe(`Reorder ${first}`);
    const start = host.querySelector<HTMLButtonElement>('.life-collection-start button')!;
    expect(start.textContent).toContain('www.imsc.res.in');
    await click(start);
    const guard = dialog('Open external link')!;
    expect(guard.querySelector('a')?.href).toBe('https://www.imsc.res.in/notes');
    await click(button(guard, 'Cancel'));
    await click(button(host, 'Undo'));
    expect(await storedReferences()).toEqual([[1, first], [3, second]]);
  });

  it('persists reference reading and preparation status through confirmed opening, reorder and Undo', async () => {
    await renderCollection();
    const read = async (title: string) => (await listCollections(true, 0, true))[0].rows.find(item => item.title === title)!;
    const original = await read(first);
    const trigger = row(first)!.querySelector<HTMLButtonElement>('.life-workspace-link')!;
    const navigate = vi.spyOn(HTMLAnchorElement.prototype, 'click').mockImplementation(() => {});
    expect(row(first)!.textContent).toContain('Unread');
    await click(trigger);
    await click(button(dialog('Open external link')!, 'Cancel'));
    expect(navigate).not.toHaveBeenCalled();
    expect((await read(first)).read_at).toBeUndefined();
    await click(trigger);
    await click(button(dialog('Open external link')!, 'Open link'));
    expect(navigate).toHaveBeenCalledTimes(1);
    expect((await read(first)).read_at).toEqual(expect.any(String));
    expect(row(first)!.textContent).not.toContain('Unread');
    expect(row(second)!.textContent).toContain('Unread');

    const grip = host.querySelector<HTMLButtonElement>(`[aria-label="Reorder ${first}"]`)!;
    await act(async () => grip.dispatchEvent(new KeyboardEvent('keydown', {key: 'ArrowDown', bubbles: true, cancelable: true})));
    await settle();
    expect((await read(first)).position).toBe(3);
    const menuTrigger = row(first)!.querySelector<HTMLButtonElement>('button[aria-haspopup="menu"]')!;
    await click(menuTrigger);
    await click(button(host.querySelector('[role="menu"]')!, 'Mark prepared'));
    expect(row(first)!.textContent).toContain('Prepared');
    const prepared = await read(first);
    expect(prepared.prepared_at).toEqual(expect.any(String));
    await click(button(host, 'Undo'));
    expect(await read(first)).toMatchObject({position: 1, reference_id: original.reference_id,
      prepared_at: prepared.prepared_at, read_at: prepared.read_at});
  });

  it('swipes a reference away without activating its nested link and restores it with Undo', async () => {
    await renderCollection();
    const link = row(first)!.querySelector<HTMLButtonElement>('.life-workspace-link')!;
    await act(async () => {
      pointer(link, 'pointerdown', 160);
      pointer(link, 'pointermove', 72);
      pointer(link, 'pointerup', 72);
      link.dispatchEvent(new MouseEvent('click', {bubbles: true, cancelable: true, detail: 1}));
    });
    await settle();
    expect(dialog('Open external link')).toBeUndefined();
    expect(await storedReferences()).toEqual([[3, second]]);
    await click(button(host, 'Undo'));
    expect(await storedReferences()).toEqual([[1, first], [3, second]]);
    const restored = row(first)!.querySelector<HTMLButtonElement>('.life-workspace-link')!;
    await act(async () => restored.click());
    expect(dialog('Open external link')).toBeDefined();
  });

  it('drops a dragged reference into the selected slot', async () => {
    await renderCollection();
    const grip = host.querySelector<HTMLButtonElement>(`[aria-label="Reorder ${first}"]`)!;
    const descriptor = Object.getOwnPropertyDescriptor(document, 'elementFromPoint');
    Object.defineProperty(document, 'elementFromPoint', {configurable: true, value: () => row(second)});
    try {
      await act(async () => {
        pointer(grip, 'pointerdown', 160, 100);
        pointer(grip, 'pointermove', 160, 160);
      });
      expect(host.querySelector('[data-reorder-target]')?.getAttribute('data-position')).toBe('3');
      await act(async () => pointer(grip, 'pointerup', 160, 160));
      await settle();
      expect(await storedReferences()).toEqual([[1, second], [3, first]]);
    } finally {
      if (descriptor) Object.defineProperty(document, 'elementFromPoint', descriptor);
      else Reflect.deleteProperty(document, 'elementFromPoint');
    }
  });
});

describe('BUG2105 · mounted Life layout rules', () => {
  let style: HTMLStyleElement;

  beforeEach(() => {
    vi.stubGlobal('innerWidth', 390);
    vi.stubGlobal('innerHeight', 844);
    style = document.createElement('style');
    style.textContent = ['life-v8.css', 'web/life.css']
      .map(file => readFileSync('src/features/life/' + file, 'utf8')).join('\n');
    document.head.append(style);
    expect(style.sheet!.cssRules.length).toBeGreaterThan(0);
  });

  afterEach(() => style.remove());

  it('keeps counted Activity tabs on one non-wrapping row', async () => {
    await renderLife('/life/activity', <LifeActivity/>);
    const tabs = host.querySelector<HTMLElement>('nav[aria-label="Life pages"]')!;
    expect(tabs.querySelectorAll('a').length).toBeGreaterThanOrEqual(5);
    expect(tabs.querySelector('.life-v8-count')).toBeTruthy();
    expect(getComputedStyle(tabs).display).toBe('flex');
    expect(getComputedStyle(tabs).flexWrap).toBe('nowrap');
    expect(getComputedStyle(tabs).overflowX).toBe('auto');
  });

  it('anchors the deadline action row above the dock', async () => {
    await renderLife('/life/mail?message=deadline', <Mail/>);
    const footer = button(host, 'Done').parentElement!;
    expect(button(footer, 'Snooze')).toBeTruthy();
    expect(footer.querySelector('a')?.textContent).toContain('Ask Claude');
    expect(getComputedStyle(footer).position).toBe('sticky');
    expect(getComputedStyle(footer).insetBlockEnd).toContain('--dock-safe-area');
  });

  // Exercise the matching theme declarations here. Browser tests check painted
  // colors in both themes and measure the actual tab and footer geometry.
  function expectFieldBoundary(field: HTMLElement) {
    field.blur();
    const matching = [...style.sheet!.cssRules].filter((rule): rule is CSSStyleRule =>
      rule instanceof CSSStyleRule && field.matches(rule.selectorText));
    expect(matching.length).toBeGreaterThan(0);
    expect(matching.some(rule => rule.style.getPropertyValue('border').includes('1px solid var(--v8-control)'))).toBe(true);
    expect(matching.some(rule => rule.style.getPropertyValue('background') === 'var(--v8-card)')).toBe(true);
  }

  it('gives all three unfocused Memory fields a boundary and fill', async () => {
    await renderLife('/life/memory', <LifeMemory/>);
    await click(row('A note on limits')!.querySelector<HTMLButtonElement>('.v8-list-main')!);
    const fields = dialog('Edit memory')!.querySelectorAll<HTMLElement>('input, textarea, select');
    expect(fields).toHaveLength(3);
    fields.forEach(expectFieldBoundary);
  });

  it('gives unfocused Web search a boundary and fill', async () => {
    await renderLife('/life/web', <LifeWeb/>);
    expectFieldBoundary(host.querySelector<HTMLInputElement>('.life-web-filter input[type="search"]')!);
  });
});

describe('v8 Life review regressions', () => {
  it('shows one mail search area while retaining the app-bar search action', async () => {
    await renderMail();
    expect(host.querySelectorAll('input[type="search"]')).toHaveLength(1);
    expect(host.querySelector('.v8-universal-bar')).toBeNull();
    expect(host.querySelector('button[aria-label="Search"]')).toBeTruthy();
  });

  it('uses bundled site favicons for recent provider results', async () => {
    await renderLife('/life/web', <LifeWeb/>);
    for (const [title, provider] of [['Notes on compact spaces', 'arxiv'], ['Topology lecture series', 'youtube']]) {
      const result = row(title);
      expect(result, title).toBeTruthy();
      const favicon = result!.querySelector<HTMLImageElement>('img');
      expect(favicon?.getAttribute('src')).toContain(`${provider}.ico`);
      expect(favicon?.getAttribute('src')).not.toMatch(/^https?:/);
      expect(favicon?.getAttribute('alt')).toBe('');
    }
  });

  it('searches indexed subjects and sources in Mail with a clear empty state', async () => {
    await renderMail();
    const field = host.querySelector<HTMLInputElement>('input[type="search"]')!;
    async function search(value: string) {
      await act(async () => {
        Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!.call(field, value);
        field.dispatchEvent(new Event('input', {bubbles: true}));
      });
      await settle();
    }
    await search('topology');
    expect(row('Algebraic topology seminar')).toBeTruthy();
    expect(row('Problem set 6')).toBeUndefined();
    await search('unknown source');
    expect(host.textContent).toContain('No matching mail');
    await click(button(host, 'Clear search'));
    expect(row('Problem set 6')).toBeTruthy();
  });

  it.each([89, -89])('swipes a memory suggestion %s pixels and undoes the persisted decision', async distance => {
    await renderLife('/life/memory', <LifeMemory/>);
    const [proposal] = await listMemoryProposals(true);
    const before = await loadMemories(true, 0);
    await swipe(proposal.title, distance);
    expect(await listMemoryProposals(true)).toEqual([]);
    expect(host.querySelector('.life-memory-suggestion')).toBeNull();
    expect((await loadMemories(true, 0)).length).toBe(before.length + Number(distance > 0));
    await click(button(host, 'Undo'));
    expect(await listMemoryProposals(true)).toEqual([proposal]);
    expect(await loadMemories(true, 0)).toEqual(before);
    expect(row(proposal.title)).toBeTruthy();
  });

  it('offers web-result actions by long press and keyboard, keeps host confirmation, and undoes removal and collection append', async () => {
    localStorage.setItem('lemma.example.life-collections.v1', JSON.stringify([{id: 'reading', title: 'Reading collection',
      columns: [{name: 'Pages', key: 'pages', type: 'number'}], rows: []}]));
    await renderLife('/life/web', <LifeWeb/>);
    const title = 'Notes on compact spaces';
    const search = host.querySelector('input[type="search"]')!;
    await act(async () => {
      Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!.call(search, 'compact');
      search.dispatchEvent(new Event('input', {bubbles: true}));
    });
    await settle();
    expect(host.textContent).toContain('No matching collections');
    const link = row(title)!.querySelector<HTMLButtonElement>('.life-workspace-link')!;
    await act(async () => pointer(link, 'pointerdown', 160));
    await settle(510);
    await act(async () => pointer(link, 'pointerup', 160));
    await click(link);
    expect(dialog('Open external link')).toBeUndefined();
    expect([...host.querySelectorAll('[role="menuitem"]')].map(item => item.textContent))
      .toEqual(['Open in tab', 'Add to collection', 'Ask Claude', 'Remove']);
    await click(button(host.querySelector('[role="menu"]')!, 'Open in tab'));
    expect(dialog('Open external link')!.textContent).toContain('arxiv.org');
    await click(button(dialog('Open external link')!, 'Cancel'));
    await act(async () => {
      link.focus(); link.dispatchEvent(new KeyboardEvent('keydown', {key: 'F10', shiftKey: true, bubbles: true, cancelable: true}));
    });
    const open = vi.spyOn(window, 'open').mockReturnValue(null);
    await click(button(host.querySelector('[role="menu"]')!, 'Ask Claude'));
    expect(open).toHaveBeenCalledTimes(1);
    const [href, target, features] = open.mock.calls[0];
    const chat = new URL(String(href));
    expect([chat.origin, chat.pathname, target, features]).toEqual(['https://claude.ai', '/new', '_blank', 'noopener,noreferrer']);
    expect(chat.searchParams.get('q')).toBe('Help me decide how to use a web result in my study. Ask me for the link first.');
    await act(async () => {
      link.focus(); link.dispatchEvent(new KeyboardEvent('keydown', {key: 'F10', shiftKey: true, bubbles: true, cancelable: true}));
    });
    await click(button(host.querySelector('[role="menu"]')!, 'Add to collection'));
    await click(button(dialog('Add to collection')!, 'Reading collection'));
    expect((await listCollections(true, 0, true))[0].rows).toEqual([expect.objectContaining({title, url: 'https://arxiv.org/abs/0000.01234', data: {pages: null}})]);
    await click(button(host, 'Undo'));
    expect((await listCollections(true, 0, true))[0].rows).toEqual([]);
    await click(host.querySelector<HTMLButtonElement>(`button[aria-label="Actions for ${title}"]`)!);
    await click(button(host.querySelector('[role="menu"]')!, 'Remove'));
    expect(row(title)).toBeUndefined();
    await click(button(host, 'Undo'));
    expect(row(title)).toBeTruthy();
  });

  it('reads edited Calendar metadata from Life and opens the current entry through the Calendar edit route', async () => {
    await saveLifeAction('calendar', {title: 'Edited topology seminar', date: '2026-12-09', time: '14:30', durationMinutes: 60,
      place: 'Owner room 412', link: 'https://seminars.lemma.test/edited'}, 'UTC');
    await renderLife('/life?calendar=1', <SnackbarProvider><SavedLifeCalendar demo zone="UTC" offline={false}/></SnackbarProvider>);
    expect(host.textContent).toContain('Owner room 412');
    expect(host.textContent).toContain('Edited topology seminar');
    const open = host.querySelector<HTMLAnchorElement>('a[href^="/calendar?"]')!;
    expect(open.getAttribute('href')).toMatch(/^\/calendar\?view=day&date=2026-12-09&edit=.+/);
    await click(host.querySelector<HTMLButtonElement>('.life-workspace-link')!);
    expect(dialog('Open external link')!.querySelector('a')?.href).toBe('https://seminars.lemma.test/edited');
  });

  it('shows the actual zero-percent weekly goal and plans into the following week from Tuesday', async () => {
    setStudyApiForTests({...emptyStudyApi('demo'), listStudyEntries: async () => [], listCalendarBlocks: async () => []});
    await getGoalApi().createGoal({period: 'week', startDate: '2026-12-07', endDate: '2026-12-13', timeZone: 'UTC',
      targetMinutes: 360, subjectId: null, projectId: null});
    await renderLife('/life/weekly', <SnackbarProvider><WeeklyBriefV8/></SnackbarProvider>);
    await settle(50);
    expect(host.querySelector('[aria-label="Weekly study goal"]')?.textContent).toContain('0% of study goal');
    const plan = [...host.querySelectorAll<HTMLAnchorElement>('a')].find(link => link.textContent === 'Plan next week')!;
    expect(plan.getAttribute('href')).toBe('/calendar?view=week&date=2026-12-15');
    expect(host.querySelector('.life-week-chart-goal')).toBeTruthy();
    expect(host.textContent).toContain('Daily goal pace');
  });
});
