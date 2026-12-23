import {expect,test} from './browser-test';
import type {Seat,lineLayout} from '../../../src/app/line/seat';

type Bridge={layouts:ReturnType<typeof lineLayout>[];seat:(value:Seat)=>void};
test('native geometry reflects a put-away page, open slot and four places without transmitting field text',async({page,show})=>{
  await show('seat');
  await page.waitForFunction(()=>'seat' in window);
  const last=()=>page.evaluate(()=>(window as unknown as Bridge).layouts.at(-1));
  const change=(putAway:boolean)=>page.evaluate(away=>(window as unknown as Bridge)
    .seat({side:'right',size:'key',pages:2,putAway:away}),putAway);
  await expect.poll(async()=>(await last())?.bar?.w).toBe(362);
  expect((await last())?.places.web).toMatchObject({h:48});
  await change(false);
  await expect.poll(async()=>(await last())?.bar?.w).toBe(244);
  await page.getByRole('textbox').fill('My words');
  await expect.poll(async()=>(await last())?.slot?.w).toBe(91);
  expect((await last())?.bar?.w).toBe(362);
  await change(true);
  await page.getByRole('textbox').blur();
  await expect(page.locator('[data-away] .ln-place-core')).toHaveAttribute('r','4.5');
  await expect.poll(async()=>(await last())?.slot).toBeNull();
  expect(await page.evaluate(()=>JSON.stringify((window as unknown as Bridge).layouts))).not.toContain('My words');
});

test('geometry includes the Web field and only a transient origin for opening a page',async({page,show})=>{
  await show('seat');
  await page.waitForFunction(()=>'seat' in window);
  const last=()=>page.evaluate(()=>(window as unknown as Bridge).layouts.at(-1));
  await expect.poll(async()=>(await last())?.webField?.w??0).toBeGreaterThan(0);
  await page.getByRole('textbox').fill('Keep the draft private');
  for (const pages of [2,10]) {
    await page.evaluate(count=>(window as unknown as Bridge).seat({side:'left',size:'count',pages:count,putAway:false}),pages);
    await expect.poll(async()=>(await last())?.slot?.w).toBe(pages===2?75:85);
  }
  // On a phone the four places return when the keyboard closes.
  await page.getByRole('textbox').blur();
  await expect(page.getByRole('link',{name:'Web'})).toBeVisible();
  await page.getByRole('link',{name:'Web'}).click();
  await expect.poll(async()=>page.evaluate(()=>(window as unknown as Bridge).layouts.some(layout=>layout.openPage?.h===48))).toBe(true);
  await expect.poll(async()=>(await last())?.openPage).toBeNull();
  expect(await page.evaluate(()=>JSON.stringify((window as unknown as Bridge).layouts))).not.toContain('Keep the draft private');
});
