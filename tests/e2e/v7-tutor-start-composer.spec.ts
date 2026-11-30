import {expect,test,type Locator,type Page} from '@playwright/test';
import {openScratch} from './helpers/scratch';
import {setBetaTesting} from './helpers/beta';
import {chooseTutorBrush,drawTutorStroke,showTutorReading} from './helpers/tutor-reading';
import {liveTutorFixtureResponse,prepareLiveTutor} from './helpers/live-tutor';
import type {TutorThreadView} from '../../src/data/tutor/manual-api';
import {scanAccessibility} from '../../scripts/ui-audit/accessibility.mjs';

const tutor='/lemma/?demo=1&flags=v7Shell,tutorScratch#/p/real-analysis/cp/CP4/tutor';

test.beforeEach(async ({page}) => {await setBetaTesting(page);});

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
  await expect(tools.getByRole('button')).toHaveCount(6);
  for(const name of ['Scratch','Photo','Hint 1/4','Stuck','Symbols','Keys']){
   await usableTool(tools.getByRole('button',{name,exact:true}),name,name);
  }
  const more=page.getByRole('button',{name:'More composer tools'});
  await expect(more).toHaveAttribute('title','More composer tools');
  await expect(page.getByRole('button',{name:'Send',exact:true})).toHaveAttribute('title','Send');
  await more.click();
  const dialog=page.getByRole('dialog',{name:'More composer tools'});
  for(const name of ['Upload image','Take photo','Attach context','Use device keyboard','Keep keyboard open','Hide header'])await usableTool(dialog.getByRole('button',{name,exact:true}),name,name);
  await page.keyboard.press('Escape');
  await expect(dialog).toHaveCount(0);
  await expect(more).toBeFocused();
  await more.click();
  const [chooser]=await Promise.all([page.waitForEvent('filechooser'),dialog.getByRole('button',{name:'Upload image'}).click()]);
  expect(chooser.isMultiple()).toBe(false);
  await expect(dialog).toHaveCount(0);
 });
}

test('the checkpoint title fits alongside presence and a running timer',async({page})=>{
 const start=new Date('2026-11-09T13:30:56+05:30');
 await page.setViewportSize({width:390,height:844});
 await page.clock.setFixedTime(start);
 await page.goto(tutor);
 await page.getByRole('button',{name:'Study timer',exact:true}).click();
 const timer=page.getByRole('dialog',{name:'Study timer',exact:true});
 await timer.getByRole('button',{name:'Start timer',exact:true}).click();
 await expect(timer.getByRole('button',{name:'Pause timer',exact:true})).toBeEnabled();
 await timer.getByRole('button',{name:'Close',exact:true}).click();
 await page.clock.setFixedTime(new Date(start.getTime()+724_000));
 await expect(page.getByRole('button',{name:'Pause study timer · 12:04',exact:true})).toBeVisible();
 await expect(page.getByRole('button',{name:'Tutor status: Not listening',exact:true})).toBeVisible();
 await page.evaluate(()=>document.fonts.ready);
 const title=page.locator('.tutor-header-checkpoint strong');
 const lines=await title.evaluate(node=>{
  const range=document.createRange();range.selectNodeContents(node);
  return range.getClientRects().length;
 });
 expect(lines).toBe(1);

 await page.setViewportSize({width:320,height:568});
 const header=page.locator('.tutor-header');
 const controls=await header.getByRole('button').evaluateAll(buttons=>buttons.map(button=>{
  const {left,right,width,height}=button.getBoundingClientRect();
  return {left,right,width,height};
 }));
 expect(controls).toHaveLength(4);
 for (const box of controls) {
  expect(box.width).toBeGreaterThanOrEqual(44);
  expect(box.height).toBeGreaterThanOrEqual(44);
  expect(box.left).toBeGreaterThanOrEqual(0);
  expect(box.right).toBeLessThanOrEqual(320);
 }
});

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
 await page.getByRole('button',{name:'Scratch pad actions',exact:true}).click();
 await page.getByRole('dialog',{name:'Scratch pad actions',exact:true}).getByRole('button',{name:'Recognize equation',exact:true}).click();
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

test('a drawing sends from the scratch composer and the latest question stays available',async({page})=>{
 await page.goto(tutor);
 await showTutorReading(page,false);
 const transcript=page.getByRole('log',{name:'Conversation'});
 const drawing=transcript.getByRole('button',{name:'View drawing 1',exact:true});
 await expect(drawing).toContainText('Saved with your answer');
 await expect(drawing.locator('img')).toHaveAttribute('src',/^data:image\/png/);
 await expect(transcript.locator('[data-latest-reply]')).toContainText('What open set around');
 expect(await scanAccessibility(page,['scrollable-region-focusable'])).toEqual([]);
 const fittingMath=await transcript.locator('.katex').evaluateAll(formulas=>formulas
  .filter(node=>node.scrollWidth<=node.clientWidth&&node.scrollHeight<=node.clientHeight)
  .map(node=>node.getAttribute('tabindex')));
 expect(fittingMath.length).toBeGreaterThan(0);
 expect(fittingMath).not.toContain('0');
 await page.getByRole('button',{name:'On the table',exact:true}).click();
 const question=page.getByRole('dialog',{name:'On the table',exact:true});
 await expect(question).toContainText('misses');
 await page.keyboard.press('Escape');
 await expect(question).toHaveCount(0);
 await expect(page.getByRole('button',{name:'On the table',exact:true})).toBeFocused();
});

test('Tutor presence follows the connector and offers a copyable handoff when idle',async({page,context})=>{
 const {threadId,payload}=await prepareLiveTutor(page);
 await context.grantPermissions(['clipboard-read','clipboard-write']);
 const now=Date.now(), id='77777777-7777-4777-8777-777777777777';
 const turn={id,threadId,sequence:1,version:1,status:'awaiting-tutor' as const,snapshot:{question:'What should I try next?',selectedContext:[]}};
 const thread:TutorThreadView={head:{threadId,lastSequence:1,pendingTurnId:id},turns:[turn],recoveredDrafts:[],canSubmit:true,canConnect:true,
  listenerSeenAt:new Date(now).toISOString()};
 await page.clock.install({time:now});
 await page.route('**/rest/v1/**',route=>{
  const request=route.request(),endpoint=new URL(request.url()).pathname.split('/rest/v1/')[1];
  return route.fulfill({json:endpoint==='rpc/tutor_thread_state'?thread:liveTutorFixtureResponse(payload,endpoint,request.headers().accept)});
 });
 await page.goto('/lemma/?demo=0&flags=v7Shell,tutorThreads,-tutorScratch#/p/logic/cp/CP1/tutor');
 const status=(label:string)=>page.getByRole('button',{name:'Tutor status: '+label,exact:true});
 await expect(status('Listening')).toBeVisible();
 thread.turns=[{...turn,claimExpiresAt:new Date(now+25_000).toISOString()}];
 await page.evaluate(()=>window.dispatchEvent(new Event('focus')));
 await expect(status('Replying')).toContainText('Replying…');
 await page.clock.fastForward(31_000);
 await expect(status('Not listening')).toBeVisible();
 const copy=page.getByRole('button',{name:'Copy prompt for your tutor',exact:true});
 await expect(page.getByText('Claude isn’t listening')).toBeVisible();
 await copy.click();
 expect(await page.evaluate(()=>navigator.clipboard.readText())).toContain('Continue my Lemma tutor session.');
});

async function pickTutorPhoto(page:Page,button:Locator) {
 const [chooser]=await Promise.all([page.waitForEvent('filechooser'),button.click()]);
 const data=await page.evaluate(()=>{
  const surface=document.createElement('canvas');
  surface.width=4;surface.height=4;
  surface.getContext('2d')!.fillRect(0,0,4,4);
  return surface.toDataURL().split(',')[1];
 });
 await chooser.setFiles({name:'notes.png',mimeType:'image/png',buffer:Buffer.from(data,'base64')});
}

test('the photo shortcut stages a real image and the attachment can be removed and restored',async({page})=>{
 await page.goto(tutor);
 await page.getByRole('button',{name:'Write a question',exact:true}).click();
 await pickTutorPhoto(page,page.getByRole('button',{name:'Photo',exact:true}));
 const attachments=page.getByRole('group',{name:'Answer attachments',exact:true});
 await expect(attachments).toContainText('Sends with your answer');
 await expect(attachments.locator('img')).toHaveAttribute('src',/^blob:/);
 await attachments.getByRole('button',{name:'Remove photo',exact:true}).click();
 await expect(attachments).toHaveCount(0);
 await page.getByRole('button',{name:'Undo',exact:true}).click();
 await expect(attachments).toContainText('Photo');
});

test('adding a photo keeps Scratch open and both attachments send after closing Scratch',async({page})=>{
 await page.goto(tutor);
 await page.getByRole('button',{name:'Write a question',exact:true}).click();
 await page.getByRole('textbox',{name:'Your answer',exact:true}).fill('My construction.');
 await openScratch(page);
 await drawTutorStroke(page,45);
 const paper=page.getByRole('region',{name:'Drawing paper',exact:true});
 const attachments=page.getByRole('group',{name:'Answer attachments',exact:true});
 await expect(attachments).toContainText('Drawing');
 await pickTutorPhoto(page,attachments.getByRole('button',{name:'Add photo',exact:true}));
 await expect(attachments.getByRole('button',{name:'Remove photo',exact:true})).toBeVisible();
 await expect(paper.getByRole('img',{name:'Draw your answer',exact:true}).locator('path')).toHaveCount(1);

 await page.getByRole('button',{name:'Close scratch pad',exact:true}).click();
 await expect(paper).toHaveCount(0);
 await expect(attachments.getByRole('button',{name:'Drawing Sends with your answer',exact:true})).toBeVisible();
 const send=page.getByRole('button',{name:'Send',exact:true});
 await expect(send).toBeEnabled();
 await send.click();
 const conversation=page.getByRole('log',{name:'Conversation'});
 await expect(conversation.getByText('My construction.',{exact:true})).toBeVisible();
 await expect(conversation.getByRole('button',{name:'View drawing 1',exact:true})).toBeEnabled();
 await expect(conversation.getByRole('button',{name:'View photo 1',exact:true})).toBeEnabled();
 await expect(attachments).toHaveCount(0);
});

test('changing the pen brush preserves existing strokes and both colors survive reload and send',async({page})=>{
 await page.goto(tutor);
 await page.getByRole('button',{name:'Write a question',exact:true}).click();
 await openScratch(page);
 await drawTutorStroke(page,40);
 await chooseTutorBrush(page,true,7);
 await drawTutorStroke(page,100);
 const paths=page.getByRole('img',{name:'Draw your answer',exact:true}).locator('path');
 const verifyBrushes=async()=>{
  await expect(paths).toHaveCount(2);
  await expect(paths.first()).toHaveAttribute('stroke','currentColor');
  await expect(paths.first()).toHaveAttribute('stroke-width','3');
  await expect(paths.last()).toHaveAttribute('stroke','var(--v7-role-action-bg)');
  await expect(paths.last()).toHaveAttribute('stroke-width','7');
 };
 await verifyBrushes();
 await expect.poll(()=>page.evaluate(()=>new Promise<number>((resolve,reject)=>{
  const open=indexedDB.open('lemma-tutor-ink');
  open.onerror=()=>reject(open.error);
  open.onsuccess=()=>{
   const db=open.result,read=db.transaction('drafts').objectStore('drafts').getAll();
   read.onsuccess=()=>{db.close();resolve(Math.max(0,...read.result.map(draft=>draft.strokes.length)));};
   read.onerror=()=>{db.close();reject(read.error);};
  };
 }))).toBe(2);
 await page.reload();
 await openScratch(page);
 await verifyBrushes();
 await page.getByRole('button',{name:'Send',exact:true}).click();
 const image=page.getByRole('button',{name:'View drawing 1',exact:true}).locator('img');
 await expect(image).toHaveAttribute('src',/^data:image\/png/);
 const colors=await image.evaluate(async(node:HTMLImageElement)=>{
  await node.decode();
  const surface=document.createElement('canvas');surface.width=node.naturalWidth;surface.height=node.naturalHeight;
  const context=surface.getContext('2d')!;context.drawImage(node,0,0);
  const {data}=context.getImageData(0,0,surface.width,surface.height);
  let neutral=false,accent=false;
  for(let i=0;i<data.length;i+=4){
   neutral ||= data[i]===20&&data[i+1]===20&&data[i+2]===19;
   accent ||= data[i]===168&&data[i+1]===71&&data[i+2]===109;
  }
  return {neutral,accent};
 });
 expect(colors).toEqual({neutral:true,accent:true});
});
