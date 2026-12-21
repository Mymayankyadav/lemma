import {expect,test} from '@playwright/test';

for(const width of [390,1180]) for(const mode of ['day','night'] as const) {
  test('start one linked focus session · '+width+' '+mode,async({page})=>{
    await page.setViewportSize({width,height:width===390?844:820});
    await page.emulateMedia({colorScheme:mode==='day'?'light':'dark'});
    await page.addInitScript(theme=>localStorage.setItem('lemma.ui',JSON.stringify({mode:theme,family:'warm'})),mode);
    await page.goto('/lemma/?demo=1&flags=v7Shell,v6Shell,universalSearch,actionBar#/');
    await expect(page.getByRole('main',{name:'Today',exact:true})).toBeVisible();
    await page.evaluate(()=>{document.documentElement.style.fontSize='200%';});
    await page.keyboard.press('Control+k');
    const field=page.getByRole('combobox',{name:'Search'});
    await page.getByRole('region',{name:'Try a request'}).getByRole('button').first().click();
    const path=(await field.inputValue()).slice('Open '.length);
    await field.fill('focus for 25 minutes on '+path);
    const card=page.getByRole('region',{name:/^Suggested action/});
    await expect(card).toBeVisible();
    await expect(card.getByRole('listitem').first()).toHaveText('Start a 25-minute timer');
    await expect.poll(()=>card.evaluate(node=>node.scrollWidth-node.clientWidth)).toBeLessThanOrEqual(1);
    await card.getByRole('button',{name:'Start & open'}).click();
    const timer=page.getByRole('region',{name:'Linked timer'});
    await expect(timer).toBeVisible();
    await expect(timer).toContainText(/\d\d:\d\d · Focus/);
    await expect(timer.getByRole('link',{name:'Timer'})).toHaveAttribute('href',/#\/focus/);
    await timer.getByRole('button',{name:'Undo timer'}).click();
    await expect(timer).toBeHidden();
  });
}
