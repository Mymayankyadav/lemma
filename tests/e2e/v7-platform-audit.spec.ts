import {setBetaTesting} from './helpers/beta';
import {expect,test,type Locator,type Page} from '@playwright/test';
import {setExamDate} from './helpers/exam';
import {nativeFixture} from '../../scripts/v7/approval-native.mjs';

const now=new Date('2026-11-09T08:13:00Z');
const url=(path:string,demo='1')=>`/lemma/?demo=${demo}&flags=v7Shell,v6Shell,-v8Look#${path}`;
const nativeControls='select,input[type="date"],input[type="time"],input[type="datetime-local"]';
test.use({locale:'en-IN',timezoneId:'Asia/Kolkata'});

async function prepare(page:Page,width:number,height:number,text=100){
 await setBetaTesting(page);
 await page.setViewportSize({width,height});
 await page.clock.setFixedTime(now);
 if(text!==100)await page.addInitScript(scale=>{
  document.addEventListener('DOMContentLoaded',()=>{document.documentElement.style.fontSize=`${scale}%`;});
 },text);
}

async function bounds(locator:Locator){
 const rect=await locator.boundingBox();
 expect(rect).not.toBeNull();
 return rect!;
}

for(const width of [820,960,1180]){
 test(`Settings and Inbox align their two panes and fit their labels at ${width}px`,async({page})=>{
  await prepare(page,width,width===960?600:788);
  await page.goto(url('/settings?section=planning'));
  const index=page.getByRole('navigation',{name:'Settings sections'});
  await expect(index.getByRole('link')).toHaveCount(12);
  for(const name of [/^Beta\b/,/^Integrations\b/,/^Connections and security\b/,/^Privacy\b/])await expect(index.getByRole('link',{name})).toBeVisible();
  await expect(page.getByRole('region',{name:'Planning'})).toBeVisible();
  const list=await bounds(index),pane=await bounds(page.getByRole('region',{name:'Planning'}));
  expect(pane.x-list.x-list.width).toBeCloseTo(24,0);
  await expect.poll(()=>page.locator('.v7-settings-row small, .v7-set-value').evaluateAll(nodes=>nodes.filter(node=>{
   const el=node as HTMLElement;
   return el.scrollWidth>el.clientWidth+1;
  }).map(node=>node.textContent))).toEqual([]);
  const row=page.locator('.v7-settings-row').first();
  const [icon,title]=await Promise.all([bounds(row.locator('.v7-settings-icon')),bounds(row.locator('strong'))]);
  expect(icon.x-list.x).toBeCloseTo(width>=1100?24:20,0);
  expect(title.x-icon.x).toBeCloseTo(40,0);

  await page.goto(url('/proposals'));
  const queue=page.getByRole('list',{name:'Queue'});
  await expect(queue.getByRole('button').first()).toBeVisible();
  const queueBox=await bounds(queue),card=await bounds(page.locator('.v7-inbox-card'));
  expect(queueBox.x).toBeCloseTo(list.x,0);
  expect(queueBox.width).toBeCloseTo(list.width,0);
  expect(card.x).toBeCloseTo(pane.x,0);
 });
}

test('Android Inbox reminder kinds are static tags and fit the landscape Settings index',async({page})=>{
 await prepare(page,960,600);
 await page.addInitScript({content:`(${nativeFixture.toString()})();`});
 await page.goto(url('/settings?section=reminders'));
 await expect(page.locator('html')).toHaveAttribute('data-native-app','');
 const section=page.getByRole('region',{name:'In your Inbox on this phone'});
 const tags=section.locator('.v7-static-tag');
 await expect(tags.first()).toBeVisible();
 const styles=await tags.evaluateAll(nodes=>nodes.map(node=>{
  const style=getComputedStyle(node);
  return [style.backgroundColor,style.borderTopWidth];
 }));
 expect(styles.length).toBeGreaterThan(0);
 expect(styles.every(([fill,border])=>fill==='rgba(0, 0, 0, 0)'&&border==='0px')).toBe(true);
 await expect(section.locator('li').locator('button,a,input,[tabindex]')).toHaveCount(0);
 await expect.poll(()=>page.locator('.v7-settings-index small').evaluateAll(nodes=>nodes.filter(el=>el.scrollWidth>el.clientWidth+1).length)).toBe(0);
});

test('Inbox previews a session batch before allowing approval',async({page})=>{
 await prepare(page,390,844);
 await page.goto(url('/proposals'));
 const preview=page.getByRole('button',{name:/^Review \d+ cards from Session \d+$/});
 await expect(preview).toHaveClass(/v7-secondary/);
 const position=page.locator('.v7-inbox-position');
 const before=await position.textContent();
 await preview.click();
 const confirm=page.getByRole('dialog',{name:/^Approve \d+ cards\?$/});
 await expect(confirm.getByRole('listitem').first()).toBeVisible();
 await confirm.getByRole('button',{name:'Cancel'}).click();
 await expect(position).toHaveText(before!);
});

for(const [name,width,height] of [['iPad',1180,788],['desktop',1440,900]] as const){
 test(`pointer states and hardware shortcuts at ${name} dimensions`,async({page})=>{
  await prepare(page,width,height);
  if(name==='iPad')await page.addInitScript(()=>Object.defineProperty(navigator,'userAgent',{get:()=> 'Mozilla/5.0 (iPad; CPU OS 18_1 like Mac OS X) AppleWebKit/605.1.15 Safari/604.1'}));
  await page.goto(url('/settings'));
  const item=page.getByRole('navigation',{name:'Settings sections'}).getByRole('link',{name:/Study and review/});
  const rest=await item.evaluate(el=>getComputedStyle(el).backgroundImage);
  await item.hover();
  await expect.poll(()=>item.evaluate(el=>getComputedStyle(el).backgroundImage)).not.toBe(rest);
  const search=page.getByRole('navigation',{name:'Page actions'}).getByRole('button',{name:'Search'});
  const hint=search.locator('kbd');
  await expect(hint).toBeHidden();
  await search.hover();
  if(name==='desktop'){
   await expect(hint).toBeVisible();
   await expect(hint).toHaveText('⌘ / Ctrl K');
  }else await expect(hint).toBeHidden();
  await page.mouse.move(0,0);
  await page.keyboard.press('Tab');
  await search.focus();
  if(name==='desktop')await expect(hint).toBeVisible();
  await page.keyboard.press('Control+k');
  await expect(page.getByRole('dialog',{name:'Lemma bar',exact:true})).toBeVisible();
  await page.keyboard.press('Escape');
  await page.keyboard.press('2');
  await expect(page).toHaveURL(/#\/review$/);
  await expect(page.getByRole('heading',{name:'Review',exact:true})).toBeVisible();
  await page.keyboard.press('N');
  await expect(page.getByRole('dialog',{name:'Capture'})).toBeVisible();
 });
}

test('Exam setup, ledger and Welcome use readable kit fields and labels',async({page})=>{
 await prepare(page,390,844);
 await page.goto(url('/p/real-analysis'));
 await page.getByRole('button',{name:'More path actions'}).click();
 await page.getByRole('menuitem',{name:'Prepare for an exam…'}).click();
 const setup=page.getByRole('dialog',{name:'Prepare for an exam'});
 await expect(setup.locator(nativeControls)).toHaveCount(0);
 await expect(setup.getByText('India Standard Time',{exact:true})).toBeVisible();
 await expect(setup).not.toContainText(/Asia\/(Calcutta|Kolkata)/);
 await expect(setup.getByRole('radiogroup',{name:'Goal'}).getByRole('radio',{name:'Most marks'})).toBeChecked();
 await setup.getByRole('radio',{name:'Reach a pass mark'}).click();
 await expect(setup.getByLabel('Pass mark')).toBeVisible();
 await setExamDate(page,setup,'2026-11-12T08:13');
 await expect(setup.getByRole('button',{name:/Exam date: Thu 12 Nov/})).toBeVisible();
 await expect(setup.getByLabel('Start time',{exact:true})).toHaveValue('08:13');
 await setExamDate(page,setup,'2026-11-11T17:00','Last study date','End time');
 await setup.getByRole('button',{name:'Clear last study time'}).click();
 await expect(setup.getByLabel('End time',{exact:true})).toHaveValue('');
 await setup.getByRole('button',{name:'Cancel'}).click();

 await page.goto(url('/p/linear-algebra?tab=exam'));
 const coverage=page.getByRole('region',{name:'Exam coverage summary'});
 await expect(coverage).toContainText('marks mapped');
 await expect(coverage).toContainText('marks backed by independent practice');
 await coverage.getByRole('button',{name:'About exam coverage'}).click();
 await expect(coverage.getByRole('note')).toContainText('Marks at risk estimate');
 await expect(page.locator('.v7-exam-row-toggle').first()).toContainText('marks at risk');

 await page.goto(url('/welcome'));
 await expect(page.getByRole('heading',{name:'Connect your tutor'})).toHaveClass('v7-welcome-title');
 await expect(page.getByRole('button',{name:'Next',exact:true})).toHaveClass(/v7-primary/);
 await page.getByRole('button',{name:'Next',exact:true}).click();
 await page.getByRole('button',{name:'Skip this step'}).click();
 const welcome=page.getByRole('main',{name:'Welcome'});
 await expect(welcome.locator(nativeControls)).toHaveCount(0);
 await expect(welcome).not.toContainText(/Asia\/(Calcutta|Kolkata)/);
 const dayEnd=welcome.getByLabel('Day ends at');
 await expect(dayEnd).toHaveAttribute('inputmode','numeric');
 await dayEnd.fill('0830');
 await dayEnd.press('Tab');
 await expect(dayEnd).toHaveValue('08:30');
});

for(const [width,height,text] of [[360,740,130],[390,844,200]] as const){
 test(`large text at ${text}% keeps the dock counts and core actions clear`,async({page})=>{
  await prepare(page,width,height,text);
  await page.goto(url('/','extreme'));
  await expect(page.locator('.v7-count-badge')).toBeVisible();
  await expect(page.locator('.v7-tab-pip')).toBeVisible();
  const collision=await page.evaluate(()=>{
   const badges=[...document.querySelectorAll('.v7-count-badge,.v7-tab-pip')];
   const glyphs=[...document.querySelectorAll('.v7-page-actions svg,.v7-tab-icon svg,.v7-capture svg')];
   return badges.map(badge=>{
    const r=badge.getBoundingClientRect();
    return {width:r.width,height:r.height,covered:glyphs.some(glyph=>{
     const g=glyph.getBoundingClientRect();
     return r.left<g.right&&g.left<r.right&&r.top<g.bottom&&g.top<r.bottom;
    })};
   });
  });
  expect(collision).toEqual([{width:24,height:18,covered:false},{width:24,height:18,covered:false}]);
  const primary=page.getByRole('region',{name:'Your next step'}).getByRole('link',{name:'Start review',exact:true});
  await expect(primary).toBeVisible();
  await page.evaluate(()=>document.fonts.ready);
  await primary.evaluate(node=>node.scrollIntoView({block:'center'}));
  expect(await primary.evaluate(node=>{
   const r=node.getBoundingClientRect();
   return node.contains(document.elementFromPoint(r.x+r.width/2,r.y+r.height/2));
  })).toBe(true);
  for(const route of ['/settings','/settings?section=study','/settings?section=planning','/proposals','/welcome']){
   await page.goto(url(route));
   await expect(page.locator('main')).toBeVisible();
   expect(await page.evaluate(()=>document.documentElement.scrollWidth-innerWidth),route).toBeLessThanOrEqual(1);
  }
  await page.goto(url('/calendar?view=week&date=2026-11-09'));
  const week=page.getByRole('region',{name:'Week events'});
  await expect(week).toBeVisible();
  const event=week.getByRole('button',{name:/Solve analysis problems, Planned study/});
  await expect(event.getByText('Solve analysis problems',{exact:true})).toBeVisible();
  expect(await week.locator('.v7-wk-title').evaluateAll(nodes=>nodes.filter(el=>el.scrollWidth>el.clientWidth+1).length)).toBe(0);
  await event.click();
  await expect(page.getByRole('dialog',{name:'Edit time block'})).toBeVisible();
 });
}

for(const [width,height] of [[844,390],[932,430]]){
 test(`the landscape Tutor keyboard fits at ${width}×${height}`,async({page})=>{
  await prepare(page,width,height);
  await page.goto(url('/p/real-analysis/cp/CP4/tutor'));
  await page.getByRole('button',{name:'Write a question',exact:true}).click();
  const answer=page.getByRole('textbox',{name:'Your answer',exact:true});
  await answer.focus();
  const keyboard=page.getByRole('group',{name:'Answer keyboard',exact:true});
  await keyboard.getByRole('button',{name:'Maths symbols',exact:true}).click();
  const categories=keyboard.getByRole('group',{name:'Math categories'});
  const names=await categories.getByRole('button').allTextContents();
  expect(names).toContain('Analysis');
  for(const name of names){
   await categories.getByRole('button',{name,exact:true}).click();
   const keys=keyboard.getByRole('group',{name:`${name} keys`,exact:true}).getByRole('button');
   const [keysBox,answerBox]=await Promise.all([bounds(keyboard),bounds(answer)]);
   expect(keysBox.height,name).toBeLessThanOrEqual(height*.45);
   expect(answerBox.y+answerBox.height).toBeLessThanOrEqual(keysBox.y+1);
   const glyphSizes=await keys.evaluateAll(nodes=>nodes.map(node=>parseFloat(getComputedStyle(node).fontSize)));
   expect(Math.min(...glyphSizes),name).toBeGreaterThanOrEqual(14);
   await expect(keys.last()).toBeInViewport({ratio:1});
  }
 });
}
