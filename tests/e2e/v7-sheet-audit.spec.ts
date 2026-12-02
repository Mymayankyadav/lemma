import {setBetaTesting} from './helpers/beta';
import {expect,test,type Locator} from '@playwright/test';
import {contrastAt} from './helpers/contrast';
import {at as sceneAt,DATE,NOW} from './v7-scenes';

// These audits measure the full Capture drawer, so the + tap stays on it instead of N302's Beta + menu.
const at=(route:string)=>sceneAt(route).replace('flags=','flags=-captureMenu,');
const foundations=(route:string)=>at(route).replace('flags=','flags=uiRepairV1,');
const pointHits=(control: Locator)=>control.evaluate(element=>{
 const {x,y,width,height}=element.getBoundingClientRect();
 return document.elementFromPoint(x+width/2,y+height/2)?.closest('button')===element;
});

test.use({timezoneId:'Asia/Kolkata'});
test.beforeEach(async({page})=>{await setBetaTesting(page);await page.clock.setFixedTime(NOW);});

test('Card Capture exposes both sides and can save them without delimiter syntax',async({page})=>{
 await page.goto(at('/'));
 await page.getByRole('button',{name:'Capture',exact:true}).click();
 const sheet=page.getByRole('dialog',{name:'Capture',exact:true});
 await expect(sheet.getByRole('textbox',{name:'What do you want to add?'})).toBeFocused();
 await sheet.getByRole('radio',{name:'Card',exact:true}).click();
 const add=sheet.getByRole('button',{name:'Add card',exact:true});
 await sheet.getByRole('textbox',{name:'Front',exact:true}).fill('What does compact mean?');
 await expect(add).toBeDisabled();
 await sheet.getByRole('textbox',{name:'Back',exact:true}).fill('Every open cover has a finite subcover.');
 await expect(add).toBeEnabled();
 await add.click();
 await expect(sheet).toHaveCount(0);
 await expect(page.getByText(/Card added to/)).toBeVisible();
 await expect(page.getByRole('button',{name:'Undo',exact:true})).toBeVisible();
});

for(const [theme,colorScheme] of [['day','light'],['night','dark']] as const){
 test('The '+theme+' estimate rail has readable stops, contrast and a current value',async({page})=>{
  await page.emulateMedia({colorScheme});
  await page.goto(at('/tasks?new=1').replace('#','&mode='+theme+'#'));
  const sheet=page.getByRole('dialog',{name:'New task',exact:true});
  await sheet.getByRole('button',{name:'More options',exact:true}).click();
  const slider=sheet.getByRole('slider',{name:'Estimate',exact:true}),rail=sheet.locator('.v7-ruler-rail');
  await expect(rail).toBeVisible();
  expect((await contrastAt(rail)).fill).toBeGreaterThanOrEqual(3);
  await expect(sheet.locator('.v7-ruler-label')).toHaveText(['15','30','45','60','90','120']);
  await expect(slider).toHaveAttribute('aria-valuetext','No estimate');
  await slider.press('ArrowRight');
  await expect(slider).toHaveValue('5');
  await expect(sheet.locator('output')).toHaveText('5 min');
  expect((await rail.locator('.v7-ruler-fill').boundingBox())!.width).toBeGreaterThan(0);
 });
}

async function observeStep(sheet: Locator,label: string) {
 return sheet.evaluate((dialog,name)=>new Promise<{height:number;depth:number}[]>(resolve=>{
  const frames:{height:number;depth:number}[]=[];
  const initial=performance.now();
  const read=()=>frames.push({height:(dialog as HTMLDialogElement).offsetHeight,depth:document.querySelectorAll('dialog[open]').length});
  read();
  const trigger=Array.from(dialog.querySelectorAll('button')).find(button=>!button.closest('[hidden],[inert]')&&button.getClientRects().length
   && (button.getAttribute('aria-label')??button.textContent)?.trim()===name);
  if(!trigger)throw Error('Missing sheet action '+name);
  trigger.click();
  const sample=()=>{
   read();
   if(performance.now()-initial<360)requestAnimationFrame(sample);
   else resolve(frames);
  };
  requestAnimationFrame(sample);
 }),label);
}

test('Phone Capture, editor and picker morph the same dialog and restore the draft',async({page})=>{
 await page.emulateMedia({reducedMotion:'no-preference'});
 await page.goto(foundations('/'));
 await expect(page.locator('html[data-v7-beta]')).toHaveCount(1);
 await page.getByRole('button',{name:'Capture',exact:true}).click();
 const sheet=page.locator('dialog[open]'),capture=sheet.getByRole('textbox',{name:'What do you want to add?'});
 await capture.fill('Read Rudin chapter 4 tomorrow 5pm');
 await expect(sheet.getByRole('radio',{name:'Task',exact:true})).toBeChecked();
 await expect(sheet.getByRole('button',{name:'Make it a time block',exact:true})).toBeVisible();
 await sheet.evaluate(node=>node.setAttribute('data-sheet-audit','original'));
 const expansion=await observeStep(sheet,'Add details');
 const title=sheet.getByRole('textbox',{name:'Title',exact:true});
 await expect(sheet.getByRole('heading',{name:'New task',exact:true})).toBeFocused();
 await title.fill('Keep the edited draft');
 const choices=await observeStep(sheet,'Due: Date & time');
 await expect(sheet.getByRole('heading',{name:'Due',exact:true})).toBeFocused();
 await expect(sheet.getByRole('radiogroup',{name:'Due',exact:true})).toBeVisible();
 await expect(sheet.getByRole('button',{name:'Close',exact:true})).toBeVisible();
 const back=await observeStep(sheet,'Back');
 for(const frames of [expansion,choices,back]){
  expect(frames.every(frame=>frame.depth===1)).toBe(true);
  const start=frames[0].height, end=frames.at(-1)!.height;
  expect(Math.abs(start-end)).toBeGreaterThan(2);
  expect(frames.some(frame=>frame.height>Math.min(start,end) && frame.height<Math.max(start,end))).toBe(true);
 }
 await expect(sheet).toHaveAttribute('data-sheet-audit','original');
 await expect(title).toHaveValue('Keep the edited draft');
 await expect(sheet.getByRole('button',{name:'Due: Date & time',exact:true})).toBeFocused();
 await sheet.getByRole('button',{name:'Back',exact:true}).click();
 await expect(capture).toHaveValue('Read Rudin chapter 4 tomorrow 5pm');
 await expect(capture).toBeFocused();
});

test('A wide picker stays anchored and Escape returns to its field',async({page})=>{
 await page.setViewportSize({width:1024,height:768});
 await page.goto(foundations('/tasks?new=1'));
 const sheet=page.getByRole('dialog',{name:'New task',exact:true});
 const trigger=sheet.getByRole('button',{name:'Due: None',exact:true});
 await trigger.click();
 const choices=page.getByRole('listbox',{name:'Due',exact:true});
 await expect(choices).toBeVisible();
 expect(await choices.evaluate(el=>el.matches(':popover-open'))).toBe(true);
 await expect(page.locator('dialog[open]')).toHaveCount(1);
 await page.keyboard.press('Escape');
 await expect(choices).toHaveCount(0);
 await expect(trigger).toBeFocused();
});

for(const [route,name] of [['/cards?new=1','New card'],['/calendar?view=day&quick=1','New time block'],['/calendar?view=day&new=block','New time block']]){
 test('A deep-linked '+route+' sheet focuses its unringed title',async({page})=>{
  await page.goto(at(route));
  const sheet=page.getByRole('dialog',{name,exact:true});
  const title=sheet.getByRole('heading',{name,exact:true});
  await expect(title).toBeFocused();
  await expect(title).toHaveAttribute('data-reading-anchor','');
  await expect(title).toHaveCSS('outline-style','none');
  const close=sheet.getByRole('button',{name:'Close',exact:true});
  await expect(close).not.toBeFocused();
  await page.keyboard.press('Tab');
  await expect(close).toBeFocused();
  await expect(close).toHaveCSS('outline-style','solid');
 });
}

for(const viewport of [{width:390,height:844},{width:1180,height:788}]){
 test('Calendar block delete stays clear of the footer at '+viewport.width+' px',async({page})=>{
  await page.setViewportSize(viewport);
  await page.goto(at('/calendar?view=day&date='+DATE));
  await page.getByRole('button',{name:/^Solve analysis problems, Planned/}).click();
  const sheet=page.getByRole('dialog',{name:'Edit time block',exact:true}),remove=sheet.getByRole('button',{name:'Delete',exact:true});
  await remove.click();
  const keep=sheet.getByRole('button',{name:'Keep block',exact:true}),confirm=sheet.getByRole('button',{name:'Confirm delete block',exact:true});
  await expect(keep).toBeFocused();
  expect(await pointHits(confirm)).toBe(true);
  const [button,footer]=await Promise.all([confirm.boundingBox(),sheet.locator('footer').boundingBox()]);
  expect(footer!.y-button!.y-button!.height).toBeGreaterThanOrEqual(16);
  await keep.click();
  await expect(remove).toBeFocused();
  await remove.click();
  await confirm.click();
  await expect(sheet).toHaveCount(0);
  await expect(page.getByText('Calendar block deleted',{exact:true})).toBeVisible();
  await expect(page.getByRole('button',{name:'Undo',exact:true})).toBeVisible();
 });
}

for(const [scale,width,height] of [[130,360,740],[200,390,844]]){
 test('Capture and card-edit actions fit at '+scale+'% text',async({page})=>{
  await page.setViewportSize({width,height});
  await page.addInitScript(size=>document.addEventListener('DOMContentLoaded',()=>{document.documentElement.style.fontSize=size+'%';}),scale);
  await page.goto(foundations('/'));
  await page.getByRole('button',{name:'Capture',exact:true}).click();
  const capture=page.getByRole('dialog',{name:'Capture',exact:true});
  await capture.getByRole('textbox',{name:'What do you want to add?'}).fill('Read Rudin chapter 4 tomorrow 5pm');
  expect(await capture.evaluate(el=>el.scrollWidth<=el.clientWidth+1)).toBe(true);
  const type=capture.getByRole('radiogroup',{name:'Type',exact:true});
  await expect(type.getByRole('radio')).toHaveCount(4);
  expect(await type.getByRole('radio').evaluateAll(elements=>elements.every(el=>el.scrollWidth<=el.clientWidth+1))).toBe(true);
  expect(await pointHits(capture.getByRole('button',{name:'Add task',exact:true}))).toBe(true);
  await page.goto(foundations('/cards?new=1'));
  const card=page.getByRole('dialog',{name:'New card',exact:true});
  const keys=card.getByRole('toolbar',{name:'Maths keys',exact:true});
  await expect(card.locator('.v7-editor-key-cue')).toBeVisible();
  await keys.evaluate(el=>{el.scrollLeft=el.scrollWidth;});
  await expect(card.locator('.v7-editor-key-cue')).toBeHidden();
  await keys.getByRole('button').last().focus();
  await expect(keys.getByRole('button').last()).toBeFocused();
  expect(await card.evaluate(el=>el.scrollWidth<=el.clientWidth+1)).toBe(true);
  expect(await pointHits(card.getByRole('button',{name:'Create card',exact:true}))).toBe(true);
 });
}

test('Foundations resolve the duration roles and their interaction aliases',async({page})=>{
 await page.goto(foundations('/'));
 const timings=await page.evaluate(()=>{
  const probe=document.createElement('div');
  document.body.append(probe);
  const measure=(names:string[])=>names.map(name=>{
   probe.style.animationDuration='var(--motion-'+name+')';
   return Math.round(parseFloat(getComputedStyle(probe).animationDuration)*1000);
  });
  return {base:measure(['instant','quick','base','sheet','scenic']),derived:measure(['state-out','layout','dismiss-max','reduced','slow'])};
 });
 expect(timings).toEqual({base:[90,160,240,350,600],derived:[150,200,220,120,350]});
});
