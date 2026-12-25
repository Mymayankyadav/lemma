import {act} from 'react';
import {createRoot} from 'react-dom/client';
import {expect, it} from 'vitest';
import {Bar} from '../../../src/ui/line';

(globalThis as {IS_REACT_ACT_ENVIRONMENT?: boolean}).IS_REACT_ACT_ENVIRONMENT = true;

it('refits a fixed-width bar when the text size changes without resizing the field', async () => {
  const html = document.documentElement;
  const before = html.style.fontSize;
  const host = document.createElement('div');
  document.body.append(host);
  const root = createRoot(host);
  try {
    html.style.fontSize = '16px';
    act(() => root.render(<Bar onMark={() => {}} ownPage placeholder="Add to today"/>));
    const bar = host.querySelector('.ln-bar')!;
    const field = host.querySelector<HTMLElement>('.ln-bar-field')!;
    Object.defineProperty(field, 'clientWidth', {value: 164});
    expect(bar.hasAttribute('data-large')).toBe(false);
    expect(field.textContent).toBe('Add to today');
    await act(async () => { html.style.fontSize = '32px'; });
    expect(bar.hasAttribute('data-large')).toBe(true);
    expect(field.textContent).toBe('Add');
    expect(field.getAttribute('aria-label')).toBe('Add to today');
    await act(async () => { html.style.fontSize = '16px'; });
    expect(bar.hasAttribute('data-large')).toBe(false);
    expect(field.textContent).toBe('Add to today');
  } finally {
    act(() => root.unmount());
    host.remove();
    html.style.fontSize = before;
  }
});
