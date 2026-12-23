import {test,expect} from './browser-test';
import type {lineLayout} from '../../../src/app/line/seat';

for (const night of [false,true]) test('344 reviews a group and keeps its settings only on Done '+(night?'at night':'by day'),async({page,show})=>{
  await show('group',night);
  await page.addStyleTag({url:'/lemma/fonts/line/fonts.css'});
  const latest=()=>page.evaluate(()=>(window as unknown as {layouts:ReturnType<typeof lineLayout>[]}).layouts.at(-1));
  const press=(name:string)=>page.getByRole('button',{name,exact:true}).click();
  await press('Admissions');
  const sheet=page.getByRole('dialog');
  await expect(sheet).toContainText('while I watch.');
  await expect(sheet.getByRole('listitem')).toHaveText(['North Quay','East Hill','Lakeside','Old Town']);
  await expect.poll(async()=>(await latest())?.sheet).toBe(true);
  await expect(sheet.locator('.ln-group-card')).toHaveCSS('background-color',night?'rgb(77, 46, 32)':'rgb(249, 227, 216)');
  await page.evaluate(async()=>{await document.fonts.ready;});
  await page.setViewportSize({width:320,height:844});
  await page.evaluate(()=>{document.documentElement.style.fontSize='200%';});
  await expect.poll(()=>sheet.evaluate(node=>node.scrollWidth<=node.clientWidth)).toBe(true);
  await page.evaluate(()=>{document.documentElement.style.fontSize='';});
  await page.setViewportSize({width:390,height:844});
  await press('one after another');
  await press('Until one has changed');
  await press('Read the closing date');
  await sheet.getByRole('button',{name:/What stands next to a word/}).click();
  await expect(sheet.getByRole('button',{name:'Done'})).toBeDisabled();
  await sheet.getByRole('textbox',{name:'Word'}).fill('fee');
  await press('If it changed, keep it');
  await press('Keep it every time');
  await sheet.getByRole('button',{name:/If a page won’t open/}).click();
  await press('Stop there');
  await sheet.getByRole('button',{name:/Afterwards/}).click();
  await press('Leave them open');
  await press('Change');
  await sheet.getByRole('button',{name:/Library/}).click();
  await expect(page.locator('output')).not.toContainText('fee');
  await press('Done');
  await expect.poll(async()=>(await latest())?.sheet).toBe(false);
  expect(JSON.parse((await page.locator('output').textContent())!)).toEqual({kind:'group',effect:'read',
    node_id:'read',alias:'g_456',what:'word',word:'fee',changed_only:false,
    until:'changed',if_missing:'stop',afterwards:'keep'});
  await page.setViewportSize({width:950,height:844});
  await expect.poll(async()=>(await latest())?.tablet).toBe(true);
});
