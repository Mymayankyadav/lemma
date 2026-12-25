import {expect,test} from '@playwright/test';

const url='/lemma/?demo=1&flags=v7Shell,v8Look,v12Look,lineLook,universalSearch#/';
test('a quick first line stays through close and reload, and a sum copies its number',async({page,context})=>{
  await context.grantPermissions(['clipboard-read','clipboard-write']);
  await page.goto(url);
  const opener = page.locator('.ln-frame button.ln-bar-field');
  await opener.click();
  const text=page.locator('.ln-frame .ln-bar textarea');
  await text.fill('12% of 2400');
  await expect(page.locator('.ln-write-sum output')).toHaveText('288');
  await expect(page.getByRole('group',{name:'288'})).toBeVisible();
  await expect(page.locator('.ln-frame .ln-places')).toBeHidden();
  await page.keyboard.press('Escape');
  await expect(page.locator('.ln-writing-panel')).toHaveCount(0);
  await expect(text).toHaveValue('12% of 2400');
  await page.reload();
  await expect(text).toHaveValue('12% of 2400');
  await text.focus();
  await page.getByRole('button',{name:'Copy',exact:true}).click();
  await expect(page.getByRole('status').filter({hasText:'288 copied'})).toBeVisible();
  expect(await page.evaluate(()=>navigator.clipboard.readText())).toBe('288');
  await expect(opener).toBeVisible();
});

test('shortcut and query links open the local group and keep the page behind inert',async({page})=>{
  await page.goto(url);
  await expect(page.locator('.ln-frame .ln-bar')).toBeVisible();
  await page.keyboard.press('Control+k');
  const text=page.locator('.ln-frame .ln-bar textarea');
  await expect(text).toBeFocused();
  await expect(page.getByRole('heading',{name:'Lines that work here'})).toBeVisible();
  expect(await page.locator('main').first().evaluate(el=>!!el.closest('[inert]'))).toBe(true);
  await expect(page.getByRole('dialog',{name:'Lemma bar'})).toHaveCount(0);
  await page.evaluate(()=>window.dispatchEvent(new CustomEvent('v7:search',{detail:{query:'kettle under 1500'}})));
  await expect(text).toHaveValue('kettle under 1500');
  await expect(page.locator('.ln-bar-action')).toHaveText('Search');
  await expect(page.locator('.ln-write-results')).toContainText('Search the web');
  await page.locator('.ln-writing-shade').click({position:{x:40,y:32}});
  await expect(page.locator('.ln-writing-panel')).toHaveCount(0);
  expect(await page.locator('main').first().evaluate(el=>!!el.closest('[inert]'))).toBe(false);
});

test('pulling up reveals more lines and Back closes the expanded size first',async({page})=>{
  await page.goto(url);
  await page.locator('.ln-frame button.ln-bar-field').click();
  const edge=page.locator('.ln-writing-edge');
  await expect(edge).toBeVisible();
  const rect=(await edge.boundingBox())!;
  await page.mouse.move(rect.x+100,rect.y+8);
  await page.mouse.down();
  await page.mouse.move(rect.x+100,rect.y-64,{steps:4});
  await page.mouse.up();
  await expect(page.getByRole('button',{name:'Everything it understands'})).toBeVisible();
  await page.keyboard.press('Escape');
  await expect(page.locator('.ln-writing-panel')).toBeVisible();
  await expect(page.getByRole('button',{name:'Everything it understands'})).toHaveCount(0);
  await page.keyboard.press('Escape');
  await expect(page.locator('.ln-writing-panel')).toHaveCount(0);
});
