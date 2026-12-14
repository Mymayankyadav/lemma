import {test, expect} from '@playwright/test';
import {V12_FLAGS} from './helpers/v12-audit';

const open = (path: string, v12 = true) => './?demo=1&flags=' + (v12 ? V12_FLAGS : V12_FLAGS.replace('v12Look','-v12Look')) + '#' + path;
test('Life landing opens its sections as details and the active hub returns home', async ({page}) => {
  await page.setViewportSize({width:390,height:844});
  await page.goto(open('/life'));
  await expect(page.getByRole('navigation', {name:'Life pages'})).toHaveCount(0);
  const rows = page.getByRole('list', {name:'Life sections'});
  await expect(rows.getByRole('link')).toHaveText([
    /Mail/, /Money/, /Web/, /Memory/, /Mindful practice/, /Browser/, /Companion/,
  ]);
  await expect(page.getByRole('heading',{name:/Needs you/})).toBeVisible();
  for (const name of ['Mail','Money','Web','Memory','Mindful practice','Browser','Companion']) {
    await rows.getByRole('link',{name,exact:true}).click();
    const header=page.locator('header.v12-appbar').first();
    await expect(header).toHaveAttribute('data-tier','detail');
    await expect(header.locator('.v12-sub')).toHaveText('Life');
    await expect(header.locator('.v12-title')).toHaveText(name);
    // OS-F10 Part I: no ⌘K hint on a phone (the Browser page keeps its search bar).
    if (name === 'Browser') {
      await expect(page.locator('#main-content .v8-universal-bar')).toBeVisible();
      await expect(page.locator('#main-content .v8-universal-command')).toBeHidden();
    }
    const hub=page.getByRole('navigation',{name:'Main navigation'}).getByRole('link',{name:'Life',exact:true});
    await expect(hub).toHaveAttribute('aria-current','page');
    await hub.click();
    await expect(page).toHaveURL(/#\/life$/);
    await expect(rows).toBeVisible();
  }
});
test('Progress landing preserves deep links and owns all three details', async ({page}) => {
  await page.setViewportSize({width:390,height:844});
  await page.goto(open('/insights'));
  await expect(page.getByRole('navigation',{name:'Progress sections'})).toHaveCount(0);
  const rows=page.getByRole('region',{name:'Progress destinations'});
  await expect(rows.getByRole('link')).toHaveText([/Learning/,/Life stats/,/Time log/]);
  for(const name of ['Learning','Life stats','Time log']){
    await rows.getByRole('link',{name,exact:true}).click();
    const header=page.locator('header.v12-appbar').first();
    await expect(header).toHaveAttribute('data-tier','detail');
    await expect(header.locator('.v12-title')).toHaveText(name);
    await expect(header.locator('.v12-sub')).toHaveText('Progress');
    const hub=page.getByRole('navigation',{name:'Main navigation'}).getByRole('link',{name:'Progress',exact:true});
    await expect(hub).toHaveAttribute('aria-current','page');
    await hub.click();
    await expect(page).toHaveURL(/#\/insights$/);
    await expect(rows).toBeVisible();
  }
});
test('More has only workspace and Browser links', async ({page}) => {
  await page.goto(open('/more'));
  await expect(page.locator('#main-content a')).toHaveText([/Open Browser/, /Settings/, /Connections/, /Security/]);
});
for(const width of [1000,1280]) test('rail expands only its current hub at '+width,async ({page})=>{
  await page.setViewportSize({width,height:844});
  await page.goto(open('/insights/life'));
  const rail=page.getByRole('navigation',{name:'Main navigation'});
  await expect(rail.getByRole('list',{name:'Progress sections'}).getByRole('link')).toHaveText(['Learning','Life stats','Time log']);
  await rail.getByRole('link',{name:'Life',exact:true}).click();
  await expect(rail.getByRole('list',{name:'Progress sections'})).toHaveCount(0);
  await expect(rail.getByRole('list',{name:'Life sections'}).getByRole('link')).toHaveText(['Mail','Money','Spending','Budgets','Bills','Investments','Decisions','Stock','Accounts','Web','Memory','Mindful practice']);
  await rail.getByRole('link',{name:'Calendar',exact:true}).click();
  await expect(rail.getByRole('list',{name:'Calendar sections'}).getByRole('link')).toHaveText(['Tasks']);
  await rail.getByRole('link',{name:'Study',exact:true}).click();
  await expect(rail.getByRole('list',{name:'Study sections'}).getByRole('link')).toHaveText(['Review','Paths','Cards','Atlas','Practice','Library']);
});
test('legacy Life and Progress tabs stay visible',async ({page})=>{
  await page.goto(open('/life',false));
  await expect(page.getByRole('navigation',{name:'Life pages'})).toBeVisible();
  await page.goto(open('/insights',false));
  await expect(page.getByRole('navigation',{name:'Progress sections'})).toBeVisible();
});

test('v12 workspace deep links do not require the old osNav choice', async ({page})=>{
  await page.goto(open('/more').replace(',osNav,',',-osNav,'));
  await expect(page.getByRole('link',{name:'Open Browser'})).toBeVisible();
  await page.getByRole('link',{name:'Open Browser'}).click();
  await expect(page.locator('header.v12-appbar .v12-title').first()).toHaveText('Browser');
  await expect(page.getByRole('navigation',{name:'Main navigation'}).getByRole('link',{name:'Life',exact:true})).toHaveAttribute('aria-current','page');
});

 test('Life disabled remains a reachable hub when v12 is on without osNav', async ({page}) => {
  await page.goto(open('/life').replace(',osNav,',',-osNav,').replace(',life,',',-life,'));
  await expect(page.getByRole('region',{name:'Life availability'})).toBeVisible();
  await expect(page.getByRole('link',{name:'Open Beta settings'})).toBeVisible();
  await expect(page.getByRole('navigation',{name:'Main navigation'}).getByRole('link',{name:'Life',exact:true})).toHaveAttribute('aria-current','page');
});
