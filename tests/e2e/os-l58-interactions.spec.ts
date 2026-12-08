import {expect, test, type Page} from '@playwright/test';
import {demoMoneyStorage, moneyScreenFixture} from '../fixtures/os-f6-money';
import {MONEY_PERSONA_AS_OF, moneyId} from '../../src/data/money/persona';

const flags = 'v7Shell,v6Shell,v8Look,osNav,life,money';
const route = (path: string, demo = '1') => `/lemma/?demo=${demo}&flags=${flags}#${path}`;
const snackbarUndo = (page: Page) => page.locator('.v8-snackbar').getByRole('button', {name: 'Undo', exact: true});

test.use({viewport: {width: 390, height: 844}, reducedMotion: 'reduce', serviceWorkers: 'block'});

test('Time Log Void and Restore apply from the row menu with Undo', async ({page}) => {
  await page.clock.setFixedTime(new Date(MONEY_PERSONA_AS_OF));
  await page.goto(route('/log'));
  await page.getByRole('button', {name: 'Add time', exact: true}).click();
  const form = page.getByRole('dialog', {name: 'Add time', exact: true});
  await form.getByLabel('What you studied').fill('Uniform convergence notes');
  await form.getByRole('button', {name: 'Add time', exact: true}).click();
  await expect(form).toBeHidden();

  const search = page.getByRole('searchbox', {name: 'Search this week’s time log'});
  await search.fill('different topic');
  await expect(page.getByText('No matching entries', {exact: true})).toBeVisible();
  await page.getByRole('button', {name: 'Clear search', exact: true}).click();

  const row = page.locator('.v7-log-row').filter({hasText: 'Uniform convergence notes'});
  await row.getByRole('button', {name: 'Actions for Uniform convergence notes'}).click();
  await page.getByRole('menuitem', {name: 'Void', exact: true}).click();
  await expect(page.getByRole('dialog', {name: /Void.*Uniform convergence/})).toHaveCount(0);
  await expect(row).toHaveAttribute('data-voided', 'true');
  await snackbarUndo(page).click();
  await expect(row).toBeVisible();
  await expect(row).not.toHaveAttribute('data-voided', 'true');

  await row.getByRole('button', {name: 'Actions for Uniform convergence notes'}).click();
  await page.getByRole('menuitem', {name: 'Void', exact: true}).click();
  await expect(row).toHaveAttribute('data-voided', 'true');
  await row.getByRole('button', {name: 'Actions for Uniform convergence notes'}).click();
  await page.getByRole('menuitem', {name: 'Restore', exact: true}).click();
  await expect(page.getByRole('dialog', {name: 'Restore this entry?'})).toHaveCount(0);
  await expect(row).not.toHaveAttribute('data-voided', 'true');
  await expect(page.locator('.v8-snackbar')).toContainText('Entry restored');
  await snackbarUndo(page).click();
  await expect(row).toHaveAttribute('data-voided', 'true');
});

test('removing a card from the library is immediate and Undo survives the change of route', async ({page}) => {
  await page.goto(route('/cards/1'));
  await page.getByRole('button', {name: 'More card actions'}).click();
  await page.getByRole('menuitem', {name: 'Delete card', exact: true}).click();
  await expect(page).toHaveURL(url => url.hash === '#/cards');
  await expect(page.getByRole('dialog', {name: 'Delete this card?'})).toHaveCount(0);
  await snackbarUndo(page).click();

  await page.goto(route('/cards/1'));
  await expect(page.getByRole('button', {name: 'More card actions'})).toBeVisible();
});

test('Money rule switches save without opening the rule editor and are reversible', async ({page}) => {
  const snapshot = moneyScreenFixture();
  const rule = {id: moneyId(940), version: 1, kind: 'purchase_cap' as const, label: 'Purchase limit',
    enabled: true, effect: 'warn' as const, limitMinor: 5000, days: null, categoryId: null};
  snapshot.policies.push(rule);
  await page.addInitScript(({store, snapshot}) => {
    if (!sessionStorage.getItem(store)) sessionStorage.setItem(store, JSON.stringify({state: snapshot}));
  }, {store: demoMoneyStorage, snapshot});
  await page.goto(route('/money/rules'));

  const toggle = page.getByRole('switch', {name: 'Rule active', exact: true}).last();
  await expect(toggle).toHaveAttribute('aria-checked', 'true');
  await toggle.click();
  await expect(toggle).toHaveAttribute('aria-checked', 'false');
  await expect(page.getByRole('dialog')).toHaveCount(0);
  await expect.poll(() => page.evaluate(({store, id}) => {
    const {state} = JSON.parse(sessionStorage.getItem(store) ?? '{}');
    return state?.policies.find((row: {id: string}) => row.id === id);
  }, {store: demoMoneyStorage, id: rule.id})).toMatchObject({...rule, enabled: false, version: 2});
  await snackbarUndo(page).click();
  await expect(toggle).toHaveAttribute('aria-checked', 'true');
});

test('a memory suggestion opens its editor through the accessible row menu', async ({page}) => {
  await page.goto(route('/life/memory'));
  const opener = page.getByRole('button', {name: 'Actions for Prefers lecture series'});
  await opener.click();
  await page.getByRole('menuitem', {name: 'Edit', exact: true}).click();
  const editor = page.getByRole('dialog', {name: 'Edit memory suggestion'});
  await expect(editor.getByRole('textbox', {name: 'Title'})).toHaveValue('Prefers lecture series');
  await editor.getByRole('button', {name: 'Cancel', exact: true}).click();
  await expect(opener).toBeFocused();
});

test('tasks show a first action, find a saved task and retain the list while offline', async ({page, context}) => {
  await page.addInitScript(() => sessionStorage.setItem('lemma.v6.demo.tasks.v1', JSON.stringify({schema: 1, tasks: []})));
  await page.goto(route('/tasks', 'first-use'));
  await expect(page.getByText('No tasks yet', {exact: true})).toBeVisible();
  await page.getByRole('link', {name: 'Add a task', exact: true}).click();
  const editor = page.getByRole('dialog', {name: 'New task', exact: true});
  await editor.getByRole('textbox', {name: 'Title', exact: true}).fill('Read about uniform convergence');
  await editor.getByRole('button', {name: /^(Add|Save) task$/}).click();
  await expect(page.getByText('Read about uniform convergence', {exact: true})).toBeVisible();
  const search = page.getByRole('searchbox', {name: 'Search tasks', exact: true});
  await search.fill('topology');
  await expect(page.getByText('No matching tasks', {exact: true})).toBeVisible();
  await page.getByRole('button', {name: 'Clear search', exact: true}).click();
  await context.setOffline(true);
  await expect(page.locator('.v7-offline-notice')).toContainText("You're offline");
  await expect(page.getByText('Read about uniform convergence', {exact: true})).toBeVisible();
});
