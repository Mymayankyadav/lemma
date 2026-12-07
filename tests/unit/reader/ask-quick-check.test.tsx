import { act } from 'react';
import { createRoot } from 'react-dom/client';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { expect, it, vi } from 'vitest';
import { LemmaError } from '../../../src/data/api';
import type { ReaderCheck, ReaderCheckAnswer, ReaderCommand } from '../../../src/data/reader';
import PassageQuickCheck from '../../../src/features/reader/ask/QuickCheck';

const server = vi.hoisted(() => ({ read: vi.fn(), write: vi.fn() }));
vi.mock('../../../src/features/reader/ask/readerApi', () => ({
  readCheckAnswers: server.read,
  writeReaderCommand: server.write,
  readerIdentity: (owner: string) => ({ key: owner, verify() {} }),
}));

it('replays a lost quick-check save with its original version and displays the current answer', async () => {
  const check: ReaderCheck = {
    id: 'check', source_id: 'book', section_id: 'section', plan_id: null, block_id: null, version: 2,
    questions: [{
      id: 'question', kind: 'mcq', options: ['At a crossing', 'At any point'], answer: 'At a crossing',
      prompt: 'When can the count change?', explanation: 'The count is constant inside a region.',
      anchor: { exact: 'the winding count', prefix: '', suffix: '' },
    }],
  };
  let saved: ReaderCheckAnswer[] = [];
  server.read.mockImplementation(async () => saved);
  server.write.mockRejectedValueOnce(new LemmaError('server', 'The reply was lost.'))
    .mockImplementationOnce(async (_owner: string, command: ReaderCommand) => ({
      status: 'ok', operationId: command.operationId, actionNo: 3, changed: [{ id: 'answer', version: 4 }],
    }));
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  const host = document.createElement('div');
  document.body.append(host);
  const root = createRoot(host);
  try {
    await act(async () => root.render(<QueryClientProvider client={client}>
      <PassageQuickCheck owner="owner" check={check}/>
    </QueryClientProvider>));
    await vi.waitFor(() => expect(host.querySelector('h2')?.textContent).toBe('Quick check'));
    await act(async () => host.querySelector<HTMLInputElement>('input[value="At a crossing"]')!.click());
    const submit = host.querySelector('button')!;
    await act(async () => submit.click());
    expect(submit.textContent).toBe('Retry answer');
    const first = server.write.mock.calls[0];
    expect(first).toEqual(['owner', expect.objectContaining({
      resource: 'reader_check_answers', expectedVersion: 0, operation: 'answer',
      target: { source_id: 'book', check_id: 'check', question_id: 'question' }, patch: { answer: 'At a crossing' },
    })]);

    saved = [{ id: 'answer', source_id: 'book', check_id: 'check', question_id: 'question', answer: 'At any point', version: 5 }];
    await act(async () => submit.click());
    expect(server.write.mock.calls).toEqual([first, first]);
    await vi.waitFor(() => expect(host.querySelector('[aria-live]')?.textContent)
      .toBe('Incorrect. The count is constant inside a region.'));
    expect(host.querySelector<HTMLInputElement>('input:checked')?.value).toBe('At any point');
  } finally {
    await act(async () => root.unmount());
    client.clear();
    host.remove();
  }
});
