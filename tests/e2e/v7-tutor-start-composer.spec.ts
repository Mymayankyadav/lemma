import {expect,test,type Locator} from '@playwright/test';
import {openScratch} from './helpers/scratch';

const tutor='/lemma/?demo=1&flags=v7Shell,uiScreens,uiFoundations,tutorScratch#/p/real-analysis/cp/CP4/tutor';

async function usableTool(button:Locator,name:string,visibleLabel:string){
 await expect(button).toHaveAccessibleName(name);
 await expect(button.getByText(visibleLabel,{exact:true})).toBeVisible();
 const hit=await button.evaluate(node=>{
  const box=node.getBoundingClientRect();
  return {width:box.width,height:box.height,reachesButton:node.contains(document.elementFromPoint(box.x+box.width/2,box.y+box.height/2))};
 });
 expect(hit.width).toBeGreaterThanOrEqual(44);
 expect(hit.height).toBeGreaterThanOrEqual(44);
 expect(hit.reachesButton).toBe(true);
}

for(const [width,height] of [[390,844],[820,1148]]){
 test(`Tutor uses the start canvas and has labelled tools at ${width} × ${height}`,async({page})=>{
  await page.setViewportSize({width,height});
  await page.goto(tutor);
  const overview=page.getByRole('region',{name:'Session overview'});
  await expect(overview.getByRole('heading',{name:'Plan steps'})).toBeVisible();
  const plan=overview.getByRole('list');
  await expect(plan.getByRole('listitem')).toHaveCount(4);
  await expect(plan.locator('[aria-current="step"]')).toContainText('Use a finite subcover');
  await expect(overview.getByRole('heading',{name:'What counts as unaided?'})).toBeVisible();
  await expect(overview.getByText(/without notes, hints, or a worked solution/)).toBeVisible();
  const last=overview.locator('section').filter({has:page.getByRole('heading',{name:'Last session',exact:true})});
  await expect(last.getByRole('link',{name:'Open last session'})).toHaveAttribute('href',/\/s\/real-analysis\/\d+$/);
  await page.evaluate(()=>document.fonts.ready);
  const empty=await last.evaluate(node=>Math.max(0,innerHeight-node.getBoundingClientRect().bottom)/innerHeight);
  expect(empty).toBeLessThanOrEqual(.4);

  await overview.getByRole('button',{name:'Write a question'}).click();
  const tools=page.getByRole('group',{name:'Composer tools'});
  await expect(tools.getByRole('button')).toHaveCount(4);
  for(const [name,label] of [['Use device keyboard','Keyboard'],['Attach context','Context'],['More composer tools','More'],['Send','Send']]){
   await usableTool(tools.getByRole('button',{name,exact:true}),name,label);
  }
  const more=tools.getByRole('button',{name:'More composer tools'});
  await more.click();
  const dialog=page.getByRole('dialog',{name:'More composer tools'});
  for(const name of ['Upload image','Take photo','Keep keyboard open','Hide header'])await usableTool(dialog.getByRole('button',{name,exact:true}),name,name);
  await page.keyboard.press('Escape');
  await expect(dialog).toHaveCount(0);
  await expect(more).toBeFocused();
  await more.click();
  const [chooser]=await Promise.all([page.waitForEvent('filechooser'),dialog.getByRole('button',{name:'Upload image'}).click()]);
  expect(chooser.isMultiple()).toBe(false);
  await expect(dialog).toHaveCount(0);
 });
}

test('the equation consent explanation fits in the sheet and declining leaves the drawing',async({page,context})=>{
 const requests:string[]=[];
 await context.route('https://huggingface.co/**',route=>{requests.push(route.request().url());return route.abort();});
 await page.goto(tutor);
 await page.getByRole('button',{name:'Write a question'}).click();
 await openScratch(page);
 const paper=page.getByRole('region',{name:'Drawing paper'}),box=(await paper.boundingBox())!;
 await page.mouse.move(box.x+50,box.y+30);
 await page.mouse.down();
 await page.mouse.move(box.x+100,box.y+75,{steps:6});
 await page.mouse.up();
 const recognize=page.getByRole('button',{name:'Recognize equation',exact:true});
 await recognize.click();
 const consent=page.getByRole('dialog',{name:'Recognize equation'});
 const explanation=consent.getByText(/Lemma reads your handwriting on this device/);
 await expect(explanation).toHaveText(/Pix2Text MFR \(MIT licence\).*downloads the model once, about 118 MB, and works offline after that\./);
 const dimensions=await explanation.evaluate(node=>{
  const range=document.createRange();range.selectNodeContents(node);
  const lines=Array.from(range.getClientRects()),body=node.closest('.v7-sheet-body')!.getBoundingClientRect();
  return {lines:lines.length,full:lines.every(line=>line.left>=body.left&&line.right<=body.right&&line.top>=body.top&&line.bottom<=Math.min(body.bottom,innerHeight))};
 });
 expect(dimensions.lines).toBeGreaterThan(1);
 expect(dimensions.full).toBe(true);
 await expect(consent.getByRole('button',{name:'Download and recognize'})).toBeVisible();
 expect(requests).toEqual([]);
 await consent.getByRole('button',{name:'Not now'}).click();
 await expect(consent).toHaveCount(0);
 await expect(paper.getByRole('img',{name:'Draw your answer'}).locator('path')).toHaveCount(1);
 expect(requests).toEqual([]);
});
