import {expect,test,type Page} from '@playwright/test';

// N299 (Owner: archiving failed with "new row violates row-level security policy visible_project"; "figure out a way
// to delete a path which will delete all the session, concepts, cards and everything related to it").
const paths='/lemma/?demo=1&flags=v7Shell#/projects';
const filters=(page:Page)=>page.getByRole('radiogroup',{name:'Path status'});
const card=(page:Page,title:string)=>page.locator('.v7-paths-card').filter({has:page.getByRole('link',{name:title,exact:true})});
async function menu(page:Page,title:string,action:string){
 await page.getByRole('button',{name:'More for '+title,exact:true}).click();
 await page.getByRole('menuitem',{name:action,exact:true}).click();
}

test('a path can be archived and restored',async({page})=>{
 await page.goto(paths);
 const title=(await page.locator('.v7-paths-title').first().textContent())!.trim();
 await menu(page,title,'Archive');
 await expect(card(page,title)).toHaveCount(0);
 await filters(page).getByRole('radio',{name:/^Archived 1$/}).click();
 await expect(card(page,title)).toBeVisible();
 await menu(page,title,'Restore');
 await expect(card(page,title)).toHaveCount(0);
 await filters(page).getByRole('radio',{name:/^Active/}).click();
 await expect(card(page,title)).toBeVisible();
});

test('deleting a path asks for its name, waits in Deleted, restores, and Delete now erases it',async({page})=>{
 await page.goto(paths);
 const title=(await page.locator('.v7-paths-title').first().textContent())!.trim();
 await expect(filters(page).getByRole('radio',{name:/^Deleted/})).toHaveCount(0);
 await menu(page,title,'Delete…');
 const sheet=page.getByRole('dialog',{name:'Delete “'+title+'”?'});
 await expect(sheet.getByRole('list',{name:'What is deleted'})).toContainText(/\d+ checkpoints?/);
 await expect(sheet).toContainText('restore it for 7 days');
 const confirm=sheet.getByRole('button',{name:'Move to Deleted',exact:true});
 await expect(confirm).toBeDisabled();
 await sheet.getByLabel('Type the path’s name to confirm').fill(title.toLowerCase());
 await expect(confirm).toBeDisabled();
 await sheet.getByLabel('Type the path’s name to confirm').fill(title);
 await confirm.click();
 await expect(sheet).toHaveCount(0);
 await expect(card(page,title)).toHaveCount(0);

 // Deleted lists it with its erase date, and nowhere else.
 await filters(page).getByRole('radio',{name:/^Archived/}).click();
 await expect(card(page,title)).toHaveCount(0);
 await filters(page).getByRole('radio',{name:/^Deleted 1$/}).click();
 await expect(card(page,title).locator('.v7-paths-now')).toContainText('Erased permanently on');
 await menu(page,title,'Restore');
 // The chip you are on stays (with no count) until you leave it, then it goes.
 await expect(card(page,title)).toHaveCount(0);
 await expect(filters(page).getByRole('radio',{name:'Deleted',exact:true})).toBeChecked();
 await filters(page).getByRole('radio',{name:/^Active/}).click();
 await expect(card(page,title)).toBeVisible();
 await expect(filters(page).getByRole('radio',{name:/^Deleted/})).toHaveCount(0);

 // Delete now erases it: no filter shows it, and its address no longer opens.
 await menu(page,title,'Delete…');
 await page.getByRole('dialog',{name:'Delete “'+title+'”?'}).getByLabel('Type the path’s name to confirm').fill(title);
 await page.getByRole('dialog',{name:'Delete “'+title+'”?'}).getByRole('button',{name:'Move to Deleted',exact:true}).click();
 await filters(page).getByRole('radio',{name:/^Deleted 1$/}).click();
 await menu(page,title,'Delete now');
 const now=page.getByRole('dialog',{name:'Delete “'+title+'” now?'});
 await expect(now).toContainText('This can’t be undone.');
 await now.getByLabel('Type the path’s name to confirm').fill(title);
 await now.getByRole('button',{name:'Delete permanently',exact:true}).click();
 await expect(now).toHaveCount(0);
 await expect(card(page,title)).toHaveCount(0);
 await expect(filters(page).getByRole('radio',{name:'Deleted',exact:true})).toBeChecked();
 for(const name of [/^Active/,/^Paused/,/^Done/,/^Archived/]){
  await filters(page).getByRole('radio',{name}).click();
  await expect(card(page,title)).toHaveCount(0);
 }
 await expect(filters(page).getByRole('radio',{name:/^Deleted/})).toHaveCount(0);
});

// N299 (review of 1ea87e6): expiry is checked whenever Paths opens and whenever the app returns to the foreground,
// not once per session.
test('a path whose 7 days are over is erased when Paths opens again or the app returns to it',async({page})=>{
 const start=Date.parse('2026-12-01T09:00:00Z');
 await page.clock.setFixedTime(start);
 await page.goto(paths);
 await expect(page.locator('.v7-paths-title').nth(1)).toBeVisible();
 const titles=(await page.locator('.v7-paths-title').allTextContents()).map(title=>title.trim());
 expect(titles.length).toBeGreaterThan(1);
 async function trash(title:string){
  await filters(page).getByRole('radio',{name:/^Active/}).click();
  await menu(page,title,'Delete…');
  const sheet=page.getByRole('dialog',{name:'Delete “'+title+'”?'});
  await expect(sheet.getByRole('list',{name:'What is deleted'})).toBeVisible();
  await sheet.getByLabel('Type the path’s name to confirm').fill(title);
  await sheet.getByRole('button',{name:'Move to Deleted',exact:true}).click();
  await expect(sheet).toHaveCount(0);
 }
 const [first,second]=titles as [string,string];
 await trash(first);
 // Paths stays open past the purge date: nothing is erased until it is opened again.
 await page.clock.setFixedTime(start+8*86_400_000);
 await filters(page).getByRole('radio',{name:/^Deleted 1$/}).click();
 await expect(card(page,first)).toBeVisible();
 await page.evaluate(()=>{location.hash='#/today';});
 await expect(page.locator('.v7-paths-title')).toHaveCount(0);
 await page.evaluate(()=>{location.hash='#/projects';});
 await expect(page.locator('.v7-paths-title').first()).toBeVisible();
 await expect(filters(page).getByRole('radio',{name:/^Deleted/})).toHaveCount(0);
 await expect(card(page,first)).toHaveCount(0);

 // Coming back to the app with Paths already open erases a path that expired meanwhile.
 await trash(second);
 await page.clock.setFixedTime(start+16*86_400_000+60_000);
 await filters(page).getByRole('radio',{name:/^Deleted 1$/}).click();
 await expect(card(page,second)).toBeVisible();
 await page.evaluate(()=>document.dispatchEvent(new Event('visibilitychange')));
 await expect(card(page,second)).toHaveCount(0);
 // The chip you are on stays, now with no count.
 await expect(filters(page).getByRole('radio',{name:'Deleted',exact:true})).toBeChecked();
});
