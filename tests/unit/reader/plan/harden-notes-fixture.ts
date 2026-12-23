import assert from 'node:assert/strict';
import type {ReaderCheck, ReaderQuestion} from '../../../../src/data/reader';
import {examSectionIds} from '../../../../src/features/reader/plan/examSections';
import {buildPlanBlocks, type PlanSection} from '../../../../src/features/reader/plan/planner';
import {isCheckAnswerCorrect, isQuickCheckComplete, makeCheckParagraphLinks} from '../../../../src/features/reader/plan/quickCheckModel';
import type {ReaderBlock} from '../../../../src/reader/doc';
import {DocumentBuilder, plainText} from '../../../../src/reader/doc/document';
import {buildMarkdown} from '../../../../src/reader/doc/markdown';

export function registerHardenNotesCases(test: (name: string, run: () => void) => unknown) {
  const sections: PlanSection[] = [
    {id: 'dense', parentId: null, ord: 1, kind: 'section', title: 'Dense proof material', label: '1', minutes: {original: 10}, theoremCount: 8},
    {id: 'energy', parentId: null, ord: 2, kind: 'section', title: 'Energy and work', label: '2.1', minutes: {original: 10}},
    {id: 'power', parentId: null, ord: 3, kind: 'section', title: 'Power', label: '2.2', minutes: {original: 10}},
    {id: 'kinetic', parentId: null, ord: 4, kind: 'section', title: 'Kinetic energy', label: '2.1.3', minutes: {original: 10}},
  ];

  for (const dash of ['–', '-', '—']) {
    test(`BUG2101: a section range with ${dash} prioritizes both endpoints in a 20-minute plan`, () => {
      const named = examSectionIds(sections, [{key: 'problems', title: `Sections 2.1${dash}2.2`, marks: 10}], 'book');
      assert.deepEqual(named, ['energy', 'power']);
      assert.deepEqual(buildPlanBlocks({sections, minutes: 20, examSectionIds: named}).map(block => block.id), ['energy', 'power']);
    });
  }

  test('BUG2101: ranges include intervening sections, retain qualifiers, and combine with lists', () => {
    const book = [...sections.slice(0, 2), {...sections[3], kind: 'subsection'}, sections[2],
      {...sections[3], id: 'last', label: '2.3', ord: 5}];
    for (const field of ['title', 'section', 'note']) {
      const row = {key: 'problems', title: 'Review problems', marks: 10, [field]: 'Sections 2.1–2.3 and 1.'};
      assert.deepEqual(examSectionIds(book, [row], 'book'), ['dense', 'energy', 'power', 'last']);
    }
    const chapters = ['II', 'III', 'IV'].map((label, i) => ({...sections[i], kind: 'chapter', label}));
    assert.deepEqual(examSectionIds(chapters, [{key: 'problems', title: 'Chapters II–IV.', marks: 10}], 'book'),
      ['dense', 'energy', 'power']);
  });

  test('BUG2101 self-review: a range follows the outline when sibling ordinals interleave chapters', () => {
    const chapter = (id: string, ord: number): PlanSection => ({id, parentId: null, ord, kind: 'chapter',
      title: id, label: String(ord), minutes: {}});
    const book = [chapter('chapter-1', 1), {...sections[0], parentId: 'chapter-1', ord: 1, label: '1.1'},
      {...sections[1], parentId: 'chapter-2', ord: 1}, chapter('chapter-2', 2),
      {...sections[3], parentId: 'chapter-1', ord: 2, label: '1.2', theoremCount: 8},
      {...sections[2], parentId: 'chapter-2', ord: 2}];
    const named = examSectionIds(book, [{key: 'problems', title: 'Sections 2.1–2.2', marks: 10}], 'book');
    assert.deepEqual(named, ['energy', 'power']);
    assert.deepEqual(buildPlanBlocks({sections: book, minutes: 20, examSectionIds: named}).map(block => block.id),
      ['energy', 'power']);
  });

  test('BUG2101 self-review: an incomplete range retains its individually recognized endpoints', () => {
    for (const present of [sections[1], sections[2]]) {
      assert.deepEqual(examSectionIds([sections[0], present], [{key: 'problems', title: 'Sections 2.1–2.2', marks: 10}], 'book'),
        [present.id]);
    }
  });

  const question: ReaderQuestion = {id: 'quantity', kind: 'short', prompt: 'What quantity counts signed turns around a point?',
    options: ['Winding number', 'Arc length'], answer: 'Winding number', explanation: 'Signed turns are counted by winding number.',
    anchor: {exact: '', prefix: '', suffix: ''}};

  test('BUG2101: saved prose answers accept capitalization and complete the check', () => {
    for (const answer of ['winding number', 'WINDING NUMBER', '  winding\n number  ']) {
      assert.equal(isCheckAnswerCorrect(question, answer), true);
      const check: ReaderCheck = {id: 'check', source_id: 'book', plan_id: 'plan', block_id: 'block', section_id: null,
        version: 1, questions: [question]};
      assert.equal(isQuickCheckComplete(check, [{id: 'answer', source_id: 'book', check_id: 'check',
        question_id: question.id, version: 1, answer}], false), true);
    }
    assert.equal(isCheckAnswerCorrect({...question, answer: 'café au lait'}, 'CAFE\u0301 AU LAIT'), true);
    assert.equal(isCheckAnswerCorrect(question, 'winding numbers'), false);
  });

  test('BUG2101: prose capitalization does not weaken mathematical or choice answers', () => {
    for (const [answer, response] of [['x', 'X'], ['AB', 'ab'], ['AB CD', 'ab cd'], ['AB vector', 'ab vector'],
      ['x + Y', 'X + y'], ['x y', 'X Y'], ['F(x)', 'f(x)']]) {
      assert.equal(isCheckAnswerCorrect({...question, answer}, response), false);
      assert.equal(isCheckAnswerCorrect({...question, answer}, answer), true);
    }
    assert.equal(isCheckAnswerCorrect({...question, kind: 'mcq'}, 'winding number'), false);
  });

  test('BUG2101 self-review: mixed-case scientific tokens retain their meaning within a phrase', () => {
    for (const [answer, response] of [['ten mHz', 'ten MHz'], ['ten MHz', 'ten mHz'], ['NaCl solution', 'NACL solution']]) {
      assert.equal(isCheckAnswerCorrect({...question, answer}, response), false);
      assert.equal(isCheckAnswerCorrect({...question, answer}, answer), true);
    }
    assert.equal(isCheckAnswerCorrect(question, 'winding number'), true);
  });

  test('BUG2101 self-review: short scientific symbols and incoming mixed case cannot complete a check', () => {
    for (const [answer, response] of [['ten Pa', 'ten pA'], ['ten pA', 'ten Pa'],
      ['solid Co', 'solid CO'], ['solid CO', 'solid Co'], ['ten mhz', 'ten mHz'], ['nacl solution', 'NaCl solution']]) {
      const symbolic = {...question, answer};
      const check: ReaderCheck = {id: 'check', source_id: 'book', plan_id: 'plan', block_id: 'block', section_id: null,
        version: 1, questions: [symbolic]};
      assert.equal(isCheckAnswerCorrect(symbolic, response), false);
      assert.equal(isQuickCheckComplete(check, [{id: 'answer', source_id: 'book', check_id: 'check',
        question_id: symbolic.id, version: 1, answer: response}], false), false);
      assert.equal(isCheckAnswerCorrect(symbolic, answer), true);
    }
  });

  test('BUG2101 self-review: uppercase prose cannot change a scientific unit in a saved answer', () => {
    for (const [answer, response] of [['ten ms', 'TEN MS'], ['ms delay', 'MS DELAY'],
      ['ten mbar', 'ten Mbar'], ['one mrad', 'one Mrad']]) {
      const symbolic = {...question, answer};
      const check: ReaderCheck = {id: 'check', source_id: 'book', plan_id: 'plan', block_id: 'block', section_id: null,
        version: 1, questions: [symbolic]};
      assert.equal(isCheckAnswerCorrect(symbolic, response), false);
      assert.equal(isQuickCheckComplete(check, [{id: 'answer', source_id: 'book', check_id: 'check',
        question_id: symbolic.id, version: 1, answer: response}], false), false);
      assert.equal(isCheckAnswerCorrect(symbolic, answer), true);
    }
    assert.equal(isCheckAnswerCorrect(question, 'WINDING NUMBER'), true);
  });

  function paragraphs(blocks: readonly ReaderBlock[]): ReaderBlock[] {
    return blocks.flatMap(block => [block, ...paragraphs(block.type === 'list' ? block.items.flat()
      : 'blocks' in block ? block.blocks ?? [] : [])]);
  }

  for (const [name, before, selected] of [
    ['nested bullet indentation', '- First fact.\n', '    - Second fact.'],
    ['nested ordered indentation', '1. First fact.\n', '    1. Second fact.'],
    ['blank paragraph separator', 'First fact.', '\n\nSecond fact.'],
    ['Unicode before a blank separator', 'First 😀 fact.', '\n\nSecond fact.'],
    ['blank separator before a nested bullet', '- First fact.', '\n\n    - Second fact.'],
    ['nested bullet in a quotation', '> - First fact.\n', '>     - Second fact.'],
    ['a repeated paragraph in a nested bullet', 'Second fact.\n\n- First fact.\n', '    - Second fact.'],
  ]) {
    test(`BUG2101: an offset-only anchor resolves ${name}`, () => {
      const source = before + selected;
      const builder = new DocumentBuilder('markdown');
      buildMarkdown(source, builder);
      const blocks = builder.finish().sections.flatMap(section => section.blocks);
      const target = paragraphs(blocks).filter(block => block.type === 'paragraph' && plainText(block.content) === 'Second fact.').at(-1);
      assert.ok(target, 'the actual Reader parser must produce the selected paragraph');
      const link = makeCheckParagraphLinks('book', [{sectionId: 'section', source, blocks}]);
      assert.equal(link({...question, anchor: {exact: '', prefix: '', suffix: '', start: [...before].length,
        end: [...source].length}}), `/read/book/section?layer=original&anchor=${target.id}`);
    });
  }

  test('BUG2101: a whitespace-only range cannot point to the preceding paragraph', () => {
    const source = 'First fact.\n\nSecond fact.';
    const builder = new DocumentBuilder('markdown');
    buildMarkdown(source, builder);
    const blocks = builder.finish().sections.flatMap(section => section.blocks);
    const link = makeCheckParagraphLinks('book', [{sectionId: 'section', source, blocks}]);
    assert.equal(link({...question, anchor: {exact: '', prefix: '', suffix: '', start: 11, end: 13}}), null);
    assert.equal(link({...question, anchor: {exact: '', prefix: '', suffix: '', start: 0, end: 0}}),
      '/read/book/section?layer=original&anchor=block-1');
  });

  test('BUG2101 self-review: any portion of a paragraph separator stays outside both paragraphs', () => {
    for (const newline of ['\n', '\r\n', '\r']) {
      const source = 'First fact.' + newline.repeat(3) + 'Second fact.';
      const builder = new DocumentBuilder('markdown');
      buildMarkdown(source, builder);
      const blocks = builder.finish().sections.flatMap(section => section.blocks);
      const link = makeCheckParagraphLinks('book', [{sectionId: 'section', source, blocks}]);
      for (let line = 0; line < 3; line++) {
        const start = 11 + line * newline.length;
        assert.equal(link({...question, anchor: {exact: '', prefix: '', suffix: '', start, end: start + newline.length}}), null);
      }
    }
  });

  test('BUG2101 self-review: inline operators and whitespace are not Markdown container delimiters', () => {
    for (const [source, selected] of [['Use x > y.', '>'], ['Compute 5 - 3.', '- '], ['Use x + y.', '+ '],
      ['First fact.\nSecond fact.', '\n'], ['A short fact.', ' ']]) {
      const builder = new DocumentBuilder('markdown');
      buildMarkdown(source, builder);
      const blocks = builder.finish().sections.flatMap(section => section.blocks);
      const link = makeCheckParagraphLinks('book', [{sectionId: 'section', source, blocks}]);
      const start = source.indexOf(selected);
      assert.equal(link({...question, anchor: {exact: '', prefix: '', suffix: '', start, end: start + selected.length}}),
        '/read/book/section?layer=original&anchor=block-1');
    }
  });

  for (const [label, newline] of [['LF', '\n'], ['CRLF', '\r\n']]) {
    test(`BUG2101 B1: a blank line inside indented code keeps its block (${label})`, () => {
      const code = '    Alpha  ' + newline.repeat(2) + '    Beta';
      for (const source of [code, code + newline.repeat(2) + 'Between.' + newline.repeat(2) + code]) {
        const builder = new DocumentBuilder('markdown');
        buildMarkdown(source, builder);
        const blocks = builder.finish().sections.flatMap(section => section.blocks);
        const target = blocks.at(-1);
        assert.ok(target?.type === 'code');
        assert.equal(target.text, 'Alpha  \n\nBeta');
        const link = makeCheckParagraphLinks('book', [{sectionId: 'section', source, blocks}]);
        const start = source.lastIndexOf(newline.repeat(2));
        const end = start + 2 * newline.length;
        for (const offset of [start, start + newline.length]) {
          assert.equal(link({...question, anchor: {exact: '', prefix: '', suffix: '', start: offset, end}}),
            `/read/book/section?layer=original&anchor=${target.id}`);
        }
        if (source !== code) {
          const separator = code.length;
          assert.equal(link({...question, anchor: {exact: '', prefix: '', suffix: '', start: separator,
            end: separator + 2 * newline.length}}), null);
        }
      }
    });
  }

  test('BUG2101 self-review: a blank line inside a code block retains its containing block', () => {
    const source = '```\nFirst\n\nSecond.\n```';
    const builder = new DocumentBuilder('markdown');
    buildMarkdown(source, builder);
    const blocks = builder.finish().sections.flatMap(section => section.blocks);
    const target = blocks.find(block => block.type === 'code');
    assert.ok(target, 'the actual Reader parser produces one code block');
    const link = makeCheckParagraphLinks('book', [{sectionId: 'section', source, blocks}]);
    const start = source.indexOf('\n\n');
    assert.equal(link({...question, anchor: {exact: '', prefix: '', suffix: '', start, end: start + 2}}),
      `/read/book/section?layer=original&anchor=${target.id}`);
  });

  test('BUG2101 self-review: a final blank code line retains its block without changing the closing fence', () => {
    for (const newline of ['\n', '\r\n', '\r']) {
      for (const fence of ['```', '  ```', '~~~']) {
        const source = fence.trim() + newline + 'First' + newline.repeat(2) + fence;
        const builder = new DocumentBuilder('markdown');
        buildMarkdown(source, builder);
        const blocks = builder.finish().sections.flatMap(section => section.blocks);
        const target = blocks.find(block => block.type === 'code');
        assert.ok(target, 'the actual Reader parser produces one code block');
        const link = makeCheckParagraphLinks('book', [{sectionId: 'section', source, blocks}]);
        const start = source.indexOf(newline.repeat(2)) + newline.length;
        assert.equal(link({...question, anchor: {exact: '', prefix: '', suffix: '', start, end: start + newline.length}}),
          `/read/book/section?layer=original&anchor=${target.id}`);
      }
    }
  });

  test('BUG2101 self-review: paragraph and separator anchors honor LF, CRLF and CR source positions', () => {
    for (const newline of ['\n', '\r\n', '\r']) {
      const before = 'First.';
      const source = before + newline.repeat(2) + 'Second.';
      const builder = new DocumentBuilder('markdown');
      buildMarkdown(source, builder);
      const blocks = builder.finish().sections.flatMap(section => section.blocks);
      const target = blocks.find(block => block.type === 'paragraph' && plainText(block.content) === 'Second.');
      assert.ok(target, 'the actual Reader parser produces the second paragraph');
      const link = makeCheckParagraphLinks('book', [{sectionId: 'section', source, blocks}]);
      const anchor = {exact: '', prefix: '', suffix: '', start: before.length, end: source.length};
      assert.equal(link({...question, anchor}), `/read/book/section?layer=original&anchor=${target.id}`);
      assert.equal(link({...question, anchor: {...anchor, end: before.length + newline.length * 2}}), null);
    }
  });
}
