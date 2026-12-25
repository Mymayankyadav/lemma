import {expect,test} from './browser-test';

for (const night of [false,true]) test('524 search narrows the read-only task list '+(night?'at night':'by day'),async({page,show})=>{
  await show('tasks',night);
  await expect(page.locator('.ln-task-row')).toHaveCount(4);
  await expect(page.getByRole('button',{name:/^(Start|Stop|Approve|Submit|Yes)$/i})).toHaveCount(0);
  await page.getByRole('button',{name:'Search tasks'}).click();
  await page.getByRole('searchbox').fill('library');
  await expect(page.locator('.ln-task-row')).toHaveCount(1);
  await page.getByRole('button',{name:/Library dues/}).click();
  await expect(page.getByRole('dialog')).toContainText('https://library.example.org');
  await expect(page.getByRole('button',{name:/^(Start|Stop|Approve|Submit|Yes)$/i})).toHaveCount(0);
});
