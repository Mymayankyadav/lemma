import {act, useRef} from 'react';
import {createRoot} from 'react-dom/client';
import {QueryClient, QueryClientProvider} from '@tanstack/react-query';
import {expect, it, vi} from 'vitest';
import PassageActions from '../../../src/features/reader/ask/PassageActions';
import {usePassageAsk, type PassageAsk} from '../../../src/features/reader/ask/usePassageAsk';

const server = vi.hoisted(() => ({ask: vi.fn(), read: vi.fn(async () => [])}));
vi.mock('../../../src/features/reader/ask/readerApi', () => ({askTurn: server.ask, readThread: server.read}));

it('keeps the first pin while sending, visibly prevents a second action, then accepts its own anchor', async () => {
  let complete!: (version: number) => void;
  server.ask.mockImplementationOnce(() => new Promise(resolve => {complete = resolve;})).mockResolvedValueOnce(1);
  let ask!: PassageAsk;
  function Harness() {
    const root = useRef<HTMLDivElement>(null);
    ask = usePassageAsk('owner', 'book', 'Book', 'section', true, true);
    return <div ref={root}>
      <article data-reader-passage="original"><p>First passage.</p><p>Second passage.</p></article>
      <PassageActions root={root} section="section" sending={ask.sending}
        onAsk={ask.pinAndSend} onEdit={() => {}}/>
    </div>;
  }
  const host = document.createElement('div');
  document.body.append(host);
  const root = createRoot(host);
  const client = new QueryClient({defaultOptions: {queries: {retry: false}}});
  const select = async (index: number) => act(async () => {
    const range = document.createRange();
    range.selectNodeContents(host.querySelectorAll('article p')[index]);
    document.getSelection()?.removeAllRanges();
    document.getSelection()?.addRange(range);
    document.dispatchEvent(new Event('selectionchange'));
  });
  const action = (label: string) => [...host.querySelectorAll('button')].find(button => button.textContent === label)!;
  try {
    await act(async () => root.render(<QueryClientProvider client={client}><Harness/></QueryClientProvider>));
    await select(0);
    await act(async () => action('Explain').click());
    expect(ask.pinned?.anchor.exact).toBe('First passage.');
    await select(1);
    for (const label of ['Explain', 'Example', 'Visualise', 'Quiz me']) expect(action(label).disabled).toBe(true);
    expect(host.querySelector('[role="status"]')?.textContent).toContain('Wait before asking about another passage');
    await act(async () => action('Example').click());
    expect(server.ask).toHaveBeenCalledTimes(1);
    expect(ask.pinned?.anchor.exact).toBe('First passage.');
    await act(async () => {complete(1);});
    await vi.waitFor(() => expect(action('Example').disabled).toBe(false));
    await act(async () => action('Example').click());
    expect(server.ask).toHaveBeenCalledTimes(2);
    expect(server.ask.mock.calls.map(([, command, intent]) => ({anchor: command.patch.anchor.exact, intent})))
      .toEqual([{anchor: 'First passage.', intent: 'explain'}, {anchor: 'Second passage.', intent: 'example'}]);
    expect(ask.pinned?.anchor.exact).toBe('Second passage.');
  } finally {
    await act(async () => root.unmount());
    client.clear();
    host.remove();
    document.getSelection()?.removeAllRanges();
    server.ask.mockReset();
  }
});
