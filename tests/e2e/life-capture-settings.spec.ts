import {expect, test} from '@playwright/test';

const settings = '/lemma/?demo=1&flags=v7Shell,v6Shell,lifeCapture#/settings?section=data';

test('Settings lists device tokens, shows each token once and remembers revocation', async ({page}) => {
  await page.goto(settings);
  const tokens = page.getByRole('region', {name: 'Capture tokens'});
  await expect(tokens.getByText('No capture tokens')).toBeVisible();
  await tokens.getByLabel('Device name').fill('Phone Shortcut');
  await tokens.getByRole('button', {name: 'Create token'}).click();
  await expect(tokens.getByLabel('New capture token')).toHaveValue('example-token');
  await tokens.getByRole('button', {name: 'Done', exact: true}).click();
  await expect(tokens.getByLabel('New capture token')).toHaveCount(0);
  await page.reload();
  await expect(tokens.getByText('Phone Shortcut', {exact: true})).toBeVisible();
  await tokens.getByRole('button', {name: 'Revoke Phone Shortcut'}).click();
  await expect(tokens.getByText('Revoked', {exact: true})).toBeVisible();
  await page.reload();
  await expect(tokens.getByText('Revoked', {exact: true})).toBeVisible();
  await expect(tokens.getByRole('button', {name: 'Revoke Phone Shortcut'})).toHaveCount(0);
});

test('capture token settings are hidden with the flag off', async ({page}) => {
  await page.goto(settings.replace(',lifeCapture', ',-lifeCapture'));
  await expect(page.getByRole('heading', {name: 'Data and account'})).toBeVisible();
  await expect(page.getByRole('region', {name: 'Capture tokens'})).toHaveCount(0);
});
