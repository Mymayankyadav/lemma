import {expect,test} from '@playwright/test';
import {setBetaTesting} from './helpers/beta';
import {NOW} from './v7-scenes';

test('Beta Path connects the active stage, tutor proposal and dock to the live plan',async({page})=>{
 await setBetaTesting(page);
 await page.clock.setFixedTime(NOW);
 await page.goto('/lemma/?demo=1&flags=v7Shell,-v8Look&theme=graph-night#/p/real-analysis');
 await expect(page.getByRole('heading',{name:'Real Analysis',exact:true})).toBeVisible();
 await expect(page.getByRole('meter',{name:'Real Analysis progress'})).toHaveAttribute('aria-valuetext','3 of 12');
 const foundation=page.getByRole('button',{name:/^Foundations/});
 await expect(foundation).toHaveAttribute('aria-expanded','false');
 await expect(foundation).toContainText('Metric spaces');
 const stage=page.locator('.v7-path-stage[data-current-stage]');
 await expect(stage.getByRole('heading',{name:/Compactness and continuity/})).toContainText('0 of 4');
 await expect(stage.getByRole('link',{name:/^Compactness/})).toContainText('Step 3 of 4 · Use a finite subcover');
 await expect(stage.getByText('Finite subcover lemma',{exact:true})).toBeVisible();
 await expect(stage.getByRole('link',{name:'Review',exact:true})).toHaveAttribute('href','#/proposals/proposal-6');
 await expect(stage.getByRole('link',{name:/^Continuity/})).toContainText('Up next');
 await expect(page.getByRole('navigation',{name:'Main navigation'})).toHaveCount(0);
 const actions=page.getByRole('group',{name:'Path actions'});
 await expect(actions.getByRole('button',{name:'Continue with tutor'})).toBeInViewport();
 await expect(actions.getByRole('link',{name:/^Review \d+/})).toBeInViewport();
 await page.getByRole('tab',{name:/^Sessions \d+$/}).click();
 await expect(page.getByRole('tabpanel',{name:'Sessions'})).toBeVisible();
});

test('Beta Path keeps the tabs in place while loading the exam panel',async({page})=>{
 await setBetaTesting(page);
 await page.clock.setFixedTime(NOW);
 let releaseExam=()=>{};
 const pendingExam=new Promise<void>(resolve=>{releaseExam=resolve;});
 await page.route(/\/demo-api(?:-[^/]+\.js|\.ts)(?:\?|$)/,async route=>{
  await pendingExam;
  await route.continue();
 });
 try{
  await page.goto('/lemma/?demo=1&flags=v7Shell,-v8Look&theme=graph-night#/p/linear-algebra',{waitUntil:'domcontentloaded'});
  await expect(page.getByRole('heading',{name:'Linear Algebra',exact:true})).toBeVisible();
  await expect(page.getByRole('status',{name:'Loading path sections'})).toBeVisible();
  const tabs=page.getByRole('tablist',{name:'Path sections'});
  await expect(tabs).toHaveCount(0);
  releaseExam();
  await expect(page.getByRole('region',{name:'Path mode',exact:true})).toBeVisible();
  await expect(tabs.getByRole('tab',{name:'Exam',exact:true})).toBeVisible();
  await expect(tabs.getByRole('tab',{name:'Plan',exact:true})).toHaveAttribute('aria-selected','true');
  await expect(page.getByRole('group',{name:'Path actions'}).getByRole('button',{name:'Continue exam prep'})).toBeVisible();
 }finally{releaseExam();}
});
