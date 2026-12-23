import {expect,test,type Page} from '@playwright/test';

const app='/lemma/?demo=1&flags=v7Shell,v8Look,v12Look,lineLook,universalSearch,reader,padLocal#';
const closed=(page:Page)=>page.locator('.ln-frame button.ln-bar-field');
const field=(page:Page)=>page.locator('.ln-frame .ln-bar textarea');
const best=(page:Page)=>page.locator('.ln-way[data-best] .ln-way-open');
const ready=(page:Page)=>page.locator('.ln-ways[data-way-ready]');

async function start(page:Page){
  await page.goto(app+'/');
  await expect(page.locator('.ln-frame[data-page="today"] button.ln-bar-field')).toBeVisible();
  await closed(page).click();
  await expect(page.locator('.ln-write-idle')).toBeVisible();
}

test('Enter opens the most recently visited matching subject and Back returns to Today',async({page})=>{
  // The local ordering uses visits before path length. Open the subject on
  // this device first, so /li favours Linear Algebra over the shorter Life.
  await page.goto(app+'/p/linear-algebra');
  await expect(page.locator('main:visible').first()).toContainText('Linear Algebra');
  await expect(closed(page)).toBeVisible();
  await start(page);
  await field(page).fill('/li');
  await expect(ready(page)).toBeVisible();
  await expect(best(page)).toHaveAccessibleName('Linear Algebra, /tutor/linear-algebra');
  await field(page).press('Enter');
  await expect(page).toHaveURL(/#\/p\/linear-algebra(?:\?|$)/);
  await expect(page.locator('main:visible').first()).toContainText('Linear Algebra');
  await expect(page.locator('.ln-ways,.ln-bar-result')).toHaveCount(0);
  await page.goBack();
  await expect(page).toHaveURL(/#\/$/);
  await expect(closed(page)).toBeVisible();
});

test('the tablet shortcut opens places, keeps focus and respects the current caret',async({page})=>{
  await page.setViewportSize({width:1180,height:820});
  await page.goto(app+'/');
  await expect(closed(page)).toBeVisible();
  await page.keyboard.press('/');
  await expect(field(page)).toHaveValue('/');
  await expect(ready(page)).toBeVisible();
  await expect(page.locator('.ln-way-open')).toHaveCount(5);
  await expect(page.locator('.ln-bar-action')).toBeHidden();
  await field(page).press('Enter');
  await expect(page).toHaveURL(/#\/$/);
  await field(page).fill('/tu');
  await field(page).press('End');
  await field(page).press('ArrowRight');
  await expect(field(page)).toHaveValue('/tutor/');
  await expect(field(page)).toBeFocused();
  await expect(page.getByRole('button',{name:'Linear Algebra, /tutor/linear-algebra',exact:true})).toBeAttached();
  await field(page).fill('a');
  await field(page).press('End');
  await page.keyboard.press('/');
  await expect(field(page)).toHaveValue('a/');
  await expect(ready(page)).toHaveCount(0);
});

for(const [width,height,scale] of [[320,640,100],[390,844,200]]){
  test('preserves the writing field and best result at '+width+'px and '+scale+'% text',async({page})=>{
    await page.setViewportSize({width,height});
    await start(page);
    await page.evaluate(percent=>{document.documentElement.style.fontSize=percent+'%';},scale);
    await page.locator('.ln-write-go').click();
    await expect(ready(page)).toBeVisible();
    await page.getByRole('button',{name:'What is in Tutor',exact:true}).click();
    await expect(field(page)).toBeFocused();
    await expect(field(page)).toHaveValue('/tutor/');
    await expect(field(page)).toBeInViewport({ratio:0.98});
    await expect(page.locator('.ln-way-open[data-way="/tutor/linear-algebra"]')).toBeAttached();
    await field(page).fill('/lin alg');
    await expect(best(page)).toHaveAccessibleName('Linear Algebra, /tutor/linear-algebra');
    await expect(best(page)).toBeInViewport({ratio:0.98});
    await expect(field(page)).toBeInViewport({ratio:0.98});
    await expect.poll(()=>page.locator('.ln-writing-panel').evaluate(panel=>panel.scrollWidth<=panel.clientWidth+1)).toBe(true);
  });
}
