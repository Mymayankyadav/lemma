import { expect, test } from 'vitest';
import { increases, regressions } from '../../../scripts/ui-audit/ratchet.mjs';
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

  const component = scanStyles('src/scene.tsx', `<div className="z-10 hover:bg-[#dedede]" style={{zIndex: 99}} />`);
  expect(component.rawHex.map(item => item.value)).toEqual(['#dedede']);
  expect(component.rawZIndex.map(item => item.value)).toEqual(['z-10', '99']);
  expect(component.unguardedHover.map(item => item.value)).toEqual(['hover:bg-[#dedede]']);
});
