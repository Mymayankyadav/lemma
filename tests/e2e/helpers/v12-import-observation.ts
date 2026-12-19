import {closeSync, constants, fstatSync, lstatSync, openSync, readSync, realpathSync} from 'node:fs';
import {createRequire} from 'node:module';
import {resolve} from 'node:path';
import type {CDPSession, Page} from '@playwright/test';

type Predicate = 'marker' | 'bar';
type Request = {
  requestId: string; frameId?: string; loaderId: string; type?: string;
  request: {url: string}; redirectResponse?: unknown;
};
type Response = {
  requestId: string; frameId?: string; loaderId: string;
  response: {
    url: string; status: number; fromServiceWorker?: boolean; fromDiskCache?: boolean;
    fromPrefetchCache?: boolean; serviceWorkerResponseSource?: string;
  };
};
type Transfer = {
  asset: string; retry: number; start: number; end?: number; status?: number;
  source: 'unknown' | 'worker' | 'network' | 'cache'; failed?: boolean;
};
type EdgeReader = (asset: string, retry: number) => Set<string>;

// Parse the actual emitted module, never execute it. Only one direct, static edge counts.
// The page uses /lemma/assets/ on the local Vite preview server. Reject aliases and queries.
const assetName = /^[a-zA-Z0-9_][a-zA-Z0-9_.-]{0,95}\.js$/;
export function localEdges(build = resolve('dist')): EdgeReader {
  const dir = resolve(build, 'assets');
  let remaining = 4 * 1024 * 1024, parents = 4;
  return (asset, retry) => {
    if (!assetName.test(asset) || --parents < 0 || realpathSync(dir) !== dir) throw Error('unverified asset');
    const file = resolve(dir, asset);
    const fd = openSync(file, constants.O_RDONLY | constants.O_NOFOLLOW | constants.O_NONBLOCK);
    let code: string;
    try {
      const stat = fstatSync(fd);
      if (!stat.isFile() || stat.size < 1 || stat.size > remaining) throw Error('unknown build');
      remaining -= stat.size;
      const bytes = Buffer.alloc(stat.size);
      if (readSync(fd, bytes) !== bytes.length || fstatSync(fd).size !== bytes.length) throw Error('partial read');
      code = new TextDecoder('utf-8', {fatal: true}).decode(bytes);
    } finally { closeSync(fd); }
    // Load the existing parser only when an assertion has already failed.
    const ts: typeof import('typescript') = createRequire(resolve('package.json'))('typescript');
    const js = ts.createSourceFile(asset, code, ts.ScriptTarget.Latest, false, ts.ScriptKind.JS);
    if ((js as typeof js & {parseDiagnostics?: unknown[]}).parseDiagnostics?.length !== 0) throw Error('invalid module');
    const edges = new Set<string>();
    const parent = new URL('http://localhost/lemma/assets/' + asset + '?lemma-retry=' + retry);
    for (const statement of js.statements) {
      if (!ts.isImportDeclaration(statement) && !ts.isExportDeclaration(statement)) continue;
      const spec = statement.moduleSpecifier;
      if (!spec || !ts.isStringLiteral(spec)) continue;
      if (!/^(?:\.\/|\/lemma\/assets\/)[a-zA-Z0-9_.-]+\.js$/.test(spec.text)) continue;
      const child = assetOf(new URL(spec.text, parent).href, parent.origin);
      if (!child || !lstatSync(resolve(dir, child.asset)).isFile()) throw Error('unverified child');
      edges.add(child.asset);
    }
    return edges;
  };
}

function assetOf(raw: string, origin: string) {
  const url = new URL(raw);
  if (url.origin !== origin || !url.pathname.startsWith('/lemma/assets/')) return;
  const asset = url.pathname.slice('/lemma/assets/'.length);
  if (!assetName.test(asset) || !/^(?:\?lemma-retry=[1-9]\d{0,7})?$/.test(url.search) ||
      raw !== origin + url.pathname + url.search) return;
  return {asset, retry: Number(url.searchParams.get('lemma-retry') ?? 0)};
}

// Track only a single top-level document. No headers, bodies, URL log or worker background requests.
export class ImportTrace {
  private loader = '';
  private sequence = 0;
  private invalid = false;
  private requests = new Map<string, Transfer>();
  constructor(private frame: string, private origin: string, private expected: string) {}
  fault() { this.invalid = true; }

  request(event: Request) {
    if (this.invalid || event.frameId && event.frameId !== this.frame) return;
    if (event.type === 'Document') {
      if (this.loader || event.frameId !== this.frame || !event.loaderId || event.redirectResponse ||
          event.request.url !== this.expected) return this.fault();
      this.loader = event.loaderId;
      return;
    }
    if (!this.loader || event.loaderId !== this.loader) {
      if (this.loader && !event.loaderId && event.frameId === this.frame && event.type === 'Script') this.fault();
      return;
    }
    if (this.requests.has(event.requestId)) return this.fault();
    if (event.type !== 'Script') return;
    if (event.redirectResponse || !event.requestId || !event.frameId || this.requests.size >= 1024) return this.fault();
    const item = assetOf(event.request.url, this.origin);
    if (!item) return this.fault();
    this.requests.set(event.requestId, {...item, start: ++this.sequence, source: 'unknown'});
  }

  response(event: Response) {
    const item = this.requests.get(event.requestId);
    if (!item || this.invalid) return;
    const r = event.response, asset = assetOf(r.url, this.origin);
    if (event.loaderId !== this.loader || event.frameId !== this.frame || item.end || item.status ||
        asset?.asset !== item.asset || asset.retry !== item.retry) return this.fault();
    item.status = r.status;
    if (r.fromDiskCache || r.fromPrefetchCache || item.source === 'cache' ||
        r.serviceWorkerResponseSource === 'cache-storage' || r.serviceWorkerResponseSource === 'http-cache') {
      item.source = 'cache';
    }
    else if (typeof r.fromServiceWorker === 'boolean') item.source = r.fromServiceWorker ? 'worker' : 'network';
  }

  cached(id: string) {
    const item = this.requests.get(id);
    if (item) item.source = 'cache';
  }

  finish(id: string, failed: boolean) {
    const item = this.requests.get(id);
    if (!item) return;
    if (item.end || (!failed && !item.status) || (item.status && item.status >= 300 && item.status < 400)) return this.fault();
    item.end = ++this.sequence;
    item.failed = failed || (item.status ?? 0) >= 400;
  }

  result(read = localEdges()) {
    const items = [...this.requests.values()];
    const failures = items.filter(t => t.failed);
    const parents = items.filter(t => t.retry);
    const stats = ' requests=' + items.length + ' failed=' + failures.length + ' retries=' + parents.length;
    const unknown = 'unknown' + stats;
    // A transfer pattern is evidence for one direct edge, never a diagnosis of the UI failure.
    if (this.invalid || !this.loader || !items.length || new Set(parents.map(t => t.asset)).size > 4 ||
        items.some(t => !t.end || t.source === 'cache' ||
        (!t.failed && (t.source === 'unknown' || t.status !== 200)))) return unknown;
    if (!failures.length) return 'no-script-failure' + stats;
    const edges = new Map<string, Set<string>>();
    for (const parent of parents) {
      if (!items.some(t => t.asset === parent.asset && !t.retry && t.start < parent.start)) return unknown;
      if (!edges.has(parent.asset)) edges.set(parent.asset, read(parent.asset, parent.retry));
    }
    for (const parent of parents) {
      if (parent.failed) continue;
      const children = edges.get(parent.asset)!;
      for (const child of failures) {
        if (child.retry || child.end! >= parent.start || !children.has(child.asset)) continue;
        const recovered = items.some(t => t.asset === child.asset && !t.retry && !t.failed && t.end! > child.end!);
        if (!recovered) return 'unrecovered-edge' + stats + ' parent=' + parent.asset + ' child=' + child.asset +
          ' retry=' + parent.retry + ' parentSource=' + parent.source + ' childSource=' + child.source;
      }
    }
    return 'no-match' + stats;
  }
}

type Screen = 'appearance' | 'kit' | 'other';
function observed(predicate: Predicate, error: unknown) {
  // Use only fixed codes from the existing matcher. Never log the exception or a DOM value.
  try {
    const m = (error as {matcherResult?: {name?: string; actual?: unknown}})?.matcherResult;
    if (predicate === 'marker' && m?.name === 'toHaveAttribute') {
      if (m.actual === null) return 'absent';
      return typeof m.actual === 'string' && m.actual ? 'nonempty' : 'no-match';
    }
    if (predicate === 'bar' && m?.name === 'toBeVisible') return 'not-visible';
  } catch { /* An error from outside the matcher does not establish a missing element. */ }
  return 'assertion-error';
}

function emit(prefix: string, result: string) {
  try {
    const line = prefix + result;
    console.log(line.length < 512 && /^[ -~]+$/.test(line) ? line : prefix + 'unknown');
  } catch { /* Diagnostics cannot replace the original assertion. */ }
}

export function printFailure(trace: ImportTrace | undefined, attempt: number, visit: number, predicate: Predicate,
  screen: Screen = 'other', error?: unknown) {
  const expected = predicate === 'marker' ? 'data-v12-empty' : screen === 'other' ? 'first-bar-visible' : 'first-detail-visible';
  const prefix = 'V12_IMPORT attempt=' + attempt + ' visit=' + visit + ' predicate=' + predicate +
    ' marker=' + (predicate === 'bar' ? 'passed' : 'failed') + ' screen=' + screen +
    ' expected=' + expected + ' observed=' + observed(predicate, error) + ' result=';
  let result = 'unknown';
  try { result = trace?.result() ?? result; } catch { /* Missing build evidence stays unknown. */ }
  emit(prefix, result);
}

export async function observeImports(page: Page, base: string | undefined, attempt: number) {
  let session: CDPSession | undefined, frame = '', trace: ImportTrace | undefined, visit = 0;
  let screen: Screen = 'other', checked = 0, started = 0, failed = false;
  const seen = {appearance: 'not-visited', kit: 'not-visited'};
  let closed = false, timer: ReturnType<typeof setTimeout> | undefined;
  const close = () => {
    closed = true;
    trace = undefined;
    try { if (session) void session.detach().catch(() => {}); } catch { /* Session already closed. */ }
  };
  const safe = (work: (t: ImportTrace) => void) => {
    try { if (trace) work(trace); } catch { trace?.fault(); }
  };
  async function connect() {
    session = await page.context().newCDPSession(page);
    if (closed) return close();
    const {frameTree} = await session.send('Page.getFrameTree');
    await session.send('Network.enable');
    if (closed) return;
    session.on('close', () => { closed = true; trace?.fault(); });
    session.on('Network.requestWillBeSent', e => safe(t => t.request(e)));
    session.on('Network.responseReceived', e => safe(t => t.response(e)));
    session.on('Network.requestServedFromCache', e => safe(t => t.cached(e.requestId)));
    session.on('Network.loadingFinished', e => safe(t => t.finish(e.requestId, false)));
    session.on('Network.loadingFailed', e => safe(t => t.finish(e.requestId, true)));
    frame = frameTree.frame.id;
  }
  try {
    await Promise.race([connect(), new Promise<void>(done => { timer = setTimeout(done, 1000); })]);
  } catch { /* Unsupported session. */ } finally { clearTimeout(timer); }
  if (!frame) close();
  return {
    visit(path: string, ordinal: number, route: string) {
      visit = ordinal;
      started++;
      screen = route === '/settings?section=appearance' ? 'appearance' : route === '/kit' ? 'kit' : 'other';
      if (screen !== 'other') seen[screen] = 'started';
      trace = undefined;
      if (closed || !base) return;
      try {
        const url = new URL(path, base);
        url.hash = '';
        trace = new ImportTrace(frame, url.origin, url.href);
      } catch { /* Unbound document. */ }
    },
    passed() {
      checked++;
      if (screen !== 'other') seen[screen] = 'empty+visible';
    },
    fail(predicate: Predicate, error: unknown) {
      failed = true;
      printFailure(trace, attempt, visit, predicate, screen, error);
    },
    close() {
      if (!failed) {
        const complete = started === checked && seen.appearance === 'empty+visible' && seen.kit === 'empty+visible';
        emit('V12_IMPORT attempt=' + attempt + ' checked=' + checked + '/' + started +
          ' expected=data-v12-empty+first-detail-visible appearance=' + seen.appearance + ' kit=' + seen.kit +
          ' result=', complete ? 'markers-passed' : 'incomplete');
      }
      close();
    },
  };
}
