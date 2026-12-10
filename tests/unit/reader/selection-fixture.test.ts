import {it} from 'vitest';
import {select} from '../../e2e/reader/selection';
import {checkLowerSelection, selectionLayouts} from './selection-fixture-cases';

it.each(selectionLayouts)('$name', async layout => {
  await checkLowerSelection(select, layout);
});
