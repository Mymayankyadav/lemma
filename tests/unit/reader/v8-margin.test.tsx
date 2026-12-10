import {act, useState} from 'react';
import {createRoot} from 'react-dom/client';
import {QueryClient, QueryClientProvider} from '@tanstack/react-query';
import {MemoryRouter} from 'react-router';
import {expect, it, vi} from 'vitest';
import {selectedPassage} from '../../../src/features/reader/ask/anchors';
import {MarginAnswers} from '../../../src/features/reader/ask/MarginAnswers';
import {AskSheet} from '../../../src/features/reader/ask/AskSheet';
import {groupTurns, turnPassage, type PassageTurn, type Passage} from '../../../src/features/reader/ask/model';
import type {PassageAsk} from '../../../src/features/reader/ask/usePassageAsk';
import {indexSections, type ReadingSection} from '../../../src/features/reader/shared/readingModel';

const section: ReadingSection = {
  id: 'section', parentId: null, ord: 1, kind: 'section', title: 'Compactness', label: '2', pageFrom: 7, pageTo: 7, minutes: {},
};
const index = indexSections([section]);
const paragraphs = <>
  <p>First mention of <strong data-line="first">a finite subcover</strong> in the definition.</p>
  <p>Second mention of <strong data-line="second">a finite subcover</strong> in the proof.</p>
</>;

it('keeps a saved answer on the same occurrence through reflow and exposes the answer actions', async () => {
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
  const observers = new Set<{
    notify: () => void; elements: Set<Element>;
  }>();
  class ReaderResizeObserver {
    elements = new Set<Element>();
    notify: () => void;
    constructor(callback: () => void) {this.notify = callback; observers.add(this);}
    observe(element: Element) {this.elements.add(element);}
    disconnect() {observers.delete(this);}
  }
  vi.stubGlobal('ResizeObserver', ReaderResizeObserver);
  vi.stubGlobal('matchMedia', () => ({matches: false, addEventListener() {}, removeEventListener() {}}));
  const rangeRects = Object.getOwnPropertyDescriptor(Range.prototype, 'getClientRects');
  let secondTop = 230;
  Object.defineProperty(Range.prototype, 'getClientRects', {configurable: true, value(this: Range) {
    const node = this.startContainer.parentElement?.closest<HTMLElement>('[data-line]');
    return [new DOMRect(60, node?.dataset.line === 'second' ? secondTop : 71, 110, 19)];
  }});

  const host = document.createElement('div');
  document.body.append(host);
  const root = createRoot(host);
  const client = new QueryClient({defaultOptions: {queries: {retry: false}}});
  const edit = vi.fn();
  const followUp = vi.fn();
  const send = vi.fn();
  const ask: PassageAsk = {
    pinned: null, pin: vi.fn(), pinAndSend: vi.fn(), retry: vi.fn(), send, threads: new Map(),
    sending: false, restoringPassage: false, loading: false, unavailable: false, fallback: null, error: null,
  };

  function Answers({prefix}: {prefix: boolean}) {
    const [composer, setComposer] = useState(false);
    const [answerRequest, setAnswerRequest] = useState<{passage: Passage; id: number} | null>(null);
    return <><button type="button" onClick={() => setComposer(true)}>Open saved Ask</button>
      <AskSheet open={composer} onClose={() => setComposer(false)} ask={ask} attached
        onViewAnswer={passage => setAnswerRequest({passage, id: 1})}/>
      <div className="reader-v8-margin-layout">
        <article data-reader-passage="original" data-reader-page="7">
          {prefix && <p>Additional context before the previously selected passage.</p>}{paragraphs}
        </article>
        <MarginAnswers owner="owner" book="book" pdf section={section} index={index}
          layer="original" ask={ask} edit={edit} onFollowUp={followUp} answerRequest={answerRequest}/>
      </div></>;
  }
  function render(prefix = false) {
    return root.render(<MemoryRouter><QueryClientProvider client={client}>
      <Answers prefix={prefix}/>
    </QueryClientProvider></MemoryRouter>);
  }

  try {
    await act(async () => {render();});
    const selected = document.createRange();
    selected.selectNodeContents(host.querySelector('[data-line="second"]')!);
    const passage = selectedPassage(host, selected, section.id)!;
    const turn: PassageTurn = {
      id: 'answer', source_id: 'book', version: 2, section_id: section.id, layer: passage.layer,
      anchor: passage.anchor, question: 'Why is it finite?', state: 'answered', answer: 'Compactness gives a finite subcover.',
      answer_refs: [{kind: 'page', page: 7}], figure_id: null, check_id: null, requested_at: '2026-12-08T10:00:00Z',
    };
    ask.threads = groupTurns([turn]);
    await act(async () => {render();});
    const column = host.querySelector<HTMLElement>('[aria-label="Margin answers"]')!;
    const note = column.querySelector<HTMLElement>('.reader-v8-margin-note')!;
    const marker = host.querySelector<HTMLButtonElement>('.reader-v8-answer-marker')!;
    expect(note.style.marginBlockStart).toBe('230px');
    expect(marker.style.top).toBe('218px');
    expect(marker.getAttribute('aria-label')).toContain('1 passage answer: a finite subcover');
    expect(note.textContent).toContain('Written by Claude');
    expect(note.querySelector('nav a')?.textContent).toBe('p. 7');
    expect(note.querySelector('nav a')?.getAttribute('href')).toContain('page=7');

    // The stored offset is now out of date. Resize also moves the matching DOM range.
    secondTop = 352;
    await act(async () => {render(true);});
    await act(async () => {
      for (const observer of observers) {
        if (observer.elements.has(host.querySelector('.reader-v8-margin-layout')!)) observer.notify();
      }
      await new Promise<void>(resolve => requestAnimationFrame(() => resolve()));
    });
    expect(note.style.marginBlockStart).toBe('352px');
    expect(marker.style.top).toBe('340px');

    await act(async () => {marker.click();});
    const sheet = host.querySelector<HTMLDialogElement>('dialog')!;
    expect(sheet.open).toBe(true);
    expect(sheet.textContent).toContain('Compactness gives a finite subcover.');
    const action = (label: string) => Array.from(sheet.querySelectorAll('button')).find(button => button.textContent === label)!;
    await act(async () => {action('Follow up').click();});
    expect(followUp).toHaveBeenCalledExactlyOnceWith(turnPassage(turn));
    expect(send).not.toHaveBeenCalled();
    for (const label of ['Save as note', 'Make a card']) {
      await act(async () => {marker.click();});
      const button = Array.from(host.querySelectorAll<HTMLButtonElement>('dialog button')).find(item => item.textContent === label)!;
      await act(async () => {button.click();});
    }
    expect(edit.mock.calls).toEqual([
      [{kind: 'note', passage: turnPassage(turn), answer: turn.answer}],
      [{kind: 'card', passage: turnPassage(turn), question: turn.question, answer: turn.answer}],
    ]);
    ask.pinned = passage;
    await act(async () => {render(true); host.querySelector<HTMLButtonElement>('button')!.click();});
    const returnToAnswer = [...host.querySelectorAll<HTMLButtonElement>('dialog button')]
      .find(button => button.textContent === 'Return to the passage and answer')!;
    await act(async () => returnToAnswer.click());
    expect(host.querySelector('dialog[open] h2')?.textContent).toBe('Passage answer');
    expect(host.querySelector('dialog[open]')?.textContent).toContain('Compactness gives a finite subcover.');
    expect(send).not.toHaveBeenCalled();
  } finally {
    await act(async () => {root.unmount();});
    client.clear();
    host.remove();
    if (rangeRects) Object.defineProperty(Range.prototype, 'getClientRects', rangeRects);
    else Reflect.deleteProperty(Range.prototype, 'getClientRects');
    vi.unstubAllGlobals();
  }
});
