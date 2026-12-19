import assert from 'node:assert/strict';
import {tsImport} from 'tsx/esm/api';
import {markdownSections} from '../../../supabase/functions/reader-import/markdown.ts';
const {buildMarkdown} = await tsImport('../../../src/reader/doc/markdown.ts', import.meta.url);
const {DocumentBuilder} = await tsImport('../../../src/reader/doc/document.ts', import.meta.url);

function rendered(markdown) {
  const builder = new DocumentBuilder('markdown');
  buildMarkdown(markdown, builder);
  const code = [], headings = [], paragraphs = [];
  function visit(value, containers = []) {
    if (!value || typeof value !== 'object') return;
    if (value.type === 'code') code.push({text: value.text, language: value.language, containers});
    if (value.title) headings.push(value.title);
    if (value.type === 'paragraph') paragraphs.push(JSON.stringify(value.content));
    const next = value.type === 'list' || value.type === 'quote' ? [...containers, value.type] : containers;
    for (const child of Object.values(value)) visit(child, next);
  }
  visit(builder.finish().sections);
  return {code, headings, paragraphs};
}

for (const [name, intro, prefix, indent, oneLine] of [
  ['bullet', '- Intro\n\n', '  ', '', false],
  ['ordered', '12. Intro\n\n', '    ', '', false],
  ['padded bullet', '-   Intro\n\n', '    ', '', false],
  ['indented fence', '- Intro\n\n', '  ', '  ', false],
  ['quote', '> Intro\n>\n', '> ', '', false],
  ['quoted list', '> - Intro\n>\n', '>   ', '', false],
  ['list quote', '- Intro\n\n', '  > ', '', false],
  ['nested lists', '- Intro\n\n  - Inner\n\n', '    ', '', false],
  ['tab list', '-\tIntro\n\n', '\t', '', false],
  ['quoted hard cut', '> Intro\n>\n', '> ', '', true],
]) {
  const listing = oneLine ? [prefix + 'word '.repeat(14000)] : Array(1300).fill(prefix + 'word '.repeat(10));
  const markdown = '# Listing\n\n' + intro + [prefix + indent + '~~~text', ...listing,
    prefix + '# SENTINEL', prefix + indent + '~~~', '', 'TELLTALE prose'].join('\n');
  const expected = rendered(markdown);
  assert.equal(expected.code.length, 1, name + ': valid original code fixture');
  assert(expected.paragraphs.some(x => x.includes('TELLTALE')));
  const sections = await markdownSections(markdown, 'Nested listing');
  assert(sections.length > 1 && sections.every(x => x.body.length <= 60000));
  const actual = sections.map(x => rendered(x.body));
  assert(actual.every(x => !x.headings.some(title => title.includes('SENTINEL'))), name + ': continued literal cannot become a heading');
  assert(actual.flatMap(x => x.code).some(x => x.text.includes('# SENTINEL')), name + ': code tail remains literal');
  assert(actual.flatMap(x => x.paragraphs).some(x => x.includes('TELLTALE')), name + ': following explanation remains prose');
  const code = actual.flatMap(x => x.code);
  assert.equal(code.map(x => x.text.replaceAll('\n', '')).join(''), expected.code[0].text.replaceAll('\n', ''), name + ': literal characters and indentation survive');
  for (const block of code) {
    assert.equal(block.language, expected.code[0].language);
    assert.deepEqual(block.containers, expected.code[0].containers, name + ': list and quote context survive');
  }
}
console.log('PASS nested, quoted, indented and hard-cut fences retain code, containers and following prose');
