import {expect,test} from '@playwright/test';
import {readerFixture,readerUrl} from './fixture';

const v12Url=(book:string,section:string,query='')=>readerUrl(book,section,query).replace('flags=reader,','flags=reader,v8Look,v12Look,');
test('Reader mode sheet switches layers and opens the original PDF',async({page})=>{
 await page.setViewportSize({width:1180,height:820});
 const fixture=await readerFixture({textbookTools:true,storedText:true});
 await fixture.install(page);
 await page.goto(v12Url(fixture.ids.latex,fixture.winding.id,'?layer=original'));
 const mode=page.locator('[data-reader-mode-button]');
 await expect(mode).toHaveText('Original');
 await mode.click();
 const sheet=page.getByRole('dialog',{name:'Reading mode'});
 await expect(sheet.getByRole('button',{name:'Crash plan'})).toBeVisible();
 await sheet.getByRole('button',{name:'Explained'}).click();
 await expect(mode).toHaveText('Explained');
 await expect(sheet).toHaveCount(0);
 await page.goto(v12Url(fixture.ids.pdf,fixture.pdfSection.id,'?layer=explained'));
 await expect(mode).toHaveText('Explained');
 await mode.click();
 await sheet.getByRole('button',{name:'Original PDF'}).click();
 await expect(page.getByRole('complementary',{name:'Original PDF beside the text'})).toBeVisible();
 await expect(mode).toHaveText('Original PDF');
 await mode.click();
 await sheet.getByRole('button',{name:'Reading',exact:true}).click();
 await expect(page.getByRole('complementary',{name:'Original PDF beside the text'})).toHaveCount(0);
});
