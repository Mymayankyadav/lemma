import {readFileSync} from 'node:fs';
import type {BrowserContext, Page, Route} from '@playwright/test';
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

export async function readerFixture({localFigureAnchor = false, storedText = false, extensionlessPdf = false,
  tallScan = false, pdfFigure = false, nativeNamedPdf = false}: {
  localFigureAnchor?: boolean; storedText?: boolean; extensionlessPdf?: boolean; tallScan?: boolean;
  pdfFigure?: boolean; nativeNamedPdf?: boolean;
} = {}) {
  const parsed = await (pdfFigure ? figureArticle : storedText ? storedArticle : article);
  const sections = bookRows(parsed.sections);
  const winding = sections.find(row => row.anchor === 'sec:winding')!;
  const example = sections.find(row => row.title === 'Reading the example')!;
  const cauchy = sections.find(row => row.anchor === 'sec:cauchy')!;
  const nativeOutline = sections.map(row => ({title: row.title.slice(0, 200), page: row.ord, level: row.parent_id ? 1 : 0}));
  const theorem = {...cauchy, id: uuid(49), parent_id: cauchy.id, kind: 'theorem', ord: 0,
    anchor: 'thm:cauchy', title: 'Theorem 1.1 Integrals around a small loop', body: 'The integrals vanish.'};
  if (pdfFigure) sections.push(theorem);
  const textCitationPage = pdfFigure ? cauchy.ord : storedSource.outline.find(item => item.title === "Cauchy's theorem")!.page;
  const pdfSection = {
    ...winding, source_id: sourceId.pdf, id: uuid(50), parent_id: null, ord: 1, label: '2', anchor: 'compactness',
    title: 'Compactness', body: '', page_from: tallScan ? 1 : 2, page_to: tallScan ? 1 : 3, minutes: {original: 1, explained: 1, crash: 1},
  };
  const positions = new Map<string, Row>([[sourceId.latex, {
    id: uuid(60), source_id: sourceId.latex, section_id: winding.id, layer: 'original', anchor: null, version: 1,
  }]]);
  const progress = new Map<string, Row>();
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
    refs: [{kind: 'section', section_id: cauchy.id}, ...(storedText || pdfFigure ? [{kind: 'page', page: textCitationPage}] : [])], author: 'claude', handoff_id: uuid(62),
    stale: false, cleared: false, version: 1,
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
        ? {body: pdfFigure ? nativeUpload : latex, contentType: pdfFigure ? 'application/pdf' : 'application/x-tex', headers: {'access-control-allow-origin': '*'}}
        : {body: tallScan ? tallPdf : pdf, contentType: 'application/pdf', headers: {'access-control-allow-origin': '*'}});
    });
    await page.route('**/rest/v1/**', async route => {
      const request = route.request();
      const url = new URL(request.url());
      const path = url.pathname.split('/rest/v1/')[1];
      const eq = (name: string) => url.searchParams.get(name)?.replace(/^eq\./, '');
      const source = eq('source_id') ?? eq('id') ?? sourceId.latex;
      const isPdf = source === sourceId.pdf;
      const sectionId = eq('section_id');
      if (path === 'rpc/reader_command') {
        const {p} = request.postDataJSON();
        const existing = receipts.get(p.operationId);
        if (existing) return route.fulfill({json: existing});
        const isPosition = p.resource === 'reader_positions';
        if (!isPosition && p.resource !== 'reader_progress') return route.fulfill({status: 400, json: {message: 'Unexpected fixture command'}});
        const key = isPosition ? p.target.source_id : byLayer(p.target.section_id, p.target.layer);
        const store = isPosition ? positions : progress;
        const prior = store.get(key);
        const version = prior?.version ?? 0;
        if (p.expectedVersion !== version) return route.fulfill({
          json: {status: 'conflict', operationId: p.operationId, changed: [], actionNo: null, conflict: {currentVersion: version}},
        });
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
      let data: unknown;
      switch (path) {
        case 'reader_books':
          data = [{source_id: source, project_id: projectId, title: isPdf ? 'Topology notes' : 'Complex Analysis',
            page_count: isPdf ? (tallScan ? 1 : 3) : storedText ? storedSource.pageCount : pdfFigure ? nativeOutline.length : null, structure_version: 1}];
          break;
        case 'sources': {
          const filename = isPdf ? (extensionlessPdf ? 'Topology notes' : nativeNamedPdf ? 'sample.tex' : 'sample.pdf') : pdfFigure ? 'reading-view.zip' : 'reading-view.tex';
          const storage_path = !isPdf && storedText ? null : owner + '/' + (isPdf ? 'sample.pdf' : pdfFigure ? sourceId.latex + '.pdf' : filename);
          const outline = isPdf ? [] : storedText ? storedSource.outline : pdfFigure ? nativeOutline : [];
          data = [{id: source, filename, storage_path, outline, has_text: !isPdf, version: 1, projects: {slug: 'logic'}}];
          break;
        }
        case 'source_pages':
          data = !isPdf && storedText ? storedSource.pages : [];
          break;
        case 'reader_sections':
          data = (isPdf ? [pdfSection] : sections).filter(row => !eq('id') || row.id === eq('id'));
          break;
        case 'reader_layers':
          data = sectionId === winding.id ? [explained] : [];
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
          data = [{action_number: String(saved?.actionNumber ?? 0), actions: {created_at: saved?.at ?? time, undoes: null}}];
          break;
        }
        default:
          data = payload[path] ?? [];
      }
      return fulfillRows(route, data);
    });
  }

  return {ids: sourceId, sections, winding, cauchy, example, theorem, pdfSection, originalEquationBlock, textCitationPage, positions, positionOperations, progress, install};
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
