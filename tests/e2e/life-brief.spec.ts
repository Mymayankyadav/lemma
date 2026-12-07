import {expect, test} from '@playwright/test';

const route = (path: string, flags = 'life,lifeBriefing') => '/lemma/?demo=1&flags=v7Shell,v6Shell,' + flags + '#' + path;

test('Today opens the rule-based Morning brief and the weekly review', async ({page}) => {
  await page.clock.setFixedTime(new Date('2026-12-05T10:00:00Z'));
  await page.goto(route('/'));
  await page.getByRole('button', {name: 'Morning brief'}).click();
  const brief = page.getByRole('dialog', {name: 'Morning brief'});
  for (const title of ['Study progress', 'Calendar', 'Deliveries', 'Seminars and deadlines', 'Sleep and screen time']) {
    await expect(brief.getByRole('heading', {name: title})).toBeVisible();
  }
  await expect(brief.getByText('Notebook delivery')).toBeVisible();
  await expect(brief.getByText('Algebraic topology seminar')).toBeVisible();
  await expect(brief.getByText('Problem set 6')).toBeVisible();
  await expect(brief.getByText(/screen time ·/)).toBeVisible();
  await expect(brief.getByText(/7 h 35 min of sleep logged · .* study · Fri 4 Dec/)).toBeVisible();
  await brief.getByRole('button', {name: 'Write with a chat'}).click();
  const context = brief.getByLabel('Prompt and Life context for your chat');
  await expect(context).toHaveValue(/life_context result below/);
  await expect(context).toHaveValue(/screen time and/);
  await expect(context).toHaveValue(/7 h 35 min sleep and .* study on 2026-12-04/);
  await expect(context).not.toHaveValue(/Algebraic topology seminar/);
  await brief.getByRole('link', {name: 'Open weekly review'}).click();
  await expect(brief).toBeHidden();
  await expect(page.getByRole('heading', {name: 'Weekly review', level: 1})).toBeVisible();
  await expect(page.getByRole('list', {name: 'Study by day'}).getByRole('listitem')).toHaveCount(7);
  await expect(page.getByText(/average sleep across 7 tracked days/)).toBeVisible();
  await expect(page.getByText(/average study on those days/)).toBeVisible();
  const weekly = page.getByRole('main');
  await expect(weekly.getByText('Notebook delivery')).toBeVisible();
  await expect(weekly.getByText('No seminars or deadlines in this period.')).toBeVisible();
  await expect(weekly.getByText('Algebraic topology seminar')).toHaveCount(0);
  await expect(weekly.getByText('Problem set 6')).toHaveCount(0);
  await weekly.getByRole('button', {name: 'Write with a chat'}).click();
  await expect(weekly.getByLabel('Prompt and Life context for your chat')).toHaveValue(/0 deadlines and 0 seminars in this brief/);
});

test('the Life briefing flag gates the Today action and weekly deep link', async ({page}) => {
  await page.goto(route('/', 'life,-lifeBriefing'));
  await expect(page.getByRole('heading', {level: 1})).toBeVisible();
  await expect(page.getByRole('button', {name: 'Morning brief'})).toHaveCount(0);
  await page.goto(route('/life/weekly', 'life,-lifeBriefing'));
  await expect(page.getByRole('heading', {name: /page not found/i})).toBeVisible();
});
