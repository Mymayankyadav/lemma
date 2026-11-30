import {expect, type Page} from '@playwright/test';
import {openScratch} from './scratch.ts';

export const lastTutorQuestion = 'What open set around $x$ misses $K$?';

async function importTutorReply(page: Page, text: string) {
  await page.getByRole('button', {name: /^Tutor status:/}).click();
  const connection = page.getByRole('dialog', {name: 'Connection', exact: true});
  await connection.getByLabel('Paste reply').fill(text);
  await connection.getByRole('button', {name: 'Preview import', exact: true}).click();
  await connection.getByRole('button', {name: 'Confirm import', exact: true}).click();
  await expect(connection.getByRole('region', {name: 'Import preview'})).toHaveCount(0);
  await connection.getByRole('button', {name: 'Close', exact: true}).click();
}

export async function chooseTutorBrush(page: Page, accent: boolean, width?: number) {
  await page.getByRole('group', {name:'Drawing tools', exact:true}).getByRole('button', {name:'Scratch pad actions', exact:true}).click();
  const options=page.getByRole('dialog', {name:'Scratch pad actions', exact:true});
  const ink=options.getByRole('button', {name:'Accent', exact:true});
  if((await ink.getAttribute('aria-pressed')==='true')!==accent)await ink.click();
  await expect(ink).toHaveAttribute('aria-pressed', String(accent));
  if(width)await options.getByRole('button', {name:`Pen width ${width}`, exact:true}).click();
  await options.getByRole('button', {name:'Close', exact:true}).click();
  await options.waitFor({state:'hidden'});
  // The leaving sheet captures pointer events until its fade finishes.
  await page.locator('[data-layer-exit]').waitFor({state:'detached'});
}

/** Put the drawing into the answer, then close the pad, as the regular composer requires before sending. */
export async function insertTutorDrawing(page: Page) {
  await page.getByRole('group', {name:'Drawing tools', exact:true}).getByRole('button', {name:'Insert drawing', exact:true}).click();
  await expect(page.getByRole('textbox', {name:'Your answer', exact:true}).getByRole('button', {name:'Edit drawing', exact:true})).toBeVisible();
}

export async function drawTutorStroke(page: Page, offset: number) {
  const paper=page.getByRole('region', {name:'Drawing paper', exact:true});
  const box=(await paper.boundingBox())!;
  await page.mouse.move(box.x+40,box.y+offset);
  await page.mouse.down();
  await page.mouse.move(box.x+160,box.y+offset+24,{steps:3});
  await page.mouse.up();
}

/** Draw on the real pad so the screenshot exercises the same export as a learner's attachment. */
export async function drawTutorSketch(page: Page) {
  const paper = page.getByRole('region', {name: 'Drawing paper', exact: true});
  await paper.scrollIntoViewIfNeeded();
  const box = (await paper.boundingBox())!;
  const scale = Math.min(box.width / 370, box.height / 250);
  const x = box.x + (box.width - 370 * scale) / 2;
  const y = box.y + (box.height - 250 * scale) / 2;
  async function stroke(points: [number, number][]) {
    await page.mouse.move(x + points[0][0] * scale, y + points[0][1] * scale);
    await page.mouse.down();
    for (const [px, py] of points.slice(1)) await page.mouse.move(x + px * scale, y + py * scale);
    await page.mouse.up();
  }
  const arc = (cx: number, cy: number, rx: number, ry: number, start: number, end: number, points: number) =>
    Array.from({length: points + 1}, (_, index): [number, number] => {
      const angle = start + (end - start) * index / points;
      return [cx + rx * Math.cos(angle), cy + ry * Math.sin(angle)];
    });
  await stroke(arc(124, 125, 78, 52, 0, 2 * Math.PI, 14));
  await stroke(arc(296, 127, 40, 40, 0, 2 * Math.PI, 12));
  await stroke([[296, 127], [297, 128]]);
  await stroke([[285, 186], [294, 168], [302, 186]]);
  await stroke([[289, 178], [299, 178]]);
  await chooseTutorBrush(page,true);
  for (const [cx, cy] of [[86, 121], [136, 94], [154, 151]]) {
    for (let dash = 0; dash < 5; dash++) await stroke(arc(cx, cy, 28, 28, dash * 2 * Math.PI / 5, (dash + .74) * 2 * Math.PI / 5, 2));
  }
  await chooseTutorBrush(page,false);
  for (const [cx, cy] of [[86, 121], [136, 94], [154, 151]]) {
    await stroke([[cx, cy], [cx + 1, cy + 1]]);
  }
}

export async function showTutorReading(page: Page, fullSketch = true, compactReply = false) {
  await page.getByRole('button', {name: 'Begin session', exact: true}).click();
  await importTutorReply(page, 'Fix $x\\notin K$. For each $y\\in K$, Hausdorff gives disjoint open sets $U_y\\ni x$ and $V_y\\ni y$. Why do the $V_y$ matter for $K$?');
  const kickoff = page.getByRole('log', {name:'Conversation'}).locator('[data-tutor-message^="question:"]').first();
  await kickoff.dispatchEvent('contextmenu');
  await page.getByRole('group',{name:'Selected messages'}).getByRole('button',{name:'Delete',exact:true}).click();
  await page.getByRole('dialog',{name:'Delete this message?'}).getByRole('button',{name:'Delete',exact:true}).click();
  await expect(kickoff).toHaveCount(0);
  await page.getByRole('textbox', {name: 'Your answer', exact: true}).fill('They cover $K$. Here is my picture.');
  await openScratch(page);
  if(fullSketch)await drawTutorSketch(page);else await drawTutorStroke(page,45);
  await insertTutorDrawing(page);
  await page.getByRole('button', {name: 'Send', exact: true}).click();
  await expect(page.getByRole('button', {name: 'View drawing 1', exact: true})).toBeEnabled();
  const reply=compactReply?`Compactness keeps finitely many $V_{y_i}$. **${lastTutorQuestion}**`:
    `Your sketch is right. Compactness keeps finitely many $V_{y_i}$.\n\n**${lastTutorQuestion}**`;
  await importTutorReply(page,reply);
  await expect(page.getByRole('button', {name: 'On the table', exact: true})).toBeVisible();
}

export async function showTutorScratch(page: Page) {
  await showTutorReading(page,true,true);
  await page.getByRole('textbox', {name: 'Your answer', exact: true}).fill('Intersect the $U_{y_i}$ — finite, so open');
  await openScratch(page);
  await drawTutorSketch(page);
  await expect(page.getByRole('img', {name: 'Draw your answer', exact: true}).locator('path')).not.toHaveCount(0);
}
