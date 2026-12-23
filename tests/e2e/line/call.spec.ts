import type {Page} from '@playwright/test';
import {expect,test} from './browser-test';
import type {StandIn} from './call-standin';

type Phone=Window&{phone:StandIn};
const requests=(page:Page)=>page.evaluate(()=>(window as unknown as Phone).phone.requests);
const fires=(page:Page)=>page.evaluate(()=>(window as unknown as Phone).phone.fires);
const answer=(page:Page,status:Parameters<StandIn['answer']>[0])=>page.evaluate(value=>
  (window as unknown as Phone).phone.answer(value),status);
const mark=(page:Page)=>page.locator('.ln-frame [data-part="bar-mark"]');
const field=(page:Page)=>page.locator('.ln-frame [data-part="bar-field"] textarea');
async function choose(page:Page,words:string) {
  await mark(page).click({delay:620});
  await expect(page.getByRole('dialog')).toContainText('Who should answer?');
  await page.getByRole('dialog').getByRole('textbox').fill(words);
  expect(await requests(page)).toEqual([]);
  expect(await fires(page)).toBe(0);
}

for (const night of [false,true]) test('one chosen chat, waiting, acknowledgement and departure '+(night?'at night':'by day'),async({page,show})=>{
  await show('call',night);
  await choose(page,'A first line');
  await page.getByRole('button',{name:'Use',exact:true}).click();
  await expect(page.getByRole('dialog')).toHaveCount(0);
  await expect(mark(page)).toHaveAttribute('data-waiting','true');
  await expect(page.locator('[data-ln-app]')).toHaveCount(0);
  await expect(page.getByRole('button',{name:'Cancel'})).toBeVisible();
  expect(await requests(page)).toEqual([{p_op:'use',p_listener:'one',p_place:'web',p_words:'A first line'}]);
  await answer(page,'joined');
  await expect(page.locator('.ln-frame [data-part="bar"]')).toHaveAttribute('data-ln-app','chatgpt');
  await expect(field(page)).toHaveValue('A first line');
  await field(page).fill('A later edit');
  await answer(page,'taken');
  await expect(page.getByRole('button',{name:'Send'})).toBeEnabled();
  await expect(field(page)).toHaveValue('A later edit');
  await page.getByRole('button',{name:'Send'}).click();
  await expect.poll(()=>requests(page)).toHaveLength(2);
  await answer(page,'taken');
  await expect(field(page)).toHaveValue('');
  await answer(page,'left');
  await expect(page.locator('[data-ln-app]')).toHaveCount(0);
  await expect(page.getByText('ChatGPT has left')).toBeVisible();
  expect(await fires(page)).toBe(0);
});

test('one wake and nobody came leaves the draft here',async({page,show})=>{
  await show('call');
  await choose(page,'Keep this here');
  await page.getByRole('button',{name:'Wake',exact:true}).click();
  await expect.poll(()=>fires(page)).toBe(1);
  await answer(page,'nobody');
  await expect(page.getByRole('dialog')).toContainText('Claude Code hasn’t come yet');
  await page.getByRole('button',{name:'Leave it'}).click();
  await expect(field(page)).toHaveValue('Keep this here');
  expect(await fires(page)).toBe(1);
});

test('a cancellation keeps the unclaimed line and nobody starts another call',async({page,show})=>{
  await show('call');
  await choose(page,'This waits');
  await page.getByRole('button',{name:'Use',exact:true}).click();
  await expect(page.getByRole('dialog')).toHaveCount(0);
  await page.getByRole('button',{name:'Cancel'}).click();
  await expect(mark(page)).not.toHaveAttribute('data-waiting','true');
  await expect(field(page)).toHaveValue('This waits');
  expect((await requests(page)).map(r=>r.p_op)).toEqual(['use','cancel']);
  expect(await fires(page)).toBe(0);
});

test('the setup instructions never start the saved task, even on a narrow screen',async({page,show})=>{
  await page.setViewportSize({width:320,height:740});
  await show('setup',true);
  await choose(page,'Not yet');
  await page.getByRole('button',{name:'Set up'}).click();
  await expect(page.getByRole('dialog')).toContainText('Give it the trigger “API”');
  await expect(page.getByRole('dialog').getByRole('textbox')).toHaveCount(0);
  await expect(page.getByRole('button',{name:'Paste',exact:true})).toBeVisible();
  expect(await page.getByRole('dialog').evaluate(el=>el.scrollWidth<=el.clientWidth)).toBe(true);
  expect(await fires(page)).toBe(0);
});

test('offline and retry limits have separate answers, without another wake',async({page,show})=>{
  await show('call');
  await answer(page,'often');
  await choose(page,'Wait');
  await expect(page.getByRole('dialog')).toContainText('Too many starts for now. Again from');
  await expect(page.getByRole('button',{name:'Wake'})).toHaveCount(0);
  await page.context().setOffline(true);
  await expect(page.getByRole('dialog')).toContainText('You’re offline');
  await expect(page.getByRole('button',{name:'Use',exact:true})).toHaveCount(0);
  expect(await fires(page)).toBe(0);
});

test('a second line waits behind one active step',async({page,show})=>{
  await show('call');
  await choose(page,'First');
  await page.getByRole('button',{name:'Use',exact:true}).click();
  await expect(page.getByRole('dialog')).toHaveCount(0);
  await answer(page,'joined');
  await expect(page.locator('.ln-frame [data-part="bar"]')).toHaveAttribute('data-ln-app','chatgpt');
  await answer(page,'taken');
  await expect(field(page)).toHaveValue('');
  await answer(page,'busy');
  await field(page).fill('Wait for the first one');
  await page.getByRole('button',{name:'Send'}).click();
  await expect(page.getByRole('dialog')).toContainText('This one goes after this step.');
  await page.getByRole('button',{name:'Let it wait'}).click();
  await expect(page.getByText('After this step',{exact:true})).toBeVisible();
  await expect(page.getByRole('button',{name:'Stop',exact:true})).toBeVisible();
  await expect(field(page)).toHaveValue('Wait for the first one');
  expect((await requests(page)).map(r=>r.p_op)).toEqual(['use','send']);
});

test('an unknown fire stays uncertain until the Owner chooses again',async({page,show})=>{
  await show('call');
  await choose(page,'Keep this');
  await page.evaluate(()=>{(window as unknown as Phone).phone.outcome='uncertain';});
  await page.getByRole('button',{name:'Wake',exact:true}).click();
  await expect(page.getByRole('dialog')).toContainText('It may have started. Look in Claude first, then try again.');
  await expect(page.getByRole('button',{name:'Open Claude'})).toBeVisible();
  expect(await fires(page)).toBe(1);
  await page.getByRole('button',{name:'Try again'}).click();
  await expect.poll(()=>fires(page)).toBe(2);
});

test('a refused credential can be replaced, and removal has no undo',async({page,show})=>{
  await show('call');
  await choose(page,'Replace this');
  await page.evaluate(()=>{(window as unknown as Phone).phone.outcome='replace';});
  await page.getByRole('button',{name:'Wake',exact:true}).click();
  await expect(page.getByRole('dialog')).toContainText("The token doesn't work any more. Put in a new one.");
  await page.getByRole('button',{name:'Set up'}).click();
  await page.evaluate(()=>{
    let first=true;
    Object.defineProperty(navigator,'clipboard',{value:{readText:async()=>{
      if (first) {first=false;return crypto.randomUUID();}
      return 'https://api.anthropic.com/v1/claude_code/routines/trig_StandIn/fire';
    }}});
  });
  const paste=page.getByRole('button',{name:'Paste',exact:true});
  await paste.click();
  await expect(page.getByText('URL',{exact:true})).toBeVisible();
  await paste.click();
  await expect.poll(()=>page.evaluate(()=>(window as unknown as Phone).phone.setups)).toBe(1);
  await page.getByRole('button',{name:'Remove',exact:true}).click();
  await expect(page.getByRole('dialog')).toContainText('Removed');
  await expect(page.getByRole('button',{name:'Undo'})).toHaveCount(0);
  expect(await fires(page)).toBe(1);
});

test('a rate limit without a time never invents one',async({page,show})=>{
  await show('call');
  await choose(page,'Later');
  await page.evaluate(()=>{(window as unknown as Phone).phone.outcome='often';});
  await page.getByRole('button',{name:'Wake',exact:true}).click();
  await expect(page.getByRole('dialog')).toContainText('Too many starts for now. Try again later.');
  await expect(page.getByRole('button',{name:'Wake'})).toHaveCount(0);
  expect(await fires(page)).toBe(1);
});

test('the listener action stays under the finger when focus leaves the expanded draft',async({page,show})=>{
  await show('call');
  await choose(page,'Stay still');
  const dialog=page.getByRole('dialog');
  const use=dialog.getByRole('button',{name:'Use',exact:true});
  await expect(dialog.locator('[data-part="bar"]')).toHaveAttribute('data-open','true');
  await use.hover();
  const before=await use.boundingBox();
  if (!before) throw Error('No listener button');
  await page.mouse.move(before.x+before.width/2,before.y+before.height/2);
  await page.mouse.down();
  await expect(use).toBeFocused();
  await expect(dialog.locator('[data-part="bar"]')).toHaveAttribute('data-open','true');
  expect((await use.boundingBox())?.y).toBeCloseTo(before.y,0);
  await page.mouse.up();
  await expect(dialog).toHaveCount(0);
  await expect(mark(page)).toHaveAttribute('data-waiting','true');
  expect((await requests(page)).map(request=>request.p_op)).toEqual(['use']);
});
