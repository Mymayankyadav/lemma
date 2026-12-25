import {expect,test} from '@playwright/test';

const close='/lemma/?demo=first-use&flags=v7Shell,v8Look,v12Look,lineLook#/today/close';
const storage='lemma.v6.demo.parked-thoughts.v1';
test('closing changes nothing until confirmation and Good night returns to a closed Today',async({page})=>{
  await page.setViewportSize({width:390,height:844});
  await page.clock.setFixedTime(new Date('2026-12-23T14:30:00Z'));
  await page.goto(close);
  const thought=page.getByRole('group',{name:'Try a counterexample'});
  await expect(thought).toBeVisible();
  const before=await page.evaluate(key=>sessionStorage.getItem(key),storage);
  await thought.getByRole('button',{name:'Drop'}).click();
  await page.getByRole('button',{name:'Close',exact:true}).click();
  await expect(page).toHaveURL(/#\/$/);
  expect(await page.evaluate(key=>sessionStorage.getItem(key),storage)).toBe(before);
  await page.goto(close);
  await expect(thought.getByRole('button',{name:'Tomorrow'})).toHaveAttribute('aria-pressed','true');
  await thought.getByRole('button',{name:'Drop'}).click();
  await page.getByRole('button',{name:'Change your answer'}).click();
  const answer=page.getByRole('dialog');
  await expect(answer.getByRole('textbox')).toHaveCount(1);
  await expect(page.locator('.ln-bar').filter({visible:true}).getByRole('textbox')).toHaveCount(0);
  await answer.getByRole('textbox').fill('When a limit exists');
  await answer.getByRole('button',{name:'Save',exact:true}).click();
  await expect(page.getByText('When a limit exists')).toBeVisible();
  await page.getByRole('button',{name:'Close the day'}).click();
  await expect(page.getByRole('heading',{name:/, closed\.$/})).toBeVisible();
  await expect(page.locator('.ln-bar,.ln-places')).toHaveCount(0);
  const states=await page.evaluate(key=>{
    const data=JSON.parse(sessionStorage.getItem(key)!);
    return data.thoughts.map((row:{status:string})=>row.status);
  },storage);
  expect(states).toEqual(['converted','dismissed','dismissed']);
  await page.getByRole('button',{name:'Good night'}).click();
  await expect(page.getByRole('button',{name:'Open the day again'})).toBeVisible();
});

test('future and invalid dates never offer to settle loose ends',async({page})=>{
  await page.goto(close+'?date=2100-12-23');
  await expect(page.getByText('You can close a day once it has started.')).toBeVisible();
  await expect(page.getByRole('button',{name:'Close the day'})).toHaveCount(0);
  await page.goto(close+'?date=2026-02-30');
  await expect(page.getByText('That date isn’t valid.')).toBeVisible();
  await expect(page.getByRole('button',{name:'Close the day'})).toHaveCount(0);
});
