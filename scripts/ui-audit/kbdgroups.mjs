// Exercise the APG arrow-key and one-Tab-stop requirements on the ready catalogue.
import {mkdirSync, writeFileSync} from 'node:fs';
import {launchBrowser, newCtx, pickDevices, SCRATCH} from './lib.mjs';
import {applies, openScene} from './scene.mjs';
import {selectScenes} from './selection.mjs';

const [,, device, ...filters] = process.argv;
const dev = pickDevices(device ?? 'desktop')[0];
const pages = selectScenes(filters.length ? filters : ['core']).filter(s => applies(s, dev) && !s.loading);
const browser = await launchBrowser();
const results = {};

function groups() {
  const controls = '[role="radio"],[role="tab"],input[type="radio"]';
  const visible = node => node.checkVisibility({checkVisibilityCSS: true, checkOpacity: true}) &&
    !node.closest('[inert],[aria-hidden="true"]') && !node.matches('[aria-disabled="true"],:disabled');
  const foreground = [...document.querySelectorAll('dialog[open]')].filter(visible).at(-1) ?? document;
  const buckets = new Map();
  for (const node of foreground.querySelectorAll(controls)) {
    if (!visible(node)) continue;
    const parent = node.closest('[role="radiogroup"],[role="tablist"]');
    if (!parent) continue;
    const members = buckets.get(parent) ?? [];
    members.push(node);
    buckets.set(parent, members);
  }
  const groups = [];
  for (const [parent, members] of buckets) {
    if (members.length < 2) continue;
    const id = String(groups.length);
    parent.setAttribute('data-audit-key-group', id);
    for (const member of members) member.setAttribute('data-audit-key-member', id);
    groups.push({
      id, role: members[0].getAttribute('role') ?? 'radio',
      label: parent.getAttribute('aria-label') ?? '',
      items: members.map(item => (item.getAttribute('aria-label') ?? item.textContent ?? '').trim()),
      tabStops: members.filter(item => item.tabIndex >= 0).length,
    });
  }
  return groups;
}

function state(id) {
  const members = [...document.querySelectorAll('[data-audit-key-member="' + id + '"]')];
  return {
    focus: members.indexOf(document.activeElement),
    selected: members.findIndex(item => item.matches('[aria-checked="true"],[aria-selected="true"],:checked')),
  };
}

try {
  for (const scene of pages) {
    const context = await newCtx(browser, dev, {touch: false});
    const page = await context.newPage();
    try {
      await openScene(page, scene);
      const report = await page.evaluate(groups);
      for (const group of report) {
        const member = page.locator('[data-audit-key-member="' + group.id + '"]');
        await member.nth(Math.max(0, (await page.evaluate(state, group.id)).selected)).focus();
        const before = await page.evaluate(state, group.id);
        await page.keyboard.press('ArrowRight');
        const after = await page.evaluate(state, group.id);
        group.arrowMovesFocus = after.focus >= 0 && after.focus !== before.focus;
        group.arrowMovesSelection = after.selected >= 0 && after.selected !== before.selected;
        group.apgOk = group.tabStops === 1 && group.arrowMovesFocus && group.arrowMovesSelection;
        await openScene(page, scene);
        await page.evaluate(groups);
      }
      results[scene.id] = report;
      console.log(dev, scene.id, report.map(group => group.role + ' ' + group.tabStops + ' stop(s), ' + (group.apgOk ? 'pass' : 'fail')).join(' | '));
    } catch (error) {
      results[scene.id] = {error: error.message.split('\n')[0]};
      process.exitCode = 1;
      console.error(dev, scene.id, results[scene.id].error);
    } finally {
      await context.close();
    }
  }
} finally {
  await browser.close();
  mkdirSync(SCRATCH + '/kbdgroups', {recursive: true});
  writeFileSync(SCRATCH + '/kbdgroups/' + dev + '.json', JSON.stringify(results, null, 2));
}
