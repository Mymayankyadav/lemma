import {expect, test, type Page} from '@playwright/test';
import {setBetaTesting} from './helpers/beta';

const route = (path: string, flags = '') => '/lemma/?demo=1&flags=v7Shell,v6Shell,-v8Look,' + flags + '#' + path;
const nav = (page: Page) => page.getByRole('navigation', {name: 'Main navigation'});
const standard = ['Today', 'Study', 'Calendar', 'Life', 'Progress'];
const alternate = ['Today', 'Study', 'Browser', 'Calendar', 'More'];

for (const layout of [
  {option: 'A', labels: standard, path: '/life', active: 'Life'},
  {option: 'B', labels: alternate, path: '/life/browser', active: 'Browser'},
]) {
  for (const width of [320, 700, 1100]) {
    test(`OS navigation release audit at ${width} px in Option ${layout.option}`, async ({page}) => {
      await page.setViewportSize({width, height: 850});
      if (layout.option === 'B') {
        await setBetaTesting(page);
        await page.addInitScript(() => localStorage.setItem('lemma.os-navigation', 'B'));
      }
      await page.goto(route(layout.path, 'osNav,life'));
      await expect(nav(page).getByRole('link')).toHaveCount(5);
      for (const label of layout.labels) await expect(nav(page).getByRole('link', {name: label, exact: true})).toBeVisible();
      await expect(nav(page).getByRole('link', {name: layout.active})).toHaveAttribute('aria-current', 'page');
      const boxes = await nav(page).getByRole('link').evaluateAll(links => links.map(link => {
        const {left, right, top, bottom} = link.getBoundingClientRect();
        return {left, right, top, bottom};
      }));
      for (const [index, box] of boxes.entries()) {
        expect(box.left).toBeGreaterThanOrEqual(0);
        expect(box.right).toBeLessThanOrEqual(width);
        expect(box.right - box.left).toBeGreaterThanOrEqual(44);
        expect(box.bottom - box.top).toBeGreaterThanOrEqual(44);
        if (index > 0) {
          const previous = boxes[index - 1];
          if (width === 320) expect(box.left).toBeGreaterThanOrEqual(previous.right - 1);
          else expect(box.top).toBeGreaterThanOrEqual(previous.bottom - 1);
        }
      }
      if (width === 1100) {
        const library = page.getByRole('navigation', {name: 'Library'});
        for (const name of ['Activity', 'Mail', 'Memory', 'Web', 'Security']) {
          await expect(library.getByRole('link', {name, exact: true})).toBeVisible();
        }
        await library.getByRole('link', {name: 'Security', exact: true}).click();
        const security = page.getByRole('region', {name: 'Connections and security'});
        const connections = security.getByRole('region', {name: 'Connections', exact: true});
        await expect(connections.getByText('No AI connections.')).toBeVisible();
        await expect(connections.getByRole('link', {name: 'Manage integrations'})).toHaveAttribute('href', '#/settings?section=integrations');
        await expect(security.getByRole('button', {name: 'Stop all AI access'})).toBeDisabled();
      }
    });
  }
}

test('Study combines existing routes and Progress opens the Life segment', async ({page}) => {
  await page.goto(route('/life', 'osNav,life'));
  await nav(page).getByRole('link', {name: 'Study'}).click();
  const sections = page.getByRole('navigation', {name: 'Study sections'});
  const review = sections.getByRole('link', {name: 'Review', exact: true});
  await expect(review).toHaveAttribute('aria-current', 'page');
  await sections.getByRole('link', {name: 'Paths'}).click();
  await expect(sections.getByRole('link', {name: 'Paths'})).toHaveAttribute('aria-current', 'page');
  await sections.getByRole('link', {name: 'Cards'}).click();
  await expect(sections.getByRole('link', {name: 'Cards'})).toHaveAttribute('aria-current', 'page');
  await sections.getByRole('link', {name: 'Practice'}).click();
  await expect(sections.getByRole('link', {name: 'Practice'})).toHaveAttribute('aria-current', 'page');
  await nav(page).getByRole('link', {name: 'Calendar'}).click();
  await expect(page).toHaveURL(/#\/calendar/);
  await nav(page).getByRole('link', {name: 'Progress'}).click();
  await page.getByRole('navigation', {name: 'Progress sections'}).getByRole('link', {name: 'Life'}).click();
  await expect(page.getByRole('heading', {name: 'Sleep, screen time and study'})).toBeVisible();
  await expect(page.getByText(/Screen time ·/).first()).toBeVisible();
});

test('Reader Library stays reachable with five OS destinations on mobile', async ({page}) => {
  await page.setViewportSize({width: 320, height: 800});
  await page.goto(route('/review', 'osNav,life,reader'));
  await expect(nav(page).getByRole('link')).toHaveCount(5);
  await page.getByRole('navigation', {name: 'Study sections'}).getByRole('link', {name: 'Library', exact: true}).click();
  await expect(page).toHaveURL(/#\/read$/);
  await expect(page.getByRole('heading', {name: 'Library', exact: true})).toBeVisible();
  await expect(nav(page).getByRole('link')).toHaveCount(5);
});

test('Beta Settings selects Option B and keeps it on the same device', async ({page}) => {
  await setBetaTesting(page);
  await page.goto(route('/settings'));
  for (const label of standard) await expect(nav(page).getByRole('link', {name: label, exact: true})).toBeVisible();
  await page.getByRole('link', {name: 'Beta Navigation options'}).click();
  await page.getByRole('radio', {name: 'Option B · Browser and More'}).click();
  for (const label of alternate) await expect(nav(page).getByRole('link', {name: label, exact: true})).toBeVisible();
  await nav(page).getByRole('link', {name: 'Browser'}).click();
  await expect(page.getByRole('heading', {name: 'Recent AI activity'})).toBeVisible();
  await page.getByRole('button', {name: 'Open on phone'}).click();
  await expect(page.getByText(/from your Android phone/)).toBeVisible();
  await nav(page).getByRole('link', {name: 'More'}).click();
  await expect(page.getByRole('navigation', {name: 'More destinations'}).getByRole('link')).toHaveCount(7);
  await page.reload();
  await expect(nav(page).getByRole('link', {name: 'More'})).toHaveAttribute('aria-current', 'page');
  await page.goto(route('/settings?section=advanced', '-osNav'));
  await expect(nav(page).getByRole('link', {name: 'Paths', exact: true})).toBeVisible();
  await expect(page.getByRole('radio', {name: /Option B/})).toHaveCount(0);
});

test('OS navigation keeps its destinations when Life data is independently off', async ({page}) => {
  await page.setViewportSize({width: 1100, height: 850});
  await page.goto(route('/life', 'osNav,-life'));
  await expect(nav(page).getByRole('link')).toHaveCount(5);
  for (const label of standard) await expect(nav(page).getByRole('link', {name: label, exact: true})).toBeVisible();
  const library = page.getByRole('navigation', {name: 'Library'});
  for (const name of ['Activity', 'Mail', 'Memory', 'Web', 'Security']) {
    await expect(library.getByRole('link', {name, exact: true})).toBeVisible();
    await library.getByRole('link', {name, exact: true}).click();
    await expect(page.getByText('Life is turned off on this device.')).toBeVisible();
    await expect(page.getByRole('heading', {name: 'Page not found'})).toHaveCount(0);
  }
  await expect(page.getByRole('region', {name: 'Life security'})).toBeVisible();
  await page.getByRole('link', {name: 'Open Beta settings', exact: true}).click();
  await expect(page.getByRole('switch', {name: 'Beta testing', exact: true})).toBeVisible();
});
