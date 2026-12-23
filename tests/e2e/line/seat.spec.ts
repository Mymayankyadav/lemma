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
