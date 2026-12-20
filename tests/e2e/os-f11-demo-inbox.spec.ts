import {expect,test} from '@playwright/test';
import {setBetaTesting} from './helpers/beta';

const now=new Date('2026-11-09T08:13:00Z');
const url=(path:string,v12:boolean)=>`/lemma/?demo=1&flags=v7Shell,v6Shell,v8Look,${v12?'v12Look':'-v12Look'}#${path}`;

for(const v12 of [false,true]){
 test(`Beta demo keeps the actionable Inbox and Approval rules with v12=${v12}`,async({page})=>{
  await setBetaTesting(page);
  await page.setViewportSize({width:1180,height:788});
  await page.clock.setFixedTime(now);
  await page.goto(url('/proposals',v12));
  const queue=page.getByRole('list',{name:'Queue'});
  await expect(queue.getByRole('button').first()).toBeVisible();
  const card=page.locator('.v7-inbox-card');
  const original=await card.getAttribute('data-proposal');
  expect(original).toBeTruthy();
  const position=page.locator('.v7-inbox-position');
  const before=await position.textContent();
  await page.getByRole('button',{name:'Approve',exact:true}).click();
  await expect(card).not.toHaveAttribute('data-proposal',original!);
  await page.locator('.v7-app-toast').getByRole('button',{name:'Undo',exact:true}).click();
  await expect(card).toHaveAttribute('data-proposal',original!);
  await expect(position).toHaveText(before!);

  await page.goto(url('/settings?section=ai',v12));
  await page.getByRole('link',{name:'Open Approval rules',exact:true}).click();
  const rules=page.getByRole('main',{name:'Approval rules',exact:true});
  await expect(rules).toHaveAttribute('data-v12',String(v12));
  await expect(rules.getByText('Access: Always ask',{exact:true})).toBeVisible();
  await expect(rules.getByRole('combobox').first()).toBeDisabled();
  // A directly opened rules page has no in-app history; Back must reach the demo Inbox.
  await page.goto(url('/proposals?view=approval-rules',v12));
  await expect(rules.getByText('Access: Always ask',{exact:true})).toBeVisible();
  await rules.getByRole('button',{name:v12?'Back to Inbox':'Back',exact:true}).click();
  await expect(queue.getByRole('button').first()).toBeVisible();
  await expect(page.getByRole('button',{name:'Approve',exact:true})).toBeEnabled();
 });
}
