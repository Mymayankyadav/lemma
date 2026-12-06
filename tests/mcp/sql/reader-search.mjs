import assert from 'node:assert/strict';
import {openReaderDb, readerCommand, readerVersion, section} from './fixtures/reader.mjs';

const f = await openReaderDb(process.env.N191_POSTGRES_URL);
try {
  const owner = await f.student('reader-search-owner');
  const other = await f.student('reader-search-other');
  await assert.rejects(f.source(owner.owner, owner.project, 'Reader search second book'), {code: '22001'});
  const second = await f.source(owner.owner, owner.project, 'Search second book');
  const contextBody = 'Read [the theorem](https://example.invalid/hilbert-space).\n\n' +
    'A boundless region appears at first.\n\nThe bound holds and continuity follows.';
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
    body: 'Spectral continuity gives an intuitive explanation here.', refs, structure_version: structureVersion,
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
      'Why is this true?','answered','Spectral continuity is a consequence of the bound.')
  `, [owner.owner, owner.book, chapter.id]);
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
  await assert.rejects(f.as('', () => f.q("select * from public.reader_search('spectral')"), 'anon'),
    {code: '42501'});

  console.log('PASS reader search ranks, paginates, resolves numbered labels and TeX, and isolates owners');
} finally {
  await f.db.close();
}
