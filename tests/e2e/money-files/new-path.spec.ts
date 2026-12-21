import {test, expect} from '@playwright/test';

for (const [width,height] of [[390,844],[1180,820]]) {
  for (const theme of ['graph','graph-night']) {
    test('Study keeps ordered sources and one path · '+theme+' · '+width, async ({page,context}) => {
      await page.setViewportSize({width,height});
      await page.goto('./?demo=1&theme='+theme+'&flags=v7Shell,fileIntake#/projects/new');
      const sheet = page.getByRole('dialog',{name:'New path'});
      await sheet.locator('input[type=file]').setInputFiles([
        {name:'Study_algebra.md',mimeType:'text/markdown',buffer:Buffer.from('# Groups')},
        {name:'figure.png',mimeType:'image/png',buffer:Buffer.from('image')},
        {name:'examples.tex',mimeType:'text/x-tex',buffer:Buffer.from('Rings')},
        {name:'copy.md',mimeType:'text/markdown',buffer:Buffer.from('# Groups')}
      ]);
      const title = sheet.getByRole('textbox',{name:'Path name'});
      await expect(title).toHaveValue('Study algebra');
      await title.press('Enter');
      const create = sheet.getByRole('button',{name:'Create path'});
      await expect(create).toBeEnabled();
      await expect(sheet.getByText(/Images cannot be study sources/)).toBeVisible();
      const sources = sheet.getByRole('list',{name:'Sources'}).getByRole('listitem');
      await expect(sources).toHaveCount(3);
      await expect(sources.first()).toContainText('Study_algebra.md');
      await expect(sources.nth(1)).toContainText('examples.tex');
      await title.fill('');
      await expect(create).toBeDisabled();
      await title.fill('Study algebra');
      await context.setOffline(true);
      await expect(create).toBeDisabled();
      await expect(title).toHaveValue('Study algebra');
      await context.setOffline(false);
      await expect(create).toBeEnabled();
      await page.locator('html').evaluate(root => { root.style.fontSize = '200%'; });
      await create.click();
      await expect(sheet.getByRole('button',{name:'Open path'})).toBeVisible();
      await expect(create).toHaveCount(0);
      await expect(sheet.getByText(/Already in this path/)).toBeVisible();
      await expect(sources).toHaveCount(2);
      for (const row of await sources.all()) await expect(row.getByRole('status')).toContainText('Added');
      await sheet.getByRole('button',{name:'Open path'}).click();
      await expect(page).toHaveURL(/#\/p\/study-algebra\?new=1$/);
    });
  }
}

test('Study keeps the existing manual upload path with file intake off', async ({page}) => {
  await page.goto('./?demo=1&flags=v7Shell,-fileIntake#/projects/new');
  const sheet = page.getByRole('dialog',{name:'New path'});
  await sheet.locator('input[type=file]').setInputFiles({name:'Study.md',mimeType:'text/markdown',buffer:Buffer.from('Proof')});
  await expect(sheet.getByRole('textbox',{name:'Name',exact:true})).toBeVisible();
  await expect(sheet.getByRole('list',{name:'Sources to add'})).toContainText('Study.md');
});
