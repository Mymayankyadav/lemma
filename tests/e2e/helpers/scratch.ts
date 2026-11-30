import type {Page} from '@playwright/test';

export async function openScratch(page: Page) {
  const shortcut = page.getByRole('group', {name: 'Composer tools', exact: true}).getByRole('button', {name: 'Scratch', exact: true});
  if (await page.locator('html').getAttribute('data-v7-beta') !== null) {
    await shortcut.click();
    return;
  }
  const button = page.getByRole('group', {name: 'Answer keyboard', exact: true}).getByRole('button', {name: 'Scratch', exact: true});
  if (!(await button.isVisible())) await page.getByRole('textbox', {name: 'Your answer', exact: true}).focus();
  await button.click();
}
