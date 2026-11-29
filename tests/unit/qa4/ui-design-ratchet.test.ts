import { expect, test } from 'vitest';
import {mkdtempSync,readFileSync,rmSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {spawnSync} from 'node:child_process';
import { blocking, increases, regressions } from '../../../scripts/ui-audit/ratchet.mjs';
import { scanStyles } from '../../../scripts/ui-audit/design-static.mjs';

test('counts can fall and a new violation cannot be offset by another scene improving', () => {
  expect(regressions({ focus: 1 }, { focus: 2 })).toEqual([]);
  expect(regressions({ focus: 3 }, { focus: 2 })).toEqual([{ rule: 'focus', count: 3, limit: 2 }]);
  const previous = { static: {}, scenes: { today: { focus: 2 }, calendar: { focus: 1 } } };
  const next = { static: {}, scenes: { today: { focus: 0 }, calendar: { focus: 2 } } };
  expect(increases(previous, next)).toEqual([{ scene: 'calendar', rule: 'focus', count: 2, limit: 1 }]);
  expect(increases(previous, { static: {}, scenes: { newRoute: { focus: 1 } } })).toEqual([
    { scene: 'newRoute', rule: 'focus', count: 1, limit: 0 },
  ]);
});

test('heuristic rules are reported, never enforced, while defect rules still block', () => {
  expect(['extraButtonStyles', 'nearMissKeylines', 'offScaleText'].map(blocking)).toEqual([false, false, false]);
  expect(['textBelowAA', 'shortTargets', 'actionColorEdge', 'rawHex', 'rawZIndex', 'unguardedHover'].map(blocking))
    .toEqual([true, true, true, true, true, true]);
  const previous = { static: {}, scenes: { today: { extraButtonStyles: 1, shortTargets: 1 } } };
  const next = { static: {}, scenes: { today: { extraButtonStyles: 3, shortTargets: 2 } } };
  expect(increases(previous, next)).toEqual([{ scene: 'today', rule: 'shortTargets', count: 2, limit: 1 }]);
});

test('detects raw values and unguarded hover while accepting role references and pointer guards', () => {
  const css = scanStyles('src/scene.css', `
    /* .a:hover { color: #fff; z-index: 100; } */
    :root { --color: #fff; background: url(#face); }
    .label:hover { z-index: 999; }
    @media (hover: hover) { .label:hover { z-index: var(--v7-z-modal); } }
    @media (hover:hover), (max-width: 500px) { .item:hover { color: var(--text); } }
  `);
  expect(css.rawHex.map(item => item.value)).toEqual(['#fff']);
  expect(css.rawZIndex.map(item => item.value)).toEqual(['999']);
  expect(css.unguardedHover.map(item => item.value)).toEqual(['.label:hover', '.item:hover']);
  expect(scanStyles('src/ui/v7/tokens.css', ':root{--token:#00ff00}').rawHex).toEqual([]);
  const catalogue = 'export const themes = [{preview: {page: "#EFF1F5"}}];';
  expect(scanStyles('src/styles/colourThemes.ts', catalogue).rawHex).toEqual([]);
  expect(scanStyles('src/scene.ts', catalogue).rawHex.map(item => item.value)).toEqual(['#EFF1F5']);

  const component = scanStyles('src/scene.tsx', `<div className="z-10 hover:bg-[#dedede]" style={{zIndex: 99}} />`);
  expect(component.rawHex.map(item => item.value)).toEqual(['#dedede']);
  expect(component.rawZIndex.map(item => item.value)).toEqual(['z-10', '99']);
  expect(component.unguardedHover.map(item => item.value)).toEqual(['hover:bg-[#dedede]']);
});

test('a missing comparison base fails and reaches the normal CI feedback artifact', () => {
  const dir=mkdtempSync(join(tmpdir(),'ui-ratchet-report-'));
  try {
    const result=spawnSync(process.execPath,['scripts/ui-audit/ratchet-files.mjs','compare','refs/heads/ui-audit-base-does-not-exist'],
      {encoding:'utf8',env:{...process.env,CI_JUNIT_DIR:dir}});
    expect(result.status).not.toBe(0);
    const report=new DOMParser().parseFromString(readFileSync(join(dir,'ui-audit-ratchet.xml'),'utf8'),'application/xml');
    expect(report.querySelector('parsererror')).toBeNull();
    expect(report.querySelector('testsuites')?.getAttribute('failures')).toBe('1');
    expect(report.querySelector('testcase')?.getAttribute('classname')).toBe('scripts/ui-audit/ratchet-files.mjs');
    expect(report.querySelector('failure')?.textContent).toMatch(/revision|unknown|ambiguous/i);
  } finally {rmSync(dir,{recursive:true,force:true});}
});
