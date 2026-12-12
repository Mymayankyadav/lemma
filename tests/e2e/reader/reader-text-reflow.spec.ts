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
