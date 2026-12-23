import {expect,test} from '@playwright/test';

test('a waiting note survives turning off the new look and saves once after reconnect',async({page,context})=>{
  const note='the cover of the interval after rollback';
  const bodies=()=>page.evaluate(()=>
    JSON.parse(sessionStorage.getItem('lemma.v7.demo.quick-captures.v1')??'[]').map((row:{body:string})=>row.body));
  await page.goto('/lemma/?demo=1&flags=v7Shell,v8Look,v12Look,lineLook,universalSearch#/');
  await expect(page.locator('.ln-day-count')).toBeVisible();
  await page.locator('.ln-frame button.ln-bar-field').click();
  await expect(page.locator('.ln-write-idle')).toBeVisible();
  await context.setOffline(true);
  await expect(page.getByText('You’re offline. It still works.',{exact:true})).toBeVisible();
  await page.locator('.ln-frame .ln-bar textarea').fill('note '+note);
  await page.getByRole('button',{name:'Keep it',exact:true}).click();
  await expect(page.locator('.ln-bar-result')).toContainText('Waiting to go out');
  expect(await bodies()).toEqual([]);

  // Destroy the original sender before restoring the test server connection.
  // The old shell can fetch its assets but still sees the device as offline.
  await page.goto('about:blank');
  await context.setOffline(false);
  await page.addInitScript(()=>{
    if(location.search.includes('-lineLook')&&!sessionStorage.getItem('test.reconnected'))
      Object.defineProperty(navigator,'onLine',{configurable:true,value:false});
  });
  await page.goto('/lemma/?demo=1&flags=v7Shell,v8Look,v12Look,-lineLook,universalSearch#/');
  await expect(page.locator('.v7-shell')).toBeVisible();
  await expect(page.locator('.ln-frame')).toHaveCount(0);
  expect(await bodies()).toEqual([]);
  await context.setOffline(true);
  await page.evaluate(()=>{
    sessionStorage.setItem('test.reconnected','1');
    Reflect.deleteProperty(navigator,'onLine');
  });
  await context.setOffline(false);
  await expect.poll(bodies).toEqual([note]);
  await context.setOffline(true);
  await context.setOffline(false);
  await page.reload();
  await expect(page.locator('.v7-shell')).toBeVisible();
  expect(await bodies()).toEqual([note]);
});
