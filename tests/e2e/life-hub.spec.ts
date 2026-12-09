import {createRequire} from 'node:module';
import {expect, test, type Page} from '@playwright/test';
import {liveTutorFixtureResponse, prepareLiveTutor} from './helpers/live-tutor';
import {setBetaTesting} from './helpers/beta';
import type {AxeResults} from 'axe-core';

const axePath = createRequire(import.meta.url).resolve('axe-core/axe.min.js');
const route = (path: string, flags = 'life,money') => '/lemma/?demo=1&flags=-v8Look,' + flags + '#' + path;

async function expectContrast(page: Page, scope: string) {
  const violations = await page.evaluate(async scope => {
    const axe = (window as unknown as {axe: {run: (scope: string, options: unknown) => Promise<AxeResults>}}).axe;
    const result = await axe.run(scope, {runOnly: ['color-contrast']});
    return result.violations.map(violation => violation.nodes.map(node => node.target.join(' ')));
  }, scope);
  expect(violations, scope).toEqual([]);
}

test('Life hub opens its five demo tabs and the original Money screen', async ({page}) => {
  await page.goto(route('/life'));
  const tabs = page.getByRole('navigation', {name: 'Life pages'});
  await expect(tabs.getByRole('link')).toHaveText(['Activity', 'Mail', 'Money', 'Web', 'Memory']);
  for (const name of ['Needs you', 'On the way', 'From Claude', 'This week']) {
    await expect(page.getByRole('heading', {name})).toBeVisible();
  }
  await expect(page.getByText('Notebook delivery')).toBeVisible();
  const needsYou = page.locator('.life-feed-group').filter({has: page.getByRole('heading', {name: 'Needs you', exact: true})});
  await expect(needsYou.getByRole('heading', {name: 'Reading list recipe broke'})).toBeVisible();
  await expect(needsYou.getByText('The source page changed.')).toBeVisible();
  await tabs.getByRole('link', {name: 'Mail'}).click();
  const mail = page.getByRole('region', {name: 'Mail index'});
  await expect(mail.getByRole('heading', {name: 'Algebraic topology seminar'})).toBeVisible();
  await mail.getByRole('button', {name: 'Add Algebraic topology seminar to calendar'}).click();
  const editor = page.getByRole('dialog');
  await expect(editor.getByLabel('Title')).toHaveValue('Algebraic topology seminar');
  await editor.getByRole('button', {name: 'Create block', exact: true}).click();
  await expect(editor).toBeHidden();
  await tabs.getByRole('link', {name: 'Web'}).click();
  await expect(page.getByRole('region', {name: 'Collections'})).toContainText('Save a collection');
  await tabs.getByRole('link', {name: 'Memory'}).click();
  await expect(page.getByText('A note on limits')).toBeVisible();
  await page.getByRole('button', {name: 'Edit', exact: true}).click();
  await page.getByLabel('Title', {exact: true}).fill('Prefers recorded lectures');
  await page.getByRole('button', {name: 'Keep edited memory'}).click();
  await expect(page.getByRole('list', {name: 'Memory proposals'})).toHaveCount(0);
  await expect(page.getByText('Prefers recorded lectures')).toBeVisible();
  await page.reload();
  await expect(page.getByText('Prefers recorded lectures')).toBeVisible();
  await tabs.getByRole('link', {name: 'Money'}).click();
  await expect(page).toHaveURL(/#\/money$/);
  await expect(page.locator('main h1')).toContainText('Money');
});

for (const [layout, flag, navClass] of [
  ['v7', '-v8Look', 'life-data-links'],
  ['v8', 'v8Look', 'life-v8-tabs'],
] as const) {
  test(`Life opens Research only with its flag enabled (${layout})`, async ({page}) => {
    const life = (research: string) => `/lemma/?demo=1&flags=life,${flag},${research}#/life`;
    const tabs = page.getByRole('navigation', {name: 'Life pages'});
    const research = tabs.getByRole('link', {name: 'Research', exact: true});

    await page.goto(life('-researchRuns'));
    await expect(tabs).toHaveClass(navClass);
    await expect(research).toHaveCount(0);

    await page.goto(life('researchRuns'));
    await expect(tabs).toHaveClass(navClass);
    await research.click();
    await expect(page).toHaveURL(/#\/read\?research=1$/);
    await expect(page.getByRole('heading', {name: 'Research', exact: true})).toBeVisible();
    await page.getByRole('navigation', {name: 'Breadcrumb'}).getByRole('link', {name: 'Life', exact: true}).click();
    await expect(research).toBeVisible();
  });
}

for (const [theme, mode, ink] of [['graph', 'day', '#181716'], ['graph-night', 'night', '#F9F9F5']] as const) {
  test(`Life release audit at 320 px and 200% text in ${theme}`, async ({page}) => {
    await page.setViewportSize({width: 320, height: 800});
    await setBetaTesting(page);
    await page.addInitScript(mode => localStorage.setItem('lemma.ui', JSON.stringify({mode})), mode);
    await page.goto(route('/life', 'v7Shell'));
    const root = page.locator('html[data-v7][data-v7-beta]');
    await expect(root).toHaveAttribute('data-theme', theme);
    await expect.poll(() => root.evaluate(node =>
      getComputedStyle(node).getPropertyValue('--v7-role-text-primary').trim().toUpperCase())).toBe(ink);
    await root.evaluate(node => {node.style.fontSize = '200%';});
    await page.addScriptTag({path: axePath});
    const tabs = page.getByRole('navigation', {name: 'Life pages'});
    for (const tab of ['Activity', 'Mail', 'Web', 'Memory']) {
      const link = tabs.getByRole('link', {name: tab, exact: true});
      await link.click();
      await expect(link).toHaveAttribute('aria-current', 'page');
      await expect(root).toHaveAttribute('data-theme', theme);
      await expect(root).toHaveCSS('font-size', '32px');
      await expect(page.locator('main').getByRole('status').filter({hasText: /^Loading/})).toHaveCount(0);
      await expect.poll(() => page.evaluate(() => document.documentElement.scrollWidth), {message: tab}).toBeLessThanOrEqual(321);
      await expectContrast(page, '.life-data-panel');
    }
    await tabs.getByRole('link', {name: 'Money', exact: true}).click();
    await expect(page).toHaveURL(/#\/money$/);
    const overview = 'main.money-page[data-view="overview"]';
    await expect(page.locator(overview)).toBeVisible();
    await expect(root).toHaveCSS('font-size', '32px');
    await expect(root).toHaveAttribute('data-theme', theme);
    await expectContrast(page, overview);
  });
}

test('Life deep links are gated even if Money is on', async ({page}) => {
  await page.goto(route('/life/mail', '-life,money'));
  await expect(page.getByRole('heading', {name: /page not found/i})).toBeVisible();
  await expect(page.getByRole('region', {name: 'Mail index'})).toHaveCount(0);
});

test('Activity loads each group before paging a busy web feed', async ({page}) => {
  const now = new Date();
  await page.clock.setFixedTime(now);
  const {payload} = await prepareLiveTutor(page);
  const rows = [...Array.from({length: 31}, (_, index) => ({
    id: 'web-' + index, kind: 'web', title: 'Web item ' + index, summary: 'Public activity', dismissed: false,
    occurred_at: new Date(now.getTime() - index * 60_000).toISOString(), source_label: 'GitHub', source_kind: 'github',
    schedule_date: null, schedule_precision: null,
  })), {id: 'delivery', kind: 'delivery', title: 'Older notebook delivery', summary: 'On the way', dismissed: false,
    occurred_at: new Date(now.getTime() - 86_400_000).toISOString(), source_label: 'Notifications', source_kind: 'notification',
    schedule_date: null, schedule_precision: null}];
  const requests: {kind: string | null; offset: number; limit: number}[] = [];
  await page.route('**/rest/v1/**', intercepted => {
    const request = intercepted.request(), url = new URL(request.url());
    const resource = url.pathname.split('/rest/v1/')[1];
    if (resource === 'life_activity_index_v') {
      const kind = url.searchParams.get('kind'), offset = Number(url.searchParams.get('offset'));
      const limit = Number(url.searchParams.get('limit'));
      requests.push({kind, offset, limit});
      expect(url.searchParams.get('dismissed')).toBe('eq.false');
      expect(url.searchParams.get('order')).toBe('occurred_at.desc,id.asc');
      expect(url.searchParams.get('or')).toContain('schedule_date');
      expect(limit).toBe(31);
      // A missing group predicate deliberately returns the old global page,
      // which hides the delivery and makes the initial assertion fail.
      const selected = kind === 'in.(order,delivery)' ? rows.filter(row => row.kind === 'delivery' || row.kind === 'order') :
        kind === 'not.in.(order,delivery)' ? rows.filter(row => row.kind !== 'delivery' && row.kind !== 'order') : rows;
      return intercepted.fulfill({json: selected.slice(offset, offset + limit)});
    }
    return intercepted.fulfill({json: liveTutorFixtureResponse(payload, resource, request.headers().accept)});
  });
  await page.goto('/lemma/?demo=0&flags=v7Shell,v6Shell,life,-v8Look#/life');
  const deliveries = page.locator('.life-feed-group').filter({has: page.getByRole('heading', {name: 'On the way', exact: true})});
  const week = page.locator('.life-feed-group').filter({has: page.getByRole('heading', {name: 'This week', exact: true})});
  await expect(deliveries.getByRole('heading', {name: 'Older notebook delivery', exact: true})).toBeVisible();
  await expect(week.getByRole('listitem')).toHaveCount(30);
  await expect(week.getByRole('heading', {name: 'Web item 30', exact: true})).toHaveCount(0);
  const deliveryReads = requests.filter(request => request.kind === 'in.(order,delivery)').length;
  await page.getByRole('button', {name: 'Load more activity'}).click();
  await expect(week.getByRole('listitem')).toHaveCount(31);
  await expect(week.getByRole('heading', {name: 'Web item 30', exact: true})).toBeVisible();
  await expect(deliveries.getByRole('listitem')).toHaveCount(1);
  await expect(page.getByRole('button', {name: 'Load more activity'})).toHaveCount(0);
  expect(requests.filter(request => request.kind === 'in.(order,delivery)')).toHaveLength(deliveryReads);
  expect(requests.some(request => request.kind === 'not.in.(order,delivery)' && request.offset === 30)).toBe(true);
});


test('an indexed seminar without a time asks the owner to choose one before creating a block', async ({page}) => {
  const {payload} = await prepareLiveTutor(page);
  const writes: string[] = [];
  payload.life_mail_index_v = [{
    id: 'seminar-mail', subject: 'Topology seminar announcement', snippet: 'Date to be confirmed.',
    source_label: 'Gmail', source_kind: 'gmail', received_at: '2026-12-05T10:00:00Z', important: true,
    activity_id: 'seminar', activity_title: 'Topology seminar', activity_kind: 'seminar',
    activity_at: '2026-12-05T10:00:00Z', activity_summary: '', schedule_precision: 'unknown',
  }, {
    id: 'retained-mail', subject: 'Retained event announcement', snippet: 'Original announcement from Gmail.',
    source_label: 'Gmail', source_kind: 'gmail', received_at: '2026-12-05T09:00:00Z', important: true,
    activity_id: null, activity_title: null, activity_kind: null,
    activity_at: null, activity_summary: null, schedule_precision: null,
  }];
  await page.route('**/rest/v1/**', intercepted => {
    const request = intercepted.request();
    const resource = new URL(request.url()).pathname.split('/rest/v1/')[1];
    if (resource === 'rpc/study_command') writes.push(request.method());
    return intercepted.fulfill({json: liveTutorFixtureResponse(payload, resource, request.headers().accept)});
  });
  await page.goto('/lemma/?demo=0&flags=v7Shell,v6Shell,life,-v8Look#/life/mail');
  const retained = page.getByRole('listitem').filter({has: page.getByRole('heading', {name: 'Retained event announcement'})});
  await expect(retained).toContainText('Original announcement from Gmail.');
  await expect(retained.getByRole('button')).toHaveCount(0);
  await page.getByRole('button', {name: 'Add Topology seminar to calendar'}).click();
  const picker = page.getByRole('dialog', {name: 'Choose date and time'});
  await expect(picker.getByLabel('Date and time')).toHaveValue('');
  await picker.getByRole('button', {name: 'Review calendar block'}).click();
  await expect(picker).toBeVisible();
  await picker.getByLabel('Date and time').fill('2026-12-08T15:30');
  await picker.getByRole('button', {name: 'Review calendar block'}).click();
  await expect(picker).toBeHidden();
  await expect(page.getByRole('dialog').getByLabel('Calendar block title')).toHaveValue('Topology seminar');
  expect(writes).toEqual([]);
});
