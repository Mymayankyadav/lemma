import {expect,test} from '@playwright/test';
import {setBetaTesting} from './helpers/beta';
import {V12_FLAGS} from './helpers/v12-audit';

test('Study landing links to section detail screens and keeps the old routes',async({page})=>{
 await setBetaTesting(page);
 await page.setViewportSize({width:390,height:844});
 await page.goto(`./?demo=1&flags=${V12_FLAGS},reader#/study`);
 const bar=page.locator('header.v12-appbar').first();
 await expect(bar).toHaveAttribute('data-tier','hub');
 await expect(bar.getByRole('heading',{name:'Study'})).toBeVisible();
 await expect(page.getByRole('navigation',{name:'Study sections'})).toHaveCount(0);
 await expect(page.getByRole('region',{name:'Review'})).toContainText(/\d+ cards due/);
 await expect(page.getByRole('region',{name:'Review'})).toContainText(/\d+ min/);
 for(const [name,route,link] of [
  ['Review','/review','Begin review'],['Practice','/practice','Practice'],
  ['Paths','/projects','Paths'],['Cards','/cards','Cards'],['Atlas','/atlas','Atlas'],['Library','/read','Library'],
 ]){
  await page.locator('main.study-hub').getByRole('link',{name:new RegExp('^'+link)}).click();
  await expect(page).toHaveURL(new RegExp('#'+route+'$'));
  await expect(bar).toHaveAttribute('data-tier','detail');
  await expect(bar.getByRole('heading',{name,exact:true})).toBeVisible();
  await expect(bar.locator('.v12-sub')).toHaveText('Study');
  await expect(page.getByRole('navigation',{name:'Study sections'})).toHaveCount(0);
  await bar.getByRole('button',{name:'Back to Study'}).click();
  await expect(page).toHaveURL(/#\/study$/);
 }
});

test('Path rows preserve deep links and the legacy tab layout',async({page})=>{
 await setBetaTesting(page);
 await page.goto(`./?demo=1&flags=${V12_FLAGS}#/p/real-analysis`);
 await expect(page.getByRole('tablist',{name:'Path sections'})).toHaveCount(0);
 const sections=page.getByRole('region',{name:'Path sections'});
 for(const name of ['Sessions','Sources','Cards']){
  await sections.getByRole('button',{name:new RegExp('^'+name+'\\s*\\d+')}).click();
  await expect(page).toHaveURL(new RegExp('tab='+name.toLowerCase()));
  const bar=page.locator('header.v12-appbar').first();
  await expect(bar.getByRole('heading',{name,exact:true})).toBeVisible();
  await bar.getByRole('button',{name:/^Back to /}).click();
  await expect(sections).toBeVisible();
 }
 await page.goto(`./?demo=1&flags=${V12_FLAGS},-v12Look#/p/real-analysis?tab=sources`);
 await expect(page.getByRole('tablist',{name:'Path sections'})).toBeVisible();
 await expect(page.getByRole('tab',{name:/Sources/})).toHaveAttribute('aria-selected','true');
});
