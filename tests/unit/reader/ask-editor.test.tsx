import {act} from 'react';
import {createRoot} from 'react-dom/client';
import {QueryClient, QueryClientProvider} from '@tanstack/react-query';
import {expect, it, vi} from 'vitest';
import PassageEditor from '../../../src/features/reader/ask/PassageEditor';

const saves = vi.hoisted(() => ({card: vi.fn(async () => ({noteNo: 1}))}));
vi.mock('../../../src/features/reader/ask/savePassageCard', () => ({savePassageCard: saves.card}));
vi.mock('../../../src/features/reader/ask/passageMarks', () => ({savePassageMark: vi.fn()}));

it.each([
  {field: 'front', index: 0, limit: 1500, label: '1,500'},
  {field: 'back', index: 1, limit: 3000, label: '3,000'},
] as const)('keeps an oversized card $field editable, explains its limit and saves after shortening', async ({field, index, limit, label}) => {
  saves.card.mockClear();
  const long = '🌱'.repeat(limit + 1), shortened = '🌱'.repeat(limit);
  const front = field === 'front' ? long : 'Why does this follow?';
  const back = field === 'back' ? long : 'The winding count is constant.';
  const host = document.createElement('div');
  document.body.append(host);
  const root = createRoot(host);
  const client = new QueryClient();
  const onSave = vi.fn();
  try {
    await act(async () => root.render(<QueryClientProvider client={client}><PassageEditor owner="owner" book="book"
      projectSlug="algebra" onSave={onSave} edit={{kind: 'card', question: front, answer: back,
        passage: {sectionId: 'section', layer: 'original', anchor: {exact: 'A passage.', prefix: '', suffix: ''}}}}/>
    </QueryClientProvider>));
    const fields = host.querySelectorAll('textarea');
    expect(fields[index].value).toBe(long);
    expect(fields[index].getAttribute('aria-invalid')).toBe('true');
    expect(host.querySelector('[role="status"]')?.textContent).toBe(`Shorten the ${field} to ${label} characters before saving.`);
    expect(host.querySelector('button')!.disabled).toBe(true);
    await act(async () => {host.querySelector('form')!.dispatchEvent(new Event('submit', {bubbles: true, cancelable: true}));});
    expect(saves.card).not.toHaveBeenCalled();

    await act(async () => {
      Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, 'value')!.set!.call(fields[index], shortened);
      fields[index].dispatchEvent(new Event('input', {bubbles: true}));
    });
    expect(host.querySelector('button')!.disabled).toBe(false);
    expect(host.querySelector('[role="status"]')).toBeNull();
    await act(async () => host.querySelector('button')!.click());
    expect(saves.card).toHaveBeenCalledTimes(1);
    expect(saves.card).toHaveBeenCalledWith('owner', {projectSlug: 'algebra',
      front: field === 'front' ? shortened : front, back: field === 'back' ? shortened : back, type: 'basic', kind: 'other'});
    expect(onSave).toHaveBeenCalledWith('Card added to your Path.');
  } finally {
    await act(async () => root.unmount());
    client.clear();
    host.remove();
  }
});
