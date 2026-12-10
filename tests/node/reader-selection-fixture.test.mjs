import {test} from 'node:test';
import {select} from '../e2e/reader/selection.ts';
import {checkLowerSelection, selectionLayouts} from '../unit/reader/selection-fixture-cases.ts';

for (const layout of selectionLayouts) test(layout.name, async () => {
  await checkLowerSelection(select, layout);
});
