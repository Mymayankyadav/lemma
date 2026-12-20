import {test,expect} from '@playwright/test';
import {setBetaTesting} from './helpers/beta';

test.use({locale:'en-IN',timezoneId:'Asia/Kolkata',viewport:{width:390,height:844},reducedMotion:'reduce'});

for(const v12 of [false,true]){
 test(`OS-F10C day opens at now and free hours accept a tap (v12=${v12})`,async({page})=>{
  await page.clock.setFixedTime(new Date('2026-11-09T10:15:00+05:30'));
  await setBetaTesting(page);
  const url='/lemma/?demo=first-use&flags=v7Shell,v6Shell,v8Look,'+(v12?'v12Look':'-v12Look')+'#/calendar';
  await page.goto(url+'?view=day&date=2026-11-09');
  const grid=page.getByRole('region',{name:'Day time grid'});
  await expect(grid).toBeVisible();
  const now=grid.locator('[data-calendar-now]');
  await expect(now).toBeVisible();
  await expect.poll(async()=>{
   const g=await grid.boundingBox(),n=await now.boundingBox();
   return g&&n?Math.abs(n.y-g.y-g.height/3):Infinity;
  }).toBeLessThan(20);
  const hint=grid.getByText('Tap a free time to add a block · or use Plan my day',{exact:true});
  await expect(grid.locator('[data-kind="suggested"]').first()).toBeVisible();
  await expect(hint).toHaveCount(0);
  await expect(grid.locator('.v7-cal-slots > i')).toHaveCount(24);
  if(v12){
   await expect(page.getByRole('navigation',{name:'Calendar sections'})).toHaveCount(0);
   await expect(page.getByRole('toolbar',{name:'Calendar controls'}).getByRole('button',{name:'Plan my day'})).toBeVisible();
   await expect(page.locator('.v12-cal-day-head')).toHaveCount(0);
  }
  await page.goto(url+'?view=day&date=2026-11-08');
  await expect(grid).toBeVisible();
  await expect(hint).toBeInViewport();
  const box=await hint.boundingBox();
  if(!box)throw new Error('Missing open time hint');
  await page.mouse.click(box.x+box.width/2,box.y+box.height/2);
  await expect(page).toHaveURL(/new=block/);
  await page.goto(url+'?view=day&date=2026-11-10');
  await expect(grid).toBeVisible();
  const eight=grid.locator('time[datetime="2026-11-10T02:30:00.000Z"]');
  await expect.poll(async()=>{
   const g=await grid.boundingBox(),t=await eight.boundingBox();
   return g&&t?Math.abs(t.y-g.y):Infinity;
  }).toBeLessThan(20);
  for(const view of ['week',...(v12?['week&span=3']:[])]){
   await page.goto(url+'?view='+view+'&date=2026-11-10');
   const week=page.getByRole('region',{name:'Week time grid'});
   await expect(week).toBeVisible();
   await expect(week.locator('.v7-wk-gutter time').first()).toBeAttached();
   await expect(week.locator('.v7-cal-empty-state')).toHaveCount(0);
  }
 });
}
