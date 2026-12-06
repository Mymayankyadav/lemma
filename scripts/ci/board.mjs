// The task board in Mymayankyadav/lemma-control (rules v4). Control is its only writer; CI only reads it.
// The foreman publishes board/tasks.json: per task its repo, lane, lock (two approvals), done, the PR it continues
// (`pr`, for PRs opened before v4 under an N-id title), Scope globs parsed from the spec, Scope phrases it could not
// parse, and named dependencies. Reviewer orders are issues labelled
// order-reviewer there, titled `R-<task>-<head7>-<n> · reviewer · <task>`.
import { matchesAny, orderSigned } from './lib.mjs';

export const CONTROL_REPO = process.env.CONTROL_REPO || 'Mymayankyadav/lemma-control';
export const BOARD_URL = `https://raw.githubusercontent.com/${CONTROL_REPO}/main/board/tasks.json`;
export const THIS_REPO = 'lemma';

/** Fetch board/tasks.json. Throws when it cannot be read (callers decide whether that fails a rule). The raw URL needs
 *  lemma-control to be public; while it is private, CI_BOT_TOKEN (if the workflow passes it) reads it through the API. */
export async function loadBoard(fetchFn = fetch, token = process.env.CI_BOT_TOKEN) {
  let res = await fetchFn(BOARD_URL, { headers: { 'Cache-Control': 'no-cache' } });
  if (!res.ok && token) {
    res = await fetchFn(`https://api.github.com/repos/${CONTROL_REPO}/contents/board/tasks.json`, {
      headers: { authorization: `Bearer ${token}`, accept: 'application/vnd.github.raw+json', 'x-github-api-version': '2022-11-28' } });
  }
  if (!res.ok) throw new Error(`could not read ${BOARD_URL}: HTTP ${res.status}`);
  const data = await res.json();
  if (!data || typeof data.tasks !== 'object') throw new Error(`${BOARD_URL} has no tasks`);
  return data.tasks;
}

/** IDs of every reviewer order (open or closed), newest 300. */
export async function reviewerOrderIds(api) {
  const ids = new Set();
  for (let page = 1; page <= 3; page++) {
    const list = await api('GET', `/repos/${CONTROL_REPO}/issues?labels=order-reviewer&state=all&per_page=100&page=${page}`);
    for (const i of list || []) {
      const m = /^(R-[A-Za-z0-9.-]+)\s*·/.exec(i.title || '');
      if (m && !i.pull_request) ids.add(m[1]);
    }
    if (!list || list.length < 100) break;
  }
  return ids;
}

/** Pure: the board task a PR title names in this repo, or null. `bug #<n>` names BUG<n>. */
export function boardTaskId(title, board, repo = THIS_REPO) {
  if (!board) return null;
  const t = String(title || '').trim();
  let m = /^bug #(\d+)\b/i.exec(t);
  if (m) return board[`BUG${m[1]}`]?.repo === repo ? `BUG${m[1]}` : null;
  m = /^(\S+)\s+\S/.exec(t);
  return m && board[m[1]]?.repo === repo ? m[1] : null;
}

/** Pure: { id, via } for the board task of PR `number`: the task whose `pr` is this PR (an in-flight PR keeps its
 *  pre-v4 title and line 1), else the task its title names. null when the PR is not a board task. */
export function boardTaskFor(number, title, board, repo = THIS_REPO) {
  if (!board) return null;
  for (const [id, t] of Object.entries(board)) {
    if (t?.repo === repo && number && Number(t.pr) === Number(number)) return { id, via: 'pr' };
  }
  const id = boardTaskId(title, board, repo);
  return id ? { id, via: 'title' } : null;
}

/** Pure: changed paths outside a task's Scope. hint=true when the Scope line has prose the board could not turn
 *  into globs: then the paths are reported to the reviewer instead of failing. Bugs-lane tasks have an open Scope.
 *  extra: more allowed paths, e.g. the docs/current note an in-flight PR named after its legacy id. */
export function scopeFindings(task, id, paths, extra = []) {
  if (!task || task.scope_open) return { outside: [], hint: false };
  const allowed = [...(task.scope || []), `docs/current/${id}.md`, ...extra];
  return { outside: paths.filter((p) => !matchesAny(p, allowed)), hint: (task.scope_unreadable || []).length > 0 };
}

/** Pure: names from `Agent: <name>` commit trailers. */
export function commitTrailers(commits) {
  const out = new Set();
  for (const c of commits || []) {
    for (const m of String(c.commit?.message || '').matchAll(/^Agent:\s*(\S+)\s*$/gm)) out.add(m[1]);
  }
  return out;
}

/** Pure: approvals that count for a board task on `head` (RULES 7–9): order-signed, naming the head, from an
 *  order-reviewer issue that exists, signed `codex-<that order>` or `claude-<that order>`, by an agent with no commit in the PR, one per order. */
export function orderApprovals({ standing, head, orders, trailers }) {
  const seen = new Set();
  const ok = [];
  for (const v of standing) {
    if (v.kind !== 'approve' || v.format !== 'order' || v.head !== head) continue;
    if (!orderSigned(v.agent, v.order)) continue;
    if (!orders?.has(v.order) || trailers?.has(v.agent) || seen.has(v.order)) continue;
    seen.add(v.order);
    ok.push(v);
  }
  return ok;
}
