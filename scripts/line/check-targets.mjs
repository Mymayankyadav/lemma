#!/usr/bin/env node
/* Compares screens of the new look with their targets: every word with its type, colour and place, the spoken names, and
   the picture without its letters. It is no CI test: the targets lie outside the repository, in LINE_TARGETS.

     LINE_TARGETS=<…/targets/today> node scripts/line/check-targets.mjs 5 30 97 [--night] [--whole] [--out <folder>]
     LINE_TARGETS=<…/targets/today> node scripts/line/check-targets.mjs 5 30 97 --widths
     LINE_TARGETS=<…/targets/today> node scripts/line/check-targets.mjs all

   --night   the night picture          --whole   the screen at full length, where it scrolls
   --widths  no comparison: the same screens at 320, 360 and 412, and with text at 200 %
   --out     writes <id>.png: the target, the app, and where they differ
   Everything that can be tapped is 48 x 48 or more; in a group with data-days (seven days side by side) 38 wide is enough.
   The harness puts window.show(id, {night}) on the page. It draws screen `id` from made-up facts and answers false for a
   screen it does not know. --harness <file> names another harness, --pages <folder> takes finished pages instead. */
import {existsSync, mkdirSync, readFileSync, readdirSync, writeFileSync} from 'node:fs';
import {join, resolve} from 'node:path';
import {pathToFileURL} from 'node:url';
import {chromium} from '@playwright/test';

const args = process.argv.slice(2), ids = [], option = {};
for (let i = 0; i < args.length; i++) {
  if (!args[i].startsWith('--')) ids.push(args[i]);
  else option[args[i].slice(2)] = ['out', 'harness', 'pages'].includes(args[i].slice(2)) ? args[++i] : true;
}
const root = process.env.LINE_TARGETS;
if (!root || !existsSync(join(root, 'html')) || !ids.length) {
  console.error('Set LINE_TARGETS to the folder with html/ and boxes/, and name the screens.');
  process.exit(2);
}
const night = option.night ? '-night' : '', whole = option.whole ? '-whole' : '';
const list = ids[0] === 'all' ? readdirSync(join(root, 'html')).filter(f => !f.endsWith('-night.html')).map(f => f.slice(0, -5)) : ids;

/** Runs in both pages. Words are taken by runs of one type and one colour, so it does not matter how the page is nested. */
function measure() {
  const all = document.head.appendChild(document.createElement('style'));
  all.textContent = '*{pointer-events:auto!important}';
  const clean = text => text.replace(/\u00ad/g, '').replace(/[\s\u00a0]+/g, ' ').trim(), css = e => getComputedStyle(e);
  const rgba = value => { const n = (value.match(/[\d.]+/g) ?? []).map(Number); return n.length < 3 ? [0, 0, 0, 0] : [...n.slice(0, 3), n[3] ?? 1]; };
  const outside = e => e.closest('[data-phone],[data-site],[aria-hidden="true"] text');
  const behind = e => e.closest('[data-behind]');
  /** Something with a ground lies over this point. */
  const covered = (block, x, y) => {
    if (x < 0 || y < 0 || x >= innerWidth || y >= innerHeight) return true;
    for (const e of document.elementsFromPoint(x, y)) {
      if (e === block || block.contains(e) || e.contains(block)) return false;
      if (rgba(css(e).backgroundColor)[3] > .05) return true;
    }
    return true;
  };
  const blockOf = node => {
    let e = node.parentElement;
    while (e && /^(inline|contents|ruby)$/.test(css(e).display) && e.parentElement && !(e instanceof SVGElement)) e = e.parentElement;
    return e;
  };
  const runs = [], walk = document.createTreeWalker(document.body, NodeFilter.SHOW_TEXT);
  for (let node; (node = walk.nextNode());) {
    const e = node.parentElement;
    if (!clean(node.data) || /^(SCRIPT|STYLE|TITLE)$/.test(e.tagName) || outside(e) || behind(e)) continue;
    const c = css(e);
    if (c.visibility !== 'visible') continue;
    const range = document.createRange();
    range.selectNodeContents(node);
    const rects = [...range.getClientRects()].filter(r => r.width > 1 && r.height > 1), block = blockOf(node);
    if (!rects.length || rects.every(r => covered(block, r.left + r.width / 2, r.top + r.height / 2))) continue;
    let seen = 1;
    for (let up = e; up; up = up.parentElement) seen *= +css(up).opacity;
    const type = {size: parseFloat(c.fontSize), line: parseFloat(c.lineHeight) || 0, weight: +c.fontWeight, face: c.fontFamily.split(',')[0].replace(/["']/g, ''),
      slant: c.fontStyle, spacing: parseFloat(c.letterSpacing) || 0, colour: rgba(e instanceof SVGElement ? c.fill : c.color).slice(0, 3), seen: Math.round(seen * 100) / 100};
    const last = runs[runs.length - 1];
    if (last && last.block === block && JSON.stringify(last.type) === JSON.stringify(type)) { last.text += node.data; last.rects.push(...rects); }
    else runs.push({block, text: node.data, type, rects});
  }
  const words = runs.map(({text, type, rects}) => ({text: clean(text), ...type,
    left: Math.min(...rects.map(r => r.left)), top: Math.min(...rects.map(r => r.top)),
    right: Math.max(...rects.map(r => r.right)), bottom: Math.max(...rects.map(r => r.bottom))}));
  const controls = [];
  for (const e of document.querySelectorAll('a,button,input,textarea,select,summary,[role=button],[role=link],[role=switch],[role=tab],[role=checkbox],[role=radio]')) {
    const r = e.getBoundingClientRect(), x = r.left + r.width / 2, y = r.top + r.height / 2;
    if (outside(e) || behind(e) || css(e).visibility !== 'visible' || r.width < 2 || covered(e, x, y)) continue;
    const by = e.getAttribute('aria-labelledby')?.split(' ').map(id => document.getElementById(id)?.textContent).join(' ');
    const hit = (dx, dy) => { const px = x + dx, py = y + dy; if (px < 0 || py < 0 || px >= innerWidth || py >= innerHeight) return true;
      const at = document.elementsFromPoint(px, py).find(o => o.matches('a,button,input,textarea,select,summary,[role]') || o === e); return at === e || e.contains(at) || (!!at && at.contains(e) && at.matches('a,button,summary,[role=button],[role=link]')); };
    controls.push({name: clean(e.getAttribute('aria-label') || by || e.labels?.[0]?.innerText || e.innerText || e.placeholder || ''), field: /^(INPUT|TEXTAREA)$/.test(e.tagName),
      left: r.left, top: r.top, right: r.right, bottom: r.bottom,
      big: (r.width >= (e.closest('[data-days]') ? 37.5 : 47.5) || (hit(-23.5, 0) && hit(23.5, 0))) && (r.height >= 47.5 || (hit(0, -23.5) && hit(0, 23.5)))});
  }
  const cut = [...document.querySelectorAll('body *')].filter(e => !outside(e) && !behind(e) && !e.closest('[data-part="bar-field"]') && [...e.childNodes].some(n => n.nodeType === 3 && clean(n.data)) &&
    css(e).display !== 'inline' && /hidden|clip/.test(css(e).overflowX) && e.scrollWidth > e.clientWidth + 1 && e.getBoundingClientRect().width > 2).map(e => clean(e.textContent));
  const over = [], box = (r, key, pick) => pick(...r.rects.map(q => q[key]));
  for (let i = 0; i < runs.length; i++) for (let k = i + 1; k < runs.length; k++) {
    const a = runs[i], b = runs[k], x0 = Math.max(box(a, 'left', Math.min), box(b, 'left', Math.min)), x1 = Math.min(box(a, 'right', Math.max), box(b, 'right', Math.max)),
      y0 = Math.max(box(a, 'top', Math.min), box(b, 'top', Math.min)), y1 = Math.min(box(a, 'bottom', Math.max), box(b, 'bottom', Math.max)), x = (x0 + x1) / 2, y = (y0 + y1) / 2;
    // A sheet or a card may lie over words; two words on one ground may not.
    if (a.block !== b.block && x1 - x0 > 3 && y1 - y0 > Math.min(a.type.size, b.type.size) * .5 && !covered(a.block, x, y) && !covered(b.block, x, y)) over.push([clean(a.text), clean(b.text)]);
  }
  const phone = document.querySelector('[data-phone]')?.getBoundingClientRect().top;
  all.remove();
  return {words, controls, cut, over, phone, wide: document.documentElement.scrollWidth - innerWidth};
}

const quote = text => `“${text.length > 70 ? `${text.slice(0, 70)} (and on)` : text}”`;
const limits = {left: 1, top: 1, right: 1.5, bottom: 1, size: .3, line: .6, weight: 0, spacing: .12, seen: .04};
function compareWords(target, app, big) {
  const left = new Set(app), wrong = [];
  for (const t of target) {
    let best, far = Infinity;
    for (const a of left) {
      const way = a.text === t.text ? Math.hypot(a.left - t.left, a.top - t.top) : Infinity;
      if (way < far) [best, far] = [a, way];
    }
    if (!best) { wrong.push(`words missing: ${quote(t.text)}`); continue; }
    left.delete(best);
    const off = Object.entries(big ? {weight: 0} : limits).filter(([key, by]) => Math.abs(best[key] - t[key]) > by).map(([key]) => `${key} ${+best[key].toFixed(1)}, should be ${+t[key].toFixed(1)}`);
    if (best.face !== t.face || best.slant !== t.slant) off.push(`letters ${best.face} ${best.slant}, should be ${t.face} ${t.slant}`);
    if (best.colour.some((n, i) => Math.abs(n - t.colour[i]) > 2)) off.push(`colour ${hex(best.colour)}, should be ${hex(t.colour)}`);
    if (off.length) wrong.push(`${quote(t.text)}: ${off.join(' · ')}`);
  }
  for (const a of left) wrong.push(`words that are not in the target: ${quote(a.text)}`);
  return wrong;
}
const hex = colour => `#${colour.map(n => Math.round(n).toString(16).padStart(2, '0')).join('').toUpperCase()}`;
function compareNames(target, app) {
  const bare = name => name.replace(/\s+/g, '').toLowerCase(), there = new Set(app.map(c => bare(c.name)));
  return [...new Set(target.filter(c => c.name && !there.has(bare(c.name))).map(c => `nothing to tap is called ${quote(c.name)}`)),
    ...app.filter(c => !c.big && !c.field).map(c => `too small to tap: ${quote(c.name)}, ${Math.round(c.right - c.left)} x ${Math.round(c.bottom - c.top)}`)];
}

/** Runs in an empty page. A point is right when each picture has the other one's colour there, or at most 1 px beside it. */
async function comparePictures({target, app, cover, boxes, scale}) {
  const load = async png => { const image = new Image(); image.src = `data:image/png;base64,${png}`; await image.decode();
    const canvas = Object.assign(document.createElement('canvas'), {width: image.width, height: image.height}), pen = canvas.getContext('2d', {willReadFrequently: true});
    pen.drawImage(image, 0, 0); return {canvas, pen}; };
  const a = await load(target), b = await load(app), w = Math.min(a.canvas.width, b.canvas.width), h = Math.min(a.canvas.height, b.canvas.height);
  const A = a.pen.getImageData(0, 0, w, h).data, B = b.pen.getImageData(0, 0, w, h).data, skip = new Uint8Array(w * h), bad = new Uint8Array(w * h);
  for (const r of cover) for (let y = Math.max(0, Math.floor((r.top - 2) * scale)); y < Math.min(h, (r.bottom + 2) * scale); y++)
    for (let x = Math.max(0, Math.floor((r.left - 2) * scale)); x < Math.min(w, (r.right + 2) * scale); x++) skip[y * w + x] = 1;
  const far = (P, p, Q, q) => Math.max(Math.abs(P[p] - Q[q]), Math.abs(P[p + 1] - Q[q + 1]), Math.abs(P[p + 2] - Q[q + 2]));
  const beside = (P, Q, p) => {
    const flat = [-scale, scale, -scale * w, scale * w].every(step => far(P, p, P, p + step * 4) === 0), limit = flat ? 3 : 24;
    for (let dy = -scale; dy <= scale; dy++) for (let dx = -scale; dx <= scale; dx++) if (far(P, p, Q, p + (dy * w + dx) * 4) <= limit) return true;
    return false;
  };
  let all = 0, points = 0;
  for (let y = scale; y < h - scale; y++) for (let x = scale; x < w - scale; x++) {
    const at = y * w + x, p = at * 4;
    if (skip[at]) continue;
    all++;
    if (far(A, p, B, p) === 0 || (beside(A, B, p) && beside(B, A, p))) continue;
    bad[at] = 1; points++;
  }
  const places = [], open = bad.slice();
  for (const box of boxes) {
    const x0 = Math.max(0, Math.floor(box.x * scale)), x1 = Math.min(w, Math.ceil((box.x + box.w) * scale)), y0 = Math.max(0, Math.floor(box.y * scale)), y1 = Math.min(h, Math.ceil((box.y + box.h) * scale));
    let n = 0, of = 0;
    for (let y = y0; y < y1; y++) for (let x = x0; x < x1; x++) if (!skip[y * w + x]) { of++; n += open[y * w + x]; }
    if (n < 24 || n / of < .03) continue;
    for (let y = y0; y < y1; y++) for (let x = x0; x < x1; x++) open[y * w + x] = 0;
    places.push({name: box.name, kind: box.kind, fill: box.fill, share: n / of, x: box.x, y: box.y, w: box.w, h: box.h});
  }
  let rest = 0;
  for (const n of open) rest += n;
  const three = Object.assign(document.createElement('canvas'), {width: w * 3 + 40, height: h}), pen = three.getContext('2d');
  pen.fillStyle = '#FFFFFF'; pen.fillRect(0, 0, three.width, h);
  pen.drawImage(a.canvas, 0, 0); pen.drawImage(b.canvas, w + 20, 0); pen.globalAlpha = .25; pen.drawImage(a.canvas, 2 * w + 40, 0); pen.globalAlpha = 1; pen.fillStyle = '#E00000';
  for (let at = 0; at < bad.length; at++) if (bad[at]) pen.fillRect(2 * w + 40 + at % w, Math.floor(at / w), 1, 1);
  return {share: points / all, rest: rest / all, places, png: three.toDataURL('image/png').split(',')[1]};
}

/** What must hold at every width, and with large text. */
function sound({controls, cut, over, wide}) {
  const wrong = [...new Set(cut)].map(text => `words are cut: ${quote(text)}`);
  if (wide > 0) wrong.push(`the page is ${wide} wider than the window`);
  for (const c of controls) if (!c.big && !c.field) wrong.push(`too small to tap: ${quote(c.name)}, ${Math.round(c.right - c.left)} x ${Math.round(c.bottom - c.top)}`);
  for (const [a, b] of over) wrong.push(`words lie over each other: ${quote(a)} and ${quote(b)}`);
  return wrong;
}

async function harness() {
  const {build} = await import('vite');
  const result = await build({configFile: false, logLevel: 'silent', define: {'process.env.NODE_ENV': '"production"'},
    build: {write: false, modulePreload: false, rollupOptions: {input: resolve(option.harness ?? 'tests/e2e/line/today-harness.tsx')}}});
  const files = new Map();
  let first = '', style = '';
  for (const file of (Array.isArray(result) ? result[0] : result).output) {
    if (file.type === 'chunk') { files.set(`/${file.fileName}`, file.code); if (file.isEntry) first = file.fileName; }
    else if (file.fileName.endsWith('.css')) style += String(file.source);
  }
  return {files, page: `<!doctype html><html lang="en" data-v7 data-v8="true" data-v12="true" data-line="true"><head><link rel="stylesheet" href="/lemma/fonts/line/fonts.css"><style>${style}</style></head><body style="margin:0"><script type="module" src="/${first}"></script></body></html>`};
}

if (!option.pages && !existsSync('public/fonts/line/fonts.css')) { console.error('Run this from the root of the repository: the letters are in public/fonts/line.'); process.exit(2); }
const browser = await chromium.launch(), scale = 2;
const context = await browser.newContext({deviceScaleFactor: scale, reducedMotion: 'reduce', serviceWorkers: 'block'});
const made = option.pages ? null : await harness();
await context.route(/^https?:/, route => {
  const {hostname, pathname} = new URL(route.request().url());
  if (hostname !== 'line.test') return route.abort();
  if (pathname === '/') return route.fulfill({contentType: 'text/html', body: made.page});
  if (made.files.has(pathname)) return route.fulfill({contentType: 'text/javascript', body: made.files.get(pathname)});
  const font = pathname.startsWith('/lemma/fonts/line/') && join('public', pathname.slice('/lemma'.length));
  return font && existsSync(font) ? route.fulfill({path: font}) : route.fulfill({status: 404, body: ''});
});
const target = await context.newPage(), app = await context.newPage(), judge = await context.newPage();
if (made) { await app.goto('http://line.test/'); await app.waitForFunction(() => 'show' in window); }
const show = async (id, size) => {
  await app.setViewportSize({width: size[0], height: size[1]});
  if (!made) { await app.goto(pathToFileURL(resolve(option.pages, `${id}${night}.html`)).href); return true; }
  return app.evaluate(([name, dark]) => window.show(name, {night: dark}), [id, !!night]);
};
const settle = async page => { await page.evaluate(() => document.fonts.ready); await page.evaluate(() => new Promise(done => requestAnimationFrame(() => requestAnimationFrame(done)))); };

let faults = 0, missing = 0;
for (const id of list) {
  const file = join(root, 'boxes', `${id}${whole && existsSync(join(root, 'boxes', `${id}-whole.json`)) ? whole : ''}.json`);
  if (!existsSync(file) || !existsSync(join(root, 'html', `${id}${night}.html`))) { console.log(`${id}: there is no such target`); faults++; continue; }
  const {size, boxes, name} = JSON.parse(readFileSync(file, 'utf8'));
  let wrong = [];
  const big = id.endsWith('-big') && !!made; // The phone does not simply double large text: its words count here, the arrangement is for the eye.
  if (option.widths) {
    for (const [width, text] of size[0] > 600 ? [[size[0], 200]] : [[320, 100], [360, 100], [412, 100], [size[0], 200]]) {
      if (await show(id, [width, size[1]]) === false) { wrong = null; break; }
      await app.evaluate(part => { document.documentElement.style.fontSize = part === 100 ? '' : `${part}%`; }, text);
      await settle(app);
      wrong.push(...sound(await app.evaluate(measure)).map(line => `${width} wide${text > 100 ? `, text ${text} %` : ''}: ${line}`));
      await app.evaluate(() => { document.documentElement.style.fontSize = ''; });
    }
  } else {
    await target.setViewportSize({width: size[0], height: size[1]});
    await target.goto(pathToFileURL(resolve(root, 'html', `${id}${night}.html`)).href);
    if (whole) await target.evaluate(() => { for (const e of document.querySelectorAll('body *')) if (parseFloat(getComputedStyle(e).maxHeight)) e.style.maxHeight = 'none'; });
    await settle(target);
    const should = await target.evaluate(measure), height = made ? Math.floor(should.phone ?? size[1]) : size[1]; // The app draws no keyboard.
    if (await show(id, [size[0], height]) === false) wrong = null;
    else {
      if (big) await app.evaluate(() => { document.documentElement.style.fontSize = '200%'; });
      await settle(app);
      const is = await app.evaluate(measure), clip = {x: 0, y: 0, width: size[0], height};
      const [one, two] = await Promise.all([target, app].map(page => page.screenshot({clip}).then(png => png.toString('base64'))));
      const picture = await judge.evaluate(comparePictures, {target: one, app: two, scale, cover: [...should.words, ...is.words],
        boxes: boxes.filter(b => b.kind !== 'words' && b.kind !== 'phone' && b.kind !== 'site').sort((a, b) => a.w * a.h - b.w * b.h)});
      wrong.push(...compareWords(should.words, is.words, big), ...compareNames(should.controls, is.controls), ...(big ? sound(is) : []),
        ...(big ? [] : picture.places).map(p => `the picture differs at ${quote(p.name)} (${p.kind}${p.fill ? ` ${p.fill}` : ''}, ${Math.round(p.x)}/${Math.round(p.y)}, ${Math.round(p.w)} x ${Math.round(p.h)}): ${Math.round(p.share * 100)} % of it`));
      if (picture.rest > .003 && !big) wrong.push(`${(picture.rest * 100).toFixed(1)} % of the other points differ`);
      if (big) await app.evaluate(() => { document.documentElement.style.fontSize = ''; });
      if (option.out) { mkdirSync(option.out, {recursive: true}); writeFileSync(join(option.out, `${id}${night}.png`), Buffer.from(picture.png, 'base64')); }
    }
  }
  if (wrong === null) { missing++; if (ids[0] !== 'all') { faults++; console.log(`${id}: the harness does not know this screen`); } continue; }
  faults += wrong.length ? 1 : 0;
  console.log(`${id} ${name}${night && ', at night'}: ${wrong.length ? `${wrong.length} to mend` : 'right'}`);
  for (const line of [...new Set(wrong)]) console.log(`  ${line}`);
}
await browser.close();
if (missing && ids[0] === 'all') console.log(`${missing} of ${list.length} screens are not in the harness yet`);
process.exit(faults ? 1 : 0);
