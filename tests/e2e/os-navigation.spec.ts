import {expect, test, type Page} from '@playwright/test';
import {setBetaTesting} from './helpers/beta';
import {NOW} from './v7-scenes';

// V12: this spec tests the v8 look with Beta testing on, so it pins -v12Look (as OS-L50 pinned -v8Look).
const route = (path: string, flags = '') => '/lemma/?demo=1&flags=v7Shell,v6Shell,-v8Look,-v12Look,' + flags + '#' + path;
const nav = (page: Page) => page.getByRole('navigation', {name: 'Main navigation'});
const optionA = ['Today', 'Study', 'Calendar', 'Life', 'Progress'];
const optionB = ['Today', 'Study', 'Money', 'Browser', 'More'];
const v8Flags = 'osNav,life,money,v8Look';

async function chooseOptionA(page: Page) {
  await setBetaTesting(page);
  await page.addInitScript(() => localStorage.setItem('lemma.os-navigation', 'A'));
}

async function expectDestinations(page: Page, labels: string[]) {
  const links = nav(page).getByRole('link');
  await expect(links).toHaveCount(5);
  await expect(links.locator('.v7-tab-label')).toHaveText(labels);
  for (const label of labels) await expect(nav(page).getByRole('link', {name: label, exact: true})).toBeVisible();
}

for (const layout of [
  {option: 'A', labels: optionA, path: '/life', active: 'Life'},
  {option: 'B', labels: optionB, path: '/life/browser', active: 'Browser'},
]) {
  for (const width of [320, 700, 1100]) {
    test(`v7 navigation release audit at ${width} px in Option ${layout.option}`, async ({page}) => {
      await page.setViewportSize({width, height: 850});
      if (layout.option === 'A') await chooseOptionA(page);
      await page.goto(route(layout.path, 'osNav,life,money,-v8Look'));
      await expectDestinations(page, layout.labels);
      await expect(nav(page).getByRole('link', {name: layout.active})).toHaveAttribute('aria-current', 'page');
      const boxes = await nav(page).getByRole('link').evaluateAll(links => links.map(link => {
        const {left, right, top, bottom} = link.getBoundingClientRect();
        return {left, right, top, bottom};
      }));
      for (const [index, box] of boxes.entries()) {
        expect(box.left).toBeGreaterThanOrEqual(0);
        expect(box.right).toBeLessThanOrEqual(width);
        const minimumTarget = layout.option === 'B' ? 48 : 44;
        expect(box.right - box.left).toBeGreaterThanOrEqual(minimumTarget);
        expect(box.bottom - box.top).toBeGreaterThanOrEqual(minimumTarget);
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

for (const width of [390, 700, 1100]) {
  test(`v8 Option B keeps the five destinations and 48 px targets at ${width} px`, async ({page}) => {
    await setBetaTesting(page);
    await page.setViewportSize({width, height: 844});
    await page.goto(route('/review', v8Flags));
    await expectDestinations(page, optionB);
    await expect(nav(page).getByRole('link', {name: 'Study', exact: true})).toHaveAttribute('aria-current', 'page');
    const links = await nav(page).getByRole('link').evaluateAll(elements => elements.map(link => {
      const {left,right,top,bottom} = link.getBoundingClientRect();
      const label = link.querySelector('.v7-tab-label')!;
      const scroller = link.closest('nav')!.getBoundingClientRect();
      return {left,right,top,bottom,fontSize: parseFloat(getComputedStyle(label).fontSize),scrollerLeft:scroller.left,scrollerRight:scroller.right};
    }));
    for (const [index, box] of links.entries()) {
      expect(box.left).toBeGreaterThanOrEqual(Math.max(0, box.scrollerLeft) - 1);
      expect(box.right).toBeLessThanOrEqual(Math.min(width, box.scrollerRight) + 1);
      expect(box.right - box.left).toBeGreaterThanOrEqual(48);
      expect(box.bottom - box.top).toBeGreaterThanOrEqual(48);
      expect(box.fontSize).toBeGreaterThanOrEqual(12);
      if (!index) continue;
      const previous = links[index - 1];
      if (width < 900) expect(box.left).toBeGreaterThanOrEqual(previous.right - 1);
      else expect(box.top).toBeGreaterThanOrEqual(previous.bottom - 1);
    }
    const capture = page.getByRole('button', {name: 'Capture', exact: true});
    await expect(capture).toBeVisible();
    const box = (await capture.boundingBox())!;
    expect(box.width).toBeGreaterThanOrEqual(48);
    expect(box.height).toBeGreaterThanOrEqual(48);
  });
}

test('Study combines existing routes and Option A Progress opens the Life segment', async ({page}) => {
  await chooseOptionA(page);
  await page.goto(route('/life', 'osNav,life,-v8Look'));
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
  await page.goto(route('/review', 'osNav,life,reader,-v8Look'));
  await expect(nav(page).getByRole('link')).toHaveCount(5);
  await page.getByRole('navigation', {name: 'Study sections'}).getByRole('link', {name: 'Library', exact: true}).click();
  await expect(page).toHaveURL(/#\/read$/);
  await expect(page.getByRole('heading', {name: 'Library', exact: true})).toBeVisible();
  await expect(nav(page).getByRole('link')).toHaveCount(5);
});

for (const mode of ['day', 'night'] as const) {
  test(`Beta navigation separates the choices and marks the selected row in ${mode}`, async ({page}) => {
    await page.setViewportSize({width: 1180, height: 820});
    await setBetaTesting(page);
    await page.addInitScript(mode => localStorage.setItem('lemma.ui', JSON.stringify({mode})), mode);
    await page.goto(route('/settings?section=beta', '-v8Look'));
    const choices = page.getByRole('radiogroup', {name: 'Main navigation layout'});
    const a = choices.getByRole('radio', {name: /^Option A/});
    const b = choices.getByRole('radio', {name: /^Option B/});
    const [first, second] = await Promise.all([a.boundingBox(), b.boundingBox()]);
    expect(second!.y).toBeGreaterThanOrEqual(first!.y + first!.height);
    await expect(b.locator('svg')).toBeVisible();
    await expect(a.locator('svg')).toHaveCount(0);
    await a.click();
    await expect(a).toBeChecked();
    await expect(a.locator('svg')).toBeVisible();
    await expect(b.locator('svg')).toHaveCount(0);
  });
}

test('Beta Settings defaults to Option B and keeps both explicit choices on the device', async ({page}) => {
  await setBetaTesting(page);
  await page.goto(route('/settings', '-v8Look'));
  await expectDestinations(page, optionB);
  await page.getByRole('link', {name: 'Beta Navigation options'}).click();
  const choiceA = page.getByRole('radio', {name: /^Option A/});
  const choiceB = page.getByRole('radio', {name: 'Option B · Browser and More'});
  await expect(choiceB).toBeChecked();
  await choiceA.click();
  await expectDestinations(page, optionA);
  await page.reload();
  await expect(choiceA).toBeChecked();
  await expectDestinations(page, optionA);
  await choiceB.click();
  await expectDestinations(page, optionB);
  await nav(page).getByRole('link', {name: 'Browser'}).click();
  await expect(page.getByRole('heading', {name: 'Recent AI activity'})).toBeVisible();
  await page.getByRole('button', {name: 'Open on phone'}).click();
  await expect(page.getByText(/from your Android phone/)).toBeVisible();
  await nav(page).getByRole('link', {name: 'More'}).click();
  await expect(page.getByRole('navigation', {name: 'More destinations'}).getByRole('link')).toHaveCount(7);
  await page.reload();
  await expect(nav(page).getByRole('link', {name: 'More'})).toHaveAttribute('aria-current', 'page');
  await page.goto(route('/settings?section=advanced', '-osNav,-v8Look'));
  await expect(nav(page).getByRole('link', {name: 'Paths', exact: true})).toBeVisible();
  await expect(page.getByRole('radio', {name: /Option B/})).toHaveCount(0);
});

test('OS navigation keeps its destinations when Life data is independently off', async ({page}) => {
  await page.setViewportSize({width: 1100, height: 850});
  await page.goto(route('/life', 'osNav,-life,-v8Look'));
  await expectDestinations(page, optionB);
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

test.describe('Touch shortcuts', () => {
  test.use({hasTouch: true, isMobile: true});

  test('Study touch hold opens the shortcut menu and keeps Today active on release', async ({page}) => {
    await setBetaTesting(page);
    await page.goto(route('/', v8Flags));
    const study = nav(page).getByRole('link', {name: 'Study', exact: true});
    await expect(study).toBeInViewport({ratio: 1});
    const box = (await study.boundingBox())!;
    const input = await page.context().newCDPSession(page);
    const menu = page.getByRole('menu', {name: 'Study shortcuts'});
    await input.send('Input.dispatchTouchEvent', {
      type: 'touchStart', touchPoints: [{x: box.x + box.width / 2, y: box.y + box.height / 2}],
    });
    try {
      await expect(menu).toBeVisible();
    } finally {
      await input.send('Input.dispatchTouchEvent', {type: 'touchEnd', touchPoints: []});
      await input.detach();
    }
    await expect(page).toHaveURL(/#\/$/);
    await expect(menu.getByRole('menuitem', {name: 'Start review'})).toBeFocused();
    await menu.getByRole('menuitem', {name: 'Cards'}).click();
    await expect(page).toHaveURL(/#\/cards$/);
  });
});

test('Study’s keyboard menu keeps the dock compact, returns focus and starts review', async ({page}) => {
  await setBetaTesting(page);
  await page.clock.setFixedTime(NOW);
  await page.goto(route('/review', v8Flags));
  const study = nav(page).getByRole('link', {name: 'Study', exact: true});
  const review = page.getByRole('navigation', {name: 'Study sections'}).getByRole('link', {name: 'Review', exact: true});
  await expect(study).toHaveAccessibleDescription(/\d+ cards due/);
  await expect(review).toHaveAccessibleDescription((await study.getAttribute('aria-description'))!);
  await expect(study.locator('.v7-tab-pip')).toHaveText((await review.locator('small').textContent())!.trim());

  const button = nav(page).getByRole('button', {name: 'Study shortcuts'});
  const menu = page.getByRole('menu', {name: 'Study shortcuts'});
  await expect(button).toHaveAttribute('aria-haspopup', 'menu');
  await expect(button).toHaveAttribute('aria-expanded', 'false');
  await expect(button).toHaveCSS('opacity', '0');
  await study.focus();
  await page.keyboard.press('Tab');
  await expect(button).toBeFocused();
  await expect(button).toHaveCSS('opacity', '1');
  const target = (await button.boundingBox())!;
  expect(target.width).toBeGreaterThanOrEqual(48);
  expect(target.height).toBeGreaterThanOrEqual(48);
  await page.keyboard.press('Enter');
  await expect(menu.getByRole('menuitem', {name: 'Start review'})).toBeFocused();
  await page.keyboard.press('ArrowDown');
  await expect(menu.getByRole('menuitem', {name: 'Cards'})).toBeFocused();
  await page.keyboard.press('Escape');
  await expect(menu).toBeHidden();
  await expect(button).toBeFocused();
  await page.keyboard.press('Enter');
  await expect(menu.getByRole('menuitem', {name: 'Start review'})).toBeFocused();
  await page.keyboard.press('Enter');
  await expect(page).toHaveURL(/#\/review\/run\?run=/);
});

test('the rail Money menu opens the purchase question form', async ({page}) => {
  await setBetaTesting(page);
  await page.setViewportSize({width: 1100, height: 844});
  await page.goto(route('/review', v8Flags));
  const button = nav(page).getByRole('button', {name: 'Money shortcuts'});
  await button.press('ArrowDown');
  const menu = page.getByRole('menu', {name: 'Money shortcuts'});
  await expect(menu.getByRole('menuitem', {name: 'Log money'})).toBeFocused();
  await page.keyboard.press('ArrowDown');
  await expect(menu.getByRole('menuitem', {name: 'Check a purchase'})).toBeFocused();
  await page.keyboard.press('Enter');
  await expect(page).toHaveURL(/#\/money\/ask$/);
  await expect(page.getByRole('textbox', {name: 'What are you deciding?'})).toBeVisible();
});

test('all five dock labels are readable and reachable at 200 percent text', async ({page}) => {
  await setBetaTesting(page);
  await page.goto(route('/money', v8Flags));
  await expectDestinations(page, optionB);
  const readable = (name: string) => nav(page).getByRole('link', {name, exact: true}).evaluate(element => {
    const label = element.querySelector('.v7-tab-label')!;
    const rect = label.getBoundingClientRect(), area = element.closest('nav')!.getBoundingClientRect();
    return parseFloat(getComputedStyle(label).fontSize) >= 24 &&
      rect.width > 0 && rect.height > 0 && rect.left >= area.left - 1 && rect.right <= area.right + 1;
  });
  await page.locator('html').evaluate(node => {node.style.fontSize = '200%';});
  await expect.poll(() => readable('Money'), 'the current destination stays visible when the dock scrolls').toBe(true);
  for (const name of optionB) {
    const link = nav(page).getByRole('link', {name, exact: true});
    await link.focus();
    await expect(link).toBeFocused();
    await expect.poll(() => readable(name), name).toBe(true);
  }
});
