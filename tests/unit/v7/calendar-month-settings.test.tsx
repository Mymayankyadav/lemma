import {defaultScheduler, notifyManager, QueryClient, QueryClientProvider} from '@tanstack/react-query';
import {act} from 'react';
import {createRoot} from 'react-dom/client';
import {MemoryRouter, Route, Routes} from 'react-router';
import {expect, it, vi} from 'vitest';
import {getMode} from '../../../src/data/mode';
import {setStudyApiForTests} from '../../../src/data/study';
import {emptyStudyApi, type CalendarBlockRecord, type StudyRange} from '../../../src/data/study/contract';
import V7CalendarDay from '../../../src/features/calendar/v7/V7CalendarDay';

const getSettings = vi.hoisted(() => vi.fn());
vi.mock('../../../src/data', async importOriginal => ({
  ...await importOriginal<typeof import('../../../src/data')>(),
  getApi: () => ({getHome: async () => ({projects: []}), getSettings}),
}));
vi.mock('../../../src/data/adaptive/atlas-api', () => ({useAtlasModel: () => ({data: null})}));
vi.mock('../../../src/features/calendar/deadlines/load', () => ({
  loadCalendarDues: async () => ({deadlines: [], topics: []}),
}));
vi.mock('../../../src/features/planner/readTasks', () => ({readTasks: async () => []}));

it('loads the newly visible Month block when the saved week start arrives', async () => {
  const settings = {timeZone: 'UTC', weekStart: 0};
  let resolveSettings!: (value: typeof settings) => void;
  getSettings.mockReturnValue(new Promise<typeof settings>(resolve => { resolveSettings = resolve; }));

  const block: CalendarBlockRecord = {
    id: 'march-reading', title: 'Reading', kind: 'study', status: 'planned', version: 1, timeZone: 'UTC',
    startsAt: '2026-03-29T09:00:00.000Z', endsAt: '2026-03-29T10:00:00.000Z',
  };
  const listCalendarBlocks = vi.fn(async ({start, end}: StudyRange) => {
    const overlapsRange = Date.parse(block.startsAt) < Date.parse(end) && Date.parse(block.endsAt) > Date.parse(start);
    return overlapsRange ? [block] : [];
  });
  setStudyApiForTests({...emptyStudyApi(getMode()), listCalendarBlocks});

  // Keep the browser's fallback zone and the saved zone the same.
  const originalOptions = Intl.DateTimeFormat.prototype.resolvedOptions;
  const dateTimeOptions = vi.spyOn(Intl.DateTimeFormat.prototype, 'resolvedOptions')
    .mockImplementation(function (this: Intl.DateTimeFormat) {
      return {...originalOptions.call(this), timeZone: 'UTC'};
    });
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
  notifyManager.setScheduler(queueMicrotask);
  const host = document.body.appendChild(document.createElement('div'));
  const root = createRoot(host);
  const queries = new QueryClient({defaultOptions: {queries: {gcTime: 0, retry: false}}});
  const cell = (date: string) => host.querySelector(`button[data-month-day="${date}"]`);

  try {
    await act(async () => root.render(
      <QueryClientProvider client={queries}>
        <MemoryRouter initialEntries={['/calendar?view=month&date=2026-04-01']}>
          <Routes><Route path="/calendar" element={<V7CalendarDay/>}/></Routes>
        </MemoryRouter>
      </QueryClientProvider>,
    ));
    await act(async () => { await vi.dynamicImportSettled(); });
    expect(cell('2026-03-30')).not.toBeNull();
    expect(getSettings).toHaveBeenCalled();
    expect(listCalendarBlocks).toHaveBeenNthCalledWith(1, {
      start: '2026-03-30T00:00:00.000Z', end: '2026-05-04T00:00:00.000Z',
    });
    expect(cell('2026-03-29')).toBeNull();

    await act(async () => { resolveSettings(settings); });
    expect(cell('2026-03-29')?.getAttribute('aria-label')).toMatch(/^Sunday, March 29(?:, today)?, 1 block$/);
    expect(listCalendarBlocks).toHaveBeenCalledWith({
      start: '2026-03-29T00:00:00.000Z', end: '2026-05-03T00:00:00.000Z',
    });
  } finally {
    await act(async () => root.unmount());
    queries.clear();
    notifyManager.setScheduler(defaultScheduler);
    host.remove();
    dateTimeOptions.mockRestore();
    vi.unstubAllGlobals();
    setStudyApiForTests(null);
  }
});
