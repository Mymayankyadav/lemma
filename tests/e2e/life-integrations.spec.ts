import {expect, test} from '@playwright/test';

test('Settings manages all four demo integrations without provider requests', async ({page}) => {
  const providerCalls: string[] = [];
  page.on('request', request => {
    if (/googleapis\.com|api\.github\.com|export\.arxiv\.org/.test(request.url()) &&
        !request.url().startsWith('https://fonts.googleapis.com/')) providerCalls.push(request.url());
  });
  await page.goto('/lemma/?demo=1&flags=v7Shell,v6Shell,life#/settings');
  await page.getByRole('link', {name: 'Integrations Mail and public web sources'}).click();
  const section = page.getByRole('region', {name: 'Life integrations'});
  const area = (label: string) => section.getByRole('listitem').filter({has: section.getByRole('heading', {name: label, exact: true})});
  await area('Gmail').getByRole('button', {name: 'Reconnect Gmail'}).click();
  await expect(area('Gmail').getByRole('status')).toHaveText('Connected');
  await area('YouTube').getByRole('textbox', {name: 'Search query'}).fill('Topology lectures');
  await area('YouTube').getByRole('button', {name: 'Connect YouTube'}).click();
  await expect(area('YouTube').getByRole('status')).toHaveText('Connected');
  await area('arXiv').getByRole('textbox', {name: 'Search queries, one per line'}).fill('cat:math.GN\ncat:math.AT');
  await area('arXiv').getByRole('button', {name: 'Connect arXiv'}).click();
  await expect(area('arXiv').getByRole('status')).toHaveText('Connected');
  await area('GitHub').getByRole('textbox', {name: 'GitHub username'}).fill('example');
  await area('GitHub').getByRole('button', {name: 'Connect GitHub'}).click();
  await expect(area('GitHub').getByRole('status')).toHaveText('Connected');
  await page.reload();
  await expect(area('arXiv').getByRole('textbox')).toHaveValue('cat:math.GN\ncat:math.AT');
  for (const label of ['Gmail', 'YouTube', 'arXiv', 'GitHub']) {
    await area(label).getByRole('button', {name: 'Disconnect ' + label}).click();
    await expect(area(label).getByRole('status')).toHaveText('Disconnected');
  }
  expect(providerCalls).toEqual([]);
});
