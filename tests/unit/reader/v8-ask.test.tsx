import {act, useRef, useState} from 'react';
import {createRoot} from 'react-dom/client';
import {QueryClient, QueryClientProvider} from '@tanstack/react-query';
import {afterEach, beforeEach, expect, it, vi} from 'vitest';
import {AskSheet} from '../../../src/features/reader/ask/AskSheet';
import PassageActions from '../../../src/features/reader/ask/PassageActions';
import type {AskIntent} from '../../../src/features/reader/ask/model';
import {usePassageAsk} from '../../../src/features/reader/ask/usePassageAsk';

const server = vi.hoisted(() => ({
  ask: vi.fn(async () => 1),
  read: vi.fn(async () => []),
}));
vi.mock('../../../src/features/reader/ask/readerApi', () => ({askTurn: server.ask, readThread: server.read}));

const line = new DOMRect(50, 260, 180, 24);
const rangeRects = Object.getOwnPropertyDescriptor(Range.prototype, 'getClientRects');

beforeEach(() => {
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
  Object.defineProperty(Range.prototype, 'getClientRects', {configurable: true, value: () => [line]});
  vi.spyOn(HTMLElement.prototype, 'offsetWidth', 'get').mockImplementation(function (this: HTMLElement) {
    return this.classList.contains('reader-v8-selection-toolbar') ? 340 : 0;
  });
  vi.spyOn(HTMLElement.prototype, 'offsetHeight', 'get').mockImplementation(function (this: HTMLElement) {
    return this.classList.contains('reader-v8-selection-toolbar') ? 56 : 0;
  });
});

afterEach(() => {
  if (rangeRects) Object.defineProperty(Range.prototype, 'getClientRects', rangeRects);
  else Reflect.deleteProperty(Range.prototype, 'getClientRects');
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

async function mount(attached: boolean, handleLookup = true) {
  const change = vi.fn();
  const lookup = vi.fn(() => handleLookup);
  function Reader() {
    const root = useRef<HTMLDivElement>(null);
    const ask = usePassageAsk('owner', 'book', 'Topology', 'section', true, attached);
    const [draft, setDraft] = useState<{question: string; intent: AskIntent; range?: Range} | null>(null);
    return <div className="reader-view reader-v8" ref={root}>
      <div data-reader-scroll tabIndex={0}><article data-reader-passage="original" data-reader-page="7">
        <p>A compact set admits a finite subcover.</p>
      </article></div>
      <PassageActions root={root} section="section" v8 onEdit={change} onLookUp={handleLookup ? lookup : undefined}
        onAsk={(passage, question, intent, range) => {ask.pin(passage); setDraft({question, intent, range});}}/>
      <AskSheet open={!!draft} onClose={() => setDraft(null)} attached={attached} ask={ask}
        initialQuestion={draft?.question} initialIntent={draft?.intent} range={draft?.range}/>
    </div>;
  }
  const host = document.createElement('div');
  document.body.append(host);
  const root = createRoot(host);
  const client = new QueryClient({defaultOptions: {queries: {retry: false}}});
  await act(async () => {root.render(<QueryClientProvider client={client}><Reader/></QueryClientProvider>);});
  const button = (label: string) => Array.from(host.querySelectorAll<HTMLButtonElement>('button')).find(item => item.textContent === label)!;
  const viewport = new DOMRect(0, 0, 390, 844);
  for (const node of host.querySelectorAll<HTMLElement>('.reader-view, [data-reader-scroll]')) {
    vi.spyOn(node, 'getBoundingClientRect').mockReturnValue(viewport);
  }
  async function select() {
    const range = document.createRange();
    range.selectNodeContents(host.querySelector('article p')!);
    await act(async () => {
      const selection = document.getSelection()!;
      selection.removeAllRanges();
      selection.addRange(range);
      document.dispatchEvent(new Event('selectionchange'));
    });
    return host.querySelector<HTMLElement>('[aria-label="Selected passage actions"]')!;
  }
  return {host, button, select, change, lookup, async cleanup() {
    await act(async () => {root.unmount();});
    client.clear();
    host.remove();
    document.getSelection()?.removeAllRanges();
  }};
}

it('puts all five actions above the selection and opens Ask or Explain without sending', async () => {
  const reader = await mount(true);
  const {host, button, select, change, lookup} = reader;
  try {
    const toolbar = await select();
    expect(Array.from(toolbar.querySelectorAll('button, a'), action => action.textContent))
      .toEqual(['Ask', 'Explain', 'Look up', 'Highlight', 'Make a card']);
    expect(toolbar.hasAttribute('data-positioned')).toBe(true);
    expect(Number.parseFloat(toolbar.style.top) + 56).toBeLessThan(line.top);
    document.dispatchEvent(new KeyboardEvent('keydown', {key: 'F10', shiftKey: true}));
    expect(document.activeElement).toBe(button('Ask'));

    await act(async () => {button('Ask').click();});
    expect(host.querySelector('dialog')?.dataset.v8Detent).toBe('half');
    expect(host.querySelector('dialog blockquote')?.textContent).toBe('A compact set admits a finite subcover.');
    expect(host.querySelector<HTMLInputElement>('dialog input')?.value).toBe('');
    expect(button('Send').disabled).toBe(true);
    expect(server.ask).not.toHaveBeenCalled();
    await act(async () => {button('Back to reading').click();});

    await select();
    await act(async () => {button('Explain').click();});
    const input = host.querySelector<HTMLInputElement>('dialog input')!;
    expect(input.value).toBe('Explain this passage.');
    await act(async () => {button('Show a worked case').click();});
    expect(input.value).toBe('Show a worked case');
    expect(server.ask).not.toHaveBeenCalled();
    await act(async () => {button('Send').click();});
    expect(server.ask).toHaveBeenCalledExactlyOnceWith('owner', expect.objectContaining({patch: expect.objectContaining({
      question: 'Show a worked case', anchor: expect.objectContaining({exact: 'A compact set admits a finite subcover.', page: 7}),
    })}), 'example');
    await act(async () => {button('Back to reading').click();});

    await select();
    await act(async () => {button('Highlight').click();});
    await select();
    await act(async () => {button('Make a card').click();});
    expect(change.mock.calls.map(([, action]) => action)).toEqual(['highlight', 'card']);
    const lookUp = (await select()).querySelector<HTMLAnchorElement>('a')!;
    await act(async () => {lookUp.click();});
    expect(lookup).toHaveBeenCalledExactlyOnceWith(lookUp.href);
    expect(new URL(lookUp.href).searchParams.get('search')).toBe('A compact set admits a finite subcover.');
    expect(server.ask).toHaveBeenCalledTimes(1);
  } finally {
    await reader.cleanup();
  }
});

it('moves an obscured selection just above Ask and restores its previous scroll position', async () => {
  vi.spyOn(HTMLDialogElement.prototype, 'getBoundingClientRect').mockReturnValue(new DOMRect(0, 390, 390, 454));
  const reader = await mount(true);
  const scroller = reader.host.querySelector<HTMLElement>('[data-reader-scroll]')!;
  scroller.scrollTop = 200;
  Object.defineProperties(scroller, {scrollHeight: {value: 1800}, clientHeight: {value: 844}});
  Object.defineProperty(Range.prototype, 'getBoundingClientRect', {configurable: true,
    value: () => new DOMRect(50, 700 - scroller.scrollTop, 180, 24)});
  try {
    await reader.select();
    await act(async () => {reader.button('Ask').click();});
    expect(scroller.scrollTop).toBe(342);
    await act(async () => {reader.button('Back to reading').click();});
    expect(scroller.scrollTop).toBe(200);
  } finally {
    Reflect.deleteProperty(Range.prototype, 'getBoundingClientRect');
    await reader.cleanup();
  }
});

it('offers the normal lookup link and opens a detached Claude question only on its send button', async () => {
  const external = vi.spyOn(window, 'open').mockReturnValue(null);
  const reader = await mount(false, false);
  const {button, select} = reader;
  try {
    const link = (await select()).querySelector<HTMLAnchorElement>('a')!;
    expect(link.target).toBe('_blank');
    expect(link.dataset.browserFrom).toBe('reader');
    expect(link.protocol).toBe('https:');
    await act(async () => {button('Explain').click();});
    expect(external).not.toHaveBeenCalled();
    await act(async () => {button('Open Claude').click();});
    expect(server.ask).not.toHaveBeenCalled();
    expect(external).toHaveBeenCalledTimes(1);
    const destination = new URL(external.mock.calls[0][0] as string);
    expect(destination.hostname).toBe('claude.ai');
    expect(destination.searchParams.get('q')).toContain('A compact set admits a finite subcover.');
  } finally {
    await reader.cleanup();
  }
});
