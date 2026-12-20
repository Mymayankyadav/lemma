import {setBetaTesting} from './helpers/beta';
import {expect,test,type Page} from '@playwright/test';
import {at,NOW} from './v7-scenes';

test.use({serviceWorkers:'block',timezoneId:'Asia/Kolkata'});
test.beforeEach(async({page})=>{await setBetaTesting(page);await page.clock.setFixedTime(NOW);});

const visit=(path:string)=>at(path).replace('v7Shell,v6Shell#','v7Shell,v6Shell#');
const tabs=(page:Page)=>page.getByRole('navigation',{name:'Main navigation'});

async function expectReadingFocus(page:Page){
 const heading=page.locator('main h1').first();
 await expect(heading).toBeFocused();
 await expect(heading).toHaveAttribute('data-reading-anchor','');
 expect(await heading.evaluate(node=>{
  const style=getComputedStyle(node);
  return [style.outlineStyle,style.boxShadow];
 })).toEqual(['none','none']);
}

test('reading focus is available without a ring on initial, keyboard and Back navigation',async({page})=>{
 await page.addInitScript(()=>localStorage.setItem('lemma.os-navigation','A'));
 await page.setViewportSize({width:1000,height:844});
 await page.goto(visit('/'));
 await expectReadingFocus(page);
 await expect(page.locator('html')).toHaveAttribute('data-v7-beta','');
 await expect(page.locator('html[data-v7-beta]')).toHaveCount(1);
 await expect(page.locator('html')).not.toHaveAttribute('data-v8','');
 await page.keyboard.press('2');
 await expect(page).toHaveURL(/#\/review$/);
 await expectReadingFocus(page);
 await page.keyboard.press('4');
 await expect(page).toHaveURL(/#\/life$/);
 await expectReadingFocus(page);
 await page.goBack();
 await expect(page).toHaveURL(/#\/review$/);
 await expectReadingFocus(page);
 const link=tabs(page).getByRole('link',{name:'Study',exact:true});
 await link.focus();
 await page.keyboard.press('Tab');
 const calendar=tabs(page).getByRole('link',{name:'Calendar',exact:true});
 await expect(calendar).toBeFocused();
 expect(await calendar.evaluate(node=>node.matches(':focus-visible')&&getComputedStyle(node).outlineStyle==='solid')).toBe(true);
});

test('v8 reading focus preserves the ring rules with Browser and shortcut buttons',async({page})=>{
 await page.setViewportSize({width:1000,height:844});
 // V12: this spec tests the v8 look with Beta testing on, so it pins -v12Look (as OS-L50 pinned -v8Look).
 await page.goto(visit('/').replace('#',',v8Look,-v12Look#'));
 await expectReadingFocus(page);
 await expect(page.locator('html')).toHaveAttribute('data-v7-beta','');
 await expect(page.locator('html[data-v7-beta]')).toHaveCount(1);
 await page.keyboard.press('2');
 await expect(page).toHaveURL(/#\/review$/);
 await expectReadingFocus(page);
 await page.keyboard.press('4');
 await expect(page).toHaveURL(/#\/browser$/);
 await expectReadingFocus(page);
 await page.goBack();
 await expect(page).toHaveURL(/#\/review$/);
 await expectReadingFocus(page);
 const link=tabs(page).getByRole('link',{name:'Study',exact:true});
 await link.focus();
 await page.keyboard.press('Tab');
 const shortcuts=tabs(page).getByRole('button',{name:'Study shortcuts',exact:true});
 await expect(shortcuts).toBeFocused();
 await expect(shortcuts).toHaveAttribute('aria-haspopup','menu');
 await page.keyboard.press('Tab');
 const money=tabs(page).getByRole('link',{name:'Money',exact:true});
 await expect(money).toBeFocused();
 expect(await money.evaluate(node=>node.matches(':focus-visible')&&getComputedStyle(node).outlineStyle==='solid')).toBe(true);
});

for(const size of [{width:1180,height:788},{width:1133,height:712}])test(`the iPad Library clears Settings at ${size.width} × ${size.height}`,async({page})=>{
 await page.setViewportSize(size);
 await page.addInitScript(()=>{
  Object.defineProperties(navigator,{
   userAgent:{get:()=> 'Mozilla/5.0 (iPad; CPU OS 18_0 like Mac OS X) AppleWebKit/605.1.15 Version/18.0 Safari/604.1'},
   platform:{get:()=> 'iPad'},maxTouchPoints:{get:()=>5},
  });
 });
 await page.goto(visit('/'));
 const library=page.getByRole('navigation',{name:'Library'});
 const links=library.getByRole('link');
 const more=page.getByRole('button',{name:'More library links',exact:true});
 await expect(links).toHaveCount(12);
 await expect(library.getByRole('link',{name:'Money',exact:true})).toBeAttached();
 const clipped=await links.last().evaluate(node=>node.getBoundingClientRect().bottom>node.parentElement!.getBoundingClientRect().bottom+1);
 if(clipped){
  await expect(more).toBeVisible();
  await more.click();
  await expect(library.locator('a:focus')).toHaveCount(1);
 }
 await page.getByRole('button',{name:'Capture',exact:true}).focus();
 for(let index=0;index<12;index++){
  await page.keyboard.press('Tab');
  const link=links.nth(index);
  await expect(link).toBeFocused();
  expect(await link.evaluate(node=>{
   const box=node.getBoundingClientRect(),settings=document.querySelector('.v7-rail-settings')!.getBoundingClientRect();
   return box.bottom<=settings.top+1&&node.contains(document.elementFromPoint(box.x+6,box.y+box.height/2));
  })).toBe(true);
 }
 await expect(more).not.toBeVisible();
 await page.keyboard.press('Tab');
 await expect(page.locator('.v7-rail-settings')).toBeFocused();
});

test('Close the day reserves the actual bottom bar height, including at the end of scroll',async({page})=>{
 await page.setViewportSize({width:360,height:520});
 await page.goto(visit('/today/close'));
 const next=page.getByRole('button',{name:'Next',exact:true});
 await next.click();
 await next.click();
 const main=page.getByRole('main',{name:'Close the day'}),footer=main.locator('.v7-cd-footer');
 const aim=main.getByRole('textbox',{name:/Aim for tomorrow/});
 await expect(aim).toBeVisible();
 await page.evaluate(()=>window.scrollTo({top:document.documentElement.scrollHeight,behavior:'instant'}));
 const clearance=await aim.evaluate(input=>{
  const bar=document.querySelector('.v7-cd-footer')!.getBoundingClientRect();
  const root=document.documentElement;
  return {gap:bar.top-input.getBoundingClientRect().bottom,inset:parseFloat(getComputedStyle(root).getPropertyValue('--v7-bottom-chrome')),height:innerHeight-bar.top};
 });
 expect(clearance.inset).toBeCloseTo(clearance.height,0);
 expect(clearance.gap).toBeGreaterThanOrEqual(16);
 await expect(footer.getByRole('button',{name:'Close the day',exact:true})).toBeVisible();
});

test('the phone dock fades the scroll edge and keeps focused controls above it',async({page})=>{
 await page.goto(visit('/tasks'));
 const dock=page.locator('.v7-dock'),fade=page.locator('.v7-dock-fade');
 await expect(fade).toBeVisible();
 const fadeState=await fade.evaluate(node=>{
  const style=getComputedStyle(node),dock=document.querySelector('.v7-dock')!.getBoundingClientRect();
  return {pointerEvents:style.pointerEvents,height:dock.top-node.getBoundingClientRect().top};
 });
 expect(fadeState.pointerEvents).toBe('none');
 expect(fadeState.height).toBeCloseTo(32,0);
 const control=page.getByRole('checkbox',{name:/^Complete /}).last();
 await control.evaluate(element=>{
  const edge=document.querySelector('.v7-dock')!.getBoundingClientRect().top;
  window.scrollBy({top:element.getBoundingClientRect().bottom-edge-20,behavior:'instant'});
 });
 await page.keyboard.press('Tab');
 await control.evaluate(element=>(element as HTMLElement).focus({preventScroll:true}));
 await expect(control).toBeFocused();
 const top=(await dock.boundingBox())!.y;
 await expect.poll(async()=>{const box=(await control.boundingBox())!;return box.y+box.height;}).toBeLessThanOrEqual(top);
});

test('focus shifts a nested scroll panel when its control is behind the dock',async({page})=>{
 await page.goto(visit('/tasks'));
 await expect(page.locator('.v7-dock')).toBeVisible();
 await page.evaluate(()=>{
  const dock=document.querySelector('.v7-dock')!.getBoundingClientRect();
  const panel=document.createElement('div');
  panel.id='nested-scroll-probe';
  Object.assign(panel.style,{position:'fixed',zIndex:'5',left:'30%',right:'30%',top:'200px',bottom:'12px',overflowY:'auto'});
  const button=document.createElement('button');
  button.textContent='Nested panel control';
  Object.assign(button.style,{display:'block',height:'44px',marginTop:dock.top-205+'px',marginBottom:'200px'});
  panel.append(button);
  document.querySelector('main')!.append(panel);
 });
 const control=page.getByRole('button',{name:'Nested panel control'});
 expect(await control.evaluate(node=>node.getBoundingClientRect().bottom>document.querySelector('.v7-dock')!.getBoundingClientRect().top)).toBe(true);
 await page.keyboard.press('Tab');
 await control.evaluate(node=>(node as HTMLElement).focus({preventScroll:true}));
 await expect.poll(()=>control.evaluate(node=>{
  const box=node.getBoundingClientRect(),dock=document.querySelector('.v7-dock')!.getBoundingClientRect();
  return node.parentElement!.scrollTop>0&&box.bottom<=dock.top&&node.contains(document.elementFromPoint(box.x+4,box.y+4));
 })).toBe(true);
});

test('a registration failure appears in Settings once and stays clear of ritual actions',async({page})=>{
 await page.addInitScript(()=>{
  Object.defineProperty(ServiceWorkerContainer.prototype,'register',{value:()=>Promise.reject(new Error('registration blocked'))});
 });
 const notice=page.getByText('Offline app setup failed. You can still use Lemma while online.',{exact:true});
 await page.goto(visit('/today/close'));
 await expect(page.getByRole('button',{name:'Next',exact:true})).toBeVisible();
 await expect(notice).toHaveCount(0);
 await page.goto(visit('/settings'));
 await expect(notice).toHaveCount(1);
 await expect(notice).toHaveAttribute('role','status');
 expect(await notice.evaluate(node=>getComputedStyle(node).position)).toBe('static');
});

const routeChunk=(kind:'PathsV7'|'V7Path')=>new RegExp(`/(?:assets/${kind}-[^/]+\\.js|src/features/(?:projects|project)/v7/${kind}\\.tsx)(?:\\?|$)`);

async function recordFirstRouteFrame(page:Page){
 await page.evaluate(()=>{
  delete document.documentElement.dataset.testRouteFrame;
  document.addEventListener('click',()=>{
   const input=performance.now();
   requestAnimationFrame(()=>{
    const surface=document.querySelector<HTMLElement>('[data-immediate][data-loading-surface="route-skeleton"]');
    const insertedAt=Number(surface?.dataset.shownAt);
    document.documentElement.dataset.testRouteFrame=JSON.stringify({shape:surface?.querySelector('.lemma-route-skeleton')?.getAttribute('data-shape'),delay:insertedAt-input});
   });
  },{capture:true,once:true});
 });
}

async function expectFirstRouteFrame(page:Page,shape:string){
 const root=page.locator('html');
 await expect(root).toHaveAttribute('data-test-route-frame',/.+/);
 const frame=JSON.parse((await root.getAttribute('data-test-route-frame'))!) as {shape?:string;delay:number};
 expect(frame.shape).toBe(shape);
 expect(frame.delay).toBeGreaterThanOrEqual(0);
 expect(frame.delay).toBeLessThanOrEqual(100);
}

test('cold Paths and Path clicks paint an immediate destination skeleton under throttling',async({page})=>{
 test.setTimeout(60_000);
 const paths=Promise.withResolvers<void>(),path=Promise.withResolvers<void>();
 await page.route(routeChunk('PathsV7'),async route=>{await paths.promise;await route.continue();});
 await page.route(routeChunk('V7Path'),async route=>{await path.promise;await route.continue();});
 const cdp=await page.context().newCDPSession(page);
 await page.goto(visit('/review'));
 await expect(page.getByRole('heading',{name:'Review',exact:true})).toBeVisible();
 await cdp.send('Network.enable');
 await cdp.send('Emulation.setCPUThrottlingRate',{rate:4});
 await cdp.send('Network.emulateNetworkConditions',{offline:false,latency:60,downloadThroughput:200_000,uploadThroughput:100_000});
 const skeleton=page.locator('[data-loading-surface="route-skeleton"][data-immediate]');
 try{
  await recordFirstRouteFrame(page);
  await page.getByRole('navigation',{name:'Study sections'}).getByRole('link',{name:'Paths',exact:true}).click();
  await expectFirstRouteFrame(page,'cards');
  await expect(skeleton.locator('[data-shape="cards"]')).toBeVisible();
  paths.resolve();
  const openPath=page.locator('[data-path="real-analysis"] .v7-paths-title');
  await expect(openPath).toBeVisible({timeout:20_000});
  const intent=page.waitForRequest(routeChunk('V7Path'));
  await openPath.dispatchEvent('pointerdown',{button:0,pointerType:'touch'});
  await intent;
  await recordFirstRouteFrame(page);
  await openPath.click();
  await expectFirstRouteFrame(page,'detail');
  await expect(skeleton.locator('[data-shape="detail"]')).toBeVisible();
  await expect(page.locator('[data-loading-surface="route-generic"]')).toHaveCount(0);
 }finally{
  paths.resolve();path.resolve();
  await cdp.send('Emulation.setCPUThrottlingRate',{rate:1});
 }
 await expect(page).toHaveURL(/#\/p\/real-analysis$/);
 await expect(page.locator('[data-loading-surface^="route-"]')).toHaveCount(0);
});

for(const reduced of [false,true])test(`route and task motion with ${reduced?'reduced effects':'foundations only'}`,async({page})=>{
 await page.emulateMedia({reducedMotion:reduced?'reduce':'no-preference'});
 await page.goto(visit('/'));
 await expect(page.getByRole('main',{name:'Today'})).toBeVisible();
 await page.evaluate(()=>{
  document.addEventListener('animationstart',event=>{
   if(event.animationName.startsWith('v7-route-fade'))document.documentElement.dataset.testRouteFade=event.animationName;
  });
 });
 await tabs(page).getByRole('link',{name:'Study',exact:true}).click();
 await expect(page).toHaveURL(/#\/review$/);
 await expect(page.locator('html')).toHaveAttribute('data-test-route-fade',/^v7-route-fade/);
 await page.goto(visit('/tasks'));
 const task=page.getByRole('checkbox',{name:/^Complete /}).first();
 await expect(task).toBeVisible();
 const title=await task.getAttribute('aria-label');
 await page.evaluate(()=>{
  const observer=new MutationObserver(records=>{
   const exit=records.find(record=>record.attributeName==='data-v7-task-exit');
   if(!exit||!(exit.target instanceof HTMLElement))return;
   const effect=exit.target.getAnimations().find(animation=>!(animation instanceof CSSAnimation)&&!(animation instanceof CSSTransition))?.effect;
   if(effect instanceof KeyframeEffect){
    document.documentElement.dataset.testTaskExit=JSON.stringify({duration:effect.getTiming().duration,keyframes:effect.getKeyframes()});
    observer.disconnect();
   }
  });
  observer.observe(document.body,{attributes:true,attributeFilter:['data-v7-task-exit'],subtree:true});
 });
 await task.click();
 await expect(page.locator('html')).toHaveAttribute('data-test-task-exit',/.+/);
 const actual=await page.locator('html').getAttribute('data-test-task-exit');
 const motion=JSON.parse(actual!) as {duration:number;keyframes:{height?:string;opacity:string}[]};
 expect(motion.duration).toBe(reduced?120:200);
 expect(motion.keyframes.map(frame=>frame.opacity)).toEqual(['1','0']);
 if(reduced)expect(motion.keyframes.every(frame=>frame.height===undefined)).toBe(true);
 else expect(motion.keyframes.at(-1)?.height).toBe('0px');
 await expect(page.getByRole('checkbox',{name:title??undefined,exact:true})).toHaveCount(0);
 await expect(page.getByText('Task completed',{exact:true})).toBeVisible();
});
