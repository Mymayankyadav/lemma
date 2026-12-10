import {act} from 'react';
import {createRoot} from 'react-dom/client';
import {MemoryRouter, useLocation} from 'react-router';
import {expect, it, vi} from 'vitest';
import type {ReaderCheck, ReaderCheckAnswer, ReaderCommand, ReaderQuestion} from '../../../../src/data/reader';
import {QuickCheck} from '../../../../src/features/reader/plan/QuickCheck';
import {createPlanCommands} from '../../../../src/features/reader/plan/planCommands';
import {
  cacheCheckAnswer, canSaveCheckAnswer, isCheckAnswerCorrect, makeCheckParagraphLinks, type CheckAnswer,
} from '../../../../src/features/reader/plan/quickCheckModel';
import type {ReaderBlock} from '../../../../src/reader/doc';
import {DocumentBuilder, plainText} from '../../../../src/reader/doc/document';
import {buildLatex} from '../../../../src/reader/doc/latex';
import {buildMarkdown} from '../../../../src/reader/doc/markdown';

const anchor = {exact: 'the origin', prefix: 'Keep', suffix: 'outside the curve.'};
const base = {anchor, explanation: 'The origin must be outside the curve.'};
const one = {...base, id: 'one', kind: 'mcq', prompt: 'Which choice works?', options: ['A', 'B'], answer: 'A'} satisfies ReaderQuestion;
const several = {...base, id: 'several', kind: 'msq', prompt: 'Which conditions hold?', options: ['A', 'B', 'C'], answer: ['A', 'C']} satisfies ReaderQuestion;
const short = {...base, id: 'short', kind: 'short', prompt: 'What is the term?', options: ['A', 'B'], answer: 'café au lait'} satisfies ReaderQuestion;

const p = (id: string, text: string, page?: number): ReaderBlock => ({type: 'paragraph', id, content: [{type: 'text', text}], page});

it('validates answer shapes and grades an unordered selection or normalized short answer', () => {
  expect(canSaveCheckAnswer(one, 'A')).toBe(true);
  expect(canSaveCheckAnswer(one, ['A'])).toBe(false);
  expect(canSaveCheckAnswer(one, 'missing')).toBe(false);
  expect(isCheckAnswerCorrect(one, 'A')).toBe(true);
  expect(isCheckAnswerCorrect(one, 'B')).toBe(false);

  expect(canSaveCheckAnswer(several, ['C', 'A'])).toBe(true);
  expect(canSaveCheckAnswer(several, ['A', 'A'])).toBe(false);
  expect(canSaveCheckAnswer(several, [])).toBe(false);
  expect(isCheckAnswerCorrect(several, ['C', 'A'])).toBe(true);
  expect(isCheckAnswerCorrect(several, ['A'])).toBe(false);
  expect(isCheckAnswerCorrect(several, ['A', 'B', 'C'])).toBe(false);

  expect(canSaveCheckAnswer(short, ' \t ')).toBe(false);
  expect(isCheckAnswerCorrect(short, ' cafe\u0301  au lait ')).toBe(true);
  expect(isCheckAnswerCorrect({...short, answer: 'x'}, 'X')).toBe(false);
});

it('finds a contextual quote in the exact nested paragraph across multiple sections', () => {
  const link = makeCheckParagraphLinks('book', [
    {sectionId: 'first', blocks: [p('other', 'Place the origin inside the curve.')]},
    {sectionId: 'second', blocks: [{type: 'proof', id: 'proof', blocks: [p('tested', 'Keep the origin outside the curve.')]}]},
  ]);
  expect(link(one)).toBe('/read/book/second?layer=original&anchor=tested');
  expect(link({...one, anchor: {...anchor, exact: 'a removed sentence'}})).toBeNull();
});

it('resolves source formatting against the exact rendered paragraph and keeps math subscripts', () => {
  const link = makeCheckParagraphLinks('book', [{sectionId: 'section', blocks: [
    {type: 'paragraph', id: 'index', content: [{type: 'text', text: 'The '},
      {type: 'strong', content: [{type: 'text', text: 'index'}]}, {type: 'text', text: ' of '},
      {type: 'math', tex: 'z'}, {type: 'text', text: ' is 2.'}]},
    p('subscript', 'The value of x_1 is A_B.'),
  ]}]);
  expect(link({...one, anchor: {exact: 'The **index** of $z$ is 2.', prefix: '', suffix: ''}}))
    .toBe('/read/book/section?layer=original&anchor=index');
  expect(link({...one, anchor: {exact: 'The _value_ of **$x_1$** is $A_B$.', prefix: '', suffix: ''}}))
    .toBe('/read/book/section?layer=original&anchor=subscript');
});

it('uses the reader parser for a connector quote with a parenthesized URL or padded code', () => {
  const link = makeCheckParagraphLinks('book', [{sectionId: 'section', blocks: [
    p('definition', 'See the definition for details.'), p('run', 'Run check.'),
  ]}]);
  expect(link({...one, anchor: {exact: 'See [the definition](<https://en.wikipedia.org/wiki/Ring_(mathematics)>) for details.', prefix: '', suffix: ''}}))
    .toBe('/read/book/section?layer=original&anchor=definition');
  expect(link({...one, anchor: {exact: 'Run ` check `.', prefix: '', suffix: ''}}))
    .toBe('/read/book/section?layer=original&anchor=run');
});

it('keeps a literal price and Windows path in prose when another price spells out the dollar escape', () => {
  const exact = String.raw`A $25 copy needs \textbf{a note} at C:\Reader. The label is \$25.`;
  const builder = new DocumentBuilder('markdown');
  buildMarkdown(String.raw`A $25 copy needs **a note** at C:\Reader. The label is \$25.`, builder);
  const blocks = builder.finish().sections.flatMap(section => section.blocks);
  const link = makeCheckParagraphLinks('book', [{sectionId: 'section', source: exact, blocks}]);
  expect(link({...one, anchor: {exact, prefix: '', suffix: '', start: 0, end: [...exact].length}}))
    .toBe('/read/book/section?layer=original&anchor=block-1');
});

it.each([
  ['Read [the proof][proof].', '[proof]: https://example.invalid/proof'],
  ['Read [the proof][].', '[the proof]: https://example.invalid/proof'],
  ['Read [the proof].', '[the proof]: https://example.invalid/proof'],
])('resolves a quoted reference link using definitions from its source section (%s)', (exact, definition) => {
  const source = exact + '\n\n' + definition;
  const builder = new DocumentBuilder('markdown');
  buildMarkdown(source, builder);
  const blocks = builder.finish().sections.flatMap(section => section.blocks);
  const otherSource = 'Read the proof.';
  const link = makeCheckParagraphLinks('book', [
    {sectionId: 'other', source: otherSource, blocks: [p('other-proof', otherSource)]},
    {sectionId: 'section', source, blocks},
  ]);
  expect(link({...one, anchor: {exact, prefix: '', suffix: ''}})).toBe('/read/book/section?layer=original&anchor=block-1');
});

it('uses source definitions in the prefix and suffix of a duplicated quote', () => {
  const source = [
    'Use [Case A][case]. A useful fact. See [Example A][example].',
    'Use [Case B][case]. A useful fact. See [Example B][example].',
    '[case]: https://example.invalid/case\n[example]: https://example.invalid/example',
  ].join('\n\n');
  const builder = new DocumentBuilder('markdown');
  buildMarkdown(source, builder);
  const blocks = builder.finish().sections.flatMap(section => section.blocks);
  const link = makeCheckParagraphLinks('book', [{sectionId: 'section', source, blocks}]);
  const quote = {exact: 'A useful fact.', prefix: '', suffix: ''};
  const second = '/read/book/section?layer=original&anchor=block-2';
  expect(link({...one, anchor: quote})).toBeNull();
  expect(link({...one, anchor: {...quote, prefix: 'Use [Case B][case].'}})).toBe(second);
  expect(link({...one, anchor: {...quote, suffix: 'See [Example B][example].'}})).toBe(second);
});

it('matches an entity-bearing reference quote without treating inherited definitions as reader blocks', () => {
  const exact = 'Read [Caf&eacute;][proof].';
  const definition = '[proof]: https://example.invalid/proof';
  const source = ['[unused]: https://example.invalid/unused', exact, definition].join('\n\n');
  const builder = new DocumentBuilder('markdown');
  buildMarkdown(source, builder);
  const blocks = builder.finish().sections.flatMap(section => section.blocks);
  expect(blocks.map(block => 'content' in block ? plainText(block.content) : '')).toEqual(['Read Café.']);
  const link = makeCheckParagraphLinks('book', [{sectionId: 'section', source, blocks}]);
  expect(link({...one, anchor: {exact, prefix: '', suffix: ''}}))
    .toBe('/read/book/section?layer=original&anchor=block-1');
  expect(link({...one, anchor: {exact: definition, prefix: '', suffix: ''}})).toBeNull();
});

it('identifies the Markdown footnote by source key before a fragment can renumber it', () => {
  const first = 'A useful fact.[^first]';
  const second = 'A useful fact.[^other]';
  const source = `${first}\n\n${second}\n\n[^first]: The first note.\n[^other]: The other note.`;
  const builder = new DocumentBuilder('markdown');
  buildMarkdown(source, builder);
  const blocks = builder.finish().sections.flatMap(section => section.blocks);
  const link = makeCheckParagraphLinks('book', [{sectionId: 'section', source, blocks}]);
  const quote = {exact: second, prefix: '', suffix: ''};
  const target = '/read/book/section?layer=original&anchor=block-2';
  expect(link({...one, anchor: quote})).toBe(target);
  expect(link({...one, anchor: {...quote, start: 0, end: first.length}})).toBe(target);
  expect(link({...one, anchor: {...quote, exact: 'A useful fact.2'}})).toBe(target);
});

it('links raw LaTeX cross-references and raw quote context to their actual Reader paragraphs', () => {
  const raw = [String.raw`Compare \autoref{sec:lemma} for the proof.`,
    String.raw`Compare \ref{sec:lemma} for the proof.`, String.raw`Compare \eqref{eq:energy} for the proof.`];
  const suffix = String.raw`See \autoref{sec:lemma}.`;
  const source = [...raw, String.raw`A useful fact. See \autoref{sec:other}.`, 'A useful fact. ' + suffix].join('\n\n');
  const builder = new DocumentBuilder('latex');
  buildLatex(builder, String.raw`\begin{document}
\section{Background}
\subsection{Lemma}\label{sec:lemma}
\begin{equation}\label{eq:energy} E=mc^2\end{equation}
\subsection{Other}\label{sec:other}
\section{Examples}
` + source + '\n\\end{document}', 'book.tex');
  const blocks = builder.finish().sections.find(section => section.title === 'Examples')!.blocks;
  const paragraphs = blocks.filter(block => block.type === 'paragraph');
  expect(paragraphs.map(block => plainText(block.content))).toEqual([
    'Compare Section 1.1 for the proof.', 'Compare 1.1 for the proof.', 'Compare (1) for the proof.',
    'A useful fact. See Section 1.2.', 'A useful fact. See Section 1.1.',
  ]);
  const resolve = makeCheckParagraphLinks('book', [{sectionId: 'examples', source, blocks}]);
  const path = (index: number) => '/read/book/examples?layer=original&anchor=' + paragraphs[index].id;
  for (const [index, exact] of raw.entries()) {
    const start = [...source.slice(0, source.indexOf(exact))].length;
    expect(resolve({...one, anchor: {exact, prefix: '', suffix: '', start, end: start + [...exact].length}})).toBe(path(index));
  }
  expect(resolve({...one, anchor: {exact: 'Compare Section 1.1 for the proof.', prefix: '', suffix: ''}})).toBe(path(0));
  expect(resolve({...one, anchor: {exact: 'A useful fact.', prefix: '', suffix}})).toBe(path(4));
});

it('does not replace a newer wrong answer with a correct answer from an older operation receipt', () => {
  const newer: ReaderCheckAnswer = {id: 'answer', source_id: 'book', check_id: 'check', question_id: one.id, version: 9, answer: 'B'};
  const previous = [newer];
  const replay = cacheCheckAnswer(previous, {...newer, version: 7, answer: 'A'});
  expect(replay).toBe(previous);
  expect(isCheckAnswerCorrect(one, replay[0].answer)).toBe(false);
  expect(cacheCheckAnswer(previous, {...newer, version: 10, answer: 'A'})[0].answer).toBe('A');
});

it('links to the paragraph when a heading repeats its quote, including across layers', () => {
  const heading: ReaderBlock = {id: 'heading', type: 'heading', level: 1, content: [{type: 'text', text: 'Compactness'}]};
  const paragraph = p('paragraph', 'Compactness gives a finite subcover.');
  const question = {...one, anchor: {exact: 'Compactness', prefix: '', suffix: ''}};
  const sameLayer = makeCheckParagraphLinks('book', [{sectionId: 'section', layer: 'crash', blocks: [heading, paragraph]}], 'crash');
  expect(sameLayer(question)).toBe('/read/book/section?layer=crash&anchor=paragraph');
  const acrossLayers = makeCheckParagraphLinks('book', [
    {sectionId: 'section', layer: 'crash', blocks: [heading]}, {sectionId: 'section', blocks: [paragraph]},
  ], 'crash');
  expect(acrossLayers(question)).toBe('/read/book/section?layer=original&anchor=paragraph');
});

it('uses page and Unicode offset to select the cited paragraph and leaves ambiguous quotes unresolved', () => {
  const link = makeCheckParagraphLinks('book', [{sectionId: 'section', blocks: [
    p('first', '𝑥 Term.', 3), p('second', '𝑥 Term.', 4),
  ]}]);
  const quote = {exact: 'Term', prefix: '', suffix: ''};
  expect(link({...one, anchor: quote})).toBeNull();
  expect(link({...one, anchor: {...quote, page: 4}})).toBe('/read/book/section?layer=original&anchor=second');
  expect(link({...one, anchor: {...quote, start: 10, end: 14}})).toBe('/read/book/section?layer=original&anchor=second');
});

it.each(['Use **compactness** here.', 'Use compactness here.'])(
  'matches the raw Markdown Unicode offset of the second paragraph for %s', exact => {
    const before = '🧠 Review first.\n\n' + exact + '\n\n';
    const source = before + exact;
    const builder = new DocumentBuilder('markdown');
    buildMarkdown(source, builder);
    const blocks = builder.finish().sections.flatMap(section => section.blocks);
    const link = makeCheckParagraphLinks('book', [{sectionId: 'section', layer: 'crash', source, blocks}], 'crash');
    const start = [...before].length;
    const quote = {exact, prefix: '', suffix: ''};
    expect(link({...one, anchor: {...quote, start, end: start + [...exact].length}}))
      .toBe('/read/book/section?layer=crash&anchor=' + blocks.at(-1)!.id);
    expect(link({...one, anchor: quote})).toBeNull();
  },
);

it.each([
  ['unordered list', '- Energy is conserved.\n', '- Energy is conserved.', '', 'block-3'],
  ['nested quotation', '> > **Energy** is conserved.\n>\n', '> > **Energy** is conserved.', '', 'block-5'],
  ['ordered list with emphasis', '1. _Energy_ is conserved.\n', '2. _Energy_ is conserved.', '', 'block-3'],
  ['partly quoted formatted list item', '- **Energy** is conserved.\n', '- **Energy**', ' is conserved.', 'block-3'],
])('uses the raw quote offset at the opening delimiter of an %s', (_kind, before, exact, after, target) => {
  const source = before + exact + after;
  const builder = new DocumentBuilder('markdown');
  buildMarkdown(source, builder);
  const blocks = builder.finish().sections.flatMap(section => section.blocks);
  const link = makeCheckParagraphLinks('book', [{sectionId: 'section', source, blocks}]);
  const start = [...before].length;
  const quote = {exact, prefix: '', suffix: ''};
  expect(link({...one, anchor: {...quote, start, end: start + [...exact].length}}))
    .toBe('/read/book/section?layer=original&anchor=' + target);
  expect(link({...one, anchor: quote})).toBeNull();
});

it.each([
  ['- First fact.\n', '- Second fact.', 'block-3'],
  ['> > First fact.\n>\n', '> > Second fact.', 'block-5'],
])('resolves an empty exact quote from its range at a Markdown delimiter (%s)', (before, selected, target) => {
  const source = before + selected;
  const builder = new DocumentBuilder('markdown');
  buildMarkdown(source, builder);
  const blocks = builder.finish().sections.flatMap(section => section.blocks);
  const link = makeCheckParagraphLinks('book', [{sectionId: 'section', source, blocks}]);
  const start = [...before].length;
  for (const end of [start, [...source].length]) {
    expect(link({...one, anchor: {exact: '', prefix: '', suffix: '', start, end}}))
      .toBe('/read/book/section?layer=original&anchor=' + target);
  }
});

it('uses context to repair a list item quote after its old raw offset moves to a different case', () => {
  const exact = '- Finite subcover.';
  const source = `Case B.\n\n${exact}\n\nCase A.\n\n${exact}`;
  const builder = new DocumentBuilder('markdown');
  buildMarkdown(source, builder);
  const blocks = builder.finish().sections.flatMap(section => section.blocks);
  const link = makeCheckParagraphLinks('book', [{sectionId: 'section', source, blocks}]);
  const start = 'Case A.\n\n'.length;
  expect(link({...one, anchor: {exact, prefix: 'Case A.', suffix: '', start, end: start + exact.length}}))
    .toBe('/read/book/section?layer=original&anchor=block-6');
});

it('leaves an offset unresolved when raw and rendered quote counts disagree', () => {
  const exact = 'Use **compactness** here.';
  const source = [exact, exact, exact].join('\n\n');
  const blocks = [p('first', 'Use compactness here.'), p('second', 'Use compactness here.')];
  const link = makeCheckParagraphLinks('book', [{sectionId: 'section', layer: 'crash', source, blocks}], 'crash');
  const start = [...(exact + '\n\n')].length;
  expect(link({...one, anchor: {exact, prefix: '', suffix: '', start, end: start + [...exact].length}})).toBeNull();
});

it('preserves duplicate-count validation for raw offsets at list delimiters', () => {
  const exact = '- Energy is conserved.';
  const source = [exact, exact, exact].join('\n');
  const builder = new DocumentBuilder('markdown');
  buildMarkdown([exact, exact].join('\n'), builder);
  const blocks = builder.finish().sections.flatMap(section => section.blocks);
  const link = makeCheckParagraphLinks('book', [{sectionId: 'section', source, blocks}]);
  const start = exact.length + 1;
  expect(link({...one, anchor: {exact, prefix: '', suffix: '', start, end: start + exact.length}})).toBeNull();
});

it.each([['Case A.', 'Case B.'], ['**Case A.**', '**Case B.**']])(
  'prefers the saved paragraph context when a same-length paragraph moves to its raw offset (%s)', (caseA, caseB) => {
    const exact = 'Finite subcover.';
    const source = `${caseB} ${exact}\n\n${caseA} ${exact}`;
    const blocks = [p('first', 'Case B. ' + exact), p('second', 'Case A. ' + exact)];
    const link = makeCheckParagraphLinks('book', [{sectionId: 'section', source, blocks}]);
    const start = [...(caseA + ' ')].length;
    const quote = {exact, prefix: 'Case A.', suffix: '', start, end: start + [...exact].length};
    expect(link({...one, anchor: quote})).toBe('/read/book/section?layer=original&anchor=second');
  },
);

it('keeps a valid raw offset when rendered prefix and suffix match surrounding Markdown', () => {
  const exact = 'Finite subcover.';
  const paragraph = '**Case A.** ' + exact + ' **Proof.**';
  const source = paragraph + '\n\n' + paragraph;
  const text = 'Case A. ' + exact + ' Proof.';
  const blocks = [p('first', text), p('second', text)];
  const link = makeCheckParagraphLinks('book', [{sectionId: 'section', source, blocks}]);
  const start = [...(paragraph + '\n\n**Case A.** ')].length;
  const quote = {exact, prefix: 'Case A.', suffix: 'Proof.', start, end: start + [...exact].length};
  expect(link({...one, anchor: quote})).toBe('/read/book/section?layer=original&anchor=second');
  expect(link({...one, anchor: {...quote, suffix: 'Example.'}})).toBeNull();
});

it('links to the written layer containing the quote context and prefers the study layer for shared text', () => {
  const link = makeCheckParagraphLinks('book', [
    {sectionId: 'section', blocks: [p('original', 'Keep the origin inside the curve.')]},
    {sectionId: 'section', blocks: [p('explained', 'Keep the origin outside the curve.')], layer: 'explained'},
    {sectionId: 'section', blocks: [p('crash', 'Keep the origin in view.')], layer: 'crash'},
  ], 'crash');
  expect(link(one)).toBe('/read/book/section?layer=explained&anchor=explained');
  expect(link({...one, anchor: {exact: 'the origin', prefix: '', suffix: ''}})).toBe('/read/book/section?layer=crash&anchor=crash');
});

it('restores all saved responses and retries the exact answer after an interrupted save', async () => {
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
  const check: ReaderCheck = {
    id: 'check', source_id: 'book', version: 1, section_id: null, plan_id: 'plan', block_id: 'block',
    questions: [one, several, short],
  };
  const saved = (question_id: string, answer: CheckAnswer): ReaderCheckAnswer => ({
    id: question_id, source_id: check.source_id, version: 2, check_id: check.id, question_id, answer,
  });
  let answers = [saved(one.id, 'B'), saved(several.id, ['A', 'C']), saved(short.id, 'café au lait')];
  const link = makeCheckParagraphLinks('book', [{sectionId: 'section', blocks: [p('tested', 'Keep the origin outside the curve.')]}]);
  const host = document.createElement('div');
  document.body.append(host);
  const root = createRoot(host);
  const onSave = vi.fn(async (questionId: string, response: CheckAnswer) => {
    answers = answers.map(answer => answer.question_id === questionId ? saved(questionId, response) : answer);
    render();
  }).mockRejectedValueOnce(new Error('The connection was interrupted.'));
  function render() {
    root.render(<MemoryRouter><QuickCheck check={check} answers={answers} onSave={onSave} paragraphLink={link}/></MemoryRouter>);
  }
  try {
    await act(async () => render());
    const [single, multiple, text] = host.querySelectorAll('form');
    expect(single.querySelector<HTMLInputElement>('input:checked')?.value).toBe('B');
    expect(single.textContent).toContain('Incorrect. ' + base.explanation);
    expect(single.querySelector('a')?.getAttribute('href')).toBe('/read/book/section?layer=original&anchor=tested');
    expect([...multiple.querySelectorAll<HTMLInputElement>('input:checked')].map(input => input.value)).toEqual(['A', 'C']);
    expect(text.querySelector('input')?.value).toBe('café au lait');

    await act(async () => single.querySelector<HTMLInputElement>('input[value="A"]')!.click());
    const submit = single.querySelector('button')!;
    await act(async () => submit.click());
    expect(onSave).toHaveBeenNthCalledWith(1, one.id, 'A');
    expect(single.querySelector<HTMLInputElement>('input:checked')?.value).toBe('A');
    expect(single.querySelector('[role="alert"]')?.textContent).toBe('Couldn’t save your answer. The connection was interrupted.');
    expect(single.textContent).not.toContain('Correct.');
    expect(submit.textContent).toBe('Retry answer');
    const otherOption = single.querySelector<HTMLInputElement>('input[value="B"]')!;
    expect(otherOption.disabled).toBe(true);
    await act(async () => otherOption.click());
    expect(single.querySelector<HTMLInputElement>('input:checked')?.value).toBe('A');

    await act(async () => submit.click());
    expect(onSave).toHaveBeenNthCalledWith(2, one.id, 'A');
    expect(otherOption.disabled).toBe(false);
    expect(single.querySelector('[aria-live]')?.textContent).toBe('Correct.');
    expect(single.querySelector('a')).toBeNull();
    expect(single.querySelector('[role="alert"]')).toBeNull();
  } finally {
    await act(async () => root.unmount());
    host.remove();
    vi.unstubAllGlobals();
  }
});

it('restores an interrupted answer after leaving and reopening the check', async () => {
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
  const check: ReaderCheck = {id: 'check', source_id: 'book', version: 1, section_id: null,
    plan_id: 'plan', block_id: 'block', questions: [one]};
  const command = vi.fn(async (input: ReaderCommand) => ({status: 'ok' as const,
    operationId: input.operationId, actionNo: 1, changed: [{id: 'answer', version: 2}],
  })).mockRejectedValueOnce(new Error('Connection interrupted'));
  let sequence = 0;
  const service = createPlanCommands({command, newId: () => String(sequence++),
    identity: () => ({key: 'owner', verify() {}})});
  let answers: ReaderCheckAnswer[] = [];
  const host = document.createElement('div');
  document.body.append(host);
  const root = createRoot(host);
  async function onSave(questionId: string, answer: CheckAnswer) {
    answers = [await service.answer('book', check.id, questionId, answer, answers[0])];
    render();
  }
  function render() {
    root.render(<MemoryRouter><QuickCheck check={check} answers={answers} onSave={onSave}
      paragraphLink={() => null} pendingAnswer={questionId => {
        const pending = service.pendingAnswer('book', check.id, questionId);
        return pending && {answer: pending.answer, retry: async () => {
          answers = cacheCheckAnswer(answers, await pending.retry());
          render();
        }};
      }}/></MemoryRouter>);
  }
  try {
    await act(async () => render());
    await act(async () => host.querySelector<HTMLInputElement>('input[value="A"]')!.click());
    await act(async () => host.querySelector('button')!.click());
    await act(async () => root.render(null));
    await act(async () => render());
    expect(host.querySelector<HTMLInputElement>('input:checked')?.value).toBe('A');
    expect(host.querySelector<HTMLInputElement>('input[value="B"]')?.disabled).toBe(true);
    expect(host.querySelector('button')?.textContent).toBe('Retry answer');
    await act(async () => host.querySelector('button')!.click());
    expect(command).toHaveBeenCalledTimes(2);
    expect(command.mock.calls[0][0]).toEqual(command.mock.calls[1][0]);
    expect(host.querySelector('[aria-live]')?.textContent).toBe('Correct.');
    expect(host.querySelector<HTMLInputElement>('input[value="B"]')?.disabled).toBe(false);
  } finally {
    await act(async () => root.unmount());
    host.remove();
    vi.unstubAllGlobals();
  }
});

it('keeps a recovery button bound to its original command after that command settles', async () => {
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
  const check: ReaderCheck = {id: 'check', source_id: 'book', version: 1, section_id: null,
    plan_id: 'plan', block_id: 'block', questions: [one]};
  let stored: ReaderCheckAnswer = {id: 'answer', source_id: 'book', check_id: check.id, question_id: one.id, answer: 'B', version: 1};
  let answers = [stored];
  let release!: () => void;
  const gate = new Promise<void>(resolve => {release = resolve;});
  const receipts = new Map<string, {operationId: string; status: 'ok'; actionNo: number; changed: {id: string; version: number}[]}>();
  const command = vi.fn(async (input: ReaderCommand) => {
    const receipt = receipts.get(input.operationId);
    if (receipt) return receipt;
    if (input.resource !== 'reader_check_answers') throw new Error('Unexpected command');
    expect(input.expectedVersion).toBe(stored.version);
    stored = {...stored, answer: input.patch.answer, version: stored.version + 1};
    const saved = {operationId: input.operationId, status: 'ok' as const, actionNo: stored.version,
      changed: [{id: stored.id, version: stored.version}]};
    receipts.set(input.operationId, saved);
    await gate;
    return saved;
  });
  let sequence = 0;
  const service = createPlanCommands({command, newId: () => String(sequence++), identity: () => ({key: 'owner', verify() {}})});
  const host = document.createElement('div');
  document.body.append(host);
  const root = createRoot(host);
  const onSave = vi.fn(async (questionId: string, answer: CheckAnswer) => {
    answers = cacheCheckAnswer(answers, await service.answer('book', check.id, questionId, answer, answers[0]));
    render();
  });
  function render() {
    root.render(<MemoryRouter><QuickCheck check={check} answers={answers} onSave={onSave} paragraphLink={() => null}
      pendingAnswer={questionId => {
        const pending = service.pendingAnswer('book', check.id, questionId);
        return pending && {answer: pending.answer, retry: async () => {
          answers = cacheCheckAnswer(answers, await pending.retry());
          render();
        }};
      }}/></MemoryRouter>);
  }
  try {
    await act(async () => render());
    await act(async () => host.querySelector<HTMLInputElement>('input[value="A"]')!.click());
    await act(async () => host.querySelector('button')!.click());
    await act(async () => root.render(null));
    await act(async () => render());
    expect(host.querySelector('button')?.textContent).toBe('Retry answer');
    await act(async () => {release(); await onSave.mock.results[0].value;});
    stored = {...stored, answer: 'B', version: 3};
    answers = [stored];
    await act(async () => render());
    await act(async () => host.querySelector('button')!.click());
    expect(command.mock.calls[1][0]).toEqual(command.mock.calls[0][0]);
    expect(onSave).toHaveBeenCalledTimes(1);
    expect(stored).toMatchObject({answer: 'B', version: 3});
    expect(host.querySelector<HTMLInputElement>('input:checked')?.value).toBe('B');
    expect(host.querySelector('[aria-live]')?.textContent).toContain('Incorrect.');
  } finally {
    release();
    await act(async () => root.unmount());
    host.remove();
    vi.unstubAllGlobals();
  }
});

it('pauses grading during a saved-answer refresh without discarding another question draft', async () => {
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
  const check: ReaderCheck = {id: 'check', source_id: 'book', version: 1, section_id: null,
    plan_id: 'plan', block_id: 'block', questions: [one, several]};
  let answers: ReaderCheckAnswer[] = [{id: 'answer', source_id: 'book', check_id: 'check', question_id: one.id, answer: 'A', version: 1}];
  const host = document.createElement('div');
  document.body.append(host);
  const root = createRoot(host);
  function render(refreshing: boolean) {
    root.render(<MemoryRouter><QuickCheck check={check} answers={answers} onSave={async () => {}}
      paragraphLink={() => null} refreshing={refreshing}/></MemoryRouter>);
  }
  try {
    await act(async () => render(false));
    expect(host.textContent).toContain('Correct.');
    await act(async () => host.querySelector<HTMLInputElement>('input[type="checkbox"][value="B"]')!.click());
    await act(async () => render(true));
    expect(host.textContent).not.toContain('Correct.');
    expect(host.querySelectorAll('fieldset')[1].disabled).toBe(true);
    expect(host.querySelector<HTMLInputElement>('input[type="checkbox"][value="B"]')?.checked).toBe(true);
    answers = [{...answers[0], answer: 'B', version: 2}];
    await act(async () => render(false));
    expect(host.textContent).toContain('Incorrect.');
    expect(host.querySelectorAll('fieldset')[1].disabled).toBe(false);
    expect(host.querySelector<HTMLInputElement>('input[type="checkbox"][value="B"]')?.checked).toBe(true);
  } finally {
    await act(async () => root.unmount());
    host.remove();
    vi.unstubAllGlobals();
  }
});

const planPath = '/read/book/section?plan=1';
const cachedParagraph = '/read/book/section?layer=original&anchor=old';
const passageCheck: ReaderCheck = {id: 'check', source_id: 'book', version: 1, section_id: null,
  plan_id: 'plan', block_id: 'block', questions: [one]};
const wrongPassageAnswer: ReaderCheckAnswer = {id: 'answer', source_id: 'book', check_id: passageCheck.id,
  question_id: one.id, version: 1, answer: 'B'};

function LocationOutput() {
  const {pathname, search} = useLocation();
  return <output>{pathname + search}</output>;
}

it('keeps the ordinary link href and waits for the fresh paragraph before navigating', async () => {
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
  const host = document.createElement('div');
  document.body.append(host);
  const root = createRoot(host);
  let resolveParagraph!: (target: string | null) => void;
  const pending = new Promise<string | null>(resolve => {resolveParagraph = resolve;});
  const onFollowParagraph = vi.fn(() => pending);
  let modifiedClickPrevented: boolean | undefined;
  function observeModifiedClick(event: Event) {
    modifiedClickPrevented = event.defaultPrevented;
    event.preventDefault();
  }
  try {
    await act(async () => root.render(<MemoryRouter initialEntries={[planPath]}>
      <QuickCheck check={passageCheck} answers={[wrongPassageAnswer]} onSave={async () => {}}
        paragraphLink={() => cachedParagraph} onFollowParagraph={onFollowParagraph}/>
      <LocationOutput/>
    </MemoryRouter>));
    const link = host.querySelector('a')!;
    expect(link.getAttribute('href')).toBe(cachedParagraph);
    document.body.addEventListener('click', observeModifiedClick, {once: true});
    await act(async () => link.dispatchEvent(new MouseEvent('click', {bubbles: true, cancelable: true, ctrlKey: true})));
    expect(modifiedClickPrevented).toBe(false);
    expect(onFollowParagraph).not.toHaveBeenCalled();

    await act(async () => link.click());
    expect(onFollowParagraph).toHaveBeenCalledWith(one);
    expect(host.querySelector('output')?.textContent).toBe(planPath);
    expect(host.querySelector('[role="status"]')?.textContent).toBe('Opening paragraph…');
    await act(async () => link.click());
    expect(onFollowParagraph).toHaveBeenCalledTimes(1);

    const fresh = '/read/book/section?layer=explained&anchor=fresh';
    await act(async () => {resolveParagraph(fresh); await pending;});
    expect(host.querySelector('output')?.textContent).toBe(fresh);
    expect(host.querySelector('[role="status"]')).toBeNull();
  } finally {
    document.body.removeEventListener('click', observeModifiedClick);
    resolveParagraph(null);
    await act(async () => root.unmount());
    host.remove();
    vi.unstubAllGlobals();
  }
});

it('reports a refresh failure and a removed paragraph without navigating to the cached block', async () => {
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
  const host = document.createElement('div');
  document.body.append(host);
  const root = createRoot(host);
  let href: string | null = cachedParagraph;
  const onFollowParagraph = vi.fn(async () => {
    href = null;
    render();
    return null;
  }).mockRejectedValueOnce(new Error('The connection was interrupted.'));
  function render() {
    root.render(<MemoryRouter initialEntries={[planPath]}>
      <QuickCheck check={passageCheck} answers={[wrongPassageAnswer]} onSave={async () => {}}
        paragraphLink={() => href} onFollowParagraph={onFollowParagraph}/>
      <LocationOutput/>
    </MemoryRouter>);
  }
  try {
    await act(async () => render());
    await act(async () => host.querySelector('a')!.click());
    expect(host.querySelector('output')?.textContent).toBe(planPath);
    expect(host.querySelector('[role="alert"]')?.textContent).toBe('Couldn’t open the paragraph.');

    await act(async () => host.querySelector('a')!.click());
    expect(onFollowParagraph).toHaveBeenCalledTimes(2);
    expect(host.querySelector('output')?.textContent).toBe(planPath);
    expect(host.querySelector('a')).toBeNull();
    expect(host.querySelector('[role="alert"]')?.textContent).toBe('Couldn’t open the paragraph.');
  } finally {
    await act(async () => root.unmount());
    host.remove();
    vi.unstubAllGlobals();
  }
});
