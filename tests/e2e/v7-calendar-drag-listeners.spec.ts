import {expect,test,type CDPSession,type Page} from '@playwright/test';
import {at,DATE,NOW} from './v7-scenes';

test.use({locale:'en-IN',timezoneId:'Asia/Kolkata'});

const dayGrid=(page:Page)=>page.getByRole('region',{name:'Day time grid'});
const studyBlock=(page:Page)=>page.getByRole('button',{name:/^Solve analysis problems, Planned study/});

test.beforeEach(async({page})=>{
 await page.clock.setFixedTime(NOW);
 await page.goto(at(`/calendar?view=day&date=${DATE}`));
 await expect(studyBlock(page)).toBeVisible();
});

async function inspectTouchMoves(client:CDPSession){
 const {result:{objectId}}=await client.send('Runtime.evaluate',{expression:'window'});
 if(!objectId)throw new Error('Could not inspect Calendar window listeners');
 return async()=>{
  const {listeners}=await client.send('DOMDebugger.getEventListeners',{objectId});
  return listeners.filter(listener=>listener.type==='touchmove').length;
 };
}

test('Day releases window touchmove listeners after each block drop',async({page})=>{
 const block=studyBlock(page);
 const preview=dayGrid(page).locator('.v7-cal-block').filter({has:block});
 const listeners=await inspectTouchMoves(await page.context().newCDPSession(page));
 const baseline=await listeners();
 const addedListeners:number[]=[];

 for(const offset of [-25,25,-25]){
  const before=await block.getAttribute('aria-label');
  await block.scrollIntoViewIfNeeded();
  const box=(await block.boundingBox())!;
  const x=box.x+box.width/2,y=box.y+box.height/2;
  await page.mouse.move(x,y);
  await page.mouse.down();
  await page.mouse.move(x,y+offset);
  await expect(preview).toHaveAttribute('data-lifted','true');
  await page.mouse.up();
  await expect(preview).toHaveAttribute('data-lifted','false');
  await expect(block).not.toHaveAttribute('aria-busy','true');
  await expect(block).not.toHaveAttribute('aria-label',before!);
  addedListeners.push(await listeners()-baseline);
 }
 expect(addedListeners).toEqual([0,0,0]);
});

test.describe('Calendar Day touch drag cleanup',()=>{
 test.use({hasTouch:true,isMobile:true});

 for(const exit of ['cancellation','leaving Day view'] as const){
  test(`Day releases window touchmove listeners after ${exit}`,async({page})=>{
   const block=studyBlock(page);
   const preview=dayGrid(page).locator('.v7-cal-block').filter({has:block});
   const resize=block.locator('[data-grid-resize]');
   await resize.scrollIntoViewIfNeeded();
   const box=(await resize.boundingBox())!;
   const x=box.x+box.width/2,y=box.y+box.height/2;
   const client=await page.context().newCDPSession(page);
   const listeners=await inspectTouchMoves(client);
   const baseline=await listeners();

   await client.send('Input.dispatchTouchEvent',{type:'touchStart',touchPoints:[{x,y}]});
   await client.send('Input.dispatchTouchEvent',{type:'touchMove',touchPoints:[{x,y:y+25}]});
   await expect(preview).toHaveAttribute('data-lifted','true');

   if(exit==='cancellation'){
    const before=await block.getAttribute('aria-label');
    await client.send('Input.dispatchTouchEvent',{type:'touchCancel',touchPoints:[]});
    await expect(preview).toHaveAttribute('data-lifted','false');
    await expect(block).toHaveAttribute('aria-label',before!);
   }else{
    await page.goto(at(`/calendar?view=month&date=${DATE}`));
    await expect(dayGrid(page)).toHaveCount(0);
   }
   expect(await listeners()).toBe(baseline);
  });
 }
});
