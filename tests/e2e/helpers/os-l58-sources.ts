import {fileURLToPath} from 'node:url';
import {expect, type Page} from '@playwright/test';
import {liveTutorFixtureResponse, prepareLiveTutor} from './live-tutor';

export const sourcePath = '/p/real-analysis?tab=sources';
export const bookTitle = 'Principles of Mathematical Analysis';
export const pendingTitle = 'Weekly analysis lecture notes';
export const scanTitle = 'Lecture 8: continuity';
const pdf = fileURLToPath(new URL('../../fixtures/scanned-source.pdf', import.meta.url));
const multipagePdf = fileURLToPath(new URL('../../fixtures/sample.pdf', import.meta.url));

export async function preparePathSources(page: Page, longList = false) {
  const {owner, projectId, payload} = await prepareLiveTutor(page, true, {id: '77777777-7777-4777-8777-777777777777'});
  const [project] = payload.projects as {slug: string; title: string; goal: string}[];
  Object.assign(project, {slug: 'real-analysis', title: 'Real Analysis', goal: 'Build the compactness argument from open covers.'});
  payload['rpc/money_home_summary'] = payload['rpc/home_summary'];
  const rows = [
    {title: bookTitle, short: 'analysis', kind: 'book', page_count: 342, has_text: true},
    {title: pendingTitle, short: 'week-7', kind: 'notes', page_count: 1, has_text: true},
    {title: scanTitle, short: 'continuity', kind: 'slides', page_count: 0, has_text: false},
    {title: 'Compactness problem sheet', short: 'compactness', kind: 'problems', page_count: 6, has_text: true},
    ...(longList ? ['Metric spaces', 'Uniform convergence', 'Series of functions'].map((title, index) =>
      ({title, short: `study-${index}`, kind: 'notes', page_count: 2, has_text: true})) : []),
  ].map((row, index) => ({...row, id: `88888888-8888-4888-8888-${String(index + 1).padStart(12, '0')}`,
    user_id: owner, project_id: projectId, filename: `${row.short}.pdf`,
    status: row.title === pendingTitle || row.title === scanTitle ? 'extracting' : 'ready', outline: [],
    storage_path: `${owner}/${row.short}.pdf`, bytes: row.title === pendingTitle ? 200_000 : row.title === scanTitle ? 128_000 : null,
    created_at: '2026-11-30T12:00:00Z', position: index}));
  payload.sources = rows;
  payload['rpc/source_transcription_stats'] = [{source_id: rows[0].id, transcribed: 1, needs_check: 1},
    {source_id: rows[1].id, transcribed: 1, needs_check: 0}];
  let firstPageConfidence: 'high' | 'check' | null = 'check';
  let firstPageVersion = 1;
  const writes: {body?: string; confidence?: 'high' | 'check' | null}[] = [];
  const body = [
    '## Compactness and separation',
    'Let $K$ be a compact subset of a Hausdorff space. Fix a point $x$ outside $K$.',
    'For every $y$ in $K$, choose disjoint open sets $U_y$ and $V_y$ containing $y$ and $x$, respectively. The sets $U_y$ cover $K$.',
    'Compactness supplies a finite subcover, indexed by $y_1,\u00a0\\ldots, y_n$. The intersection of the corresponding neighbourhoods of $x$ is open.',
    '$$V = \\bigcap_{j=1}^{n} V_{y_j}$$',
    'The set $V$ misses each member of the finite subcover, so it misses $K$. Thus every point outside $K$ is contained in an open set disjoint from $K$.',
    'Notice that only the passage to a finite subcover uses compactness. An arbitrary intersection of open neighbourhoods need not itself be open.',
    'It follows that the complement of $K$ is open and $K$ is closed.',
  ].join('\n\n');
  let firstPageBody = body;
  await page.route('**/storage/v1/**', route => {
    const file = new URL(route.request().url()).pathname.split('/').at(-1);
    return route.request().method() === 'POST'
      ? route.fulfill({json: {signedURL: `/object/sign/sources/${owner}/${file}?token=local-test`}})
      : route.fulfill({path: file === 'continuity.pdf' || file === 'week-7.pdf' ? multipagePdf : pdf,
        contentType: 'application/pdf', headers: {'access-control-allow-origin': '*'}});
  });
  await page.route('**/rest/v1/**', route => {
    const request = route.request(), url = new URL(request.url());
    const table = url.pathname.split('/rest/v1/')[1];
    const accept = request.headers().accept;
    if (table === 'sources' && url.searchParams.has('id')) {
      const single = rows.find(row => url.searchParams.get('id') === `eq.${row.id}`);
      return route.fulfill({json: liveTutorFixtureResponse({sources: single ? [single] : []}, table, accept)});
    }
    if (table === 'source_pages') {
      const index = Number(url.searchParams.get('page')?.slice(3) ?? 1);
      const requested = url.searchParams.get('source_id');
      const primary = requested === `eq.${rows[0].id}`;
      if (request.method() === 'PATCH') {
        expect(primary).toBe(true);
        expect(index).toBe(1);
        expect(url.searchParams.get('user_id')).toBe(`eq.${owner}`);
        const patch = request.postDataJSON();
        expect(Object.keys(patch).every(key => key === 'body' || key === 'confidence')).toBe(true);
        expect(Object.keys(patch).length).toBeGreaterThan(0);
        if ('body' in patch) expect(typeof patch.body).toBe('string');
        if ('confidence' in patch) expect(['high', 'check', null]).toContain(patch.confidence);
        expect(url.searchParams.has('body')).toBe(false);
        expect(url.searchParams.has('confidence')).toBe(false);
        const expectedVersion = url.searchParams.get('version');
        expect(expectedVersion).toMatch(/^eq\.[1-9]\d*$/);
        if (expectedVersion !== `eq.${firstPageVersion}`) {
          return route.fulfill({json: null});
        }
        writes.push(patch);
        firstPageVersion++;
        if ('body' in patch) firstPageBody = patch.body;
        if ('confidence' in patch) firstPageConfidence = patch.confidence;
        payload['rpc/source_transcription_stats'] = rows.slice(0, 2).map(row => ({
          source_id: row.id, transcribed: 1, needs_check: row.id === rows[0].id && firstPageConfidence === 'check' ? 1 : 0,
        }));
      }
      const pages = primary && (index === 1 || index === 12) ? [{source_id: rows[0].id, page: index, label: String(index),
        body: index === 1 ? firstPageBody : '## Uniform continuity\n\nDistances are controlled independently of the choice of point.',
        transcribed_by: 'claude', confidence: index === 1 ? firstPageConfidence : 'high', version: index === 1 ? firstPageVersion : 1}] : requested === `eq.${rows[1].id}` && index === 1 ? [
          {source_id: rows[1].id, page: index, label: '1', body: '## Lecture notes\n\nStart with open covers.',
            transcribed_by: 'claude', confidence: 'high', version: 1},
        ] : [];
      return route.fulfill({json: liveTutorFixtureResponse({source_pages: pages}, table, accept)});
    }
    return route.fulfill({json: liveTutorFixtureResponse(payload, table, accept)});
  });
  return {writes, body, replacePage: (replacement: string) => {firstPageBody = replacement;firstPageVersion++;}};
}
