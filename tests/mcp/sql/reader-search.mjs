import assert from 'node:assert/strict';
import {openReaderDb, readerCommand, readerVersion, section} from './fixtures/reader.mjs';

const f = await openReaderDb(process.env.N191_POSTGRES_URL);
try {
  const owner = await f.student('reader-search-owner');
  const other = await f.student('reader-search-other');
  await assert.rejects(f.source(owner.owner, owner.project, 'Reader search second book'), {code: '23514'});
  const second = await f.source(owner.owner, owner.project, 'Search second book');
  const contextBody = 'Read [the theorem](https://example.invalid/hilbert-space).\n\n' +
    'A boundless region appears at first.\n\nThe bound holds and continuity follows.';
  const mathBody = 'The product is $a{b}$ and the function is $f ( {x} )$.\n\n' +
    'See (4.13) below.\n\n$$\nx=2\\tag{4.13}\n$$\n\nSee (4.14) below.\n\n$$\ny=3\\tag*{4.14}\n$$';
  const paragraphs = 'The eigenvalues become\n\ncontinuous across the limiting interval.';
  const chapter = section({
    title: 'Continuity', label: '3', page_from: 1, page_to: 8,
    body: 'Spectral continuity explains why the eigenvalues converge.',
  });
  const theorem = section({
    parent_id: chapter.id, ord: 1, kind: 'theorem', label: '3.2', title: 'Continuous eigenvalues',
    page_from: 3, page_to: 3, body: 'Every normalized vector has a limit.\n\n' + contextBody,
  });
  const equation = section({
    parent_id: chapter.id, ord: 2, kind: 'equation', label: '4.12', title: 'Identity',
    page_from: 4, page_to: 4, body: String.raw`The equation is $ x^2 + \frac1y $. The difference $x-y$ is well-defined.`,
  });
  const removed = section({
    parent_id: chapter.id, ord: 3, kind: 'theorem', label: '3.9', title: 'Removed',
    body: 'Spectral continuity in removed text.',
  });
  const write = (resource, operation, patch, target = {}, version = 0) =>
    f.call(owner.owner, readerCommand(resource, operation, owner.book, version, target, patch));
  const revision = readerVersion(await write('reader_sections', 'replace', {sections: [chapter, theorem, equation, removed]}));
  const structureVersion = readerVersion(await write(
    'reader_sections', 'replace', {sections: [chapter, theorem, equation]}, {}, revision,
  ));
  await f.call(owner.owner, readerCommand('reader_sections', 'replace', second, 0, {}, {
    sections: [section({body: 'Spectral continuity in the second book.'})],
  }));
  await f.call(other.owner, readerCommand('reader_sections', 'replace', other.book, 0, {}, {
    sections: [section({kind: 'theorem', label: '3.2', body: 'Spectral continuity in a different owner’s book.'})],
  }));

  const refs = [{kind: 'section', section_id: chapter.id}];
  await write('reader_layers', 'set', {
    body: 'Spectral continuity gives an intuitive explanation here.\n\n' + mathBody + '\n\n' + paragraphs,
    refs, structure_version: structureVersion,
  }, {section_id: chapter.id, layer: 'explained'});
  await write('reader_layers', 'set', {
    body: contextBody, refs, structure_version: structureVersion,
  }, {section_id: theorem.id, layer: 'explained'});
  const crash = await write('reader_layers', 'set', {
    body: 'Spectral continuity in cleared text.', refs, structure_version: structureVersion,
  }, {section_id: chapter.id, layer: 'crash'});
  await write('reader_layers', 'clear', {}, {section_id: chapter.id, layer: 'crash'}, readerVersion(crash));
  await f.q("insert into public.source_pages(user_id,source_id,page,body) values ($1,$2,3,'Spectral continuity on the original page.')",
    [owner.owner, owner.book]);
  await f.q("insert into public.source_pages(user_id,source_id,page,body) values ($1,$2,9,'Unmapped pagination text.')",
    [owner.owner, owner.book]);
  await f.q("insert into public.source_pages(user_id,source_id,page,body) values ($1,$2,1,'Private spectral continuity.')",
    [other.owner, other.book]);
  await f.q(`
    insert into public.reader_turns(user_id,source_id,section_id,layer,anchor,question,state,answer)
    values ($1,$2,$3,'explained','{"exact":"continuity","prefix":"","suffix":""}',
      'Why is this true?','answered',$4)
  `, [owner.owner, owner.book, chapter.id, 'Spectral continuity is a consequence of the bound.\n\n' + mathBody]);
  await f.q(`
    insert into public.reader_turns(user_id,source_id,section_id,layer,anchor,question)
    values ($1,$2,$3,'original','{"exact":"continuity","prefix":"","suffix":""}','Unanswered spectral continuity question?')
  `, [owner.owner, owner.book, chapter.id]);

  const query = (term, book = null, offset = 0, limit = 31, user = owner.owner) =>
    f.as(user, () => f.q('select * from public.reader_search($1,$2,$3,$4)', [term, book, offset, limit]));

  const hits = await query('spectral continuity', owner.book);
  assert.deepEqual(hits.map(hit => hit.kind), ['section', 'layer', 'page', 'answer']);
  assert.ok(hits.every(hit => /spectral continuity/i.test(hit.quote) && /spectral continuity/i.test(hit.snippet)));
  assert.ok(hits.every(hit => hit.book_id === owner.book && !/removed|cleared|unanswered/i.test(hit.snippet)));
  assert.deepEqual(hits.map(hit => hit.section_id), [chapter.id, chapter.id, theorem.id, chapter.id]);
  assert.equal(hits.find(hit => hit.kind === 'page').page, 3);
  assert.equal(hits.find(hit => hit.kind === 'answer').layer, 'explained');
  assert.match(hits.find(hit => hit.kind === 'answer').excerpt, /consequence of the bound/);

  const library = await query('spectral continuity');
  assert.deepEqual(new Set(library.map(hit => hit.book_id)), new Set([owner.book, second]));
  assert.deepEqual(await query('spectral continuity', other.book), []);
  assert.deepEqual(new Set((await query('spectral continuity', null, 0, 31, other.owner)).map(hit => hit.book_id)),
    new Set([other.book]));
  assert.deepEqual(await query('spectral continuity', null, 0, 31, ''), []);
  assert.deepEqual(await query('spectral continuity', null, 1, 2), library.slice(1, 3));

  for (const term of ['  tHeOrEm   3.2  ', '(4.12)', 'Equation 4.12']) {
    const [hit] = await query(term, owner.book);
    assert.equal(hit.kind, 'label', term);
    assert.equal(hit.section_id, term.includes('3.2') ? theorem.id : equation.id, term);
  }
  assert.deepEqual(await query('Theorem 3.9', owner.book), []);
  for (const term of ['(4.13)', 'Equation ( 4.13 )', 'eq. 4.14']) {
    const [tagged] = await query(term, owner.book);
    assert.equal(tagged.kind, 'layer', term);
    assert.equal(tagged.section_id, chapter.id, term);
    assert.equal(tagged.layer, 'explained', term);
    assert.equal(tagged.quote, term.includes('4.14') ? '\\tag*{4.14}' : '\\tag{4.13}', term);
    assert.ok(tagged.snippet.includes(tagged.quote), term);
  }
  const fence = String.fromCharCode(96).repeat(3);
  await write('reader_layers', 'set', {refs, structure_version: structureVersion,
    body: 'See (4.15) below. Type this Markdown to number an equation:\n\n' +
      fence + 'markdown\n$$\nx=2\\tag{4.15}\n$$\n' + fence,
  }, {section_id: theorem.id, layer: 'crash'});
  const [code] = await query('(4.15)', owner.book);
  assert.equal(code.kind, 'layer');
  assert.equal(code.layer, 'crash');
  assert.equal(code.quote, '\\tag{4.15}');
  assert.ok(code.snippet.includes(code.quote));
  await f.q('insert into public.source_pages(user_id,source_id,page,body) values ($1,$2,2,$3)',
    [owner.owner, owner.book, '$$\nz=1\\tag{4.16}\n$$']);
  const [virtualTag] = await query('Equation 4.16', owner.book);
  assert.equal(virtualTag.kind, 'page');
  assert.equal(virtualTag.section_id, chapter.id);
  assert.equal(virtualTag.quote, '\\tag{4.16}');

  for (const term of ['ab', 'f(x)']) {
    const formula = await query(term, owner.book);
    assert.deepEqual(new Set(formula.map(hit => hit.kind)), new Set(['layer', 'answer']), term);
    assert.ok(formula.every(hit => hit.section_id === chapter.id && hit.layer === 'explained'), term);
    assert.ok(formula.every(hit => hit.quote.replace(/[\s{}]/g, '') === term), term);
    assert.ok(formula.every(hit => hit.snippet.includes(hit.quote)), term);
  }
  const [spanning] = await query('become continuous', owner.book);
  assert.equal(spanning.layer, 'explained');
  assert.equal(spanning.quote, 'become\n\ncontinuous');

  const [math] = await query(String.raw`\(x^{2} + \frac{ {1} } {y}\)`, owner.book);
  assert.equal(math.section_id, equation.id);
  assert.equal(math.quote, String.raw`x^2 + \frac1y`);
  assert.deepEqual(await query(String.raw`X^{2}+\frac{1}{y}`, owner.book), []);
  const [difference] = await query('x - y', owner.book);
  assert.equal(difference.section_id, equation.id);
  assert.equal(difference.quote, 'x-y');
  assert.equal((await query('WELL-DEFINED', owner.book))[0].section_id, equation.id);
  const [stemmed] = await query('converging', owner.book);
  assert.equal(stemmed.quote.toLowerCase(), 'converge');
  const contextual = (await query('bound continuity', owner.book)).filter(hit => hit.section_id === theorem.id);
  assert.deepEqual(new Set(contextual.map(hit => hit.kind)), new Set(['section', 'layer']));
  assert.ok(contextual.every(hit => hit.quote === 'bound holds and continuity'));
  const hiddenLink = (await query('hilbert-space', owner.book)).find(hit => hit.kind === 'layer');
  assert.equal(hiddenLink.quote, 'hilbert-space');
  assert.match(hiddenLink.snippet, /https:\/\/example.invalid\/hilbert-space/);
  const [unmapped] = await query('unmapped pagination', owner.book);
  assert.equal(unmapped.page, 9);
  assert.equal(unmapped.section_id, chapter.id);
  assert.deepEqual(await query('x'.repeat(241), owner.book), []);
  let mathVersion = 0;
  for (const [body, expected] of [
    ['$a{b}$', true], ['$$a{b}$$', true], ['$a$$b$', false], ['a b', false],
    ['\\$a{b}$', false], ['$$a{b}$', false], ['$a{b}\n$', false], ['$$a{\nb}$$', true], ['$A{B}$', false],
  ]) {
    mathVersion = readerVersion(await write('reader_layers', 'set', {
      body, refs, structure_version: structureVersion,
    }, {section_id: equation.id, layer: 'explained'}, mathVersion));
    const found = (await query('ab', owner.book)).filter(hit => hit.section_id === equation.id && hit.layer === 'explained');
    assert.equal(found.length > 0, expected, body);
  }
  for (const [body, term, expected] of [
    [String.raw`$$\alpha$$` + '\n\n' + String.raw`$$\beta$$`, String.raw`\alpha\beta`, null],
    [String.raw`$\alpha$$\beta$`, String.raw`\alpha\beta`, null],
    [String.raw`$\alpha$ $\beta$`, String.raw`\alpha\beta`, null],
    [String.raw`$\alpha$ {} $\beta$`, String.raw`\alpha\beta`, null],
    [String.raw`$$\alpha {\beta}$$`, String.raw`\alpha\beta`, String.raw`\alpha {\beta`],
    [String.raw`$\alpha$ $\beta$` + '\n\n' + String.raw`$$\alpha {\beta}$$`, String.raw`\alpha\beta`, String.raw`\alpha {\beta`],
    [String.raw`Raw TeX \alpha {\beta}.`, String.raw`\alpha\beta`, String.raw`\alpha {\beta`],
    [String.raw`A closed curve $\gamma$ remains.`, String.raw`closed curve \gamma`, String.raw`closed curve $\gamma`],
    [String.raw`Compare $\alpha$ and $\beta$.`, String.raw`\alpha and \beta`, String.raw`\alpha$ and $\beta`],
  ]) {
    mathVersion = readerVersion(await write('reader_layers', 'set', {
      body, refs, structure_version: structureVersion,
    }, {section_id: equation.id, layer: 'explained'}, mathVersion));
    const found = (await query(term, owner.book)).filter(hit => hit.section_id === equation.id && hit.layer === 'explained');
    if (expected === null) assert.deepEqual(found, [], body);
    else {
      assert.equal(found.length, 1, body);
      assert.equal(found[0].quote, expected, body);
      assert.ok(found[0].snippet.includes(expected), body);
    }
  }
  for (const filename of ['virtual.md', 'virtual.tex', 'mime-detected.data']) {
    const textBook = await f.source(owner.owner, owner.project, filename);
    const opening = section({kind: 'chapter', ord: 0, title: 'Opening', label: '1',
      page_from: null, page_to: null, body: 'First chapter.'});
    const final = section({kind: 'chapter', ord: 1, title: 'Final argument', label: '2',
      page_from: null, page_to: null, body: 'Second chapter.'});
    await f.call(owner.owner, readerCommand('reader_sections', 'replace', textBook, 0, {}, {sections: [opening, final]}));
    const decorated = filename.endsWith('.tex') ? '\\textbf{Final argument}' : '**Final argument**';
    await f.q('update public.sources set filename=$3, storage_path=null, outline=$4::jsonb where user_id=$1 and id=$2',
      [owner.owner, textBook, filename, JSON.stringify([
        {title: '1. Opening', page: 1, level: 0}, {title: '2. ' + decorated, page: 2, level: 0},
        {title: 'Invalid metadata', page: '999999999999999999', level: 0},
      ])]);
    // This continuation page has no heading; the phrase is absent from both
    // saved section bodies, and there is no stored file for a client to scan.
    await f.q('insert into public.source_pages(user_id,source_id,page,body) values ($1,$2,3,$3)',
      [owner.owner, textBook, 'An unindexed virtual passage concludes the final argument.']);
    for (const scope of [textBook, null]) {
      const [virtual] = (await query('unindexed virtual passage', scope)).filter(hit => hit.book_id === textBook);
      assert.equal(virtual.kind, 'page', filename);
      assert.equal(virtual.page, 3, filename);
      assert.equal(virtual.section_id, final.id, filename);
      assert.equal(virtual.section_title, 'Final argument', filename);
    }
    if (filename.endsWith('.tex')) {
      const environments = ['equation', 'align', 'gather', 'multline', 'displaymath', 'alignat', 'flalign'];
      const mathPages = [String.raw`\(m {q}\)`, String.raw`\[m {q}\]`,
        ...environments.flatMap(name => [name, name + '*'].map(environment =>
          '\\begin{' + environment + '}' + (name === 'alignat' ? '{2}' : '') + '\nm {q}\n\\end{' + environment + '}'))];
      for (const [index, body] of mathPages.entries()) {
        await f.q('insert into public.source_pages(user_id,source_id,page,body) values ($1,$2,$3,$4)',
          [owner.owner, textBook, index + 4, 'The source formula follows.\n' + body]);
      }
      const notMath = ['Ordinary prose m q.', String.raw`\(m\)\(q\)`, String.raw`\[m\]\[q\]`,
        String.raw`\\(m {q}\\)`, String.raw`\\[m {q}\\]`,
        String.raw`\\begin{equation}m {q}\\end{equation}`,
        String.raw`\begin{equation}m\end{equation}\begin{equation}q\end{equation}`,
        String.raw`\begin{equation*}m {q}\end{equation}`];
      for (const [index, body] of notMath.entries()) {
        await f.q('insert into public.source_pages(user_id,source_id,page,body) values ($1,$2,$3,$4)',
          [owner.owner, textBook, index + 40, body]);
      }
      await f.q('update public.sources set page_count=$3 where user_id=$1 and id=$2',
        [owner.owner, textBook, 39 + notMath.length]);
      for (const scope of [textBook, null]) {
        const math = (await query('mq', scope)).filter(hit => hit.book_id === textBook);
        assert.deepEqual(math.map(hit => hit.page).sort((a, b) => a - b), mathPages.map((_, index) => index + 4));
        assert.ok(math.every(hit => hit.kind === 'page' && hit.section_id === final.id && hit.layer === 'original'));
        assert.ok(math.every(hit => hit.quote === 'm {q' && hit.snippet.includes(hit.quote)));
      }
      assert.deepEqual(await query('2mq', textBook), []);
    }
  }

  const repeatedBook = await f.source(owner.owner, owner.project, 'Repeated headings');
  const north = section({id: '77777777-7777-4777-8777-777777777701', kind: 'chapter', ord: 0, title: 'North', page_from: null, page_to: null});
  const south = section({id: '77777777-7777-4777-8777-777777777702', kind: 'chapter', ord: 1, title: 'South', page_from: null, page_to: null});
  const northShared = section({id: '77777777-7777-4777-8777-777777777703', parent_id: north.id, kind: 'section', ord: 0, title: 'Shared', page_from: null, page_to: null});
  const southShared = section({id: '77777777-7777-4777-8777-777777777704', parent_id: south.id, kind: 'section', ord: 0, title: 'Shared', page_from: null, page_to: null});
  await f.call(owner.owner, readerCommand('reader_sections', 'replace', repeatedBook, 0, {}, {
    sections: [north, south, northShared, southShared],
  }));
  await f.q('update public.sources set filename=$3, storage_path=null, outline=$4::jsonb where user_id=$1 and id=$2',
    [owner.owner, repeatedBook, 'repeated.tex', JSON.stringify([
      {title: 'North', page: 1, level: 0}, {title: 'Shared', page: 2, level: 1},
      {title: 'South', page: 3, level: 0}, {title: 'Shared', page: 4, level: 1},
      {title: 'Retired heading', page: 7, level: 0},
    ])]);
  await f.q('insert into public.source_pages(user_id,source_id,page,body) values ($1,$2,6,$3),($1,$2,8,$4)',
    [owner.owner, repeatedBook, 'A page-only companion statement.', 'A withdrawn outline passage.']);
  assert.equal((await query('page-only companion statement', repeatedBook))[0].section_id, southShared.id);
  // An unmatched boundary must not reuse the previously resolved Shared section.
  assert.equal((await query('withdrawn outline passage', repeatedBook))[0].section_id, north.id);

  const titleBook = await f.source(owner.owner, owner.project, 'Virtual titles');
  const titleRows = ['Opening', 'C++', 'Shared', '🧮'].map((title, ord) => section({
    kind: 'chapter', title, ord, page_from: null, page_to: null,
  }));
  await f.call(owner.owner, readerCommand('reader_sections', 'replace', titleBook, 0, {}, {sections: titleRows}));
  await f.q('update public.sources set filename=$3, storage_path=null, outline=$4::jsonb where user_id=$1 and id=$2',
    [owner.owner, titleBook, 'headings.md', JSON.stringify(
      ['Opening', 'C', 'C++', 'Shared', 'A Shared', '🧮', '***'].map((title, index) => ({title, page: index + 1, level: 0})),
    )]);
  for (const [page, phrase, target] of [
    [3, 'cpp heading passage', titleRows[1]], [4, 'shared heading passage', titleRows[2]],
    [6, 'emoji heading passage', titleRows[3]], [7, 'unmapped symbols passage', titleRows[0]],
  ]) {
    await f.q('insert into public.source_pages(user_id,source_id,page,body) values ($1,$2,$3,$4)',
      [owner.owner, titleBook, page, phrase]);
    assert.equal((await query(phrase, titleBook))[0].section_id, target.id, phrase);
  }

  await assert.rejects(f.as('', () => f.q("select * from public.reader_search('spectral')"), 'anon'),
    {code: '42501'});

  const headingBook = await f.source(owner.owner, owner.project, 'Heading ranks');
  const mention = section({ord: 0, title: 'Earlier mentions', body: 'See Theorem 9.7 for details. See (8.21), Figure 2.3 and § 3.2.'});
  const declaration = section({ord: 1, title: 'Saved declarations', body: 'The saved layer contains the statements.'});
  const codeSection = section({ord: 2, title: 'Code examples', body: 'Examples of Markdown syntax.'});
  const headingRevision = readerVersion(await f.call(owner.owner, readerCommand('reader_sections', 'replace', headingBook, 0, {}, {
    sections: [mention, declaration, codeSection],
  })));
  await f.call(owner.owner, readerCommand('reader_layers', 'set', headingBook, 0,
    {section_id: codeSection.id, layer: 'explained'}, {
      body: fence + 'markdown\n## Theorem 9.7\n' + fence,
      refs: [{kind: 'section', section_id: codeSection.id}], structure_version: headingRevision,
    }));
  let headingVersion = 0;
  for (const [term, heading, continuation = ''] of [
    ['Theorem 9.7', '## **Theorem 9.7**: Compactness'],
    ['Theorem 9.7', '## Theorem  9.7: Compactness'],
    ['Theorem 9.7', 'Theorem 9.7: Compactness\n-----------------------'],
    ['eq. (8.21)', '## Equation (8.21): Identity'],
    ['eq. (8.21)', '> ## Equation 8.21: Identity', '\n>\n> $$ x+y=z $$'],
    ['eq. (8.21)', '- ## Equation 8.21: Identity', '\n  \n  $$ x+y=z $$'],
    ['eq. (8.21)', '3. ## Equation 8.21: Identity'],
    ['eq. (8.21)', '> - ## Equation 8.21: Identity'],
    ['eq. (8.21)', '- > ## Equation 8.21: Identity'],
    ['Fig. 2.3', '## Figure 2.3 — Boundary'],
    ['§ 3.2', '## § 3.2: Normalization'],
  ]) {
    const body = 'We will apply ' + term + ' below.\n\n' + heading + continuation + '\n\nEvery compact metric space is complete.';
    headingVersion = readerVersion(await f.call(owner.owner, readerCommand('reader_layers', 'set', headingBook, headingVersion,
      {section_id: declaration.id, layer: 'explained'}, {
        body, refs: [{kind: 'section', section_id: declaration.id}], structure_version: headingRevision,
      })));
    for (const scope of [headingBook, null]) {
      const [top] = await query(term, scope, 0, 1);
      assert.equal(top.book_id, headingBook, term);
      assert.equal(top.section_id, declaration.id, term);
      assert.equal(top.kind, 'layer', term);
      assert.equal(top.layer, 'explained', term);
      assert.equal(top.anchor, null, term);
      assert.equal(top.quote, heading, term);
      assert.ok(top.rank >= 93, term);
    }
    if (term === 'Theorem 9.7') {
      const ranked = await query(term, headingBook);
      assert.ok(ranked[0].rank > ranked.find(hit => hit.section_id === mention.id).rank);
      assert.ok(ranked.find(hit => hit.section_id === codeSection.id).rank < 90);
    }
  }
  for (const body of [
    '## Theorem 9.70', '## Theorem 9.7.1', '## Theorem 9.7a', '## The_or_em 9.7', '## The__or__em 9.7', '## Theorem {9.7}',
    '    ## Theorem 9.7', '\\## Theorem 9.7', '####### Theorem 9.7',
    fence + '\n## Theorem 9.7\n' + fence,
    fence + '`\n' + fence + '\n## Theorem 9.7\n' + fence + '`',
    fence + '\n    ' + fence + '\n## Theorem 9.7\n' + fence,
    fence + '\n\t' + fence + '\n## Theorem 9.7\n' + fence,
    '~~~\n## Theorem 9.7\n' + fence,
    '- ' + fence + '\n  ## Theorem 9.7\n  ' + fence,
    '<!--\n## Theorem 9.7\n-->', '<pre>\n## Theorem 9.7\n</pre>',
    '<div>\n## Theorem 9.7\n</div>', '<custom-tag>\n## Theorem 9.7\n</custom-tag>', 'An earlier paragraph.\nTheorem 9.7\n---',
    '>     ## Theorem 9.7', '-     ## Theorem 9.7', 'An earlier paragraph.\n2. ## Theorem 9.7',
    fence + '\n> ## Theorem 9.7\n' + fence,
    '> ' + fence + '\n> ## Theorem 9.7\n> ' + fence,
    '> ' + fence + '\n>> ' + fence + '\n> ## Theorem 9.7\n> ' + fence,
    '> ' + fence + '\n>     ' + fence + '\n> ## Theorem 9.7\n> ' + fence,
    '> - ' + fence + '\n>   ## Theorem 9.7\n>   ' + fence,
    '> <pre>\n> ## Theorem 9.7\n> </pre>', '- <div>\n  ## Theorem 9.7\n  </div>',
  ]) {
    const [row] = await f.as(owner.owner, () => f.q('select public.reader_search_heading($1,$2) as heading', [body, 'Theorem 9.7']));
    assert.equal(row.heading, null, body);
  }
  for (const [body, expected] of [
    ['## **Theorem** **9.7**', '## **Theorem** **9.7**'],
    ['## **Theorem *9.7***', '## **Theorem *9.7***'],
    ['***\nTheorem 9.7\n---', 'Theorem 9.7\n---'],
    ['##\nTheorem 9.7\n---', 'Theorem 9.7\n---'],
    [fence + '\n## Theorem 9.7\n' + fence + '`\n\n## Theorem 9.7: Actual', '## Theorem 9.7: Actual'],
    ['- ' + fence + '\n  ## Theorem 9.7\n## Theorem 9.7: Actual', '## Theorem 9.7: Actual'],
    ['- Introduction\n    ## Theorem 9.7: Actual', '    ## Theorem 9.7: Actual'],
    ['> Theorem 9.7\n> ---', '> Theorem 9.7\n> ---'],
    ['- Theorem 9.7\n  ---', '- Theorem 9.7\n  ---'],
    ['> ' + fence + '\n> ## Theorem 9.7\n## Theorem 9.7: Actual', '## Theorem 9.7: Actual'],
    ['- <pre>\n  ## Theorem 9.7\n## Theorem 9.7: Actual', '## Theorem 9.7: Actual'],
  ]) {
    const [row] = await f.as(owner.owner, () => f.q('select public.reader_search_heading($1,$2) as heading', [body, 'Theorem 9.7']));
    assert.equal(row.heading, expected, body);
  }
  await assert.rejects(f.as('', () => f.q("select public.reader_search_heading('## Theorem 9.7','Theorem 9.7')"), 'anon'),
    {code: '42501'});

  console.log('PASS reader search ranks, paginates, routes pages, prioritizes parsed-heading candidates, discovers labels and tags, normalizes TeX, and isolates owners');
} finally {
  await f.db.close();
}
