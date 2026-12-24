import {expect,test,type Page} from '@playwright/test';

async function begin(page:Page) {
  await page.goto('/lemma/?demo=1&flags=v7Shell,v8Look,v12Look,lineLook,universalSearch,money#/');
  await expect(page.locator('.ln-frame[data-page="today"] button.ln-bar-field')).toBeVisible();
  await page.locator('.ln-frame button.ln-bar-field').click();
  return page.locator('.ln-frame .ln-bar textarea');
}

// Short neighbouring words share some padding. Tap the letters as a reader does.
async function word(page:Page,label:string) {
  const mark=page.getByRole('button',{name:label,exact:true});
  await expect(mark).toBeVisible();
  const centre=await mark.evaluate(node=>{
    const range=document.createRange();
    range.selectNodeContents(node);
    const box=range.getBoundingClientRect();
    return {x:box.x+box.width/2,y:box.y+box.height/2};
  });
  await page.mouse.click(centre.x,centre.y);
}

test('the same field edits a short amount between two marked names, logs once, and changes it back',async({page})=>{
  // The demo conceals amounts by default. Make the visible-number case explicit.
  await page.goto('/lemma/?demo=1&flags=v7Shell,v8Look,v12Look,lineLook,universalSearch,money#/money/settings');
  const blur=page.getByRole('switch',{name:'Blur amounts on open',exact:true});
  await expect(blur).toBeChecked();
  await page.getByText('Blur amounts on open',{exact:true}).click();
  await expect(blur).not.toBeChecked();
  const input=await begin(page);
  await input.fill('chai 40 cash');
  await expect(page.locator('.ln-bar-action')).toBeEnabled();
  await word(page,'Amount, 40, change');
  await expect(input).toBeFocused();
  expect(await input.evaluate(el=>(el as HTMLTextAreaElement).selectionStart)).toBe(5);
  await page.keyboard.type('75');
  await expect(input).toHaveValue('chai 75 cash');
  await expect(page.getByRole('button',{name:'Amount, 75, change'})).toBeVisible();
  await word(page,'What, chai, change');
  await page.keyboard.type('tea');
  await expect(input).toHaveValue('tea 75 cash');
  await word(page,'Account, cash, change');
  await expect(page.locator('.ln-reading-choices button[aria-pressed=true]')).toHaveText('Cash');
  await page.locator('.ln-reading-choices button[aria-pressed=true]').click();
  await expect(input).toHaveValue('tea 75 Cash');
  await page.getByRole('button',{name:'Log it',exact:true}).click();
  const card=page.locator('.ln-bar-result');
  await expect(card).toContainText('₹75 for tea, cash');
  await card.getByRole('button',{name:'Change'}).click();
  await expect(input).toHaveValue('tea 75 Cash');
  await expect(page.getByRole('button',{name:'Amount, 75, change'})).toBeVisible();
  await expect(page.locator('.ln-bar textarea')).toHaveCount(1);
});

test('pasting never submits on Enter, and leaving a part out removes its marks',async({page,context})=>{
  await context.grantPermissions(['clipboard-write','clipboard-read']);
  const input=await begin(page);
  await page.evaluate(()=>navigator.clipboard.writeText('chai 40 cash\n25 min'));
  await input.press('Control+v');
  await expect(page.locator('.ln-bar-action')).toHaveText('Do both');
  await page.getByRole('button',{name:'Leave this one out'}).first().click();
  await expect(page.locator('.ln-bar-action')).toHaveText('Start');
  await expect(page.getByRole('button',{name:'Amount, 40, change'})).toHaveCount(0);
  await page.getByRole('button',{name:'Bring this one back'}).click();
  await expect(page.locator('.ln-bar-action')).toBeEnabled();
  await input.press('Enter');
  await expect(page.locator('.ln-bar-action')).toBeFocused();
  await expect(page.locator('.ln-bar-result')).toHaveCount(0);
  await expect(page.getByText('Give the rest to Claude')).toHaveCount(0);
  await expect(input).toHaveValue('chai 40 cash\n25 min');
});

test('a new demo conceals the receipt until the owner chooses to show amounts',async({page})=>{
  const input=await begin(page);
  await input.fill('tea 75 cash');
  await page.getByRole('button',{name:'Log it',exact:true}).click();
  const card=page.locator('.ln-bar-result');
  await expect(card).toContainText('₹ ••••• for tea, cash');
  await expect(card).not.toContainText('₹75');
});
