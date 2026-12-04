import {expect, test, type Page} from '@playwright/test';

// N221 (Owner task): the answer keyboard uses Gboard's portrait geometry, measured on the Owner's Gboard screenshot.
// N297 (Owner: "it should match in dimensions"): that phone draws 2.8125 device pixels per CSS pixel (the composer's
// tools, 44 px apart, are 123.8 device pixels apart on its Chrome screenshot), so it is 384 × 852 CSS px, not 393 × 873.

const androidChrome = 'Mozilla/5.0 (Linux; Android 15; Pixel 8) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0 Mobile Safari/537.36';

async function openKeyboard(page: Page, nativeApp: boolean) {
  await page.addInitScript(native => {
    document.addEventListener('DOMContentLoaded', () => {
      if (native) document.documentElement.dataset.nativeApp = '';
      // The Android app's gesture inset (Capacitor's SystemBars injects it as a CSS variable).
      if (native) document.documentElement.style.setProperty('--safe-area-inset-bottom', '16px');
    });
  }, nativeApp);
  const lexicon = page.waitForResponse(response => response.url().endsWith('/lexicon.tsv') && response.ok());
  // Geometry tests end before the lexicon arrives; only decoderReady() waits for it (and still fails if it never comes).
  lexicon.catch(() => {});
  await page.goto('/lemma/?demo=1&flags=v7Shell,v6Shell,tutorScratch#/p/real-analysis/cp/CP4/tutor');
  await page.getByRole('button', {name: 'Write a question', exact: true}).click();
  const answer = page.getByRole('textbox', {name: 'Your answer', exact: true});
  await answer.focus();
  const keyboard = page.getByRole('group', {name: 'Answer keyboard', exact: true});
  await expect(keyboard).toBeVisible();
  // The decoder is ready once the complete lexicon has loaded and been checked.
  const decoderReady = async () => {
    await lexicon;
    await expect(keyboard).toHaveAttribute('data-decoder', 'ready', {timeout: 15_000});
  };
  return {answer, keyboard, decoderReady};
}

/** Each key's visible cap (its ::before) and its touch cell. */
const geometry = (page: Page) => page.evaluate(() => {
  const keyboard = document.querySelector('.kb')!.getBoundingClientRect();
  const key = (label: string) => {
    const button = document.querySelector<HTMLElement>(`.kb .k[aria-label="${label}"]`)!;
    const cell = button.getBoundingClientRect(), cap = getComputedStyle(button, '::before');
    return {cell: cell.width, x: cell.left + parseFloat(cap.left), y: cell.top + parseFloat(cap.top),
      width: cell.width - parseFloat(cap.left) - parseFloat(cap.right), height: cell.height - parseFloat(cap.top) - parseFloat(cap.bottom),
      radius: cap.borderTopLeftRadius};
  };
  return {top: keyboard.top, bottom: innerHeight, q: key('q'), a: key('a'), z: key('z'), space: key('Space'), comma: key(','),
    symbols: key('?123'), enter: key('New line')};
});

/** Gboard on the Owner's phone, in CSS pixels: 33.1 × 40.4 caps 4.6 px from the edge with 6 px corners, rows 50.4 px apart,
    the first cap 52.3 px below the keyboard's top and the last 58 px above the screen's bottom, ⌄ centred 43 px in. */
async function expectGboard(page: Page) {
  const g = await geometry(page);
  expect(g.q.width).toBeGreaterThan(32.5);
  expect(g.q.width).toBeLessThan(33.6);
  expect(g.q.height).toBeCloseTo(40.4, 0);
  expect(g.q.height).toBeGreaterThan(g.q.width);
  expect(g.q.x).toBeCloseTo(4.6, 0);
  expect(g.q.radius).toBe('6px');
  expect(g.a.y - g.q.y).toBeCloseTo(50.4, 0);
  expect(g.space.y - g.q.y).toBeCloseTo(151.1, 0);
  // Staggered rows: A half a key in, Z a key and a half in.
  expect(g.a.x - g.q.x).toBeCloseTo(g.q.cell / 2, 0);
  expect(g.z.x - g.q.x).toBeCloseTo(g.q.cell * 1.5, 0);
  // Bottom row: ?123 and Enter a key and a half, comma one key, the space bar four.
  expect(g.symbols.cell / g.q.cell).toBeCloseTo(1.5, 1);
  expect(g.enter.cell / g.q.cell).toBeCloseTo(1.5, 1);
  expect(g.comma.cell / g.q.cell).toBeCloseTo(1, 1);
  expect(g.space.cell / g.q.cell).toBeCloseTo(4, 1);
  expect(g.q.y - g.top).toBeCloseTo(52.3, 0);
  expect(g.bottom - (g.space.y + g.space.height)).toBeCloseTo(58, 0);
  const hide = (await page.locator('.kb .kb-band-hide').boundingBox())!;
  expect(hide.x + hide.width / 2).toBeCloseTo(43, 0);
  expect(g.bottom - (hide.y + hide.height / 2)).toBeCloseTo(24, 0);
}

test('in the Android app the keys sit where Gboard puts them on the Owner\'s phone', async ({page}) => {
  await page.setViewportSize({width: 384, height: 852});
  await openKeyboard(page, true);
  await expectGboard(page);
});

test.describe('in Chrome on Android', () => {
  test.use({userAgent: androidChrome});
  test('the keys match Gboard although the toolbar shortens the page', async ({page}) => {
    // The Owner's Chrome page: 2396 device pixels less the status bar and toolbar, at 2.8125 per CSS pixel.
    await page.setViewportSize({width: 384, height: 753});
    await openKeyboard(page, false);
    await expect(page.locator('html')).toHaveAttribute('data-android', '');
    await expectGboard(page);
    await expect(page.locator('.kb .strip').getByRole('button', {name: 'Hide keyboard', exact: true})).toHaveCount(0);
  });
});

test('in a browser the caps keep Gboard\'s shape and layout with shorter rows and band', async ({page}) => {
  await page.setViewportSize({width: 390, height: 844});
  await openKeyboard(page, false);
  const g = await geometry(page);
  expect(g.q.height).toBeGreaterThan(g.q.width);
  expect(g.a.y - g.q.y).toBeCloseTo(44, 0);
  expect(g.space.cell / g.q.cell).toBeCloseTo(4, 1);
  const below = g.bottom - (g.space.y + g.space.height);
  expect(below).toBeGreaterThanOrEqual(13);
  expect(below).toBeLessThan(24);
  // Hide keyboard stays in the strip; the band button is the Android app's.
  await expect(page.locator('.kb .strip').getByRole('button', {name: 'Hide keyboard', exact: true})).toBeVisible();
});

// N223 (Owner: the pencil at the left edge; "the symbols suggested should live inside the suggestion strip"): the strip
// keeps Gboard's frame in every state, including the quick symbols in the explicitly selected maths view.
test('the strip keeps Gboard\'s frame, an icon at each edge and three equal slots, idle and while typing', async ({page}) => {
  await page.setViewportSize({width: 384, height: 852});
  const {keyboard, decoderReady} = await openKeyboard(page, true);
  await decoderReady();
  const strip = page.locator('.kb .strip');
  const stripBox = (await strip.boundingBox())!;
  // N227: with the scratch pad on, the left edge's pencil is Scratch (it opened Draw symbol before).
  const [draw, equation] = await Promise.all(['Scratch', 'Equation mode'].map(name =>
    keyboard.getByRole('button', {name, exact: true}).boundingBox()));
  expect(draw!.width).toBeCloseTo(equation!.width, 0);
  expect(draw!.x - stripBox.x).toBeLessThan(10);
  expect(stripBox.x + stripBox.width - (equation!.x + equation!.width)).toBeLessThan(10);
  const quickGroup = keyboard.getByRole('group', {name: 'Quick math symbols'});
  await expect(quickGroup).toHaveCount(0);
  await keyboard.getByRole('button', {name: 'Maths symbols', exact: true}).click();
  const quick = await quickGroup.getByRole('button')
    .evaluateAll(nodes => nodes.map(node => node.getBoundingClientRect().toJSON()));
  expect(quick).toHaveLength(3);
  for (const box of quick) expect(box.width).toBeCloseTo(quick[0].width, 0);
  expect(quick[0].x).toBeGreaterThanOrEqual(draw!.x + draw!.width - 1);
  expect(quick[2].x + quick[2].width).toBeLessThanOrEqual(equation!.x + 1);
  await keyboard.getByRole('button', {name: 'ABC', exact: true}).click();
  // In the app, Hide keyboard sits in the band under the keys, where Gboard draws its chevron.
  const hide = keyboard.getByRole('button', {name: 'Hide keyboard', exact: true});
  await expect(hide).toHaveCount(1);
  const hideBox = (await hide.boundingBox())!, space = (await keyboard.getByRole('button', {name: 'Space', exact: true}).boundingBox())!;
  expect(hideBox.y).toBeGreaterThan(space.y + space.height);
  expect(hideBox.x + hideBox.width / 2).toBeCloseTo(43, 0);
  await page.keyboard.type('This is automati');
  const words = keyboard.getByRole('group', {name: 'Word suggestions', exact: true}).getByRole('button');
  await expect(words).toHaveCount(3);
  await expect(words.and(page.locator(':enabled'))).toHaveCount(3);
  const boxes = await words.evaluateAll(nodes => nodes.map(node => node.getBoundingClientRect().toJSON()));
  for (const box of boxes) expect(box.width).toBeCloseTo(boxes[0].width, 0);
  const [first, last] = [boxes[0], boxes[2]];
  // One icon at each end: the slots start and end about 48 px in.
  expect(first.x - stripBox.x).toBeCloseTo(48, -1);
  expect(stripBox.x + stripBox.width - (last.x + last.width)).toBeCloseTo(48, -1);
  // Words stay on one line.
  for (const height of await words.locator('.writing-aid-word-label').evaluateAll(nodes => nodes.map(node => node.getBoundingClientRect().height))) {
    expect(height).toBeLessThan(30);
  }
});

test('near-miss taps decode to the intended word, offered in the strip and applied only when tapped', async ({page}) => {
  await page.setViewportSize({width: 393, height: 873});
  const {answer, keyboard, decoderReady} = await openKeyboard(page, true);
  await decoderReady();
  await page.keyboard.type('We ');
  // "hsve": the second tap lands on s, beside a.
  for (const letter of 'hsve') await keyboard.getByRole('button', {name: letter, exact: true}).click();
  const have = keyboard.getByRole('group', {name: 'Word suggestions', exact: true}).getByRole('button', {name: 'Insert have', exact: true});
  await expect(have).toBeVisible();
  await expect(answer).toHaveJSProperty('textContent', 'We hsve');
  await have.click();
  await expect(answer).toHaveJSProperty('textContent', 'We have ');
});

test('a fix takes the strip like a Gboard correction and steps aside while a new word is typed', async ({page}) => {
  await page.setViewportSize({width: 393, height: 873});
  const {answer, keyboard, decoderReady} = await openKeyboard(page, true);
  await decoderReady();
  const strip = page.locator('.kb .strip');
  await page.keyboard.type('We wrote teh');
  const fix = page.getByRole('button', {name: 'Replace teh with the', exact: true});
  await expect(fix).toBeVisible();
  // One row in the strip: ✕ at the left, the word in the middle, Refresh at the right, above the keys.
  const [fixBox, stripBox, q] = await Promise.all([fix.boundingBox(), strip.boundingBox(),
    keyboard.getByRole('button', {name: 'q', exact: true}).boundingBox()]);
  expect(fixBox!.y).toBeGreaterThanOrEqual(stripBox!.y - 1);
  expect(fixBox!.y + fixBox!.height).toBeLessThanOrEqual(q!.y + 1);
  expect(fixBox!.x + fixBox!.width / 2).toBeCloseTo(stripBox!.x + stripBox!.width / 2, -1);
  // Typing a new word with its own suggestions: the words return; the earlier fix waits, still marked in the answer.
  await page.keyboard.type(' and the nota');
  await expect(keyboard.getByRole('group', {name: 'Word suggestions', exact: true})
    .getByRole('button', {name: 'Insert notation', exact: true})).toBeVisible();
  await expect(fix).toHaveCount(0);
  await expect(answer.locator('[data-writing-aid-source]')).toHaveText('teh');
  // At the next word boundary the fix comes back.
  await page.keyboard.type('tion ');
  await expect(fix).toBeVisible();
});

test('LaTeX commands and short forms offer symbols in the strip; tapping inserts the glyph in prose', async ({page}) => {
  await page.setViewportSize({width: 393, height: 873});
  const {answer, keyboard} = await openKeyboard(page, true);
  await page.keyboard.type('Let \\al');
  const symbols = keyboard.getByRole('group', {name: 'Symbol suggestions', exact: true});
  await expect(symbols).toBeVisible();
  const alpha = symbols.getByRole('button', {name: /^Insert α/});
  await expect(alpha).toBeVisible();
  await alpha.click();
  await expect(answer).toHaveJSProperty('textContent', 'Let α');
});
