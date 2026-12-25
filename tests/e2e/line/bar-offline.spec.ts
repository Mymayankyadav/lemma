import {test,expect} from '@playwright/test';

test('offline notes can be taken back and the remaining note is written once on reconnect',async({page,context})=>{
  await page.goto('/lemma/?demo=1&flags=v7Shell,v8Look,v12Look,lineLook,universalSearch#/');
  const open=async()=>page.locator('.ln-frame button.ln-bar-field').click();
  const field=page.locator('.ln-frame .ln-bar textarea');
  const card=page.locator('.ln-bar-result');
  await open();
  await expect(field).toBeVisible();
  // The first-keystroke field is usable while the local bar module is still loading.
  await expect(page.locator('.ln-write-idle')).toBeVisible();
  await context.setOffline(true);
  await expect(page.getByText('You’re offline. It still works.',{exact:true})).toBeVisible();
  const write=async (body:string)=>{
    await field.fill('note '+body);
    await page.getByRole('button',{name:'Keep it',exact:true}).click();
    await expect(card).toContainText('Waiting to go out');
  };
  const bodies=async()=>page.evaluate(()=>
    JSON.parse(sessionStorage.getItem('lemma.v7.demo.quick-captures.v1')??'[]').map((row:{body:string})=>row.body));
  await write('recall this first line');
  await open();
  await expect(page.locator('.ln-offline')).toContainText('recall this first line');
  await page.getByRole('button',{name:'Take it back',exact:true}).click();
  await expect(page.locator('.ln-offline')).not.toContainText('recall this first line');
  await write('the cover of the interval');
  expect(await bodies()).toEqual([]);
  await context.setOffline(false);
  await expect.poll(bodies).toEqual(['the cover of the interval']);
  await context.setOffline(true);
  await open();
  await expect(page.locator('.ln-offline')).toBeVisible();
  await expect(page.locator('.ln-offline')).not.toContainText('the cover of the interval');
  await context.setOffline(false);
  await page.reload();
  await open();
  await expect(field).toBeVisible();
  expect(await bodies()).toEqual(['the cover of the interval']);
});
