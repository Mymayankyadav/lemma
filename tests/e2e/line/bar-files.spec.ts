import {expect,test,type Page} from '@playwright/test';

const url='/lemma/?demo=1&flags=v7Shell,v8Look,v12Look,lineLook,universalSearch,fileIntake,reader,money#/';
const book=(name:string)=>({name,mimeType:'application/pdf',buffer:Buffer.from('%PDF-1.4\n%%EOF\n')});
async function pick(page:Page,names:string[]) {
  await page.goto(url);
  const chooser=page.waitForEvent('filechooser');
  await page.locator('.ln-frame [data-part="bar-clip"]').click();
  await (await chooser).setFiles(names.map(book));
}
test('the paperclip keeps five files at most and explains the sixth',async({page})=>{
  await pick(page,['a.pdf','b.pdf','c.pdf','d.pdf','e.pdf','f.pdf']);
  await expect(page.locator('.ln-file-item')).toHaveCount(5);
  await expect(page.getByRole('button',{name:'Add another'})).toBeVisible();
  await page.getByRole('button',{name:'When a file can’t go in'}).click();
  await expect(page).toHaveURL(/#\/\?view=files$/);
  await expect(page.getByText('That is the sixth file. The bar holds five.')).toBeVisible();
  await page.getByRole('button',{name:'Wait for its turn'}).click();
  await expect(page.getByText('Take one file out, then add another.')).toBeVisible();
});
test('a selected PDF waits for an explicit Reader import and can be cancelled',async({page})=>{
  await pick(page,['notes.pdf']);
  await page.getByRole('button',{name:'Put them in the library'}).click();
  await expect(page).toHaveURL(/#\/read$/);
  const sheet=page.getByRole('dialog',{name:'Add reading material'});
  await expect(sheet.getByText('notes.pdf',{exact:true})).toBeVisible();
  await expect(sheet.getByRole('button',{name:'Add and prepare'})).toBeVisible();
  await sheet.getByRole('button',{name:'Close',exact:true}).click();
  await expect(sheet).toHaveCount(0);
  await page.reload();
  await expect(page.locator('.reader-v8-import')).toHaveCount(0);
});
