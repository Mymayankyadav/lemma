import { expect, test } from '@playwright/test';
import { setBetaTesting } from './helpers/beta';

// N303 (Owner): + › Quick capture keeps text, photos and files as they are, for an agent to sort later.
const png = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNkYPhfDwAChwGA60e6kgAAAABJRU5ErkJggg==', 'base64');

test('Quick capture saves text and a photo from the + menu and lists it as waiting to be sorted', async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await setBetaTesting(page);
  await page.goto('/lemma/?demo=1&flags=v7Shell,-v8Look#/');
  const plus = page.getByRole('button', { name: 'Capture', exact: true });
  const quick = page.getByRole('menu', { name: 'Add', exact: true }).getByRole('menuitem', { name: 'Quick capture', exact: true });
  await plus.click();
  await expect(quick).toBeFocused();
  await quick.click();
  const sheet = page.getByRole('dialog', { name: 'Quick capture', exact: true });
  const save = sheet.getByRole('button', { name: 'Save', exact: true });
  await expect(save).toBeDisabled();
  await sheet.getByRole('textbox', { name: 'Quick capture text', exact: true }).fill('Seminar whiteboard');
  await sheet.locator('input[type="file"][aria-label="Choose photos"]').setInputFiles({ name: 'board.png', mimeType: 'image/png', buffer: png });
  const attached = sheet.getByRole('list', { name: 'Attached', exact: true });
  await expect(attached.getByText('board.png', { exact: true })).toBeVisible();
  await expect(attached.locator('img')).toHaveCount(1);
  await save.click();
  await expect(page.getByText('Saved for sorting', { exact: true })).toBeVisible();
  await expect(sheet).toHaveCount(0);

  await plus.click();
  await quick.click();
  const waiting = page.getByRole('region', { name: 'Waiting to be sorted', exact: true });
  await expect(waiting).toContainText('Waiting to be sorted · 1');
  await expect(waiting).toContainText('Seminar whiteboard · 1 photo');
  await waiting.getByRole('button', { name: 'Remove this quick capture', exact: true }).click();
  await expect(waiting).toHaveCount(0);
});
