import {expect,test} from '@playwright/test';

for(const width of [390,1180]) for(const mode of ['day','night'] as const) {
  test('inspect a path and restore focus at 200% · '+width+' '+mode,async({page})=>{
    await page.setViewportSize({width,height:width===390?844:820});
    await page.emulateMedia({colorScheme:mode==='day'?'light':'dark'});
    await page.addInitScript(theme=>localStorage.setItem('lemma.ui',JSON.stringify({mode:theme,family:'warm'})),mode);
    await page.goto('/lemma/?demo=1&flags=v7Shell,v6Shell,universalSearch,actionBar#/');
    await expect(page.getByRole('main',{name:'Today',exact:true})).toBeVisible();
    await page.evaluate(()=>{document.documentElement.style.fontSize='200%';});
    await page.keyboard.press('Control+k');
    const field=page.getByRole('combobox',{name:'Search'});
    await expect(field).toBeFocused();
    await expect(page.getByRole('button',{name:'Clear query'})).toHaveCount(0);
    const example=page.getByRole('region',{name:'Try a request'}).getByRole('button').first();
    await example.click();
    const card=page.getByRole('region',{name:/^Best match/});
    await expect(card).toBeVisible();
    await expect(card.getByText('On device')).toBeVisible();
    await expect.poll(()=>card.evaluate(node=>node.scrollWidth-node.clientWidth)).toBeLessThanOrEqual(1);
    const open=card.getByRole('button').last();
    await expect(open).toBeVisible();
    expect((await open.boundingBox())?.height).toBeGreaterThanOrEqual(48);
    await expect(page.getByRole('option').last()).toHaveAttribute('data-group','Ask');
    await field.press('Escape');
    await expect(field).toBeHidden();
  });
}

test('Back restores the search and its retained selection after opening a path',async({page})=>{
  await page.setViewportSize({width:390,height:844});
  await page.goto('/lemma/?demo=1&flags=v7Shell,v6Shell,universalSearch,actionBar,fileIntake#/');
  await expect(page.getByRole('main',{name:'Today',exact:true})).toBeVisible();
  await page.keyboard.press('Control+k');
  const field=page.getByRole('combobox',{name:'Search'});
  await page.getByRole('region',{name:'Try a request'}).getByRole('button').first().click();
  const query=await field.inputValue();
  await page.locator('input[aria-label="Choose attachments"]').setInputFiles([
    {name:'working.pdf',mimeType:'application/pdf',buffer:Buffer.from('document')},
  ]);
  await expect(page.getByRole('button',{name:'Remove working.pdf'})).toBeVisible();
  await field.evaluate((node:HTMLInputElement)=>node.setSelectionRange(2,5));
  await page.getByRole('region',{name:/^Best match/}).getByRole('button',{name:'Open path'}).click();
  await expect(page).toHaveURL(/#\/p\//);
  await page.goBack();
  await expect(field).toHaveValue(query);
  await expect(page.getByRole('button',{name:'Remove working.pdf'})).toBeVisible();
  await expect.poll(()=>field.evaluate((node:HTMLInputElement)=>[node.selectionStart,node.selectionEnd])).toEqual([2,5]);
});
