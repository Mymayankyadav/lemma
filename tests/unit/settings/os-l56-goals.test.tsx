import {act} from 'react';
import {createRoot, type Root} from 'react-dom/client';
import {MemoryRouter} from 'react-router';
import {notifyManager, QueryClient, QueryClientProvider} from '@tanstack/react-query';
import {afterEach, beforeEach, describe, expect, it, vi} from 'vitest';
import {createDemoGoalApi} from '../../../src/data/study-goals/demo';
import {setGoalApiForTests, type GoalApi, type GoalPage, type GoalRecord} from '../../../src/data/study-goals';
import {PlanningGoalsV8, planningGoalsQuery} from '../../../src/features/settings/v8/PlanningGoals';
import {SnackbarProvider} from '../../../src/ui/v8';

vi.mock('../../../src/data/mode', () => ({getMode: () => 'demo', getDemoProfile: () => 'default'}));
vi.mock('../../../src/data/hooks', () => ({
  useSettings: () => ({data: {timeZone: 'Asia/Kolkata', weekStart: 1}}),
  useSubjects: () => ({data: [{id: 'subject-analysis', name: 'Analysis'}, {id: 'subject-topology', name: 'Topology'}]}),
}));

let host: HTMLDivElement, root: Root, cache: QueryClient, api: GoalApi;
beforeEach(() => {
  Object.assign(globalThis, {IS_REACT_ACT_ENVIRONMENT: true});
  notifyManager.setNotifyFunction(notify => {void act(notify);});
  sessionStorage.clear(); localStorage.clear();
  api = createDemoGoalApi(); setGoalApiForTests(api);
  host = document.createElement('div'); document.body.append(host); root = createRoot(host);
  cache = new QueryClient({defaultOptions: {queries: {retry: false}, mutations: {retry: false}}});
});
afterEach(async () => {
  await act(async () => root.unmount()); cache.clear(); host.remove(); setGoalApiForTests(null);
  notifyManager.setNotifyFunction(notify => notify());
});
async function render(route = '/settings?section=planning&goal=demo-goal-2') {
  await act(async () => root.render(<MemoryRouter initialEntries={[route]}><QueryClientProvider client={cache}>
    <SnackbarProvider><PlanningGoalsV8/></SnackbarProvider>
  </QueryClientProvider></MemoryRouter>));
  await act(async () => {await new Promise(resolve => setTimeout(resolve, 20));});
  await vi.waitFor(() => expect(host.textContent).not.toContain('Loading goals'));
  await act(async () => {});
}
function button(label: string) {
  const control = Array.from(host.querySelectorAll('button')).find(node => node.getAttribute('aria-label') === label || node.textContent?.trim() === label);
  expect(control, label).toBeDefined(); return control!;
}
async function click(label: string) {await act(async () => {button(label).click(); await new Promise(resolve => setTimeout(resolve, 10));});}

describe('OS-L56 study goals use the real versioned API', () => {
  it('saves every target edit immediately and Undo persists the previous target', async () => {
    await render();
    expect(host.querySelector<HTMLInputElement>('#settings-goal-minutes')?.value).toBe('300');
    expect(Array.from(host.querySelectorAll('button')).some(node => /^Save/.test(node.textContent ?? ''))).toBe(false);
    await click('Increase focus target');
    expect(await api.getGoal('demo-goal-2')).toMatchObject({targetMinutes: 305, version: 2});
    expect(host.querySelector('[role=status]')?.textContent).toBe('Saved');
    await click('Undo');
    expect(await api.getGoal('demo-goal-2')).toMatchObject({targetMinutes: 300, version: 3});
    expect(host.querySelector<HTMLInputElement>('#settings-goal-minutes')?.value).toBe('300');
  });

  it('serializes rapid edits with each server receipt version and undoes only the last change', async () => {
    await render();
    const update = vi.spyOn(api, 'updateGoal');
    await act(async () => {button('Increase focus target').click(); button('Increase focus target').click(); button('Increase focus target').click();});
    expect(await api.getGoal('demo-goal-2')).toMatchObject({targetMinutes: 315, version: 4});
    expect(update).toHaveBeenLastCalledWith('demo-goal-2', 3, {targetMinutes: 315});
    await click('Undo');
    expect(await api.getGoal('demo-goal-2')).toMatchObject({targetMinutes: 310, version: 5});
    expect(update).toHaveBeenLastCalledWith('demo-goal-2', 4, {targetMinutes: 310});
  });

  it('does not overwrite a newer external goal when its expected version is stale', async () => {
    await render();
    await api.updateGoal('demo-goal-2', 1, {targetMinutes: 450});
    await click('Increase focus target');
    expect(await api.getGoal('demo-goal-2')).toMatchObject({targetMinutes: 450, version: 2});
    expect(host.textContent).toContain('Could not save the change');
    expect(host.querySelector<HTMLInputElement>('#settings-goal-minutes')?.value).toBe('300');
  });

  it('archives immediately and Undo restores the same goal and its updated version', async () => {
    await render('/settings?section=planning');
    const goalRow = () => host.querySelector('[data-goal-id="demo-goal-2"]');
    const archive = goalRow()!.querySelector<HTMLButtonElement>('button[aria-label^="Archive"]')!;
    await act(async () => archive.click());
    await vi.waitFor(() => expect(goalRow()).toBeNull());
    expect((await api.getGoal('demo-goal-2'))?.archivedAt).toBeTruthy();

    const snapshot = await api.listGoals({includeArchived: true});
    const delayed = Promise.withResolvers<GoalPage>();
    const list = vi.spyOn(api, 'listGoals').mockReturnValueOnce(delayed.promise);
    const {queryKey} = planningGoalsQuery();
    const refetch = cache.refetchQueries({queryKey, exact: true});
    expect(list).toHaveBeenCalledTimes(1);

    await act(async () => button('Undo').click());
    await vi.waitFor(() => expect(goalRow()).not.toBeNull());
    expect(await api.getGoal('demo-goal-2')).toMatchObject({archivedAt: null, version: 3});

    await act(async () => {delayed.resolve(snapshot); await refetch;});
    expect(cache.getQueryData<GoalRecord[]>(queryKey)?.find(goal => goal.id === 'demo-goal-2'))
      .toMatchObject({archivedAt: null, version: 3});
    expect(goalRow()).not.toBeNull();
  });

  it('reads every bounded goal page instead of hiding goals beyond the first fifty', async () => {
    api = createDemoGoalApi(true); setGoalApiForTests(api);
    for (let index = 0; index < 51; index++) {
      const day = new Date(Date.UTC(2030, 0, 1 + index)).toISOString().slice(0, 10);
      await api.createGoal({period: 'custom', startDate: day, endDate: day, timeZone: 'UTC', targetMinutes: 30});
    }
    await render('/settings?section=planning');
    await vi.waitFor(() => expect(host.querySelectorAll('[data-goal-id]')).toHaveLength(51));
  });

  it('opens a searched target and lets Done leave that editor', async () => {
    await render('/settings?section=planning&setting=goal-target');
    await vi.waitFor(() => expect(host.querySelector('[aria-label="Edit goal"]')).not.toBeNull());
    await click('Done');
    expect(host.querySelector('[aria-label="Edit goal"]')).toBeNull();
  });
});
