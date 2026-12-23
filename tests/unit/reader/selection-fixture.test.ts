import {it} from 'vitest';
import {collapseReaderChrome, select} from '../../e2e/reader/selection';
import {checkCollapsedViewport, checkLowerSelection, selectionLayouts} from './selection-fixture-cases';

it('keeps chrome collapsed when the reading viewport grows', async () => {
  await checkCollapsedViewport(collapseReaderChrome);
});

it.each(selectionLayouts)('$name', async layout => {
  await checkLowerSelection(select, layout);
});
