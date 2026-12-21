import {expect,test,type Page} from '@playwright/test';

async function editNote(page:Page) {
  await page.goto('/lemma/?demo=1&flags=v7Shell,v6Shell,universalSearch,actionBar,fileIntake#/');
  await expect(page.getByRole('main',{name:'Today',exact:true})).toBeVisible();
  await page.keyboard.press('Control+k');
  await page.getByRole('combobox',{name:'Search'}).fill('note first draft');
  await expect(page.getByRole('textbox',{name:'Note text'})).toHaveValue('first draft');
  const picker=page.locator('input[aria-label="Choose attachments"]');
  await picker.evaluate((element:HTMLInputElement)=>{
    const files=new DataTransfer();
    files.items.add(new File(['keep'],'keep.pdf',{type:'application/pdf'}));
    files.items.add(new File([new Uint8Array(26*1024*1024)],'large.pdf',{type:'application/pdf'}));
    element.files=files.files;
    element.dispatchEvent(new Event('change',{bubbles:true}));
  });
  await page.getByRole('button',{name:'Open in editor'}).click();
  const editor=page.getByRole('textbox',{name:'Quick capture text'});
  await expect(editor).toHaveValue('first draft');
  await editor.fill('changed in the editor');
  return {editor,sheet:page.getByRole('dialog',{name:'New note'})};
}

test('removing the oversized chip retains the editor, text and valid file through Save and Undo',async({page})=>{
  const {editor,sheet}=await editNote(page);
  await sheet.getByRole('button',{name:'Remove large.pdf'}).click();
  await expect(editor).toHaveValue('changed in the editor');
  await expect(sheet.getByRole('button',{name:'Remove keep.pdf'})).toBeVisible();
  await sheet.getByRole('button',{name:'Save',exact:true}).click();
  const receipt=page.getByRole('region',{name:/^Quick capture/});
  await expect(receipt).toContainText('Saved in Quick capture');
  await expect(receipt.locator('.bar-verbatim')).toHaveText('changed in the editor');
  await receipt.getByRole('button',{name:'Undo'}).click();
  await expect(page.getByRole('textbox',{name:'Note text'})).toHaveValue('changed in the editor');
  await expect(page.getByRole('button',{name:'Remove keep.pdf'})).toBeVisible();
  await expect(page.getByRole('button',{name:'Remove large.pdf'})).toHaveCount(0);
});

test('a file pasted in the nested note editor appears once and keeps the selection',async({page})=>{
  const {editor,sheet}=await editNote(page);
  await editor.evaluate(element=>{
    const data=new DataTransfer();
    data.items.add(new File(['paste'],'pasted.pdf',{type:'application/pdf'}));
    element.dispatchEvent(new ClipboardEvent('paste',{clipboardData:data,bubbles:true,cancelable:true}));
  });
  await expect(sheet.getByRole('button',{name:'Remove pasted.pdf'})).toHaveCount(1);
  await expect(sheet.getByRole('button',{name:'Remove keep.pdf'})).toBeVisible();
  await expect(editor).toHaveValue('changed in the editor');
});

test('finishing a task keeps its excluded attachment in Search',async({page})=>{
  await page.goto('/lemma/?demo=1&flags=v7Shell,v6Shell,universalSearch,actionBar,fileIntake#/');
  await expect(page.getByRole('main',{name:'Today',exact:true})).toBeVisible();
  await page.keyboard.press('Control+k');
  await page.getByRole('combobox',{name:'Search'}).fill('task Read article');
  await page.locator('input[aria-label="Choose attachments"]').setInputFiles([
    {name:'excluded.pdf',mimeType:'application/pdf',buffer:Buffer.from('fixture')},
  ]);
  await expect(page.getByText('Tasks cannot hold files. Your selection stays here.')).toBeVisible();
  await page.getByRole('button',{name:'Open in editor'}).click();
  await page.getByRole('button',{name:'Save task',exact:true}).click();
  const receipt=page.getByRole('region',{name:/^Quick capture/});
  await expect(receipt).toContainText('Saved in Tasks');
  await receipt.getByRole('button',{name:'Done',exact:true}).click();
  await expect(page.getByRole('button',{name:'Remove excluded.pdf'})).toBeVisible();
});

test('finishing a note removes only the files saved on its receipt',async({page})=>{
  await page.goto('/lemma/?demo=1&flags=v7Shell,v6Shell,universalSearch,actionBar,fileIntake#/');
  await expect(page.getByRole('main',{name:'Today',exact:true})).toBeVisible();
  await page.keyboard.press('Control+k');
  await page.getByRole('combobox',{name:'Search'}).fill('note Save one');
  const attach=(name:string)=>page.locator('input[aria-label="Choose attachments"]').setInputFiles([
    {name,mimeType:'application/pdf',buffer:Buffer.from('fixture')},
  ]);
  await attach('saved.pdf');
  await page.getByRole('button',{name:'Save note',exact:true}).click();
  const receipt=page.getByRole('region',{name:/^Quick capture/});
  await expect(receipt).toContainText('Saved in Quick capture');
  await attach('later.pdf');
  await expect(receipt).toContainText('Saved in Quick capture');
  await receipt.getByRole('button',{name:'Done',exact:true}).click();
  await expect(page.getByRole('button',{name:'Remove saved.pdf'})).toHaveCount(0);
  await expect(page.getByRole('button',{name:'Remove later.pdf'})).toBeVisible();
});
