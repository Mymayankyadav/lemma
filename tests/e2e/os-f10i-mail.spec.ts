import {expect, test} from '@playwright/test';
import {configureLifeV8, LIFE_NOW, lifeRoute, lifeRow, mockLiveLife, openLifeV8, swipeLifeRow} from './helpers/life-v8';

test.use({viewport: {width: 390, height: 844}, hasTouch: true, timezoneId: 'UTC'});
test('v12 mail detail, single search, rule tags, live filters and unread state', async ({page}) => {
  await page.clock.setFixedTime(LIFE_NOW);
  await openLifeV8(page, '/life/mail', 'day', 'A', 'v12Look');
  const main = page.locator('#main-content');
  await expect(page.locator('html')).toHaveAttribute('data-v12', '');
  await expect(main.getByRole('heading', {name: 'Mail', exact: true})).toHaveCount(1);
  await expect(main.locator('header[data-tier="detail"] .v12-sub')).toHaveText('Life');
  await expect(main.getByRole('button', {name: 'Back to Life'})).toBeVisible();
  await expect(main.locator('.v8-universal-bar')).toHaveCount(0);
  await expect(main.getByRole('navigation', {name: 'Life pages'})).toHaveCount(0);
  await expect(main.getByRole('searchbox')).toHaveCount(1);
  await expect(main.getByRole('searchbox', {name: 'Search mail'})).toBeVisible();
  await expect(main.getByRole('radiogroup', {name: 'Mail filter'})).toHaveCount(0);
  await expect(main.locator('.life-mail-search').getByRole('button', {name: 'Filter mail'})).toBeVisible();
  const row = lifeRow(page, 'Problem set 6');
  await expect(row.locator('[aria-label="Unread"]')).toBeVisible();
  await expect(row.locator('[data-origin="rule"]')).toHaveText('Deadline');
  await expect(row.locator('.life-mail-summary')).toHaveText(/Submission deadline/);
  await expect(row.locator('.life-mail-sender')).toContainText('Gmail');
  await expect(row.locator('time')).not.toBeEmpty();
  await expect(row.locator('.life-mail-subject > span').first()).toHaveCSS('white-space', 'nowrap');
  await expect(row.locator('.life-mail-summary')).toHaveCSS('white-space', 'nowrap');
  expect((await row.boundingBox())!.height).toBeLessThanOrEqual(96);
  await expect(row.locator('.lucide-ellipsis')).toHaveCount(0);
  await expect(main.locator('.life-mail-banner').getByRole('button', {name: 'Reconnect Gmail'})).toBeVisible();
  await expect(main.locator('.life-v8-source-banner')).toHaveCount(0);
  await expect(main.locator('.life-mail-banner')).toHaveCSS('display', 'flex');
  expect((await main.locator('.life-mail-banner').boundingBox())!.height).toBeLessThanOrEqual(64);
  await main.getByRole('button', {name: 'Reconnect Gmail'}).click();
  await expect(main.getByRole('button', {name: 'Reconnect Gmail'})).toHaveCount(0);
  await expect(main.locator('.life-mail-banner')).toContainText('Connected');
  const filter = main.getByRole('button', {name: 'Filter mail'});
  await filter.click();
  const sheet = page.getByRole('dialog', {name: 'Filter mail'});
  for (const label of ['Deadlines', 'Deliveries', 'Seminars', 'Orders', 'Unread']) {
    await expect(sheet.getByRole('checkbox', {name: label, exact: true})).toBeVisible();
  }
  await sheet.getByRole('checkbox', {name: 'Deadlines'}).check();
  await sheet.getByRole('checkbox', {name: 'Unread'}).check();
  await page.keyboard.press('Escape');
  await expect(filter).toHaveAttribute('data-active', 'true');
  await expect(filter.locator('.life-mail-filter-dot')).toBeVisible();
  await expect(row).toBeVisible();
  await expect(lifeRow(page, 'Algebraic topology seminar')).toHaveCount(0);
  await row.locator('.v8-list-main').click();
  await expect(page.getByRole('heading', {name: 'Problem set 6'})).toBeVisible();
  await page.getByRole('button', {name: 'Back to Mail'}).click();
  await expect(row).toHaveCount(0);
  await filter.click();
  await sheet.getByRole('button', {name: 'Reset filters'}).click();
  await page.keyboard.press('Escape');
  await expect(filter).toHaveAttribute('data-active', 'false');
  await expect(filter.locator('.life-mail-filter-dot')).toHaveCount(0);
  await expect(row).toBeVisible();
  await main.getByRole('searchbox').fill('Algebraic topology');
  await expect(lifeRow(page, 'Algebraic topology seminar')).toBeVisible();
  await expect(row).toHaveCount(0);
  await page.getByRole('button', {name: /^Back/}).click();
  await expect(page).toHaveURL(/#\/life$/);
});

test('v12 mail swipe and accessible action menu use the same actions', async ({page}) => {
  await page.clock.install({time: LIFE_NOW});
  await openLifeV8(page, '/life/mail', 'day', 'A', 'v12Look');
  await swipeLifeRow(page, 'Problem set 6', 'right');
  await expect(lifeRow(page, 'Problem set 6')).toHaveCount(0);
  await page.locator('.v8-snackbar').getByRole('button', {name: 'Undo'}).click();
  const row = lifeRow(page, 'Problem set 6');
  await expect(row).toBeVisible();
  await row.getByRole('button', {name: 'Actions for Problem set 6'}).click();
  await expect(page.getByRole('menuitem', {name: 'Snooze'})).toBeVisible();
  await page.getByRole('menuitem', {name: 'Done', exact: true}).click();
  await expect(row).toHaveCount(0);
  await page.locator('.v8-snackbar').getByRole('button', {name: 'Undo'}).click();
  await expect(row).toBeVisible();
  await swipeLifeRow(page, 'Problem set 6', 'left');
  await expect(page.getByRole('dialog', {name: /Snooze/})).toBeVisible();
  await page.keyboard.press('Escape');
  await expect(page.getByRole('dialog', {name: /Snooze/})).toHaveCount(0);
  await row.locator('.v8-list-main').dispatchEvent('pointerdown', {pointerId: 7, pointerType: 'touch', isPrimary: true, button: 0, clientX: 120, clientY: 200});
  await page.clock.fastForward(700);
  await expect(page.getByRole('menuitem', {name: 'Add as task'})).toBeVisible();
  await row.locator('.v8-list-main').dispatchEvent('pointerup', {pointerId: 7, pointerType: 'touch', isPrimary: true, button: 0, clientX: 120, clientY: 200});
  await page.keyboard.press('Escape');
  await expect(page).toHaveURL(/#\/life\/mail$/);
});

test('v12 empty mail is one compact block, with a real recovery link', async ({page}) => {
  await mockLiveLife(page, {empty: true});
  await configureLifeV8(page);
  await page.goto(lifeRoute('/life/mail', true, 'v12Look'));
  await expect(page.locator('html')).toHaveAttribute('data-v12', '');
  const empty = page.locator('.life-mail-messages .life-v8-empty');
  await expect(empty).toBeVisible();
  await expect(empty).toContainText('No indexed mail');
  await expect(empty.getByRole('link', {name: 'Manage integrations'})).toHaveAttribute('href', '#/settings?section=integrations');
  await expect(empty.locator('button,a')).toHaveCount(1);
  await expect(empty).toHaveCSS('box-shadow', 'none');
  await expect(empty).toHaveCSS('border-top-width', '0px');
  await expect(page.locator('.life-mail-compact-row')).toHaveCount(0);
});

test('v12 off retains the original mail search, filter and row action', async ({page}) => {
  await openLifeV8(page);
  await expect(page.locator('.life-mail-search')).toHaveCount(0);
  await expect(page.getByRole('navigation', {name: 'Life pages'})).toBeVisible();
  await expect(page.getByRole('radiogroup', {name: 'Mail filter'})).toBeVisible();
  const row = lifeRow(page, 'Problem set 6');
  await expect(row.getByText('Unread', {exact: true})).toBeVisible();
  await row.getByRole('button', {name: 'Actions for Problem set 6'}).click();
  await expect(page.getByRole('menuitem', {name: 'Done'})).toBeVisible();
});

test('mail index information has only the sheet-head Close control in v12', async ({page}) => {
  await openLifeV8(page, '/life/mail', 'day', 'A', 'v12Look');
  await page.locator('header[data-tier="detail"]').getByRole('button', {name: 'More'}).click();
  await page.getByRole('menuitem', {name: 'Mail index information'}).click();
  const sheet = page.getByRole('dialog', {name: 'Mail index'});
  await expect(sheet).toBeVisible();
  await expect(sheet.getByRole('button', {name: 'Close', exact: true})).toHaveCount(1);
});
