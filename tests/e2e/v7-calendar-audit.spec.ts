import {expect,test,type Page} from '@playwright/test';
import {at,DATE,NOW} from './v7-scenes';
import {setBetaTesting} from './helpers/beta';

test.use({locale:'en-IN',timezoneId:'Asia/Kolkata'});
test.beforeEach(async({page})=>{await page.clock.setFixedTime(NOW);});

async function open(page:Page,view:'day'|'week'|'month',beta=false){
 if(beta)await setBetaTesting(page);
 return page.goto(at('/calendar?view='+view+'&date='+DATE));
}

for(const [width,height] of [[390,844],[820,1148],[1180,788]]){
 test('Week aligns dates and keeps overlapping events in their own columns at '+width+'px',async({page})=>{
  await page.setViewportSize({width,height});
  await open(page,'week');
  const week=page.getByRole('region',{name:'Week calendar'});
  const dates=week.getByRole('group',{name:'Week',exact:true}).getByRole('button');
  const grid=week.getByRole('region',{name:'Week time grid'});
  await expect(dates).toHaveCount(width<600?3:7);
  const commitments=grid.getByRole('button',{name:/^(Other commitment|Project meeting), Busy/});
  await expect(commitments).toHaveCount(2);
  await page.evaluate(()=>document.fonts.ready);

  const layout=await grid.evaluate(node=>{
   const strip=node.parentElement!.querySelector('.v7-wk-head')!;
   const band=document.querySelector('.v7-cal-grid-actions[data-view="week"]')!;
   const dates=[...strip.querySelectorAll('[data-strip-day]')];
   const columns=[...node.querySelectorAll('.v7-wk-col')];
   const bounds=(element:Element)=>element.getBoundingClientRect();
   const style=getComputedStyle(node);
   return {
    headerMatches:columns.every((column,index)=>column.getAttribute('data-day')===dates[index].getAttribute('data-strip-day')
     &&Math.abs(bounds(column).left-bounds(dates[index]).left)<1
     &&Math.abs(bounds(column).width-bounds(dates[index]).width)<1),
    clearBand:[...band.querySelectorAll('button')].every(button=>bounds(button).bottom+8<=bounds(strip).top+.5),
    singleGrid:style.backgroundImage==='none'&&style.backgroundColor!=='rgba(0, 0, 0, 0)'
     &&node.querySelectorAll('.v7-wk-cols > i').length===node.querySelectorAll('.v7-wk-gutter time').length,
    inside:columns.every(column=>{
     const rect=bounds(column);
     return [...column.querySelectorAll('.v7-wk-block')].every(block=>{
      const card=bounds(block);
      return card.left>=rect.left-.5&&card.right<=rect.right+.5&&card.top>=rect.top-.5&&card.bottom<=rect.bottom+.5;
     });
    }),
   };
  });
  expect(layout).toEqual({headerMatches:true,clearBand:true,singleGrid:true,inside:true});
  const busy=await commitments.evaluateAll(cards=>cards.map(card=>{
   const rect=card.getBoundingClientRect();
   return {x:rect.left,y:rect.top,right:rect.right,bottom:rect.bottom,day:card.parentElement?.dataset.day};
  }));
  expect(busy.map(card=>card.day)).toEqual(['2026-11-10','2026-11-10']);
  expect(busy[0].right).toBeLessThanOrEqual(busy[1].x);
  expect(busy[0].bottom).toBeGreaterThan(busy[1].y);

  if(width===390){
   const titles=await grid.locator('.v7-wk-title').evaluateAll(nodes=>nodes.map(title=>{
    const label=title.textContent!;
    const text=title.firstChild!;
    const container=title.getBoundingClientRect(),card=title.parentElement!.getBoundingClientRect();
    const range=document.createRange();
    let characters=0;
    for(let index=0;index<label.length;index++){
     range.setStart(text,index);
     range.setEnd(text,index+1);
     const rect=range.getBoundingClientRect();
     if(rect.width>0&&rect.left>=container.left-.5&&rect.right<=container.right+.5
      &&rect.top>=Math.max(card.top,container.top)-2&&rect.bottom<=Math.min(card.bottom,container.bottom)+2)characters++;
    }
    return {label,characters};
   }));
   expect(titles.length).toBeGreaterThanOrEqual(3);
   for(const title of titles)expect(title.characters,title.label).toBeGreaterThanOrEqual(Math.min(12,title.label.length));
  }
 });
}

test('phone Week arrows and a swipe each move the window by one day',async({page})=>{
 await open(page,'week');
 const dates=page.getByRole('group',{name:'Week',exact:true}).getByRole('button');
 await expect(dates.first()).toHaveAttribute('data-strip-day','2026-11-08');
 await page.getByRole('button',{name:'Next day',exact:true}).click();
 await expect(page).toHaveURL(/view=week&date=2026-11-10/);
 await expect(dates.first()).toHaveAttribute('data-strip-day','2026-11-09');
 const grid=page.getByRole('region',{name:'Week time grid'});
 const finger={pointerId:1,pointerType:'touch',isPrimary:true,clientY:400};
 await grid.dispatchEvent('pointerdown',{...finger,clientX:280});
 await grid.dispatchEvent('pointerup',{...finger,clientX:95});
 await expect(page).toHaveURL(/view=week&date=2026-11-11/);
 await expect(dates.first()).toHaveAttribute('data-strip-day','2026-11-10');
 await page.getByRole('button',{name:'Previous day',exact:true}).click();
 await expect(dates.first()).toHaveAttribute('data-strip-day','2026-11-09');
 await dates.last().click();
 await expect(page).toHaveURL(/view=day&date=2026-11-11/);
});

test('Day opens an exact free slot from the keyboard and returns focus to the slot',async({page})=>{
 await open(page,'day');
 const grid=page.getByRole('region',{name:'Day time grid'});
 const slot=grid.getByRole('button',{name:/^Add a block at /});
 await grid.focus();
 await page.keyboard.press('Tab');
 await expect(slot).toBeFocused();
 await expect(slot).toHaveAccessibleDescription(/Use the Up and Down arrows/);
 // OS-F10 Part C (R13): Calendar's day grid holds the whole day (00–24 h) and opens scrolled to now, so Home is midnight.
 await page.keyboard.press('Home');
 await expect(slot).toHaveAccessibleName('Add a block at 00:00');
 await page.keyboard.press('ArrowDown');
 await expect(slot).toHaveAccessibleName('Add a block at 00:15');
 await page.keyboard.press('Enter');
 await expect(page.getByRole('dialog',{name:'New time block'})).toBeVisible();
 const start=new URLSearchParams(new URL(page.url()).hash.split('?')[1]).get('start');
 expect(start).toBe('2026-11-08T18:45:00.000Z');
 await page.keyboard.press('Escape');
 await expect(page.getByRole('dialog',{name:'New time block'})).toHaveCount(0);
 await expect(slot).toBeFocused();
 await expect(slot).toHaveAccessibleName('Add a block at 00:15');
});

test('Day opens on now and identifies unbooked suggestions',async({page})=>{
 await open(page,'day',true);
 const date=page.getByRole('button',{name:'Choose date: Mon 9 Nov'});
 await date.click();
 await expect(page.getByRole('dialog',{name:'Choose a date'})).toBeVisible();
 await page.keyboard.press('Escape');
 await expect(date).toBeFocused();
 const grid=page.getByRole('region',{name:'Day time grid'});
 const offer=page.getByRole('button',{name:/^Add \d+ suggested blocks?$/});
 await expect(offer).toBeVisible();
 await expect(offer).toHaveText(/^\d+ good times? · Add all$/);
 const suggestions=grid.getByRole('button',{name:/^Add suggested block /});
 await expect(suggestions.first()).toContainText('Suggested');
 expect(await suggestions.first().evaluate(node=>getComputedStyle(node).borderTopStyle)).toBe('dashed');
 // OS-F10 Part C (R13): the grid no longer opens one hour above the first item; on today it opens with the now line
 // about a third of the way down (as os-f10c-calendar-money.spec.ts checks), over the whole day.
 const now=grid.locator('[data-calendar-now]');
 await expect(now).toBeVisible();
 await expect.poll(async()=>{
  const g=await grid.boundingBox(),n=await now.boundingBox();
  return g&&n?Math.abs(n.y-g.y-g.height/3):Infinity;
 }).toBeLessThan(20);
 await expect(grid.locator('.v7-cal-slots > i')).toHaveCount(24);
});

test('Day draws an overlapping busy interval behind study and keeps both blocks editable',async({page})=>{
 await setBetaTesting(page);
 const start=encodeURIComponent('2026-11-09T09:30:00.000Z');
 await page.goto(at('/calendar?view=day&date='+DATE+'&quick=1&start='+start+'&len=60'));
 const editor=page.getByRole('dialog',{name:'New time block'});
 await editor.getByRole('textbox',{name:'Calendar block title'}).fill('Other commitment');
 await editor.getByRole('radio',{name:'Busy',exact:true}).click();
 await editor.getByRole('button',{name:'Create block',exact:true}).click();
 await expect(editor).toBeHidden();

 const grid=page.getByRole('region',{name:'Day time grid'});
 const band=grid.locator('.v7-cal-busy-underlay');
 const study=grid.getByRole('button',{name:/^Solve analysis problems, Planned study/});
 const busy=grid.getByRole('button',{name:/^Other commitment, Busy/});
 await expect(band).toBeVisible();
 await expect(study).toBeVisible();
 await expect(busy).toBeVisible();
 const [bandBox,studyBox,busyBox]=await Promise.all([band.boundingBox(),study.boundingBox(),busy.boundingBox()]);
 expect(bandBox!.width).toBeGreaterThan(studyBox!.width+busyBox!.width);
 expect(bandBox!.x).toBeLessThanOrEqual(studyBox!.x);
 expect(bandBox!.y+bandBox!.height).toBeGreaterThan(studyBox!.y+studyBox!.height);
 for(const [block,title] of [[study,'Solve analysis problems'],[busy,'Other commitment']] as const){
  await block.click();
  await expect(page.getByRole('dialog').getByRole('textbox',{name:'Calendar block title'})).toHaveValue(title);
  await page.keyboard.press('Escape');
 }
});

test('Day suggestion titles and Add labels fit at 200% text in Beta',async({page})=>{
 await open(page,'day',true);
 await page.locator('html').evaluate(node=>node.style.fontSize='200%');
 const day=page.getByRole('region',{name:'Day calendar'});
 await expect(day).toHaveAttribute('data-large-text','true');
 const suggestions=day.getByRole('button',{name:/^Add suggested block /});
 await expect(suggestions.first()).toBeVisible();
 const clipped=await suggestions.evaluateAll(buttons=>buttons.flatMap(button=>{
  const bounds=button.getBoundingClientRect();
  return [...button.querySelectorAll('strong,button > small')].filter(title=>{
   const range=document.createRange();range.selectNodeContents(title);
   return [...range.getClientRects()].some(rect=>rect.left<bounds.left-1||rect.right>bounds.right+1||
    rect.top<bounds.top-1||rect.bottom>bounds.bottom+1);
  }).map(title=>title.textContent);
 }));
 expect(clipped).toEqual([]);
 expect(await page.evaluate(()=>document.documentElement.scrollWidth)).toBeLessThanOrEqual(390);
});

test('Month shows its heat key inline and keeps every date at least 44px',async({page})=>{
 await page.setViewportSize({width:320,height:740});
 await open(page,'day',true);
 await page.getByRole('button',{name:'Calendar view: Day'}).click();
 await page.getByRole('menuitemradio',{name:'Month'}).click();
 await expect(page.getByRole('button',{name:'Choose date: November 2026'})).toBeVisible();
 const grid=page.getByRole('group',{name:'Month date grid'});
 const key=page.locator('.v7-mo-legend');
 await expect(key).toBeVisible();
 await expect(key.locator('.v7-mo-swatches')).toHaveText(/Logged study \(min\).*1–15.*16–30.*31–60.*61\+/);
 const fills=await page.locator('.v7-mo-swatches i').evaluateAll(swatches=>swatches.map(node=>getComputedStyle(node).backgroundColor));
 expect(new Set(fills).size).toBe(5);
 const measures=await grid.getByRole('button').evaluateAll(buttons=>buttons.map(button=>{
  const bounds=button.getBoundingClientRect();
  return {tint:Number(button.getAttribute('data-tint')),color:getComputedStyle(button).backgroundColor,outside:button.hasAttribute('data-outside'),width:bounds.width,height:bounds.height};
 }));
 expect(measures.length).toBeGreaterThanOrEqual(28);
 for(const day of measures){
  expect(day.width).toBeGreaterThanOrEqual(44);
  expect(day.height).toBeGreaterThanOrEqual(44);
  if(day.tint&&!day.outside)expect(day.color).toBe(fills[day.tint]);
 }
 expect(await page.evaluate(()=>document.documentElement.scrollWidth)).toBeLessThanOrEqual(320);
});

test('desktop mini-month dates use a full touch target in beta',async({page})=>{
 await page.setViewportSize({width:1180,height:788});
 await open(page,'week',true);
 const date=page.getByRole('group',{name:'Choose a date'}).getByRole('button',{pressed:true});
 await expect(date).toBeVisible();
 const box=(await date.boundingBox())!;
 expect(box.width).toBeGreaterThanOrEqual(44);
 expect(box.height).toBeGreaterThanOrEqual(44);
});

test.describe('Calendar touch editing',()=>{
 test.use({hasTouch:true,isMobile:true});
 test('Day move handle has a 44px button and still starts tap-to-move in beta',async({page})=>{
  await open(page,'day',true);
  const handle=page.getByRole('button',{name:'Move Solve analysis problems',exact:true});
  await expect(handle).toBeVisible();
  const box=(await handle.boundingBox())!;
  expect(box.width).toBeGreaterThanOrEqual(44);
  expect(box.height).toBeGreaterThanOrEqual(44);
  await handle.tap();
  await expect(handle).toHaveAttribute('aria-pressed','true');
  await expect(page.getByText('Choose a time for Solve analysis problems.')).toBeVisible();
 });
});
