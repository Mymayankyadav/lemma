import {setBetaTesting} from './helpers/beta';
import {expect,test,type Page} from '@playwright/test';
import {DEVICES,applyInsets} from '../../scripts/ui-audit/lib.mjs';
import {scanAccessibility} from '../../scripts/ui-audit/accessibility.mjs';
import {NOW} from './v7-scenes';

const route=(path:string,flags='',theme='graph-night')=>
 '/lemma/?demo=1&flags=v7Shell,v6Shell,-v8Look,'+flags+'&theme='+theme+'#'+path;


for(const [name,device] of Object.entries(DEVICES))test('Today has one clear primary on '+name,async({browser},info)=>{
 const context=await browser.newContext({baseURL:info.project.use.baseURL,viewport:device.viewport,userAgent:device.ua,
  isMobile:device.touch,hasTouch:device.touch,timezoneId:'Asia/Kolkata',locale:'en-IN',
  colorScheme:'dark',reducedMotion:'reduce',serviceWorkers:'block'});
 try{
  await setBetaTesting(context);
  const page=await context.newPage();
  await applyInsets(context,page,name);
  await page.clock.setFixedTime(NOW);
  await page.goto(route('/',''));
  const hero=page.getByRole('region',{name:'Your next step'});
  // OS-F10: the demo's round is capped, so the hero names the round and the queue ("Review 20 of 23 cards").
  await expect(hero.getByRole('heading',{name:/^Review \d+ of \d+ cards$/})).toBeVisible();
  await expect(hero.locator('.v7-primary')).toBeVisible();
  await page.evaluate(()=>document.fonts.ready);
  const geometry=await page.evaluate(()=>{
   const main=document.querySelector('main.v7-today')!,dock=document.querySelector('.v7-shell > .v7-dock')!.getBoundingClientRect();
   const within=(box:DOMRect)=>box.top<innerHeight&&box.bottom>0&&box.right>0&&box.left<innerWidth;
   const intersects=(a:DOMRect,b:DOMRect)=>Math.min(a.bottom,b.bottom)>Math.max(a.top,b.top)&&Math.min(a.right,b.right)>Math.max(a.left,b.left);
   const sample=document.createElement('span');
   sample.style.color='var(--v7-role-action-bg)';
   main.append(sample);
   const action=getComputedStyle(sample).color;
   sample.remove();
   const controls=[...main.querySelectorAll<HTMLElement>('button,a[href]')].filter(node=>!node.closest('dialog:not([open])')&&within(node.getBoundingClientRect()));
   const primary=controls.filter(node=>getComputedStyle(node).backgroundColor===action);
   return {count:primary.length,dock:primary.some(node=>intersects(node.getBoundingClientRect(),dock)),
    bottom:primary[0]?.getBoundingClientRect().bottom??0,limit:innerHeight*.6,
    top:primary[0]?.getBoundingClientRect().top??-1};
  });
  await info.attach('Today geometry',{body:JSON.stringify({device:name,viewport:device.viewport,...geometry}),contentType:'application/json'});
  expect(geometry.count).toBe(1);
  expect(geometry.top).toBeGreaterThanOrEqual(0);
  expect(geometry.bottom).toBeLessThanOrEqual(geometry.limit);
  expect(geometry.dock).toBe(false);
  expect(await hero.locator('.v7-today-next-actions > .v7-ghost').count()).toBeLessThanOrEqual(1);
  const upNext=page.getByRole('region',{name:'Up next'});
  await expect(upNext.getByRole('link',{name:/^Linear Algebra midterm/})).toBeVisible();
  await expect(upNext.getByRole('link',{name:/^Back to Real Analysis/})).toBeVisible();
  await expect(page.getByRole('button',{name:'Daily targets',exact:true})).toHaveAttribute('aria-expanded','false');
  if(device.viewport.width<700){
   const atEnd=await page.evaluate(async()=>{
    window.scrollTo({top:document.documentElement.scrollHeight,behavior:'instant'});
    await new Promise(requestAnimationFrame);
    const dock=document.querySelector('.v7-shell > .v7-dock')!.getBoundingClientRect();
    const actions=[...document.querySelectorAll<HTMLElement>('main.v7-today :is(a[href],button)')].filter(node=>!node.closest('[inert],dialog:not([open])'));
    return actions.map(node=>node.getBoundingClientRect()).every(rect=>!rect.height||rect.bottom<=dock.top+1);
   });
   expect(atEnd).toBe(true);
  }
 }finally{await context.close();}
});

test.beforeEach(async({page})=>{await setBetaTesting(page);await page.clock.setFixedTime(NOW);});

test('Path opens its two-line goal and lays out Plan beside its overview at 1180 px',async({page})=>{
 await setBetaTesting(page,false);
 await page.goto(route('/p/real-analysis'));
 const goal=page.locator('.v7-path-goal');
 await expect(goal).toBeVisible();
 await page.evaluate(()=>document.fonts.ready);
 const collapsed=await goal.evaluate(node=>({height:node.clientHeight,line:parseFloat(getComputedStyle(node).lineHeight),width:node.clientWidth,scrollWidth:node.scrollWidth}));
 expect(collapsed.height).toBeGreaterThanOrEqual(collapsed.line*2-1);
 expect(collapsed.height).toBeLessThanOrEqual(collapsed.line*2+1);
 expect(collapsed.scrollWidth).toBeLessThanOrEqual(collapsed.width+1);
 await expect(page.getByText('Back to Real Analysis',{exact:true})).toHaveCount(0);
 await expect(page.getByRole('complementary',{name:'Path overview'})).toHaveCount(0);
 await page.setViewportSize({width:1180,height:788});
 const plan=page.getByRole('tabpanel',{name:'Plan'}),side=page.getByRole('complementary',{name:'Path overview'});
 await expect(plan).toBeVisible();
 await expect(side.getByRole('heading',{name:'Progress',exact:true})).toBeVisible();
 await expect(side.getByRole('heading',{name:'Sessions',exact:true})).toBeVisible();
 await expect(side.getByRole('heading',{name:'Sources',exact:true})).toBeVisible();
 const [p,s]=await Promise.all([plan.boundingBox(),side.boundingBox()]);
 expect(s!.x).toBeGreaterThan(p!.x+p!.width);
 expect(Math.abs(s!.y-p!.y)).toBeLessThanOrEqual(1);
 const longLines=await page.locator('.v7-path :is(.v7-path-goal,.v7-path-panel p,.v7-path-body strong,.v7-path-body small,.v7-path-overview li)')
  .evaluateAll(nodes=>nodes.flatMap(node=>{
   const style=getComputedStyle(node),probe=document.createElement('span');
   Object.assign(probe.style,{position:'absolute',font:style.font,inlineSize:'90ch',visibility:'hidden'});
   document.body.append(probe);
   const cap=probe.getBoundingClientRect().width;
   probe.remove();
   return node.getBoundingClientRect().width>cap+1?[node.textContent]:[];
  }));
 expect(longLines).toEqual([]);
});

test('Review has one after-exam action and reports the round it starts',async({page})=>{
 await page.goto(route('/review'));
 const hero=page.getByRole('region',{name:'Review counts'});
 const start=hero.getByRole('button',{name:/Start manageable round, \d+ cards/});
 await expect(start).toBeVisible();
 await expect(page.locator('main.v7-rv .v7-primary')).toHaveCount(1);
 const count=(await start.getAttribute('aria-label'))!.match(/\d+/)![0];
 await start.click();
 await expect(page.getByRole('progressbar',{name:'Review progress'})).toHaveText('1 of '+count);
});

test('Path titles, due links, checkpoint rows and plan actions have full touch targets',async({page})=>{
 await page.goto(route('/projects',''));
 const card=page.locator('.v7-paths-card[data-path="real-analysis"]');
 const title=card.getByRole('link',{name:'Real Analysis',exact:true});
 const due=card.getByRole('link',{name:/Review \d+ due on Real Analysis/});
 await expect(title).toBeVisible();
 await expect(due).toBeVisible();
 const boxes=[await title.boundingBox(),await due.boundingBox()];
 await title.click();
 const checkpoint=page.locator('.v7-path-row[data-state="current"] .v7-path-body');
 await expect(checkpoint).toBeVisible();
 const more=page.getByRole('button',{name:'More path actions',exact:true});
 boxes.push(await checkpoint.boundingBox(),await more.boundingBox());
 await more.click();
 const setTime=page.getByRole('menuitem',{name:'Set time',exact:true});
 await expect(setTime).toBeVisible();
 boxes.push(await setTime.boundingBox());
 expect(boxes.every(box=>box&&box.width>=44&&box.height>=44)).toBe(true);
 await setTime.click();
 await expect(page.getByRole('dialog',{name:'Weekday study minutes'})).toBeVisible();
});

async function checkPlot(page:Page,title:string){
 const chart=page.getByRole('region',{name:title,exact:true});
 const marks=chart.locator('button[data-chart-point]');
 await expect(marks.first()).toBeVisible();
 await expect(chart.getByRole('list',{name:title+' legend'})).toBeVisible();
 const sizes=await marks.evaluateAll(nodes=>nodes.map(node=>[node.getBoundingClientRect().width,node.getBoundingClientRect().height]));
 expect(sizes.length).toBeGreaterThan(1);
 expect(sizes.every(([width,height])=>width>=24&&height>=24)).toBe(true);
 await expect(chart.locator('[data-chart-point][tabindex="0"]')).toHaveCount(1);
 await marks.first().focus();
 await page.keyboard.press('ArrowRight');
 await expect(marks.nth(1)).toBeFocused();
 await expect(chart.getByRole('status')).not.toBeEmpty();
 await page.keyboard.press('End');
 await expect(marks.last()).toBeFocused();
 await page.keyboard.press('Home');
 await expect(marks.first()).toBeFocused();
 await expect(chart.locator('table tbody tr')).toHaveCount(sizes.length);
 return chart;
}

for(const theme of ['graph','graph-night'])for(const width of [390,1180])test('Chart targets and semantics at '+width+' px in '+theme,async({page})=>{
 await page.setViewportSize({width,height:width===390?844:788});
 await page.goto(route('/review','',theme));
 const forecast=await checkPlot(page,'Due each day');
 expect(await forecast.locator('.v7-chart-grid').first().evaluate(node=>{
  const color=getComputedStyle(node).stroke;
  const sample=document.createElement('span');sample.style.color='var(--v7-role-paper-line)';node.closest('.v7-chart')!.append(sample);
  const paper=getComputedStyle(sample).color;sample.remove();return color===paper;
 })).toBe(true);
 const rules=['svg-img-alt','nested-interactive','scrollable-region-focusable'];
 expect(await scanAccessibility(page,rules)).toEqual([]);
 await page.goto(route('/insights?tab=learning','',theme));
 await checkPlot(page,'Reviews by day');
 await expect(page.getByRole('list',{name:'Recall over time legend'})).toBeVisible();
 expect(await scanAccessibility(page,rules)).toEqual([]);
 await page.goto(route('/insights','',theme));
 const heat=page.getByRole('region',{name:'Study almanac'}),day=heat.locator('[data-chart-point][tabindex="0"]');
 await expect(day).toBeVisible();
 const box=await day.boundingBox();
 expect(box!.width).toBeGreaterThanOrEqual(24);
 expect(box!.height).toBeGreaterThanOrEqual(24);
 await day.focus();
 await page.keyboard.press('ArrowUp');
 await expect(heat.getByRole('status')).not.toBeEmpty();
});
