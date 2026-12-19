import assert from 'node:assert/strict';
import {tsImport} from 'tsx/esm/api';
import {markdownSections} from '../../../supabase/functions/reader-import/markdown.ts';
const {buildMarkdown} = await tsImport('../../../src/reader/doc/markdown.ts', import.meta.url);
const {DocumentBuilder} = await tsImport('../../../src/reader/doc/document.ts', import.meta.url);

function literalBlocks(markdown) {
  const builder = new DocumentBuilder('markdown');
  buildMarkdown(markdown, builder);
  const found = [];
  function visit(value, containers = []) {
    if (!value || typeof value !== 'object') return;
    if (['equation','paragraph','heading','code'].includes(value.type) && JSON.stringify(value).includes('SENTINEL')) {
      found.push({type:value.type,tex:value.tex,text:value.text,content:value.content,containers});
    }
    const next = ['list','quote'].includes(value.type) ? [...containers,value.type] : containers;
    Object.values(value).forEach(child => visit(child,next));
  }
  visit(builder.finish().sections);
  return found;
}

for (const [container,intro,prefix] of [
  ['quote','','> '],
  ['list','- Intro\n\n','  '],
  ['ordered list','12. Intro\n\n','    '],
  ['quoted list','> - Intro\n>\n','>   '],
  ['list quote','- Intro\n\n','  > '],
  ['nested lists','- Intro\n\n  - Inner\n\n','    '],
]) {
  for (const [kind,open,close] of [['math','$$','$$'],['comment','<!--','-->'],['pre','<pre>','</pre>']]) {
    const block = n => [open,...Array(n).fill('xx '.repeat(25)),'# SENTINEL',close].map(line => prefix+line).join('\n');
    const fitting = block(450);
    const document = '# Doc\n'+'simple prose. '.repeat(3200)+'\n\n'+intro+fitting+'\n\nAfter the literal.';
    const expected = literalBlocks(document);
    assert.equal(expected.length,1,container+' '+kind+': valid original literal');
    if (kind === 'math') assert.equal(expected[0].type,'equation');
    const sections = await markdownSections(document);
    assert(sections.some(row => row.body.includes(fitting)),container+' '+kind+': fitting opaque block remains whole');
    assert(sections.length>1 && sections.every(row => row.body.length<=60000));
    assert.deepEqual(sections.flatMap(row=>literalBlocks(row.body)),expected,container+' '+kind+': literal rendering and containers survive');
    await assert.rejects(markdownSections('# Doc\n\n'+intro+block(1100)),/single HTML or display-math block exceeds/,
      container+' '+kind+': oversized opaque block is rejected before persistence');
  }
}
console.log('PASS eighteen nested HTML, comment and math cases preserve fitting blocks and reject oversized literals');
