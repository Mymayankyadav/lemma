import {act} from 'react';
import {createRoot} from 'react-dom/client';
import {MemoryRouter} from 'react-router';
import {expect, it, vi} from 'vitest';
import ReaderReferenceLink from '../../../src/features/reader/tools/ReaderReferenceLink';

it('offers section-only references to the peek handler while preserving modified navigation', async () => {
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
  const target = {sectionId: 'stored-theorem'};
  const open = vi.fn(() => true);
  const node = document.createElement('div');
  const root = createRoot(node);
  try {
    await act(async () => root.render(<MemoryRouter>
      <ReaderReferenceLink book="book" target={target} layer="original" onReference={open}>Theorem 3.2</ReaderReferenceLink>
    </MemoryRouter>));
    const link = node.querySelector('a')!;
    await act(async () => link.dispatchEvent(new MouseEvent('click', {bubbles: true, cancelable: true})));
    expect(open).toHaveBeenCalledWith(target, 'original', link);
    open.mockClear();
    await act(async () => link.dispatchEvent(new MouseEvent('click', {bubbles: true, cancelable: true, ctrlKey: true})));
    expect(open).not.toHaveBeenCalled();
  } finally {
    await act(async () => root.unmount());
    vi.unstubAllGlobals();
  }
});
