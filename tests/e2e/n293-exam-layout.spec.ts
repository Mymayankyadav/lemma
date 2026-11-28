import {expect,test,type Page,type TestInfo} from '@playwright/test';

test.use({serviceWorkers:'block',viewport:{width:390,height:844},isMobile:true,hasTouch:true});

const scenes=[
 {name:'Today',path:'/',region:'Upcoming exam',delay:/\/assets\/(TodayExams|home-demo)-/},
 {name:'Review',path:'/review',region:'After-exam review',delay:/\/assets\/home-demo-/},
 {name:'Path',path:'/p/real-analysis?tab=exam',region:'Coverage ledger',delay:/\/assets\/(demo-api|home-demo)-/},
] as const;

async function observeLayout(page:Page){
 await page.clock.setFixedTime(new Date('2026-11-09T08:13:00Z'));
 await page.addInitScript(()=>{
  const shifts:number[]=[];
  Object.assign(window,{lemmaColdLayout:shifts});
  new PerformanceObserver(list=>{
   for(const entry of list.getEntries() as (PerformanceEntry&{hadRecentInput:boolean;value:number})[]){
    if(!entry.hadRecentInput)shifts.push(entry.value);
   }
  }).observe({type:'layout-shift',buffered:true});
 });
}

async function expectStableLayout(page:Page,testInfo:TestInfo){
 const shifts=await page.evaluate(async()=>{
  await document.fonts.ready;
  await new Promise<void>(resolve=>requestAnimationFrame(()=>requestAnimationFrame(()=>resolve())));
  return (window as unknown as {lemmaColdLayout:number[]}).lemmaColdLayout;
 });
 await testInfo.attach('cold-layout-shifts',{body:JSON.stringify(shifts),contentType:'application/json'});
 expect(shifts.reduce((total,value)=>total+value,0)).toBeLessThanOrEqual(0.05);
}

for(const scene of scenes)test(`${scene.name} cold exam content stays within the layout shift budget`,async({page},testInfo)=>{
 await observeLayout(page);
 await page.route(scene.delay,async route=>{
  const response=await route.fetch();
  // The rest of the route can render while the exam assets are delayed.
  await new Promise(resolve=>setTimeout(resolve,450));
  await route.fulfill({response});
 });
 await page.goto('/lemma/?demo=1&flags=v7Shell,examMode#'+scene.path);
 await expect(page.getByRole(scene.name==='Path'?'heading':'region',{name:scene.region,exact:true})).toBeVisible();
 if(scene.name==='Today')await expect(page.getByRole('region',{name:'Your next step'})).toBeVisible();
 if(scene.name==='Review')await expect(page.getByRole('region',{name:'Review counts'})).toBeVisible();
 if(scene.name==='Path')await expect(page.getByRole('tab',{name:'Exam'})).toBeVisible();
 await expectStableLayout(page,testInfo);
});

test('Calendar Day keeps its time grid stable when due actions arrive',async({page},testInfo)=>{
 await observeLayout(page);
 const connection=await page.context().newCDPSession(page);
 await connection.send('Network.enable');
 await connection.send('Network.setCacheDisabled',{cacheDisabled:true});
 await connection.send('Network.emulateNetworkConditions',{
  offline:false,latency:150,downloadThroughput:1_600_000/8,uploadThroughput:750_000/8,
 });
 await page.goto('/lemma/?demo=1&flags=v7Shell,examMode#/calendar?view=day&date=2026-11-09');
 await expect(page.getByRole('button',{name:/overdue\. Triage/})).toBeVisible({timeout:15_000});
 await expect(page.getByRole('region',{name:'Day time grid'})).toBeVisible();
 await expectStableLayout(page,testInfo);
});
