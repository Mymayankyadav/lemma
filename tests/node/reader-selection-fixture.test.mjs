import {test} from 'node:test';
import {collapseReaderChrome, select} from '../e2e/reader/selection.ts';
import {checkCollapsedViewport, checkLowerSelection, selectionLayouts} from '../unit/reader/selection-fixture-cases.ts';

test('keeps chrome collapsed when the reading viewport grows', async () => {
  await checkCollapsedViewport(collapseReaderChrome);
});

for (const layout of selectionLayouts) test(layout.name, async () => {
  await checkLowerSelection(select, layout);
});
