import {expect, type Locator, type Page} from '@playwright/test';
import {liveTutorFixtureResponse, prepareLiveTutor} from './live-tutor';

// V12: these specs test the v8 look; navigation B turns Beta testing on, so the list pins -v12Look (as OS-L50 pinned -v8Look).
export const LIFE_V8_FLAGS = 'v7Shell,v6Shell,v8Look,-v12Look,v7Paper,life,lifeBriefing,osNav,browserLinks,-captureMenu';
export const LIFE_NOW = new Date('2026-12-08T08:00:00Z');

export const lifeRoute = (path: string, live = false, extraFlags = '') =>
  `/lemma/?demo=${live ? '0' : '1'}&flags=${LIFE_V8_FLAGS}${extraFlags ? ',' + extraFlags : ''}#${path}`;

export async function configureLifeV8(page: Page, mode: 'day' | 'night' = 'day', navigation: 'A' | 'B' = 'A') {
  await page.addInitScript(({mode, navigation}) => {
    localStorage.setItem('lemma.ui', JSON.stringify({mode}));
    localStorage.setItem('lemma.os-navigation', navigation);
    if (navigation === 'B') localStorage.setItem('lemma.v7.beta-testing', '1');
  }, {mode, navigation});
}

export async function openLifeV8(page: Page, path = '/life/mail', mode: 'day' | 'night' = 'day', navigation: 'A' | 'B' = 'A', extraFlags = '') {
  await configureLifeV8(page, mode, navigation);
  await page.goto(lifeRoute(path, false, extraFlags));
  await expect(page.locator('html')).toHaveAttribute('data-v8', '');
  await expect(page.locator('#main-content')).toBeVisible();
  await page.waitForLoadState('networkidle');
  await expect(page.locator('#main-content .v8-skeleton')).toHaveCount(0);
  await page.evaluate(() => document.fonts.ready);
}

export function lifeRow(page: Page, title: string, within: Page | Locator = page) {
  return within.locator('.v8-list-row').filter({has: page.getByRole('button', {name: `Actions for ${title}`, exact: true})});
}

export async function openLifeMenu(page: Page, title: string) {
  await page.getByRole('button', {name: `Actions for ${title}`, exact: true}).click();
  return page.getByRole('menu');
}

export async function swipeLifeRow(page: Page, title: string, direction: 'left' | 'right', within: Page | Locator = page) {
  const target = lifeRow(page, title, within).locator('.v8-list-main');
  await target.scrollIntoViewIfNeeded();
  const box = await target.boundingBox();
  expect(box).not.toBeNull();
  const x = box!.x + box!.width / 2;
  const y = box!.y + box!.height / 2;
  const touch = await page.context().newCDPSession(page);
  const point = (clientX: number) => [{x: clientX, y, id: 1, radiusX: 3, radiusY: 3, force: 1}];
  try {
    await touch.send('Input.dispatchTouchEvent', {type: 'touchStart', touchPoints: point(x)});
    for (let step = 1; step <= 8; step++) {
      await touch.send('Input.dispatchTouchEvent', {type: 'touchMove',
        touchPoints: point(x + (direction === 'right' ? 90 : -90) * step / 8)});
    }
    await touch.send('Input.dispatchTouchEvent', {type: 'touchEnd', touchPoints: []});
  } finally {
    await touch.detach();
  }
}

export const liveLifeMail = {
  id: '11111111-1111-4111-8111-111111111157', subject: 'Topology seminar',
  snippet: 'Seminar on 9 December 2026 at 14:00 in Room 327.', sender: 'Seminar office', important: true,
  received_at: '2026-12-08T06:00:00Z', source_label: 'IMSc', source_kind: 'manual',
  activity_id: '22222222-2222-4222-8222-222222222257', activity_title: 'Topology seminar',
  activity_kind: 'seminar', activity_at: '2026-12-09T14:00:00Z', activity_summary: 'Room 327',
  schedule_precision: 'exact', schedule_date: null, external_url: 'https://arxiv.org/abs/2601.00001',
  snoozed_until: null, expires_at: '2027-01-08T08:00:00Z',
};

/** Keep auth/bootstrap real to the route while controlling only the owner's indexed fixture data. */
export async function mockLiveLife(page: Page, options: {empty?: boolean; holdMail?: Promise<void>} = {}) {
  const {payload} = await prepareLiveTutor(page);
  const reads: string[] = [];
  payload.life_mail_triage_v = options.empty ? [] : [liveLifeMail];
  payload.life_activity_triage_v = [];
  payload.life_next_snooze_v = [];
  payload['rpc/life_sync_status'] = [];
  await page.route('**/rest/v1/**', async intercepted => {
    const request = intercepted.request();
    const resource = new URL(request.url()).pathname.split('/rest/v1/')[1];
    reads.push(resource);
    if (resource === 'life_mail_triage_v' && options.holdMail) await options.holdMail;
    await intercepted.fulfill({json: liveTutorFixtureResponse(payload, resource, request.headers().accept)});
  });
  return {payload, reads};
}

export async function seedLifeCollection(page: Page) {
  await page.addInitScript(() => {
    localStorage.setItem('lemma.example.life-collections.v1', JSON.stringify([{
      id: 'demo-reading-collection', title: 'Analysis reading list', rows: [
        {position: 1, title: 'Sequences and limits', url: 'https://arxiv.org/abs/2601.00001', note: 'Course reading'},
        {position: 2, title: 'Compactness notes', url: 'https://www.imsc.res.in/notes', note: 'Seminar preparation',
          prepared_at: '2026-12-07T09:00:00Z'},
      ],
    }]));
  });
}

export async function seedLifeGoal(page: Page) {
  await page.addInitScript(() => sessionStorage.setItem('lemma.v6.demo.study-goals.v1', JSON.stringify({schema: 1, goals: [{
    id: 'life-weekly-goal', period: 'week', startDate: '2026-12-07', endDate: '2026-12-13', timeZone: 'UTC',
    targetMinutes: 360, subjectId: null, projectId: null, archivedAt: null, version: 1,
    createdAt: '2026-12-01T08:00:00Z', updatedAt: '2026-12-01T08:00:00Z',
  }]})));
}

/** Commit the fixture once, drop its first response, then replay its receipt. */
export async function mockLostLifeResponse(page: Page) {
  const {payload} = await mockLiveLife(page);
  const writes: unknown[] = [];
  await page.route('**/rest/v1/rpc/life_triage_command', async route => {
    writes.push(route.request().postDataJSON());
    payload.life_mail_triage_v = [];
    if (writes.length === 1) await route.abort('failed');
    else await route.fulfill({json: {status: 'applied', actionNo: 571}});
  });
  await page.route('**/rest/v1/rpc/life_undo_triage', async route => {
    payload.life_mail_triage_v = [liveLifeMail];
    await route.fulfill({json: true});
  });
  return writes;
}
