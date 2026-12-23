// @vitest-environment node
import {mkdirSync, mkdtempSync, rmSync, symlinkSync, writeFileSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {resolve} from 'node:path';
import {EventEmitter} from 'node:events';
import {afterEach, describe, expect, it, vi} from 'vitest';
import type {Page} from '@playwright/test';
import {ImportTrace, localEdges, observeImports, printFailure} from '../../e2e/helpers/v12-import-observation';

const origin = 'http://localhost:4173', url = origin + '/lemma/?audit=sample', prefix = origin + '/lemma/assets/';
const top = {frameId: 'top', loaderId: 'document'};
const document = {...top, type: 'Document', requestId: 'nav', request: {url}};
const script = (id: string, name: string) =>
  ({...top, type: 'Script', requestId: id, request: {url: prefix + name}});
const retry = 'Parent.js?lemma-retry=1';
const read = () => new Set(['Child.js']);
function trace() {
  const t = new ImportTrace(top.frameId, origin, url);
  t.request(document);
  return t;
}
function received(t: ImportTrace, id: string, asset: string, worker?: boolean) {
  t.response({...top, requestId: id, response: {url: prefix + asset, status: 200, fromServiceWorker: worker}});
}
function success(t: ImportTrace, id: string, asset: string) {
  t.request(script(id, asset));
  received(t, id, asset, false);
  t.finish(id, false);
}
function failedChild() {
  const t = trace();
  success(t, 'original', 'Parent.js');
  t.request(script('failure', 'Child.js'));
  t.finish('failure', true);
  return t;
}
function retried() {
  const t = failedChild();
  success(t, 'retry', retry);
  return t;
}
const roots: string[] = [];
function build(code: string) {
  const root = mkdtempSync(resolve(tmpdir(), 'audit-imports-'));
  roots.push(root);
  mkdirSync(resolve(root, 'assets'));
  writeFileSync(resolve(root, 'assets/Parent.js'), code);
  writeFileSync(resolve(root, 'assets/Child.js'), 'export const x = 1;');
  return root;
}
afterEach(() => {
  vi.restoreAllMocks();
  for (const root of roots.splice(0)) rmSync(root, {recursive: true, force: true});
});

describe('wide-day document evidence', () => {
  it('distinguishes a failed child from a completed retried parent without assigning a source to a missing response', () => {
    const t = failedChild();
    t.request(script('retry', retry));
    received(t, 'retry', retry, true);
    expect(t.result(read)).toMatch(/^unknown/);
    t.finish('retry', false);
    expect(t.result(read)).toMatch(/^unrecovered-edge .*parentSource=worker childSource=unknown/);
  });
  it('does not treat a cached worker response or a redirect as verified parent bytes', () => {
    for (const response of [{status: 200, serviceWorkerResponseSource: 'cache-storage'}, {status: 302}]) {
      const t = failedChild();
      t.request(script('retry', retry));
      t.response({...top, requestId: 'retry', response: {url: prefix + retry, fromServiceWorker: true, ...response}});
      t.finish('retry', false);
      expect(t.result(read)).toMatch(/^unknown/);
    }
  });
  it('does not count a retry that began before the child failed', () => {
    const t = trace();
    success(t, 'p', 'Parent.js');
    t.request(script('c', 'Child.js'));
    t.request(script('r', retry));
    t.finish('c', true);
    received(t, 'r', retry, false);
    t.finish('r', false);
    expect(t.result(read)).toMatch(/^no-match/);
  });
  it('distinguishes a pending child from a complete recovery', () => {
    const t = retried();
    t.request(script('next', 'Child.js'));
    expect(t.result(read)).toMatch(/^unknown/);
    received(t, 'next', 'Child.js', false);
    t.finish('next', false);
    expect(t.result(read)).toMatch(/^no-match/);
  });
  it('ignores background fetches, previous documents, unrelated frames and late completions', () => {
    const t = retried();
    for (const other of [{loaderId: 'old'}, {frameId: 'subframe'}, {loaderId: '', frameId: undefined}]) {
      t.request({...script('other', 'Child.js'), ...other});
      received(t, 'other', 'Child.js', true);
      t.finish('other', false);
    }
    expect(t.result(read)).toMatch(/^unrecovered-edge/);
  });
  it.each([
    ['new document', (t: ImportTrace) => t.request(document)],
    ['cached script', (t: ImportTrace) => t.cached('retry')],
    ['redirect', (t: ImportTrace) => t.request({...script('x', 'Any.js'), redirectResponse: {}})],
    ['unknown loader', (t: ImportTrace) => t.request({...script('x', 'Any.js'), loaderId: ''})],
    ['duplicate id', (t: ImportTrace) => t.request(script('failure', 'Any.js'))],
    ['other retry key', (t: ImportTrace) => t.request(script('x', 'Any.js?different=1'))],
    ['missing response', (t: ImportTrace) => { t.request(script('x', 'Any.js')); t.finish('x', false); }],
    ['missing provenance', (t: ImportTrace) => {
      t.request(script('x', 'Any.js')); received(t, 'x', 'Any.js'); t.finish('x', false);
    }],
    ['record overflow', (t: ImportTrace) => { for (let i = 0; i < 1022; i++) success(t, String(i), 'Any.js'); }],
    ['too many parents', (t: ImportTrace) => {
      for (let i = 0; i < 4; i++) success(t, String(i), 'Other' + i + '.js?lemma-retry=2');
    }],
  ] as const)('reports an unknown on %s', (_, alter) => {
    const t = retried();
    alter(t);
    expect(t.result(read)).toMatch(/^unknown/);
  });
  it('requires a matching top-frame document and does not infer a failure on clean transfers', () => {
    const t = new ImportTrace('top', origin, url);
    t.request({...document, request: {url: url + '2'}});
    success(t, 'p', 'Parent.js');
    expect(t.result(read)).toMatch(/^unknown/);
    const good = trace();
    success(good, 'p', 'Parent.js');
    expect(good.result(read)).toMatch(/^no-script-failure/);
  });
  it.each(['import "./Child.js"', 'export {x} from "/lemma/assets/Child.js"'])('recognizes %s', code => {
    expect(retried().result(localEdges(build(code)))).toMatch(/^unrecovered-edge/);
  });
  it('rejects strings, dynamic imports, preload lists and an unrelated path with the same basename', () => {
    const code = 'const list = ["./Child.js"]; import("./Child.js"); import "../other/Child.js";';
    expect(retried().result(localEdges(build(code)))).toMatch(/^no-match/);
  });
  it('caps parser input, rejects symlinks, invalid JavaScript and paths outside the local build', () => {
    const read = localEdges(build('import {'));
    expect(() => read('Parent.js', 1)).toThrow();
    expect(() => read('../Parent.js', 1)).toThrow();
    const root = build('x'.repeat(4 * 1024 * 1024 + 1));
    expect(() => localEdges(root)('Parent.js', 1)).toThrow();
    symlinkSync('Child.js', resolve(root, 'assets/Link.js'));
    expect(() => localEdges(root)('Link.js', 1)).toThrow();
  });
  it('does not print an unbounded line or expose a thrown parser error', () => {
    const spy = vi.spyOn(console, 'log').mockImplementation(() => {});
    const t = retried();
    vi.spyOn(t, 'result').mockImplementationOnce(() => { throw Error('private-detail'); }).mockReturnValue('x'.repeat(512));
    printFailure(t, 2, 60, 'marker');
    printFailure(t, 2, 62, 'bar');
    expect(spy.mock.calls.map(c => c[0])).toEqual([
      'V12_IMPORT attempt=2 visit=60 predicate=marker marker=failed screen=other expected=data-v12-empty observed=assertion-error result=unknown',
      'V12_IMPORT attempt=2 visit=62 predicate=bar marker=passed screen=other expected=first-bar-visible observed=assertion-error result=unknown',
    ]);
  });
  it('records an absent Settings marker and a failed Kit visibility check without reading page data', () => {
    const spy = vi.spyOn(console, 'log').mockImplementation(() => {});
    printFailure(undefined, 0, 60, 'marker', 'appearance', {matcherResult: {name: 'toHaveAttribute', actual: null}});
    printFailure(undefined, 1, 62, 'bar', 'kit', {matcherResult: {name: 'toBeVisible', actual: 'private value'}});
    expect(spy.mock.calls.map(c => c[0])).toEqual([
      'V12_IMPORT attempt=0 visit=60 predicate=marker marker=failed screen=appearance expected=data-v12-empty observed=absent result=unknown',
      'V12_IMPORT attempt=1 visit=62 predicate=bar marker=passed screen=kit expected=first-detail-visible observed=not-visible result=unknown',
    ]);
  });
  it('records both successful targets on a retry even if the network observer is unavailable', async () => {
    const spy = vi.spyOn(console, 'log').mockImplementation(() => {});
    const observer = await observeImports({} as Page, url, 2);
    observer.visit(url, 60, '/settings?section=appearance');
    observer.passed();
    observer.visit(url, 62, '/kit');
    observer.passed();
    observer.close();
    expect(spy).toHaveBeenCalledOnce();
    expect(spy).toHaveBeenCalledWith('V12_IMPORT attempt=2 checked=2/2 expected=data-v12-empty+first-detail-visible appearance=empty+visible kit=empty+visible result=markers-passed');
  });
  it('does not report an incomplete visit as a success', async () => {
    const spy = vi.spyOn(console, 'log').mockImplementation(() => {});
    const observer = await observeImports({} as Page, url, 0);
    observer.visit(url, 60, '/settings?section=appearance');
    observer.close();
    expect(spy).toHaveBeenCalledWith(expect.stringContaining('appearance=started kit=not-visited result=incomplete'));
  });
  it('maintains independent navigations, tolerates bad events and teardown, and preserves the original error', async () => {
    const session = Object.assign(new EventEmitter(), {
      send: async () => ({frameTree: {frame: {id: 'top'}}}),
      detach: vi.fn(() => { throw Error('already detached'); }),
    });
    const page = {context: () => ({newCDPSession: async () => session})} as unknown as Page;
    const observer = await observeImports(page, url, 1);
    observer.visit(url, 59, '/settings');
    session.emit('Network.requestWillBeSent', document);
    session.emit('Network.requestWillBeSent', script('x', 'Child.js'));
    observer.visit(url, 60, '/settings?section=appearance');
    session.emit('Network.requestWillBeSent', document);
    session.emit('Network.requestWillBeSent', {...script('y', 'Any.js'), request: undefined});
    const spy = vi.spyOn(console, 'log').mockImplementation(() => { throw Error('stdout'); });
    const original = Error('original');
    function failure() {
      try { throw original; } catch (e) { observer.fail('marker', e); throw e; } finally { observer.close(); }
    }
    expect(failure).toThrow(original);
    expect(spy).toHaveBeenCalledWith(expect.stringContaining('result=unknown requests=0'));
    expect(session.detach).toHaveBeenCalledOnce();
  });
});
