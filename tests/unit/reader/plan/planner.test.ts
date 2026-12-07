import {describe, expect, it} from 'vitest';
import type {ReaderPlanBlock} from '../../../../src/data/reader';
import type {ReadingProgress} from '../../../../src/features/reader/shared/readingModel';
import {
  applyPlanProgress, buildPlanBlocks, countSectionTheorems, currentPlanBlock, finishPlanReading, planBudget, planReadingBlock,
  planReadingLayer, remainingPlanMinutes, replanBlockReplacements, replanBlocks, type PlanReadingProgress, type PlanSection,
} from '../../../../src/features/reader/plan/planner';

const start = Date.parse('2026-12-06T08:00:00Z');
const deadline = '2026-12-06T10:00:00.000Z';
const minute = 60_000;

function section(id: string, ord: number, estimates: PlanSection['minutes'], extra: Partial<PlanSection> = {}): PlanSection {
  return {id, title: id, ord, kind: 'section', parentId: null, minutes: estimates, ...extra};
}

function block(id: string, minutes: number, extra: Partial<ReaderPlanBlock> = {}): ReaderPlanBlock {
  return {id, title: id, minutes, state: 'todo', section_ids: [id], ...extra};
}

describe('crash plan time budget', () => {
  it('turns hours or an end time into a deadline and whole schedulable minutes', () => {
    expect(planBudget({hours: 2}, start)).toEqual({minutes: 120, ends_at: deadline});
    expect(planBudget({endsAt: '2026-12-06T10:00:59Z'}, start)).toEqual({
      minutes: 120, ends_at: '2026-12-06T10:00:59.000Z',
    });
    expect(remainingPlanMinutes(deadline, start + 32 * minute + 1)).toBe(87);
    expect(remainingPlanMinutes(deadline, start + 121 * minute)).toBe(0);
  });

  it('rejects invalid, expired, and subminute budgets', () => {
    expect(planBudget({hours: NaN}, start)).toBeNull();
    expect(planBudget({hours: 0.01}, start)).toBeNull();
    expect(planBudget({hours: 50_000_000}, start)).toBeNull();
    expect(planBudget({endsAt: 'next Friday'}, start)).toBeNull();
    expect(planBudget({endsAt: deadline}, start + 120 * minute)).toBeNull();
    expect(remainingPlanMinutes('invalid', start)).toBe(0);
  });
});

describe('build crash plan blocks', () => {
  it('uses Crash, then Explained, then Original and stays within the budget', () => {
    const long = section('too long', 0, {crash: 12});
    const crash = section('crash', 1, {crash: 2.2, explained: 8, original: 20});
    const explained = section('explained', 2, {crash: 3, explained: 4.2, original: 20}, {availableLayers: ['explained']});
    const original = section('original', 3, {crash: 0, original: 3});
    const missing = section('untimed', 4, {});
    const sections = [long, crash, explained, original, missing];
    expect(sections.map(item => planReadingLayer(item)?.layer)).toEqual(['crash', 'crash', 'explained', 'original', undefined]);
    const blocks = buildPlanBlocks({sections, minutes: 11, examSectionIds: [long.id]});
    expect(blocks.map(item => [item.id, item.minutes])).toEqual([['crash', 3], ['explained', 5], ['original', 3]]);
    expect(buildPlanBlocks({sections, minutes: 2})).toEqual([]);
  });

  it('prioritizes exam sections, theorem counts, and contents order', () => {
    const results = ['**Theorem 1 (Compactness)**', '> **Lemma 2.1**', '## Corollary: Completeness',
      'Use Theorem 1 here.', '**Definition 4**'].join('\n');
    expect(countSectionTheorems(results)).toBe(3);
    const sections = [
      section('second tie', 3, {original: 3}),
      section('proofs', 2, {original: 3}, {theoremCount: countSectionTheorems(results)}),
      section('first tie', 1, {original: 3}),
      section('named', 4, {original: 3}),
      section('two results', 0, {original: 3}, {theoremCount: 2}),
      section('theorem', 0, {}, {kind: 'theorem', parentId: 'proofs'}),
      section('lemma', 1, {}, {kind: 'lemma', parentId: 'proofs'}),
      section('named theorem', 0, {}, {kind: 'theorem', parentId: 'named'}),
      section('three results', 1, {original: 3}, {theoremCount: 3}),
    ];
    const blocks = buildPlanBlocks({sections, minutes: 18, examSectionIds: ['named theorem']});
    expect(blocks.map(item => item.id)).toEqual(['named', 'three results', 'proofs', 'two results', 'first tie', 'second tie']);
    const ranked = buildPlanBlocks({sections: [
      section('ordinary', 0, {original: 2}),
      section('rich', 1, {original: 2}),
      section('first result', 0, {}, {kind: 'theorem', parentId: 'rich'}),
      section('second result', 1, {}, {kind: 'corollary', parentId: 'rich'}),
    ], minutes: 2});
    expect(ranked.map(item => item.id)).toEqual(['rich']);
  });

  it('counts numbered and starred LaTeX results using the reader’s environment names', () => {
    const source = String.raw`\begin{theorem}[Compactness]\label{thm:compact} A result.\end{theorem}
\begin {lemma*}An intermediate result.\end{lemma*}
\begin{proposition}A consequence.\end{proposition}
\% Printed percent before \begin{corollary}The final result.\end{corollary}
\begin{definition}A definition.\end{definition}`;
    expect(countSectionTheorems(source)).toBe(4);
    expect(countSectionTheorems('The success rate was 75%.\n**Theorem 1.** A stated result.')).toBe(1);
  });

  it('ignores commented and literal LaTeX examples', () => {
    const examples = String.raw`% \begin{theorem}A commented example.\end{theorem}
\begin{verbatim}
\begin{lemma}\end{lemma}
Theorem 99: A code sample.
\end{verbatim}
\begin{lstlisting}
\begin{corollary}\end{corollary}
\end{lstlisting}
\begin{comment}
\begin{theorem}\end{theorem}
\end{comment}
\verb|\begin{proposition}\end{proposition}|
\url{https://example.invalid/\begin{theorem}}
\\begin{theorem}`;
    expect(countSectionTheorems(examples)).toBe(0);
    expect(countSectionTheorems(examples + '\n' + String.raw`\begin{theorem}A real result.\end{theorem}`)).toBe(1);
  });

  it('ignores fenced Markdown examples in the body, quotes, and lists', () => {
    const example = String.raw`\begin{theorem}A code sample.\end{theorem}`;
    const markdown = [
      '```latex', example, '```', '',
      '> ~~~~latex', `> ${example}`, '> ~~~', '> Corollary 7: Still inside the fence.', '> ~~~~', '',
      '1. A code sample:', '', '   ```latex', `   ${example}`, '   ```', '',
      '   **Lemma 1.** The actual result.',
    ].join('\n');
    expect(countSectionTheorems(markdown)).toBe(1);
    expect(countSectionTheorems(['~~~text', 'Theorem 99: A literal label.', '~~~'].join('\n'))).toBe(0);
  });

  it('counts a separate labelled result alongside LaTeX environments without double-counting their labels', () => {
    const source = String.raw`\begin{theorem}
Theorem 1: A stated result.
\begin{lemma}A supporting result.\end{lemma}
\end{theorem}

Corollary 2: A separate result.`;
    expect(countSectionTheorems(source)).toBe(3);
  });

  it('ranks a later imported LaTeX result before earlier plain text with the same time', () => {
    const sections = [
      section('earlier prose', 0, {original: 10}),
      section('later LaTeX', 1, {original: 10}, {
        theoremCount: countSectionTheorems(String.raw`\begin{theorem}A result.\end{theorem}`),
      }),
    ];
    expect(buildPlanBlocks({sections, minutes: 10})).toEqual([block('later LaTeX', 10)]);
  });

  it('builds a new exam review from a fully read book and schedules the exam section first', () => {
    const sections = [
      section('earlier results', 0, {original: 6}, {theoremCount: 9}),
      section('exam material', 1, {original: 7}),
    ];
    const progress: ReadingProgress[] = sections.map(({id}) => ({
      sectionId: id, layer: 'original', state: 'done', seconds: 12 * 60,
    }));
    const options = {sections, minutes: 13, examSectionIds: ['exam material'], progress};
    expect(buildPlanBlocks(options)).toEqual([]);
    expect(buildPlanBlocks({...options, includeRead: true})).toEqual([
      block('exam material', 7), block('earlier results', 6),
    ]);
    expect(buildPlanBlocks({...options, minutes: 7, includeRead: true})).toEqual([block('exam material', 7)]);
  });

  it('caps the plan at 40 unique blocks even when the book and time budget allow more', () => {
    const sections = Array.from({length: 55}, (_, ord) => section(`section ${ord + 1}`, ord, {original: 1}));
    const blocks = buildPlanBlocks({sections, minutes: 120});
    expect(blocks).toHaveLength(40);
    expect(blocks.map(item => item.section_ids[0])).toEqual(sections.slice(0, 40).map(item => item.id));
  });
});

describe('replan crash blocks', () => {
  it('keeps completed and skipped blocks and fills the time left with unread work', () => {
    const sections = [
      section('complete', 0, {original: 40}),
      section('skip', 1, {original: 35}),
      section('in progress', 2, {crash: 30, original: 90}),
      section('replacement', 3, {original: 35}),
    ];
    const original = buildPlanBlocks({sections, minutes: 120});
    expect(original.map(item => item.id)).toEqual(['complete', 'skip', 'in progress']);
    const blocks = original.map(item => item.id === 'skip' ? {...item, state: 'skipped' as const} : item);
    const progress: ReadingProgress[] = [
      {sectionId: 'complete', layer: 'explained', state: 'done', seconds: 20 * 60},
      {sectionId: 'in progress', layer: 'crash', state: 'reading', seconds: 10 * 60},
      {sectionId: 'in progress', layer: 'original', state: 'reading', seconds: 25 * 60},
    ];
    const result = replanBlocks({sections, plan: {blocks, minutes: 120, ends_at: deadline}, nowMs: start + 65 * minute, progress});
    expect(result.map(item => [item.id, item.minutes, item.state])).toEqual([
      ['complete', 40, 'done'], ['skip', 35, 'skipped'], ['in progress', 20, 'doing'], ['replacement', 35, 'todo'],
    ]);
    expect(blocks[2]).toMatchObject({minutes: 30, state: 'todo'});
  });

  it('deducts partial progress only once across repeated replans', () => {
    const sections = [section('current', 0, {original: 20})];
    const progress: ReadingProgress[] = [{sectionId: 'current', layer: 'original', state: 'reading', seconds: 5 * 60}];
    const plan = {blocks: [block('current', 20)], minutes: 120, ends_at: deadline};
    const first = replanBlocks({sections, plan, nowMs: start + 20 * minute, progress});
    const second = replanBlocks({sections, plan: {...plan, blocks: first}, nowMs: start + 25 * minute, progress});
    expect(second).toEqual(first);
    expect(second[0]).toMatchObject({minutes: 15, state: 'doing'});
  });

  it('uses finished reading within a checked group and reserves time for its check', () => {
    const sections = [section('first', 0, {original: 15}), section('second', 1, {original: 15})];
    const grouped = block('checked group', 30, {section_ids: ['first', 'second'], check_id: 'saved check'});
    const plan = {blocks: [grouped], minutes: 120, ends_at: deadline};
    const first: PlanReadingProgress = {sectionId: 'first', blockId: grouped.id, layer: 'original', state: 'done', seconds: 0};
    const second: PlanReadingProgress = {...first, sectionId: 'second'};
    const options = {sections, plan, nowMs: start + 105 * minute};

    expect(replanBlocks({...options, progress: [first, {...second, blockId: 'different block'}]}))
      .toEqual([{...grouped, minutes: 15, state: 'doing'}]);
    expect(applyPlanProgress([grouped], [first, second])).toEqual([{...grouped, state: 'doing'}]);
    expect(replanBlocks({...options, progress: [first, second]})).toEqual([{...grouped, minutes: 1, state: 'doing'}]);
  });

  it('omits finished reading from fresh alternatives when the rest of an unchecked group no longer fits', () => {
    const sections = [
      section('first', 0, {original: 6}, {theoremCount: 2}),
      section('second', 1, {original: 12}),
      section('replacement', 2, {original: 5}),
    ];
    const grouped = block('review group', 18, {section_ids: ['first', 'second']});
    const plan = {blocks: [grouped], minutes: 120, ends_at: deadline};
    const progress: PlanReadingProgress[] = [{sectionId: 'first', blockId: grouped.id, layer: 'original', state: 'done', seconds: 0}];
    const options = {sections, plan, nowMs: start + 113 * minute, progress};
    expect(replanBlocks(options)).toEqual([block('replacement', 5)]);

    const separateReview = block('separate review', 6, {section_ids: ['first']});
    expect(replanBlocks({...options, plan: {...plan, blocks: [grouped, separateReview]}})).toEqual([separateReview]);
  });

  it('preserves repeated saved reading blocks without adding another copy from the contents', () => {
    const sections = [section('shared section', 0, {original: 8}), section('other section', 1, {original: 2})];
    const earlier = block('first purpose', 8, {section_ids: ['shared section']});
    const later = block('second purpose', 8, {section_ids: ['shared section']});
    const history = [block('prior purpose', 8, {section_ids: ['shared section'], state: 'done'}),
      block('omitted purpose', 8, {section_ids: ['shared section'], state: 'skipped'})];
    for (const previous of [[], history]) {
      const plan = {blocks: [...previous, earlier, later], minutes: 120, ends_at: deadline};
      const result = replanBlocks({sections, plan, nowMs: start + 90 * minute});
      expect(result).toEqual([...previous, earlier, later, block('other section', 2)]);
    }
  });

  it('keeps checked blocks and their identities when they no longer fit', () => {
    const sections = [
      section('large one', 0, {original: 20}),
      section('large two', 1, {original: 20}),
      section('small', 2, {original: 4}),
    ];
    const grouped = block('claude block', 40, {section_ids: ['large one', 'large two'], check_id: 'saved check'});
    const plan = {blocks: [grouped], minutes: 120, ends_at: deadline};
    const withTime = replanBlocks({sections, plan, nowMs: start});
    expect(withTime).toEqual([grouped, block('small', 4)]);
    const nearDeadline = replanBlocks({sections, plan, nowMs: start + 115 * minute});
    expect(nearDeadline).toEqual([block('small', 4), {...grouped, state: 'skipped'}]);
    const expired = replanBlocks({sections, plan, nowMs: start + 120 * minute});
    expect(expired).toEqual([{...grouped, state: 'skipped'}]);
  });

  it('uses a saved refined block duration for an untimed imported theorem', () => {
    const theorem = section('theorem', 0, {}, {kind: 'theorem', parentId: 'chapter'});
    const sections = [
      section('chapter', 0, {original: 20}), theorem,
      section('next section', 1, {original: 7}),
    ];
    expect(planReadingLayer(theorem)).toBeNull();
    for (const checkId of [null, 'theorem check']) {
      const refined = block('theorem review', 5, {section_ids: [theorem.id], check_id: checkId});
      const plan = {blocks: [refined], minutes: 120, ends_at: deadline};
      const replanned = replanBlocks({sections, plan, nowMs: start + 108 * minute});
      expect(replanned).toEqual([refined, block('next section', 7)]);
    }
  });

  it('counts history and retained checks toward the 40-block limit', () => {
    const sections = Array.from({length: 55}, (_, ord) => section(`section ${ord + 1}`, ord, {original: ord === 39 ? 40 : 1}));
    const old = buildPlanBlocks({sections, minutes: 120});
    const blocks = old.map((item, index) => {
      if (index === 0) return {...item, state: 'skipped' as const};
      return index === 39 ? {...item, check_id: 'saved check'} : item;
    });
    const result = replanBlocks({sections, plan: {blocks, minutes: 120, ends_at: deadline}, nowMs: start + 80 * minute,
      examSectionIds: ['section 55']});
    expect(result).toHaveLength(40);
    expect(result[0]).toMatchObject({id: 'section 1', state: 'skipped'});
    expect(result[1]).toMatchObject({id: 'section 55', state: 'todo'});
    expect(result.at(-1)).toMatchObject({id: 'section 40', state: 'skipped', check_id: 'saved check'});
    expect(result.filter(item => item.state === 'todo').reduce((sum, item) => sum + item.minutes, 0)).toBe(38);
  });
});

describe('crash plan reading progress', () => {
  it('keeps exam priority when a lower-priority section has already been started', () => {
    const sections = [section('started', 0, {original: 10}), section('exam', 1, {original: 10})];
    const blocks = buildPlanBlocks({sections, minutes: 20, examSectionIds: ['exam'], progress: [
      {sectionId: 'started', layer: 'original', state: 'reading', seconds: 60},
    ]});
    expect(blocks.map(item => [item.id, item.state])).toEqual([['exam', 'todo'], ['started', 'doing']]);
    expect(currentPlanBlock(blocks)?.id).toBe('exam');
  });

  it('replaces an unchecked group that no longer fits with a fitting exam section', () => {
    const sections = [section('exam', 0, {original: 8}), section('other', 1, {original: 8})];
    const grouped = block('exam', 16, {section_ids: ['exam', 'other']});
    const plan = {blocks: [grouped], minutes: 120, ends_at: deadline};
    const nowMs = start + 110 * minute;
    const result = replanBlocks({sections, plan, nowMs, examSectionIds: ['exam']});
    const newId = 'replan:' + JSON.stringify(['exam', 'exam', nowMs]);
    expect(result).toEqual([block(newId, 8, {title: 'exam', section_ids: ['exam']})]);
    expect(replanBlockReplacements(plan.blocks, result)).toEqual([{previousBlockId: 'exam', sectionId: 'exam', blockId: newId}]);
    expect(replanBlocks({sections, plan, nowMs: start, examSectionIds: ['exam']})).toEqual([grouped]);
  });

  it('carries elapsed group reading into a new singleton without discounting an existing review', () => {
    const sections = [section('first', 0, {original: 8}), section('second', 1, {original: 8})];
    const group = block('combined', 16, {section_ids: ['first', 'second'], state: 'doing'});
    const review = block('separate review', 8, {section_ids: ['first']});
    const previous = [group, review];
    const progress: PlanReadingProgress[] = [{blockId: group.id, sectionId: 'first', layer: 'original', state: 'reading', seconds: 300}];
    const plan = {blocks: previous, ends_at: deadline, minutes: 120};
    const nowMs = start + 117 * minute;
    const result = replanBlocks({sections, plan, nowMs, progress});
    const newId = 'replan:' + JSON.stringify(['first', 'combined', nowMs]);
    expect(result).toEqual([block(newId, 3, {title: 'first', section_ids: ['first'], state: 'doing'})]);
    expect(replanBlockReplacements(previous, result)).toEqual([{previousBlockId: group.id, sectionId: 'first', blockId: newId}]);
    expect(replanBlockReplacements(previous, [review])).toEqual([]);
    expect(replanBlocks({sections, plan: {...plan, blocks: result}, nowMs,
      progress: progress.map(reading => ({...reading, blockId: newId}))})).toEqual(result);
  });

  it('reflects partial and complete progress across sections and preserves skips', () => {
    const grouped = block('grouped', 6, {section_ids: ['first', 'second']});
    const skipped = block('skipped', 3, {state: 'skipped'});
    const first: ReadingProgress = {sectionId: 'first', layer: 'original', seconds: 30, state: 'done'};
    const second: ReadingProgress = {sectionId: 'second', layer: 'crash', seconds: 60, state: 'done'};
    expect(applyPlanProgress([grouped, skipped], [first])).toEqual([{...grouped, state: 'doing'}, skipped]);
    expect(applyPlanProgress([grouped, skipped], [first, second, {...first, sectionId: 'skipped'}]))
      .toEqual([{...grouped, state: 'done'}, skipped]);
  });

  it('keeps checked and grouped blocks open after their reading links are finished', () => {
    const checked = block('checked section', 6, {check_id: 'saved check'});
    const grouped = block('grouped', 9, {section_ids: ['first section', 'second section']});
    const next = block('next section', 5);
    expect(finishPlanReading([checked, next], 'checked section')).toEqual([{...checked, state: 'doing'}, next]);

    const partlyRead = finishPlanReading([grouped, next], 'first section');
    expect(partlyRead).toEqual([{...grouped, state: 'doing'}, next]);
    expect(finishPlanReading(partlyRead, 'second section')).toEqual(partlyRead);
  });

  it('finishes only the requested block when its section appears in multiple blocks', () => {
    const current = block('current', 7, {section_ids: ['shared section'], state: 'doing'});
    const later = block('later', 7, {section_ids: ['shared section']});
    const next = block('next section', 3);
    const blocks = [current, later, next];
    const scoped: PlanReadingProgress = {sectionId: 'shared section', blockId: later.id, layer: 'original', state: 'done', seconds: 0};

    const finishedLater = finishPlanReading(blocks, 'shared section', later.id);
    expect(finishedLater).toEqual([current, {...later, state: 'done'}, next]);
    expect(applyPlanProgress(blocks, [scoped])).toEqual(finishedLater);
    expect(finishPlanReading(finishedLater, 'shared section', later.id)).toEqual(finishedLater);
    expect(finishPlanReading(blocks, 'shared section')).toEqual([{...current, state: 'done'}, {...later, state: 'doing'}, next]);
    expect(finishPlanReading(blocks, 'missing section')).toEqual(blocks);
    expect(finishPlanReading(blocks, 'next section', 'missing block')).toEqual(blocks);
    expect(finishPlanReading(blocks, 'next section')).toEqual([current, later, {...next, state: 'done'}]);
  });

  it('resolves consecutive reading links carrying the original block ID to the matching current block', () => {
    const first = block('first section', 5, {state: 'doing'});
    const second = block('second section', 6);
    const third = block('third section', 7);
    const review = block('review second section', 6, {section_ids: ['second section']});
    const before = [first, second, third, review];

    const afterFirst = finishPlanReading(before, first.id, first.id);
    expect(planReadingBlock(afterFirst, second.id, first.id)).toEqual({...second, state: 'doing'});
    const afterSecond = finishPlanReading(afterFirst, second.id, first.id);
    expect(afterSecond).toEqual([{...first, state: 'done'}, {...second, state: 'done'}, {...third, state: 'doing'}, review]);
    expect(planReadingBlock(afterSecond, third.id, first.id)).toEqual({...third, state: 'doing'});
    expect(finishPlanReading(afterSecond, third.id, first.id)).toEqual([
      {...first, state: 'done'}, {...second, state: 'done'}, {...third, state: 'done'}, {...review, state: 'doing'},
    ]);
  });

  it('honors an explicitly targeted terminal block and leaves its pending duplicate alone', () => {
    const duplicate = block('repeat reading', 5, {section_ids: ['shared section'], state: 'doing'});
    const done = block('completed reading', 5, {section_ids: ['shared section'], state: 'done'});
    const skipped = block('skipped reading', 5, {section_ids: ['shared section'], state: 'skipped'});
    const blocks = [done, skipped, duplicate];
    expect(planReadingBlock(blocks, 'shared section', done.id)).toBe(done);
    expect(planReadingBlock(blocks, 'shared section', skipped.id)).toBe(skipped);
    expect(finishPlanReading(blocks, 'shared section', done.id)).toEqual(blocks);
    expect(finishPlanReading(blocks, 'shared section', skipped.id)).toEqual(blocks);
  });

  it('uses a known navigation origin and leaves unbound noncurrent matches ambiguous', () => {
    const current = block('current section', 4, {state: 'doing'});
    const first = block('first shared reading', 5, {section_ids: ['shared section']});
    const later = block('later shared reading', 5, {section_ids: ['shared section']});
    const blocks = [current, first, later];
    expect(planReadingBlock(blocks, 'shared section', current.id)).toBe(first);
    expect(planReadingBlock(blocks, 'shared section')).toBe(undefined);
    expect(finishPlanReading(blocks, 'shared section')).toEqual(blocks);
    expect(finishPlanReading(blocks, 'shared section', current.id)).toEqual([current, {...first, state: 'done'}, later]);
    expect(planReadingBlock(blocks, 'shared section', later.id)).toBe(later);
    expect(finishPlanReading(blocks, 'shared section', later.id)).toEqual([current, first, {...later, state: 'done'}]);
    const alreadyRead = [current, {...first, state: 'done' as const}, {...later, state: 'doing' as const}];
    expect(planReadingBlock(alreadyRead, 'shared section', current.id)).toBe(alreadyRead[1]);
    expect(finishPlanReading(alreadyRead, 'shared section', current.id)).toEqual(alreadyRead);
  });

  it('completes a verified unchecked group while a checked group still waits for its check', () => {
    const group = block('group', 20, {section_ids: ['first', 'second'], state: 'doing'});
    const next = block('next', 10);
    expect(finishPlanReading([group, next], 'second', group.id, new Set(['first'])))
      .toEqual([{...group, state: 'done'}, {...next, state: 'doing'}]);
    const checked = {...group, check_id: 'required-check'};
    expect(finishPlanReading([checked, next], 'second', checked.id, new Set(['first'])))
      .toEqual([checked, next]);
  });

  it('completes a single-section block, preserves terminal blocks, and activates the next block', () => {
    const previouslyDone = block('previously done', 7, {section_ids: ['current section'], state: 'done', check_id: 'previous check'});
    const skipped = block('skipped', 6, {section_ids: ['current section'], state: 'skipped'});
    const current = block('current section', 5, {state: 'doing'});
    const next = block('next section', 3);
    const later = block('later section', 2);
    const finished = finishPlanReading([previouslyDone, skipped, current, next, later], 'current section');
    expect(finished).toEqual([previouslyDone, skipped, {...current, state: 'done'}, {...next, state: 'doing'}, later]);
    expect(currentPlanBlock(finished)?.id).toBe(next.id);
    expect(finishPlanReading(finished, 'current section')).toEqual(finished);
  });
});
