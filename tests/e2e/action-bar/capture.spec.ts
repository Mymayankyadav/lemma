import {test,expect} from '@playwright/test';

for(const width of [390,1180])for(const mode of ['day','night'] as const) {
  test('edit, save, undo and return with the same attachment · '+width+' '+mode,async({page})=>{
    await page.setViewportSize({width,height:width===390?844:820});
    await page.emulateMedia({colorScheme:mode==='day'?'light':'dark'});
    await page.addInitScript(theme=>localStorage.setItem('lemma.ui',JSON.stringify({mode:theme,family:'warm'})),mode);
    const sent:string[]=[];
    page.on('request',request=>sent.push(request.url(),request.postData()??''));
    await page.goto('/lemma/?demo=1&flags=v7Shell,v6Shell,universalSearch,actionBar,fileIntake#/');
    await expect(page.getByRole('main',{name:'Today',exact:true})).toBeVisible();
    await page.evaluate(()=>{document.documentElement.style.fontSize='200%';});
    await page.keyboard.press('Control+k');
    const field=page.getByRole('combobox',{name:'Search'});
    await field.fill('note first draft');
    const editor=page.getByRole('textbox',{name:'Note text'});
    await editor.fill('private-first-line\nsecond line');
    await page.locator('input[aria-label="Choose attachments"]').setInputFiles([
      {name:'worksheet.pdf',mimeType:'application/pdf',buffer:Buffer.from('fixture-bytes')},
    ]);
    await expect(editor).toHaveValue('private-first-line\nsecond line');
    await expect(page.getByRole('option')).toHaveCount(0);
    const card=page.getByRole('region',{name:/^Quick capture/});
    await expect.poll(()=>card.evaluate(node=>node.scrollWidth-node.clientWidth)).toBeLessThanOrEqual(1);
    await card.getByRole('button',{name:'Save note',exact:true}).click();
    await expect(card).toContainText('Saved in Quick capture');
    await expect(card).toContainText('Just now');
    await expect(card.locator('.bar-verbatim')).toHaveText('private-first-line\nsecond line');
    await card.getByRole('button',{name:'Undo'}).click();
    await expect(editor).toHaveValue('private-first-line\nsecond line');
    await expect(page.getByRole('button',{name:'Remove worksheet.pdf'})).toBeVisible();
    await expect(field).toHaveValue('note first draft');
    const routed=await page.evaluate(()=>JSON.stringify([location.href,history.state]));
    for(const value of [routed,...sent])expect(value).not.toMatch(/private-first-line|worksheet\.pdf|fixture-bytes/);
  });
}
