import {expect, test} from '@playwright/test';
import {readerFixture, readerUrl} from './fixture';

for (const {width, textSize} of [{width: 360, textSize: 100}, {width: 320, textSize: 200}]) {
  test('Reader keeps its layer and tool labels visible at '+width+' px and '+textSize+'% text', async ({page}) => {
    await page.setViewportSize({width, height: 844});
    const fixture = await readerFixture({textbookTools: true, storedText: true, topologySections: true});
    await fixture.install(page);
    await page.addInitScript(size => {
      localStorage.setItem('lemma.v8.appearance', JSON.stringify({textSize: size, mode: 'day'}));
    }, textSize);
    await page.goto(readerUrl(fixture.ids.latex, fixture.winding.id).replace('flags=reader,', 'flags=reader,v8Look,'));
    const layers = page.getByRole('radiogroup', {name: 'Reading layer'});
    const footer = page.locator('.reader-v8-tools');
    await expect(page.locator('.reader-section-heading h1')).toBeVisible({timeout: 45_000});
    await expect(layers.getByRole('radio')).toHaveCount(3);
    await expect(footer.getByRole('button')).toHaveCount(5);
    await page.evaluate(() => document.fonts.ready);
    const clippedLayers = await layers.locator('label span').evaluateAll(spans => spans.flatMap(span => {
      const clip = span.closest('.reader-v8-header-content')!.getBoundingClientRect();
      const range = document.createRange();
      range.selectNodeContents(span);
      const text = range.getBoundingClientRect();
      return text.top < clip.top - 1 || text.bottom > clip.bottom + 1 ? [span.textContent] : [];
    }));
    expect.soft(clippedLayers, 'layer names must fit in the visible reader header').toEqual([]);
    const overflowingTools = await footer.getByRole('button').evaluateAll(buttons => buttons.flatMap(button => {
      const box = button.getBoundingClientRect();
      const textNodes = [...button.childNodes].filter(node => node.nodeType === Node.TEXT_NODE && node.textContent?.trim());
      const overflow = textNodes.some(node => {
        const range = document.createRange();
        range.selectNodeContents(node);
        const text = range.getBoundingClientRect();
        return text.left < box.left - 1 || text.right > box.right + 1;
      });
      return overflow ? [button.textContent?.trim()] : [];
    }));
    expect(overflowingTools, 'tool labels must fit above their own tap targets').toEqual([]);
  });
}

for (const {width, height} of [{width: 320, height: 520}, {width: 568, height: 320}]) {
  test('Reader keeps the article scrollable at '+width+' × '+height+' with 200% text', async ({page}) => {
    await page.setViewportSize({width, height});
    const fixture = await readerFixture({textbookTools: true, storedText: true, topologySections: true});
    await fixture.install(page);
    await page.addInitScript(() => {
      localStorage.setItem('lemma.v8.appearance', JSON.stringify({textSize: 200, mode: 'day'}));
    });
    await page.goto(readerUrl(fixture.ids.latex, fixture.winding.id).replace('flags=reader,', 'flags=reader,v8Look,'));
    await expect(page.locator('.reader-section-heading h1')).toBeVisible({timeout: 45_000});
    await page.evaluate(() => document.fonts.ready);

    const article = page.locator('.reader-section-scroll');
    const box = await article.boundingBox();
    expect(box?.height, 'the article needs a visible scroll target').toBeGreaterThanOrEqual(48);
    await page.mouse.move(box!.x + box!.width / 2, box!.y + box!.height / 2);
    await page.mouse.wheel(0, 240);
    await expect.poll(() => article.evaluate(node => node.scrollTop)).toBeGreaterThan(0);
    await expect(page.locator('.reader-v8')).toHaveAttribute('data-chrome-collapsed', 'true');
    await page.getByRole('button', {name: 'Show reader controls'}).click();
    await expect(page.locator('.reader-v8')).toHaveAttribute('data-chrome-collapsed', 'false');
  });
}
