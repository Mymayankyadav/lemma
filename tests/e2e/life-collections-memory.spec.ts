import {readFile} from 'node:fs/promises';
import {expect, test} from '@playwright/test';

const route = (path: string) => '/lemma/?demo=1&flags=v7Shell,v6Shell,life#' + path;

test('save a collection proposal, then export it from Life Web', async ({page}) => {
  await page.goto(route('/proposals'));
  const inbox = page.getByRole('region', {name: 'Life Inbox'});
  await expect(inbox.getByRole('heading', {name: 'Analysis reading list'})).toBeVisible();
  await inbox.getByRole('button', {name: 'Save collection'}).click();
  await expect(inbox.getByRole('status')).toHaveText('Collection saved.');
  await expect(inbox.getByRole('button', {name: 'Save collection'})).toHaveCount(0);
  await inbox.getByRole('link', {name: 'Web', exact: true}).click();
  await expect(page.getByRole('heading', {name: 'Life · Web'})).toBeVisible();
  await expect(page.getByRole('heading', {name: 'Analysis reading list'})).toBeVisible();
  const download = page.waitForEvent('download');
  await page.getByRole('button', {name: 'Export CSV'}).click();
  const csv = await download;
  expect(csv.suggestedFilename()).toBe('Analysis reading list.csv');
  expect(await readFile(await csv.path(), 'utf8')).toBe('Title,URL,Note\r\n"Sequences and limits","https://example.com/limits","Revisit examples"\r\n');
});

test('turn chat access off for a category and retain its memories for the owner', async ({page}) => {
  await page.goto(route('/life/memory'));
  await expect(page.getByRole('heading', {name: 'Life · Memory'})).toBeVisible();
  const access = page.getByRole('switch', {name: 'Chats can read this'});
  await expect(access).toBeChecked();
  await access.click();
  await expect(access).not.toBeChecked();
  await expect(page.getByText('A note on limits', {exact: true})).toBeVisible();
  await page.reload();
  await expect(access).not.toBeChecked();
  await expect(page.getByText('A note on limits', {exact: true})).toBeVisible();
});
