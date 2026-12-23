import {expect,test} from './browser-test';

for (const night of [false,true]) test('466 previews both dates and undoes them together '+(night?'at night':'by day'),async({page,show,context})=>{
  await context.route('https://papers.example.org/**',r=>r.fulfill({body:'Source'}));
  await show('report',night);
  const count=()=>page.evaluate(()=>(window as unknown as {entries:Map<string,unknown>}).entries.size);
  await expect(page.getByRole('heading',{name:'What I found'})).toBeVisible();
  await expect(page.locator('.ln-report-source time').first()).toHaveText('23 Dec 2026');
  await page.getByRole('button',{name:'Put the dates in'}).click();
  await expect(page.getByRole('dialog').getByRole('listitem')).toHaveCount(2);
  expect(await count()).toBe(0);
  await page.getByRole('button',{name:'Add to calendar'}).click();
  await expect.poll(count).toBe(2);
  await page.getByRole('button',{name:'Undo'}).click();
  await expect.poll(count).toBe(0);
  const source=page.waitForEvent('popup');
  await page.getByRole('link',{name:'Source 1'}).click();
  await expect(await source).toHaveURL('https://papers.example.org/0');
});
