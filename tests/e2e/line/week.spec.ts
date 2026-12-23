import {expect,test} from '@playwright/test';

const root='/lemma/?demo=1&flags=v7Shell,v8Look,v12Look,lineLook#/';
test('the week shows seven letters and opens planning without a bar',async({page})=>{
  await page.setViewportSize({width:390,height:844});
  await page.goto(root+'week');
  await expect(page.getByRole('main',{name:'Your week'})).toBeVisible();
  await expect(page.locator('.ln-week-letters span')).toHaveCount(7);
  await expect(page.locator('.ln-week-figures strong')).toHaveCount(3);
  await expect(page.locator('.ln-bar,.ln-places')).toHaveCount(0);
  await page.getByRole('link',{name:'Plan next week'}).click();
  await expect(page).toHaveURL(/#\/calendar\?plan=1/);
});

test('the quiet minute starts again and leaves for the original page',async({page})=>{
  await page.emulateMedia({reducedMotion:'reduce'});
  await page.goto(root);
  await expect(page.getByRole('main',{name:'Today',exact:true})).toBeVisible();
  await page.goto(root+'mindful');
  await expect(page.getByRole('heading',{name:'Follow the line around once.'})).toBeVisible();
  await expect(page.locator('.ln-bar,.ln-places')).toHaveCount(0);
  await expect(page.locator('.ln-minute')).toHaveCSS('animation-name','none');
  await page.getByRole('button',{name:'Between tasks'}).click();
  await expect(page.getByRole('heading',{name:'Let the last thing go.'})).toBeVisible();
  await page.getByRole('button',{name:'Close',exact:true}).click();
  await expect(page.getByRole('main',{name:'Today',exact:true})).toBeVisible();
  await page.goto(root+'?view=quiet');
  await expect(page.getByRole('heading',{name:'Follow the line around once.'})).toBeVisible();
});
