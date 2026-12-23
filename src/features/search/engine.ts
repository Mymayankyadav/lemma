import { previewSearchCommands } from './commands';
import { deadlinePreview } from './commands/workspace';
import { formatCivilDay } from './dates';
import { searchSuggestions } from './history';
import { parseSearchIntent, type SearchIntent } from './intent';
import { lemmaProvider } from './lemmaProvider';
import { moneyProvider } from './moneyProvider';
import { appendStableRows, rankSearchRows } from './ranking';
import type { SearchOptions, SearchProvider, SearchRow } from './types';

export const WEB_SEARCH_BASE_URL = 'https://www.google.com/search?q=';
const INITIAL_MERGE_MS = 50;
export function webSearchUrl(query: string): string {
  const url = new URL(WEB_SEARCH_BASE_URL);
  url.searchParams.set('q', query);
  // Google also accepts encoded spaces (%20), including when the destination is handed to a native browser.
  return url.href.replaceAll('+', '%20');
}

function classify(raw: string, options: SearchOptions) {
  const intent = parseSearchIntent(raw, options.scope, options.now);
  if (intent.kind === 'empty' || intent.kind === 'command' || intent.kind === 'url') {
    return { intent: options.privateMoneyHint ? { ...intent, privateMoney: true } : intent, moneyRows: [] };
  }
  // Unary signed amounts also parse as maths. Check the local ledger before
  // exposing their numeric answer or offering an external action.
  const money = moneyProvider(intent.query, options.money, intent.kind === 'math' ? false : intent.privateMoney || !!options.privateMoneyHint);
  if (intent.kind === 'math' && !money.privateMatch && !options.privateMoneyHint) return { intent, moneyRows: [] };
  const privateMoney = intent.privateMoney || money.privateMatch || !!options.privateMoneyHint;
  // Classification is synchronous. Discarding a completed local match cannot shorten the lookup.
  return { intent: { ...intent, privateMoney, answer: privateMoney ? undefined : intent.answer, kind: privateMoney ? 'money' as const : intent.kind },
    moneyRows: intent.scope === 'all' || intent.scope === 'money' || intent.scope === 'life' ? money.rows : [] };
}

/** Use the same local classification for key shortcuts and for automatic providers. */
export function resolveSearchIntent(raw: string, options: SearchOptions): SearchIntent {
  return classify(raw, options).intent;
}

function localRows(intent: SearchIntent, moneyRows: readonly SearchRow[], options: SearchOptions): SearchRow[] {
  const { query, scope } = intent;
  const rows: SearchRow[] = intent.kind === 'command' ? previewSearchCommands(query, { money: options.money }).map(preview => ({
    id: `command:${preview.id}`, group: 'Commands', title: preview.title, subtitle: preview.detail, score: 1, intent: true,
    action: { type: 'command', preview }, trailing: preview.execute ? 'Run' : undefined, remember: false,
  })) : [];
  const general = scope === 'all' || scope === 'lemma';
  if (intent.url && (general || scope === 'browser' || scope === 'web') && !intent.privateMoney) rows.push({
    id: 'go-to', group: 'Go to', title: `Go to ${new URL(intent.url).host}`, score: 1, intent: true,
    action: { type: 'browser', url: intent.url }, trailing: 'Go', remember: false,
  });
  if (intent.answer && (general || scope === 'money')) {
    const { title, subtitle, date } = intent.answer;
    rows.push({ id: 'answer', group: 'Answers', title, subtitle, score: 1, intent: true, remember: false,
      action: date ? { type: 'command', preview: deadlinePreview(date, formatCivilDay(date)) } : { type: 'copy', text: title },
      trailing: date ? 'Add as a deadline' : 'Copy',
    });
  }
  rows.push(...moneyRows);
  if (intent.kind === 'text' && !intent.privateMoney && options.onDevicePaths &&
      (general || scope === 'study')) {
    const needle = query.trim().normalize('NFC').toLocaleLowerCase().replace(/^open\s+(?=\S)/, '');
    for (const path of options.onDevicePaths) {
      if (path.system || path.deletion || path.status === 'archived' || !path.slug || ['.','..'].includes(path.slug) ||
          /[/\\]/.test(path.slug) || !path.title.normalize('NFC').toLocaleLowerCase().includes(needle)) continue;
      rows.push({id:'lemma:project:'+path.id,group:'Lemma',score:1,title:path.title,subtitle:path.subject.name,
        action:{type:'navigate',to:'/p/'+encodeURIComponent(path.slug)}});
    }
  }
  if (!intent.privateMoney && !options.deferExternal) {
    if (scope === 'all' || scope === 'web') rows.push({ id: 'search-web', group: 'Web', title: `Search the web for “${query}”`, score: .1,
      action: { type: 'web', query }, trailing: 'Search', remember: false });
    if (scope !== 'tabs' && scope !== 'money') rows.push({ id: 'ask', group: 'Ask', title: `Ask Claude about “${query}”`, score: 0,
      action: { type: 'ask', query }, trailing: 'Ask', remember: false });
  }
  return rows;
}

type ProviderCompletion = (rows: readonly SearchRow[], failed: boolean) => void;

function launch(provider: SearchProvider, intent: SearchIntent, completed: ProviderCompletion) {
  const abort = new AbortController();
  let settled = false;
  function finish(rows: readonly SearchRow[], failed = false) {
    if (settled) return;
    settled = true;
    clearTimeout(timer);
    completed(rows, failed);
  }
  const timer = setTimeout(() => { abort.abort(); finish([], true); }, provider.budgetMs);
  void Promise.resolve().then(() => !abort.signal.aborted ? provider.search(intent, abort.signal) : [])
    .then(rows => { if (!abort.signal.aborted) finish(rows); }, () => finish([], true));
  return () => { settled = true; clearTimeout(timer); abort.abort(); };
}

/** Publish local rows immediately, stream budgeted provider batches, and return a per-query cancellation. */
export function startSearch(raw: string, options: SearchOptions, onRows: (rows: SearchRow[]) => void, onSettled?: (failed: boolean) => void): () => void {
  const { intent, moneyRows } = classify(raw, options);
  const { recents, pins, openCounts } = searchSuggestions(options.session);
  if (intent.kind === 'empty') {
    const pinnedIds = new Set(pins.map(row => row.id));
    onRows(intent.scope === 'all' ? [...recents.filter(row => !pinnedIds.has(row.id)).map(row => ({ ...row, group: 'Recents' as const })),
      ...pins.map(row => ({ ...row, group: 'Pinned' as const }))] : []);
    onSettled?.(false);
    return () => {};
  }
  const rank = (rows: readonly SearchRow[]) => rankSearchRows(rows, intent.query, { openCounts, now: options.now,
    webFirst: options.webFirst && intent.scope === 'all' && intent.kind === 'text' });
  const local = localRows(intent, moneyRows, options);
  const canLoadProviders = !intent.privateMoney && intent.kind !== 'math' && intent.kind !== 'command';
  const providers = canLoadProviders ? [...(!options.deferExternal && (['all','lemma','study','life'].includes(intent.scope)) && intent.query.length >= 2 ? [lemmaProvider] : []),
    ...(intent.scope==='study'||intent.scope==='life'?[]:options.providers ?? []).filter(provider => !options.deferExternal || provider.localOnly)] : [];
  // The explicit web action is ready immediately. Give the first results a short
  // window to rank together before painting the fallback for ordinary text.
  const fallback = intent.kind === 'text' && intent.scope === 'all' && providers.length
    ? local.find(row => row.id === 'search-web') : undefined;
  let visible = rank(local.filter(row => row !== fallback));
  onRows(visible);
  if (!providers.length) { onSettled?.(false); return () => {}; }

  let waitingForFirstResults = !!fallback;
  let remainingProviders = providers.length;
  let failed = false;
  let pending: SearchRow[] = [];
  let scheduled = false;
  let cancelled = false;
  const publish = () => {
    scheduled = false;
    if (cancelled || !pending.length) return;
    const updated = appendStableRows(visible, rank(pending));
    pending = [];
    if (updated.length !== visible.length) { visible = updated; onRows(visible); }
  };
  const publishFirstResults = () => {
    if (!waitingForFirstResults || cancelled) return;
    waitingForFirstResults = false;
    clearTimeout(merge);
    if (fallback) pending.push(fallback);
    publish();
  };
  const merge = fallback ? setTimeout(publishFirstResults, INITIAL_MERGE_MS) : undefined;
  const stop = providers.map(provider => launch(provider, intent, (rows, providerFailed) => {
    remainingProviders--;
    failed ||= providerFailed;
    pending.push(...rows);
    if (waitingForFirstResults) {
      if (remainingProviders === 0 || pending.some(row => row.group === 'Lemma')) publishFirstResults();
    } else if (!scheduled && pending.length) { scheduled = true; queueMicrotask(publish); }
    if (remainingProviders === 0) { publish(); if (!cancelled) onSettled?.(failed); }
  }));
  return () => { cancelled = true; clearTimeout(merge); stop.forEach(cancel => cancel()); };
}
