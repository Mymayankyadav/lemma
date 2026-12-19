import { DAY_MS } from './dates';
import type { SearchGroupName, SearchRow } from './types';

const intentOrder: readonly SearchGroupName[] = ['Go to', 'Commands', 'Answers', 'Money'];
const normalise = (value: string) => value.trim().normalize('NFKC').toLocaleLowerCase();

function scoreOf(row: SearchRow, needle: string, opens: number | undefined, now: number) {
  const score = Number.isFinite(row.score) ? Math.min(1, Math.max(0, row.score)) : 0;
  const exact = (row.group === 'Lemma' || row.id.startsWith('lemma:')) && needle && normalise(row.title) === needle;
  const age = now - Date.parse(row.updatedAt ?? '');
  const recency = Number.isFinite(age) ? Math.min(.1, Math.max(0, .1 * (1 - age / (30 * DAY_MS)))) : 0;
  return score + (exact ? .3 : 0) + recency + Math.min(.15, Math.max(0, opens ?? 0) * .03);
}

export function rankSearchRows(rows: readonly SearchRow[], query: string,
  options: { openCounts?: Readonly<Record<string, number>>; now?: Date; webFirst?: boolean } = {}): SearchRow[] {
  const needle = normalise(query);
  const now = options.now?.getTime() ?? Date.now();
  const groups = new Map<SearchGroupName, { row: SearchRow; score: number }[]>();
  const seen = new Set<string>();
  for (const row of rows) {
    if (seen.has(row.id)) continue;
    seen.add(row.id);
    const group = groups.get(row.group) ?? [];
    const opens = options.openCounts && Object.hasOwn(options.openCounts, row.id) ? options.openCounts[row.id] : 0;
    group.push({ row, score: scoreOf(row, needle, opens, now) });
    groups.set(row.group, group);
  }
  const foundExact = Boolean(needle) && rows.some(row =>
    (row.group === 'Lemma' || row.id.startsWith('lemma:')) && normalise(row.title) === needle);
  const ordered = [...groups.entries()].map(([name, entries]) => {
    entries.sort((a, b) => Number(Boolean(b.row.intent)) - Number(Boolean(a.row.intent)) || b.score - a.score);
    return { name, entries, intent: entries[0].row.intent ? intentOrder.indexOf(name) : -1 };
  });
  const precedence = (group: typeof ordered[number]) => group.name === 'Ask' ? 10 : group.intent >= 0 ? group.intent
    : options.webFirst && !foundExact && group.name === 'Web' ? 4 : 5;
  return ordered.sort((a, b) => precedence(a) - precedence(b) || b.entries[0].score - a.entries[0].score)
    .flatMap(group => group.entries.map(entry => entry.row));
}

/** Keep the published order through late provider completions, with Ask always last. */
export function appendStableRows(visible: readonly SearchRow[], late: readonly SearchRow[]): SearchRow[] {
  const known = new Set(visible.map(row => row.id));
  const added = late.filter(row => {
    if (known.has(row.id)) return false;
    known.add(row.id);
    return true;
  });
  return [...visible.filter(row => row.group !== 'Ask'), ...added.filter(row => row.group !== 'Ask'),
    ...visible.filter(row => row.group === 'Ask'), ...added.filter(row => row.group === 'Ask')];
}

export interface SearchResultGroup {
  id: string;
  name: SearchGroupName;
  rows: SearchRow[];
  total: number;
  showAll: boolean;
  continued: boolean;
}

/** Group contiguous rows without moving an earlier row to make room for a late one. */
export function groupSearchRows(rows: readonly SearchRow[], expanded: ReadonlySet<SearchGroupName> = new Set(), limit = 4): SearchResultGroup[] {
  const totals = new Map<SearchGroupName, number>();
  for (const row of rows) totals.set(row.group, (totals.get(row.group) ?? 0) + 1);
  const seen = new Map<SearchGroupName, number>();
  const groups: SearchResultGroup[] = [];
  for (const row of rows) {
    const total = totals.get(row.group)!;
    const count = (seen.get(row.group) ?? 0) + 1;
    seen.set(row.group, count);
    if (count > limit && !expanded.has(row.group)) continue;
    const previous = groups.at(-1);
    const group = previous?.name === row.group ? previous
      : { id: `${row.group}:${row.id}`, name: row.group, rows: [], total, showAll: false, continued: count > 1 };
    group.rows.push(row);
    group.showAll = count === limit && total > limit && !expanded.has(row.group);
    if (group !== previous) groups.push(group);
  }
  return groups;
}

/** Settled search shows each result group once, after providers complete. The legacy
 * streaming presentation keeps its stable contiguous groups. */
export function settledSearchRows(rows: readonly SearchRow[]): SearchRow[] {
  const groups = new Map<SearchGroupName, SearchRow[]>();
  for (const row of rows) {
    const items = groups.get(row.group) ?? [];
    items.push(row);
    groups.set(row.group, items);
  }
  return [...groups.values()].flat();
}
export function settledIdleRows(scope: import('./types').SearchScope, due: number): SearchRow[] {
  const rows: SearchRow[] = [];
  if (scope === 'all' || scope === 'study') {
    rows.push({id:'idle-paths',group:'Lemma',title:'Your paths',score:0,remember:false,action:{type:'navigate',to:'/projects'}});
    if (due > 0) rows.push({id:'idle-review',group:'Lemma',title:'Review cards',score:0,remember:false,action:{type:'navigate',to:'/review'}});
  }
  if (scope === 'all' || scope === 'study' || scope === 'life') {
    rows.push({id:'idle-ask',group:'Commands',title:'Ask Claude',score:0,remember:false,action:{type:'ask',query:''}},
      {id:'idle-focus',group:'Commands',title:'Start a focus',score:0,remember:false,action:{type:'navigate',to:'/?quick=1'}});
  }
  if (scope === 'all' || scope === 'web') rows.push({id:'idle-web',group:'Web',title:'Search the web',score:0,remember:false,action:{type:'web',query:''}});
  return rows;
}
