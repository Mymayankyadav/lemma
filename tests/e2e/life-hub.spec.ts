import {createRequire} from 'node:module';
import {expect, test} from '@playwright/test';
import {liveTutorFixtureResponse, prepareLiveTutor} from './helpers/live-tutor';
import type {AxeResults} from 'axe-core';

const axePath = createRequire(import.meta.url).resolve('axe-core/axe.min.js');
const route = (path: string, flags = 'life,money') => '/lemma/?demo=1&flags=' + flags + '#' + path;

test('Life hub opens its five demo tabs and the original Money screen', async ({page}) => {
  await page.goto(route('/life'));
  const tabs = page.getByRole('navigation', {name: 'Life pages'});
  await expect(tabs.getByRole('link')).toHaveText(['Activity', 'Mail', 'Money', 'Web', 'Memory']);
  for (const name of ['Needs you', 'On the way', 'From Claude', 'This week']) {
    await expect(page.getByRole('heading', {name})).toBeVisible();
  }
  await expect(page.getByText('Notebook delivery')).toBeVisible();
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

for (const theme of ['graph', 'graph-night']) {
  test(`Life release audit at 320 px and 200% text in ${theme}`, async ({page}) => {
    await page.setViewportSize({width: 320, height: 800});
    for (const path of ['/life', '/life/mail', '/life/money', '/life/web', '/life/memory']) {
      await page.goto(route(path, 'life,-money'));
      await expect(page.getByRole('navigation', {name: 'Life pages'})).toBeVisible();
      await page.evaluate(theme => {
        document.documentElement.dataset.theme = theme;
        document.documentElement.style.fontSize = '200%';
      }, theme);
      await expect(page.locator('main').getByRole('status').filter({hasText: /^Loading/})).toHaveCount(0);
      await expect.poll(() => page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(321);
      await page.addScriptTag({path: axePath});
      const violations = await page.evaluate(async () => {
        const axe = (window as unknown as {axe: {run: (scope: string, options: unknown) => Promise<AxeResults>}}).axe;
        const result = await axe.run('.life-data-panel', {runOnly: ['color-contrast']});
        return result.violations.map(violation => violation.nodes.map(node => node.target.join(' ')));
      });
      expect(violations, path).toEqual([]);
    }
  });
}

test('Life deep links are gated even if Money is on', async ({page}) => {
  await page.goto(route('/life/mail', '-life,money'));
  await expect(page.getByRole('heading', {name: /page not found/i})).toBeVisible();
  await expect(page.getByRole('region', {name: 'Mail index'})).toHaveCount(0);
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
  await page.goto('/lemma/?demo=0&flags=v7Shell,v6Shell,life#/life/mail');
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
