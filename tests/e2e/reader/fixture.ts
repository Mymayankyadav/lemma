import {readFileSync} from 'node:fs';
import type {BrowserContext, Page, Route} from '@playwright/test';
import type {ReaderMark} from '../../../src/data/reader';
import {parseReaderDocument, type ReaderSection} from '../../../src/reader/doc';
import {splitTextSource} from '../../../src/pdf/text-source';

export type ReaderFixtureSurface = Pick<Page, 'addInitScript' | 'route'>;

const latex = readFileSync(new URL('../../fixtures/reader/reading-view.tex', import.meta.url), 'utf8');
const pdf = readFileSync(new URL('../../fixtures/reader/rotated-source.pdf', import.meta.url));
const tallPdf = readFileSync(new URL('../../fixtures/reader/tall-scan.pdf', import.meta.url));
const figureArchive = Buffer.from(readFileSync(new URL('../../fixtures/reader/reading-pdf-figure.zip.b64', import.meta.url), 'utf8').trim(), 'base64');
const nativeUpload = readFileSync(new URL('../../fixtures/reader/reading-native-upload.pdf', import.meta.url));
const plot = JSON.parse(readFileSync(new URL('../../../contracts/v2/reader-figure.fixtures.json', import.meta.url), 'utf8')).valid[0];
const article = parseReaderDocument(new File([latex], 'reading-view.tex'));
const figureArticle = parseReaderDocument(new File([new Uint8Array(figureArchive)], 'reading-view.zip'));
const storedSource = splitTextSource(latex, 'tex');
const storedArticle = parseReaderDocument(new File([storedSource.pages.map(page => page.body).join('\n\n')], 'reading-view.tex'));
const uuid = (n: number) => '88888888-8888-4888-8888-' + String(n).padStart(12, '0');
const sourceId = {latex: uuid(1), pdf: uuid(2)};
const at = '2026-12-05T10:00:00.000Z';
const byLayer = (section: string, layer: string) => section + ':' + layer;

type Row = {
  id: string; source_id: string; section_id: string; layer: string; version: number;
  anchor?: {exact: string; page?: number} | null; status?: string; seconds_read?: number;
};
type SearchCall = {p_query: string; p_book: string | null; p_offset: number; p_limit: number};
type ProposalRow = {
  id: string; user_id: string; project_id: string; kind: string; status: string; origin: string;
  payload: {front: string; back: string; type: string; kind: string; source?: string; page?: string};
  reason: string; created_at: string; session_id: string | null; withdrawn_at: string | null;
};

function bookRows(sections: ReaderSection[]) {
  let count = 0;
  const rows: Array<{
    id: string; source_id: string; parent_id: string | null; ord: number; kind: string; title: string;
    label: string | null; anchor: string | null; page_from: number | null; page_to: number | null;
    body: string; words: number; minutes: unknown; structure_version: number; active: boolean;
  }> = [];
  function walk(children: ReaderSection[], parent: string | null) {
    for (const section of children) {
      const ord = ++count;
      const id = uuid(10 + ord);
      rows.push({
        id, source_id: sourceId.latex, parent_id: parent, ord, kind: section.kind, title: section.title,
        label: section.number ?? null, anchor: section.label ?? section.id, page_from: null, page_to: null,
        body: 'Original text from the imported document.', words: section.words, minutes: section.minutes, structure_version: 1, active: true,
      });
      walk(section.children, id);
    }
  }
  walk(sections, null);
  return rows;
}

export function readerPdf(pages: readonly (readonly string[])[], {height = 792, y = height - 72} = {}) {
  const font = 3 + pages.length * 2;
  const kids = pages.map((_, index) => (3 + index * 2) + ' 0 R').join(' ');
  const objects = ['<< /Type /Catalog /Pages 2 0 R >>', '<< /Type /Pages /Kids [' + kids + '] /Count ' + pages.length + ' >>'];
  for (const [index, lines] of pages.entries()) {
    const stream = 'BT /F1 14 Tf 72 ' + y + ' Td\n' + lines.map((line, at) =>
      (at ? '0 -22 Td\n' : '') + '(' + line.replace(/[\\()]/g, '\\$&') + ') Tj\n').join('') + 'ET\n';
    objects.push('<< /Type /Page /Parent 2 0 R /MediaBox [0 0 612 ' + height + '] /Resources << /Font << /F1 ' + font + ' 0 R >> >> /Contents ' +
      (4 + index * 2) + ' 0 R >>', '<< /Length ' + stream.length + ' >>\nstream\n' + stream + 'endstream');
  }
  objects.push('<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>');
  let pdf = '%PDF-1.7\n';
  const offsets = [0];
  objects.forEach((object, index) => {offsets.push(pdf.length); pdf += (index + 1) + ' 0 obj\n' + object + '\nendobj\n';});
  const start = pdf.length;
  pdf += 'xref\n0 ' + offsets.length + '\n0000000000 65535 f \n' + offsets.slice(1).map(at => String(at).padStart(10, '0') + ' 00000 n \n').join('') +
    'trailer\n<< /Size ' + offsets.length + ' /Root 1 0 R >>\nstartxref\n' + start + '\n%%EOF\n';
  return Buffer.from(pdf);
}

export async function readerFixture({localFigureAnchor = false, textbookTools = false, textOnly = false, pdfOverride, pdfTranscription, longPassage, transcriptionOnly = false,
  storedText = false, extensionlessPdf = false, tallScan = false, pdfFigure = false, nativeNamedPdf = false, topologySections = false,
  pdfExplanationBody}: {
  storedText?: boolean; extensionlessPdf?: boolean; tallScan?: boolean; pdfFigure?: boolean; nativeNamedPdf?: boolean;
  pdfExplanationBody?: string;
  longPassage?: string; transcriptionOnly?: boolean; topologySections?: boolean;
  localFigureAnchor?: boolean; textbookTools?: boolean; textOnly?: boolean; pdfOverride?: Buffer; pdfTranscription?: readonly string[];
} = {}) {
  const sourceText = longPassage ? latex.replace('The total number of turns is the winding number.', longPassage) : latex;
  const sourceTex = textbookTools ? sourceText.replace('\\begin{proof}',
    'Compare equation \\eqref{eq:winding} and \\autoref{fig:loops}.\n\n\\begin{proof}')
    .replace('\\label{sec:cauchy}', '\\label{sec:cauchy}\nSee Theorem 9.7 for details.\n') : sourceText;
  const parsed = await (pdfFigure ? figureArticle : storedText ? storedArticle : textbookTools || longPassage
    ? parseReaderDocument(new File([sourceTex], 'reading-view.tex')) : article);
  const virtual = splitTextSource(sourceTex, 'tex');
  const sections = bookRows(parsed.sections);
  if (textOnly) for (const [index, heading] of virtual.outline.entries()) {
    const row = sections.find(section => section.title === heading.title);
    if (row) row.body = virtual.pages.filter(page => page.page >= heading.page &&
      page.page < (virtual.outline[index + 1]?.page ?? Infinity)).map(page => page.body).join('\n\n');
  }
  const winding = sections.find(row => row.anchor === 'sec:winding')!;
  const chapter = sections.find(row => row.kind === 'chapter')!;
  const example = sections.find(row => row.title === 'Reading the example')!;
  const cauchy = sections.find(row => row.anchor === 'sec:cauchy')!;
  if (textbookTools) cauchy.body = 'See Theorem 9.7 for details.';
  const storedTheorem = {...winding, id: uuid(48), parent_id: cauchy.id, ord: sections.length + 1,
    kind: 'theorem', title: 'Compactness lemma', anchor: 'thm:stored', label: '3.2',
    body: 'Every compact metric space is complete.'};
  if (textbookTools) sections.push(storedTheorem);
  const nativeOutline = sections.map(row => ({title: row.title.slice(0, 200), page: row.ord, level: row.parent_id ? 1 : 0}));
  const theorem = {...cauchy, id: uuid(49), parent_id: cauchy.id, kind: 'theorem', ord: 0,
    anchor: 'thm:cauchy', title: 'Theorem 1.1 Integrals around a small loop', body: 'The integrals vanish.'};
  if (pdfFigure) sections.push(theorem);
  const textCitationPage = pdfFigure ? cauchy.ord : storedSource.outline.find(item => item.title === "Cauchy's theorem")!.page;
  const pdfSection = {
    ...winding, source_id: sourceId.pdf, id: uuid(50), parent_id: null, ord: 1, label: '2', anchor: 'compactness',
    title: 'Compactness', body: textbookTools ? 'A compact set admits a finite subcover.' : '',
    page_from: tallScan || transcriptionOnly ? 1 : 2, page_to: tallScan ? 1 : transcriptionOnly ? pdfTranscription?.length ?? 2 : 3,
    minutes: {original: 1, explained: 1, crash: 1},
  };
  const pdfPrevious = {...pdfSection, id: uuid(51), ord: 0, label: '1', anchor: 'open-sets', title: 'Open sets',
    page_from: 1, page_to: 1, body: 'A topology specifies which sets are open. Arbitrary unions and finite intersections of open sets are open.'};
  const pdfNext = {...pdfSection, id: uuid(52), ord: 2, label: '3', anchor: 'continuity', title: 'Continuity',
    page_from: 3, page_to: 3, body: 'A map is continuous when the inverse image of each open set is open. Continuous images of compact spaces are compact.'};
  if (topologySections) pdfSection.page_to = 2;
  const pdfSections = topologySections ? [pdfPrevious, pdfSection, pdfNext] : [pdfSection];
  const pageCount = (pdfBook: boolean) => pdfBook ? pdfTranscription?.length ?? (tallScan ? 1 : 3) :
    textOnly ? virtual.pageCount : storedText ? storedSource.pageCount : pdfFigure ? nativeOutline.length : null;
  const positions = new Map<string, Row>([[sourceId.latex, {
    id: uuid(60), source_id: sourceId.latex, section_id: winding.id, layer: 'original', anchor: null, version: 1,
  }]]);
  const progress = new Map<string, Row>();
  if (textbookTools) {
    const states = [
      {section_id: cauchy.id, layer: 'original', status: 'done', seconds_read: 95},
      {section_id: winding.id, layer: 'original', status: 'reading', seconds_read: 15},
      {section_id: winding.id, layer: 'explained', status: 'skimmed', seconds_read: 18},
      {section_id: winding.id, layer: 'crash', status: 'skipped', seconds_read: 0},
    ];
    states.forEach((state, i) => progress.set(byLayer(state.section_id, state.layer), {
      ...state, id: uuid(170 + i), source_id: sourceId.latex, version: 1,
    }));
  }
  const marks = new Map<string, ReaderMark>();
  const searches: SearchCall[] = [];
  const proposals = new Map<string, ProposalRow>();
  const virtualPage = virtual.pages.find(page => page.body.includes('accumulated change of angle'))!.page;
  const searchRows = [
    ...['finite subcover', 'compact set'].map(query => ({
      query,
      hit_id: '2', book_id: sourceId.pdf, book_title: 'Topology notes', section_id: pdfSection.id,
      section_title: pdfSection.title, layer: 'original', kind: 'page', anchor: null, page: 2,
      snippet: 'A compact set admits a finite subcover.', quote: query, excerpt: null, rank: 8,
    })),
    {
      query: 'accumulated change of angle', hit_id: String(virtualPage), book_id: sourceId.latex,
      book_title: 'Complex Analysis', section_id: winding.id, section_title: winding.title,
      layer: 'original', kind: 'page', anchor: null, page: virtualPage,
      snippet: 'The integral measures the accumulated change of angle.', quote: 'accumulated change of angle', excerpt: null, rank: 64,
    },
    ...['bound continuity', 'hilbert-space'].map(query => ({
      query, hit_id: uuid(61), book_id: sourceId.latex, book_title: 'Complex Analysis', section_id: winding.id,
      section_title: winding.title, layer: 'explained', kind: 'layer', anchor: null, page: null,
      snippet: query === 'hilbert-space' ? 'Read [the theorem](https://example.invalid/hilbert-space).' :
        'A boundless region appears at first. The bound holds and continuity follows.',
      quote: query === 'hilbert-space' ? query : 'bound holds and continuity', excerpt: null, rank: 33,
    })),
    ...[
      {query: 'ab', kind: 'layer', snippet: 'The product is $a{b}$.', quote: 'a{b'},
      {query: 'become continuous', kind: 'layer', snippet: 'The eigenvalues become continuous across the limiting interval.', quote: 'become\n\ncontinuous'},
      {query: '(4.13)', kind: 'layer', snippet: 'x=2\\tag{4.13}', quote: '\\tag{4.13}'},
      {query: '(4.15)', kind: 'layer', snippet: 'x=2\\tag{4.15}', quote: '\\tag{4.15}'},
    ].map(result => ({
      ...result, hit_id: uuid(61) + ':' + result.query, book_id: sourceId.latex, book_title: 'Complex Analysis',
      section_id: winding.id, section_title: winding.title, layer: 'explained', anchor: null, page: null, excerpt: null, rank: 100,
    })),
    // The SQL fixture verifies this declaration tier before limit/offset. Keep
    // the competing prose row here so the browser must choose the first hit.
    {query: 'theorem 9.7', hit_id: cauchy.id, book_id: sourceId.latex, book_title: 'Complex Analysis',
      section_id: cauchy.id, section_title: cauchy.title, layer: 'original', kind: 'section', anchor: null, page: null,
      excerpt: null, snippet: cauchy.body, quote: 'Theorem 9.7', rank: 64},
    {query: 'theorem 9.7', hit_id: uuid(61), book_id: sourceId.latex, book_title: 'Complex Analysis',
      section_id: winding.id, section_title: winding.title, layer: 'explained', kind: 'layer', anchor: null, page: null,
      excerpt: null, snippet: '## Theorem 9.7 Every compact metric space is complete.', quote: '## Theorem 9.7', rank: 93},
  ];
  const positionHistory = new Map<string, {at: string; actionNumber: number}>();
  const positionOperations = new Map<string, string>();
  let commandCount = 0;
  const receipts = new Map<string, {status: string; operationId: string; actionNo: number; changed: {id: string; version: number}[]}>();
  const receiptResources = new Map<string, string>();
  const figureHeading = 'Moving the origin between the loops';
  const originalEquationBlock = parsed.references['eq:winding'].blockId;
  const columns = Array.from({length: 32}, (_, index) => String(index + 1));
  const wideTable = [columns, columns.map(() => '---'), columns]
    .map(row => '| ' + row.join(' | ') + ' |').join('\n');
  const explained = {
    id: uuid(61), source_id: sourceId.latex, section_id: winding.id, layer: 'explained',
    body: [
      'Think of the winding number as ${n(\\gamma,z_0)}$ full turns.',
      'Stand at $z_0$ and watch a point move along the loop. Each small change in angle adds to the count.',
      ...(textbookTools ? [
        'See the [stored theorem](#thm:stored).',
        'Read [the theorem](https://example.invalid/hilbert-space).',
        'A boundless region appears at first.',
        'The bound holds and continuity follows.',
        'The product is $a{b}$.',
        'The eigenvalues become',
        'continuous across the limiting interval.',
        'See (4.13) below.',
        '$$\nx=2\\tag{4.13}\n$$',
        'See (4.15) below. Type this Markdown to number an equation:',
        '```markdown\n$$\nx=2\\tag{4.15}\n$$\n```',
        'We will apply Theorem 9.7 after the example.',
        'See the [local theorem](#theorem-97), [local equation](#equation-821), [local figure](#figure-23), and [review notes](#review-notes).',
        '## Theorem 9.7',
        'Every compact metric space is complete.',
        '### Proof detail',
        'Take a Cauchy sequence in the compact space.',
        '## Equation (8.21)',
        '$$x^2 + y^2 = 1$$',
        '## Figure 2.3',
        '![The boundary curve](loop.svg "The boundary curve")',
        '# Review notes',
        'This note is outside the numbered declarations.',
      ] : []),
      localFigureAnchor ? '## ' + figureHeading : figureHeading,
      'A small move inside one region leaves the number unchanged. The count can change when the point crosses the curve.[^intuition]',
      // Give the layer enough independently numbered blocks to reuse the original equation's ID.
      ...(localFigureAnchor ? [
        'The starting point can be anywhere on the curve.',
        'The direction of travel determines the sign.',
        'Tracing a curve twice doubles the winding number.',
        'A curve that retraces its path has net winding number zero.',
        'Moving the marked point can change which region contains it.',
        wideTable,
        '```text\nwinding = ' + 'angleDifference + '.repeat(30) + 'closingAngle\n```',
      ] : []),
      '[^intuition]: This explanation uses the continuous choice of an angle along the curve.',
    ].join('\n\n'),
    refs: [{kind: 'section', section_id: cauchy.id}, ...(storedText || pdfFigure ? [{kind: 'page', page: textCitationPage}] : []), ...(textbookTools ? [{kind: 'section', section_id: storedTheorem.id}] : [])],
    author: 'claude', handoff_id: uuid(62),
    stale: false, cleared: false, version: 1,
  };
  const pdfExplanation = {
    ...explained, id: uuid(65), source_id: sourceId.pdf, section_id: pdfSection.id, handoff_id: uuid(66),
    body: pdfExplanationBody ?? 'See the [local theorem](#theorem-97).\n\n## Theorem 9.7\n\nEvery compact metric space is complete.',
    refs: [{kind: 'page', page: 2}],
  };
  const figure = {
    id: uuid(63), source_id: sourceId.latex, section_id: winding.id, version: 1, spec: plot,
    caption: '', author: 'claude', anchor: {
      exact: localFigureAnchor ? '#moving-the-origin-between-the-loops' : figureHeading, prefix: '', suffix: '',
    },
  };
  const originalFigure = {
    ...figure, id: uuid(64), caption: 'Original equation figure',
    anchor: {exact: 'eq:winding', prefix: '', suffix: ''},
  };

  async function install(page: ReaderFixtureSurface) {
    const owner = uuid(80), projectId = uuid(81), sessionId = uuid(82);
    const user = {id: owner, email: 'reader@example.invalid', app_metadata: {}, user_metadata: {}};
    const expires = Math.floor(Date.now() / 1000) + 3600;
    const encode = (value: unknown) => Buffer.from(JSON.stringify(value)).toString('base64url');
    const token = [encode({alg: 'HS256', typ: 'JWT'}), encode({sub: owner, session_id: sessionId, exp: expires}), 'fixture'].join('.');
    await page.addInitScript(({user, token, expires}) => {
      localStorage.setItem('sb-yemqnhnztlbyxmjxidis-auth-token', JSON.stringify({
        user, access_token: token, expires_at: expires, expires_in: 3600, token_type: 'bearer', refresh_token: 'fixture',
      }));
    }, {user, token, expires});
    await page.route('**/auth/v1/**', route => route.fulfill({json: user}));
    const settings = {desired_retention: .9, new_per_day: 20, reviews_per_day: 200, rollover_hour: 4, time_zone: 'UTC'};
    const payload: Record<string, unknown> = {
      'rpc/bootstrap': settings, 'rpc/lemma_plan_released': false,
      'rpc/home_summary': {projects: [], due: 0, pendingProposals: 0, resume: null},
      'rpc/exam_home_summary': {projects: [], due: 0, pendingProposals: 0, resume: null, exam: {sittings: []}},
      settings: [settings],
    };
    await page.route('**/storage/v1/**', async route => {
      const path = new URL(route.request().url()).pathname;
      const nativePath = sourceId.latex + '.pdf';
      const format = path.includes('reading-view.') || path.endsWith('/' + nativePath) ? 'latex' : 'pdf';
      if (route.request().method() === 'POST') {
        return route.fulfill({json: {signedURL: '/object/sign/sources/' + owner +
          (format === 'latex' ? (pdfFigure ? '/' + nativePath : '/reading-view.tex') : '/sample.pdf') + '?token=fixture'}});
      }
      return route.fulfill(format === 'latex'
        ? {body: pdfFigure ? nativeUpload : sourceTex, contentType: pdfFigure ? 'application/pdf' : 'application/x-tex', headers: {'access-control-allow-origin': '*'}}
        : {body: pdfOverride ?? (tallScan ? tallPdf : pdf), contentType: 'application/pdf', headers: {'access-control-allow-origin': '*'}});
    });
    await page.route('**/rest/v1/**', async route => {
      const request = route.request();
      const url = new URL(request.url());
      const path = url.pathname.split('/rest/v1/')[1];
      const eq = (name: string) => url.searchParams.get(name)?.replace(/^eq\./, '');
      const source = eq('source_id') ?? eq('id') ?? sourceId.latex;
      const isPdf = source === sourceId.pdf;
      const sectionId = eq('section_id');
      const receiptFor = (operationId: string, id: string, version: number) => {
        const receipt = {status: 'ok', operationId, actionNo: ++commandCount, changed: [{id, version}]};
        receipts.set(operationId, receipt);
        return route.fulfill({json: receipt});
      };
      const conflict = (operationId: string, version: number) => route.fulfill({
        json: {status: 'conflict', operationId, changed: [], actionNo: null, conflict: {currentVersion: version}},
      });
      if (path === 'rpc/reader_command') {
        const {p} = request.postDataJSON();
        const existing = receipts.get(p.operationId);
        if (existing) return route.fulfill({json: existing});
        if (p.resource === 'reader_marks') {
          const id = p.target.id ?? uuid(300 + commandCount);
          const previous = marks.get(id);
          const version = previous?.version ?? 0;
          if (p.expectedVersion !== version) return conflict(p.operationId, version);
          if (p.operation === 'delete') marks.delete(id);
          else marks.set(id, {colour: null, note: null, ...previous, ...p.patch, id, source_id: p.target.source_id, version: version + 1});
          return receiptFor(p.operationId, id, p.operation === 'delete' ? version : version + 1);
        }
        const isPosition = p.resource === 'reader_positions';
        if (!isPosition && p.resource !== 'reader_progress') return route.fulfill({status: 400, json: {message: 'Unexpected fixture command'}});
        const key = isPosition ? p.target.source_id : byLayer(p.target.section_id, p.target.layer);
        const store = isPosition ? positions : progress;
        const prior = store.get(key);
        const version = prior?.version ?? 0;
        if (p.expectedVersion !== version) return conflict(p.operationId, version);
        const row = {...p.target, ...p.patch, id: prior?.id ?? uuid(100 + commandCount), version: version + 1};
        store.set(key, row);
        const receipt = {status: 'ok', operationId: p.operationId, actionNo: ++commandCount, changed: [{id: row.id, version: row.version}]};
        if (isPosition) {
          positionHistory.set(row.id, {at: new Date().toISOString(), actionNumber: receipt.actionNo});
          positionOperations.set(p.target.source_id, p.operationId);
        }
        receipts.set(p.operationId, receipt);
        receiptResources.set(p.operationId, p.resource);
        return route.fulfill({json: receipt});
      }
      if (path === 'rpc/reader_search') {
        const call = request.postDataJSON() as SearchCall;
        searches.push(call);
        return route.fulfill({json: searchRows.filter(row => (!call.p_book || row.book_id === call.p_book) &&
          row.query === call.p_query.trim().toLowerCase()).slice(call.p_offset, call.p_offset + call.p_limit)});
      }
      if (path === 'proposals' && request.method() === 'POST') {
        const write = request.postDataJSON() as ProposalRow | ProposalRow[];
        for (const row of Array.isArray(write) ? write : [write]) {
          if (!proposals.has(row.id)) proposals.set(row.id, {...row, created_at: at, session_id: null, withdrawn_at: null});
        }
        return route.fulfill({status: 201});
      }
      let data: unknown;
      switch (path) {
        case 'reader_books':
          data = (eq('source_id') ? [source] : [sourceId.latex, sourceId.pdf]).map(id => ({
            source_id: id, project_id: projectId, title: id === sourceId.pdf ? 'Topology notes' : 'Complex Analysis',
            page_count: pageCount(id === sourceId.pdf),
            structure_version: id === sourceId.pdf ? pdfSection.structure_version : Math.max(1, ...sections.map(row => row.structure_version)),
          }));
          break;
        case 'sources': {
          const filename = isPdf ? (transcriptionOnly ? '' : extensionlessPdf ? 'Topology notes' : nativeNamedPdf ? 'sample.tex' : 'sample.pdf') : pdfFigure ? 'reading-view.zip' : 'reading-view.tex';
          const storage_path = isPdf && transcriptionOnly || !isPdf && (storedText || textOnly) ? null : owner + '/' + (isPdf ? 'sample.pdf' : pdfFigure ? sourceId.latex + '.pdf' : filename);
          const outline = isPdf ? [] : textOnly ? virtual.outline : storedText ? storedSource.outline : pdfFigure ? nativeOutline : [];
          data = [{id: source, user_id: owner, project_id: projectId, title: isPdf ? 'Topology notes' : 'Complex Analysis',
            short: isPdf ? 'Topology' : 'Complex analysis', status: 'ready', page_count: pageCount(isPdf), created_at: at,
            filename, storage_path, outline, has_text: !isPdf || transcriptionOnly || !pdfTranscription && textbookTools, version: 1,
            projects: {id: projectId, slug: 'logic', title: 'Logic'}}];
          break;
        }
        case 'source_pages':
          data = isPdf && pdfTranscription ? pdfTranscription.map((body, index) => ({page: index + 1, label: String(index + 1), body})) :
            !isPdf && textOnly ? virtual.pages : !isPdf && storedText ? storedSource.pages : textbookTools && isPdf ? [
            {page: 2, label: '2', body: '2 Compactness\nA compact set admits a finite subcover.'},
            {page: 3, label: '3', body: 'The next page gives a proof.'},
          ] : [];
          break;
        case 'reader_sections':
          data = (isPdf ? pdfSections : sections).filter(row => (!eq('id') || row.id === eq('id')) &&
            (eq('active') === undefined || row.active === (eq('active') === 'true')));
          break;
        case 'reader_layers':
          data = sectionId === winding.id ? [explained] : textbookTools && sectionId === pdfSection.id ? [pdfExplanation] : [];
          break;
        case 'reader_figures':
          data = sectionId === winding.id ? (localFigureAnchor ? [figure, originalFigure] : [figure]) : [];
          break;
        case 'reader_positions': {
          const row = positions.get(source);
          data = row ? [row] : [];
          break;
        }
        case 'reader_progress':
          data = [...progress.values()].filter(row => row.source_id === source &&
            (!sectionId || row.section_id === sectionId) && (!eq('layer') || row.layer === eq('layer')));
          break;
        case 'reader_marks':
          data = [...marks.values()].filter(row => row.source_id === source && (!eq('id') || row.id === eq('id'))).map(row => ({
            ...row, anchor: Object.fromEntries(Object.entries(row.anchor).sort(([a], [b]) => a.length - b.length || a.localeCompare(b))),
          }));
          break;
        case 'proposals':
          data = [...proposals.values()].filter(row => !eq('id') || row.id === eq('id'));
          break;
        case 'projects':
          data = textbookTools ? [{id: projectId, slug: 'logic'}] : [];
          break;
        case 'command_receipts': {
          const contains = url.searchParams.get('result');
          const match = contains?.startsWith('cs.') ? JSON.parse(contains.slice(3)) as {status?: string; changed?: {id: string; version: number}[]} : {};
          data = [...receipts.values()].filter(receipt =>
            (!eq('operation_id') || receipt.operationId === eq('operation_id')) &&
            (!eq('resource') || receiptResources.get(receipt.operationId) === eq('resource')) &&
            (!eq('result->>actionNo') || String(receipt.actionNo) === eq('result->>actionNo')) &&
            (!match.status || receipt.status === match.status) &&
            (!match.changed || match.changed.every(expected => receipt.changed.some(row => row.id === expected.id && row.version === expected.version))))
            .map(receipt => ({operation_id: receipt.operationId, status: receipt.status}));
          break;
        }
        case 'action_changes': {
          const row = JSON.parse(eq('row_pk') ?? '{}');
          const activeLayer = url.searchParams.get('actions.undone_by') === 'is.null' &&
            url.searchParams.get('actions.undoes') === 'is.null';
          const time = row.id === explained.id && !activeLayer ? '2026-12-07T10:00:00.000Z' : at;
          const saved = positionHistory.get(row.id);
          data = [{row_pk: row, action_number: String(saved?.actionNumber ?? 0), actions: {created_at: saved?.at ?? time, undoes: null}}];
          break;
        }
        default:
          data = payload[path] ?? [];
      }
      return fulfillRows(route, data);
    });
  }

  function retireSections(ids?: string[]) {
    const version = Math.max(1, ...sections.map(row => row.structure_version)) + 1;
    for (const row of sections) if (!ids || ids.includes(row.id)) {row.active = false; row.structure_version = version;}
  }
  return {ids: sourceId, sections, chapter, winding, cauchy, example, storedTheorem, pdfSection, pdfPrevious, pdfNext, originalEquationBlock, virtualPage,
    theorem, textCitationPage, positionOperations, positions, progress, marks, searches, proposals, retireSections, install};
}

function fulfillRows(route: Route, data: unknown) {
  const single = route.request().headers().accept?.includes('vnd.pgrst.object');
  return route.fulfill({json: single && Array.isArray(data) ? data[0] ?? null : data});
}

export function readerUrl(book: string, section?: string, query = '') {
  return './?demo=0&flags=reader,v7Shell,v6Shell#/read/' + book + (section ? '/' + section : '') + query;
}

export async function newReaderPage(context: BrowserContext, fixture: Awaited<ReturnType<typeof readerFixture>>) {
  const page = await context.newPage();
  await fixture.install(page);
  return page;
}
