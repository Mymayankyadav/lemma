import {expect,test} from '@playwright/test';

for(const width of [390,1180]) for(const mode of ['day','night'] as const) {
  test('file intake keeps the request, selection and privacy · '+width+' '+mode,async({page})=>{
    await page.setViewportSize({width,height:width===390?844:820});
    await page.emulateMedia({colorScheme:mode==='day'?'light':'dark'});
    await page.addInitScript(theme=>localStorage.setItem('lemma.ui',JSON.stringify({mode:theme,family:'warm'})),mode);
    const requests:string[]=[];
    page.on('request',request=>{requests.push(request.url(),request.postData()??'');});
    await page.goto('/lemma/?demo=1&flags=v7Shell,v6Shell,universalSearch,actionBar,fileIntake,money#/');
    await expect(page.getByRole('main',{name:'Today',exact:true})).toBeVisible();
    await page.evaluate(()=>{document.documentElement.style.fontSize='200%';});
    await page.keyboard.press('Control+k');
    const field=page.getByRole('combobox',{name:'Search'});
    await field.fill('review these files');
    await page.locator('input[aria-label="Choose attachments"]').setInputFiles([
      {name:'Owner-private.pdf',mimeType:'application/pdf',buffer:Buffer.from('private-file-marker')},
      {name:'Owner-private.png',mimeType:'image/png',buffer:Buffer.from('private-image-marker')},
    ]);
    await page.getByRole('button',{name:'Use files in…'}).click();
    const chooser=page.getByRole('dialog',{name:'Use files in…'});
    await expect(chooser).toBeVisible();
    await expect.poll(()=>chooser.evaluate(node=>node.scrollWidth-node.clientWidth)).toBeLessThanOrEqual(1);
    await expect(chooser.getByRole('button',{name:/Review a payment/})).toBeVisible();
    await expect(chooser.getByRole('button',{name:/Check a balance/})).toBeVisible();
    await chooser.getByRole('button',{name:'Back',exact:true}).click();
    await expect(chooser).toBeHidden();
    await expect(field).toHaveValue('review these files');
    await page.context().setOffline(true);
    await page.getByRole('button',{name:'Use files in…'}).click();
    await expect(chooser.getByText('This needs a connection.')).toBeVisible();
    await chooser.getByRole('button',{name:'Back',exact:true}).click();
    await page.context().setOffline(false);
    const remove=page.getByRole('button',{name:'Remove Owner-private.png'});
    expect((await remove.boundingBox())?.height).toBeGreaterThanOrEqual(48);
    await remove.click();
    await expect(remove).toHaveCount(0);
    await expect(field).toHaveValue('review these files');
    await expect(page.getByRole('button',{name:'Remove Owner-private.pdf'})).toBeVisible();
    const retained=await page.evaluate(()=>JSON.stringify([location.href,history.state,localStorage,sessionStorage]));
    for(const text of [retained,...requests]) expect(text).not.toMatch(/Owner-private|private-file-marker|private-image-marker/);
  });
}
