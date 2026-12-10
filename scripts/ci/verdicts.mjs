// Review verdicts and the Ready signal, as plain functions (no network) shared by approve.mjs and sweep.mjs.
import { stripFooter, validAgentName, agentKey } from './lib.mjs';
import { checkSession } from './sessions.mjs';

const TRUSTED = new Set(['OWNER', 'MEMBER', 'COLLABORATOR']);
export const isTrusted = (c) => TRUSTED.has(c.author_association);
const NAME = '([^\\s·:][^·:\\n]*?)';
const APPROVE = new RegExp(`^Approve\\s*·\\s*Agent:\\s*${NAME}\\s*$`);
const CHANGES = new RegExp(`^Changes requested\\s*·\\s*Agent:\\s*${NAME}\\s*:\\s*(\\S[\\s\\S]*)$`);
const READY = new RegExp(`^Ready\\s*·\\s*Agent:\\s*${NAME}\\s*$`);
// v4 (lemma-control REVIEW.md): first line Approve | Fixed, re-review | Rework | Spec question; second line
// `Order: <id> · Head: <sha> · Agent: <name>`; findings may follow. Ready is `Ready · Head: <sha>` then `Agent: <name>`.
const ORDER_KINDS = { approve: 'approve', 'fixed, re-review': 'fixed', rework: 'changes', 'spec question': 'changes' };
const ORDER_LINE2 = /^Order:\s*([A-Za-z0-9][A-Za-z0-9.-]*)\s*[·|]\s*Head:\s*([0-9a-f]{40})\s*[·|]\s*Agent:\s*(\S+)\s*$/;
const READY_V4 = /^Ready\s*·\s*Head:\s*([0-9a-f]{40})\s*\r?\nAgent:\s*(\S+)\s*$/;

/** An order-signed verdict (v4), or null. */
export function parseOrderVerdict(body) {
  const lines = String(body || '').trim().split(/\r?\n/).map((l) => l.trim());
  if (lines.length < 2) return null;
  const word = lines[0].replace(/\.$/, '').toLowerCase();
  const kind = ORDER_KINDS[word];
  const m = kind ? ORDER_LINE2.exec(lines[1]) : null;
  if (!m) return null;
  return { kind, verdict: word, order: m[1], head: m[2], agent: m[3], format: 'order', what: lines.slice(2).join('\n').trim() };
}

/** A verdict comment, or null. A legacy Approve must be the whole comment apart from a footer after a `---` line. */
export function parseVerdict(body) {
  const text = stripFooter(body);
  let m = APPROVE.exec(text);
  if (m) return { kind: 'approve', agent: m[1].trim() };
  m = CHANGES.exec(text);
  if (m) return { kind: 'changes', agent: m[1].trim(), what: m[2].trim() };
  return parseOrderVerdict(body);
}
/** `Ready · Head: <sha>` + `Agent: <name>` (v4), or legacy `Ready · Agent: <name>`, each apart from a footer after a
 *  `---` line (Control posts a chat's Ready, and its tool appends a footer; 10 Dec 2026), or null. */
export function parseReady(body) {
  const v4 = READY_V4.exec(stripFooter(body));
  if (v4) return { agent: v4[2].trim(), head: v4[1], format: 'v4' };
  const m = READY.exec(stripFooter(body));
  return m ? { agent: m[1].trim() } : null;
}

const byTime = (a, b) => new Date(a.created_at) - new Date(b.created_at);

/**
 * Verdicts that count for the current head commit: from a trusted commenter, a valid agent name and a chat session that
 * is not locked out, written after the head commit (a push voids earlier ones), and only the LATEST per agent
 * (duplicates are ignored). Also reports what was ignored and why.
 */
export function effectiveVerdicts({ comments, headAt, headSha, sessions = {}, now = Date.now() }) {
  const byAgent = new Map();
  const invalid = new Set();
  const locked = new Map();
  const stale = [];
  let attempted = false;
  for (const c of [...comments].sort(byTime)) {
    if (!isTrusted(c)) continue;
    const v = parseVerdict(c.body);
    if (!v) continue;
    attempted = true;
    if (!validAgentName(v.agent)) { invalid.add(v.agent); continue; }
    const lock = checkSession(sessions, v.agent, now);
    if (!lock.ok) { locked.set(v.agent, lock); continue; }
    if (new Date(c.created_at).getTime() <= headAt) { stale.push({ ...v, id: c.id }); continue; }
    // an order-signed verdict counts only for the head it names
    if (v.format === 'order' && headSha && v.head !== headSha) { stale.push({ ...v, id: c.id }); continue; }
    byAgent.set(agentKey(v.agent), { ...v, key: agentKey(v.agent), id: c.id, at: new Date(c.created_at).getTime() });
  }
  return { byAgent, invalid: [...invalid], locked: [...locked.values()], stale, attempted };
}

/** The latest valid Ready after the head commit, or null. Legacy items: by the line-1 author. Board tasks (anyAuthor):
 *  by any valid agent, since a continuation builder finishes another agent's PR; a v4 Ready must name headSha. */
export function validReady({ comments, headAt, authorKey, headSha, anyAuthor = false, sessions = {}, now = Date.now() }) {
  let found = null;
  for (const c of [...comments].sort(byTime)) {
    if (!isTrusted(c)) continue;
    const r = parseReady(c.body);
    if (!r || !validAgentName(r.agent) || (!anyAuthor && agentKey(r.agent) !== authorKey)) continue;
    if (r.format === 'v4' && headSha && r.head !== headSha) continue;
    if (!checkSession(sessions, r.agent, now).ok) continue;
    if (new Date(c.created_at).getTime() <= headAt) continue;
    found = { ...r, id: c.id, at: new Date(c.created_at).getTime() };
  }
  return found;
}

// Bind positive signals to a single immutable revision, even after a bookkeeping
// merge. Preserve requests for changes, including those without a footer.
export function forHead(comments, sha) {
  return comments.filter((c) => {
    const ready = parseReady(c.body);
    const verdict = parseVerdict(c.body);
    if (!ready && verdict?.kind !== 'approve') return true;
    if (!/^[0-9a-f]{40}$/.test(sha) || (c.updated_at && c.updated_at !== c.created_at)) return false;
    // v4 signals name the head in their own lines
    if (ready?.format === 'v4') return ready.head === sha;
    if (verdict?.format === 'order') return verdict.head === sha;
    const heads = String(c.body).split(/\r?\n/).filter((line) => /^Head:/i.test(line));
    return heads.length === 1 && heads[0] === `Head: ${sha}` &&
      /\n---\r?\nHead: [0-9a-f]{40}(?:\r?\n|$)/.test(c.body);
  });
}

/** Label eligible PRs after a valid Ready and successful checks. */
export function needsReviewWanted({ authorKey, comments, headAt, headSha, anyAuthor = false, checks, labels, draft, isCi, sessions, now }) {
  if (draft || isCi || !authorKey || labels.has('changes-requested')) return false;
  if (checks['fast-gate'] !== 'success' || checks.scope !== 'success') return false;
  return !!validReady({ comments, headAt, authorKey, headSha, anyAuthor, sessions, now });
}
