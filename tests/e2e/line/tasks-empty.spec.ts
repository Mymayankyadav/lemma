import {expect,test} from './browser-test';

for (const night of [false,true]) test('525 suggestions only prepare a prompt '+(night?'at night':'by day'),async({page,show})=>{
  await page.setViewportSize({width:320,height:740});
  await show('empty',night);
  await expect(page.getByRole('heading',{name:/Give your assistant/})).toBeVisible();
  const example='Which books are due at the library?';
  await page.getByRole('button',{name:example}).click();
  await expect(page.getByRole('textbox')).toHaveValue(example);
  await expect(page.locator('.ln-bar')).toHaveAttribute('data-open','true');
  expect(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth)).toBe(true);
  await page.getByRole('button',{name:'Copy prompt'}).click();
  await expect(page.getByRole('dialog')).toContainText(example);
});
