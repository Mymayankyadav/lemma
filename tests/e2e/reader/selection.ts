import type {Locator, Page} from '@playwright/test';

export async function settleReaderScroll(page: Page) {
  await page.evaluate(() => new Promise<void>(resolve => requestAnimationFrame(() => requestAnimationFrame(() => resolve()))));
}

export async function collapseReaderChrome(reading: Locator) {
  await reading.evaluate(element => {
    // Leave space below the viewport: collapsing chrome grows the pane and
    // would clamp a bottom-aligned scroll upward, immediately revealing it.
    element.scrollTop = Math.min(1000, Math.max(120, element.scrollHeight - element.clientHeight - window.innerHeight));
  });
  await settleReaderScroll(reading.page());
}

export async function select(passage: Locator, text: string, lower = false) {
  if (!lower) await passage.scrollIntoViewIfNeeded();
  const selection = await passage.evaluateHandle((element, quote) => {
    const walker = document.createTreeWalker(element, NodeFilter.SHOW_TEXT);
    for (let node = walker.nextNode(); node; node = walker.nextNode()) {
      const start = node.textContent?.indexOf(quote) ?? -1;
      if (start < 0) continue;
      const range = document.createRange(); range.setStart(node, start); range.setEnd(node, start + quote.length);
      return range;
    }
    throw new Error('Fixture passage is missing');
  }, text);
  if (lower) {
    // Start with expanded chrome, then move down once. Moving up from a Find
    // result can expand the header after measurement and hide the selected line.
    await selection.evaluate(range => {
      range.startContainer.parentElement!.closest<HTMLElement>('[data-reader-scroll]')!.scrollTop = 0;
    });
    await settleReaderScroll(passage.page());
    await selection.evaluate(range => {
      const scroller = range.startContainer.parentElement!.closest<HTMLElement>('[data-reader-scroll]')!;
      const bounds = range.getBoundingClientRect();
      const bottom = Math.min(window.innerHeight, scroller.getBoundingClientRect().bottom);
      const top = Math.min(window.innerHeight * 0.72, bottom - bounds.height - 16);
      scroller.scrollTop += bounds.top - top;
    });
    await settleReaderScroll(passage.page());
  }
  await selection.evaluate(range => {
    document.getSelection()?.removeAllRanges(); document.getSelection()?.addRange(range);
    document.dispatchEvent(new Event('selectionchange'));
  });
  return selection;
}
