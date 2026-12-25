import {expect,test} from './browser-test';

for (const night of [false,true]) test('486 moves the same tutor draft back into one window '+(night?'at night':'by day'),async({page,show})=>{
  await page.setViewportSize({width:1180,height:820});
  await page.addInitScript(()=>Object.defineProperty(window,'documentPictureInPicture',{value:undefined}));
  await show('windows',night);
  await page.getByRole('textbox',{name:'Write your answer'}).fill('A compact set');
  const next=page.waitForEvent('popup');
  await page.getByRole('button',{name:'Pop out Tutor'}).click();
  const popup=await next;
  await expect(popup.getByRole('textbox')).toHaveValue('A compact set');
  await popup.getByRole('textbox').fill('Cover it by open sets.');
  await popup.getByRole('button',{name:'Back into one window'}).click();
  await expect(page.getByRole('textbox',{name:'Write your answer'})).toHaveValue('Cover it by open sets.');
});
