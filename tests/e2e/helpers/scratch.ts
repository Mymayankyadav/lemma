import type {Page} from '@playwright/test';

/** Open the scratch pad from the answer keyboard's strip, as a learner does (Beta testing uses the same composer). */
export async function openScratch(page: Page) {
  const button = page.getByRole('group', {name: 'Answer keyboard', exact: true}).getByRole('button', {name: 'Scratch', exact: true});
  if (!(await button.isVisible())) await page.getByRole('textbox', {name: 'Your answer', exact: true}).focus();
  await button.click();
}
