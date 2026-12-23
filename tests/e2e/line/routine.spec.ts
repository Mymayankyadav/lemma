import {expect,test} from './browser-test';

test('a routine starts as an unsaved review with the name, site and day filled in',async({page,show})=>{
  await show('routine');
  const count=()=>page.evaluate(()=>(window as unknown as {entries:Map<string,unknown>}).entries.size);
  await expect(page.getByLabel('Name',{exact:true})).toHaveValue('Library');
  await expect(page.getByLabel('Site',{exact:true})).toHaveValue('https://library.example.org');
  await expect(page.getByRole('combobox')).toHaveValue('1');
  expect(await count()).toBe(0);
  await page.getByRole('button',{name:'Save draft'}).click();
  await expect.poll(count).toBe(1);
});
