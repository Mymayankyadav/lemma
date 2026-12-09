import {expect, test} from '@playwright/test';
import {LIFE_NOW, lifeRoute, lifeRow, openLifeV8} from './helpers/life-v8';

test.use({viewport: {width: 390, height: 844}, timezoneId: 'UTC'});

test('Unread tracks opened Gmail and IMSc messages and preserves the details you are reading', async ({page}) => {
  await page.clock.setFixedTime(LIFE_NOW);
  await openLifeV8(page);
  const filters = page.getByRole('radiogroup', {name: 'Mail filter'});
  const deadline = lifeRow(page, 'Problem set 6');
  const seminar = lifeRow(page, 'Algebraic topology seminar');

  await expect(deadline.getByText('Unread', {exact: true})).toBeVisible();
  await expect(seminar.getByText('Unread', {exact: true})).toBeVisible();
  await filters.getByText('Unread', {exact: true}).click();
  await expect(filters.getByRole('radio', {name: 'Unread', exact: true})).toBeChecked();
  await expect(page.getByText('Messages you haven’t opened in Life.')).toBeVisible();
  await deadline.locator('.v8-list-main').click();
  await expect(page.getByRole('heading', {name: 'Problem set 6'})).toBeVisible();
  await page.getByRole('button', {name: 'Back', exact: true}).click();
  await expect(filters.getByRole('radio', {name: 'Unread', exact: true})).toBeChecked();
  await expect(deadline).toHaveCount(0);
  await expect(seminar.getByText('Unread', {exact: true})).toBeVisible();

  await page.goto(lifeRoute('/life/mail?message=seminar'));
  await expect(page.getByRole('heading', {name: 'Algebraic topology seminar'})).toBeVisible();
  await page.getByRole('button', {name: 'Back', exact: true}).click();
  await page.reload();
  await expect(deadline).toBeVisible();
  await expect(deadline.getByText('Unread', {exact: true})).toHaveCount(0);
  await expect(seminar).toBeVisible();
  await expect(seminar.getByText('Unread', {exact: true})).toHaveCount(0);
});
