// CORE-ROUTE. This module only reads public PR, commit and tree data. The trusted
// callers select the route from live refs, never a PR checkbox or a label.
import { FOCUS_MARKER, earlierFinals, taskRounds, threeRounds } from './focused-proof.mjs';
import { api, paginate, parseLine1, repoPath } from './gh.mjs';
import { boardTaskFor, commitTrailers, orderApprovals, scopeFindings } from './board.mjs';
import { matchesAny, stripFooter, validAgentName } from './lib.mjs';
import { effectiveVerdicts, forHead, parseReady, validReady } from './verdicts.mjs';

export const CORE = 'Mymayankyadav/lemma';
export const INTEGRATION = 'integration/lemma';
export const FINAL_TITLE = 'Integration: lemma';
const INITIAL = '9eb4b755f5a8640288a8ea8cc6372d7c336fddaf';
const SHA = /^[0-9a-f]{40}$/;
const owner = u => u?.id === 69465219 && u.login === 'Mymayankyadav';
const core = r => r?.id === 1434114168 && r.full_name === CORE;
const native = p => owner(p.user) && core(p.base?.repo) && core(p.head?.repo) &&
  Number.isSafeInteger(p.number) && p.number > 0 && SHA.test(p.head.sha) && SHA.test(p.base.sha) && p.head.sha !== p.base.sha;
const requireProof = (ok, msg) => { if (!ok) throw new Error(msg); };
export const finalCandidate = p => p?.head?.ref === INTEGRATION || p?.title === FINAL_TITLE;

export function taskIdentity(p, board) {
  return p?.base?.ref === INTEGRATION ? taskBranchIdentity(p, board) : null;
}

// A verified task branch can be a preview level. Only taskIdentity admits a landing.
export function taskBranchIdentity(p, board) {
  if (!p || !native(p) || !/^task\/.+/.test(p.head.ref)) return null;
  const id = boardTaskFor(p.number, p.title, board)?.id;
  const task = board?.[id];
  const line = parseLine1(p.body);
  if (!id || boardTaskFor(null, p.title, board)?.id !== id || task.bundle || task.lane === 'control' ||
      (task.pr != null && Number(task.pr) !== p.number) || typeof task.lock !== 'boolean' ||
      Object.entries(board).some(([k,t]) => k !== id && t.repo === 'lemma' && Number(t.pr) === p.number) ||
      !line?.task || line.item !== id || !validAgentName(line.agent) || line.agent.toLowerCase() === 'ci') return null;
  return id;
}

const manifest = /(^|\/)(package(?:-lock)?\.json|npm-shrinkwrap\.json|yarn\.lock|pnpm-lock\.yaml|gradle\.lockfile|libs\.versions\.toml|build\.gradle(?:\.kts)?)$/;
export function taskFiles(p, files, task, id) {
  if (!files?.length || files.length !== p.changed_files || new Set(files.map(f => f.filename)).size !== files.length)
    return 'The task file list is empty, incomplete or duplicated.';
  const paths = files.flatMap(f => [f.filename, ...(f.previous_filename ? [f.previous_filename] : [])]);
  if (paths.some(path => !path || typeof path !== 'string')) return 'Invalid task file path.';
  const out = scopeFindings(task, id, paths.filter(path => path !== 'NEXT.md')).outside;
  if (out.length) return 'Outside the listed task Scope: ' + out.join(', ');
  if (paths.some(path => manifest.test(path)) && !task.dependencies?.length)
    return 'A dependency manifest or lockfile changed without declared dependencies.';
  return null;
}

export function taskMessage(id, body) {
  return `Task: ${id}\nAgent: ${parseLine1(body).agent}\nCore checks passed on integration/lemma (no per-task review).\nMerged by CI (scripts/ci/approve.mjs).`;
}

export function currentReady(comments, head, headAt, sessions = {}, now = Date.now()) {
  if (!SHA.test(head) || !Number.isFinite(headAt)) return null;
  const v4 = forHead(comments, head).filter(c => {
    const parsed = parseReady(c.body);
    return parsed?.format === 'v4' && Number.isFinite(Date.parse(c.created_at)) &&
      stripFooter(c.body) === `Ready · Head: ${head}\nAgent: ${parsed.agent}`;
  });
  return validReady({ comments: v4, headAt, headSha: head, anyAuthor: true, sessions, now });
}

// Use the same evidence at the merge boundary and in historical replay. A
// queued check may have no start date and must not expose an older green run.
export function coreChecks(runs, head, headAt, cutoff = Infinity) {
  const out = {};
  for (const name of ['fast-gate', 'scope']) {
    const check = runs.filter(r => r.name === name &&
      (!Number.isFinite(Date.parse(r.started_at)) || Date.parse(r.started_at) <= cutoff))
      .sort((a,b) => {
        const start = r => Number.isFinite(Date.parse(r.started_at)) ? Date.parse(r.started_at) : Infinity;
        return start(b) - start(a) || b.id - a.id;
      })[0];
    const started = Date.parse(check?.started_at), finished = Date.parse(check?.completed_at);
    out[name] = check?.head_sha === head && check.app?.id === 15368 && check.app.slug === 'github-actions' &&
      check.status === 'completed' && Number.isFinite(started) && Number.isFinite(finished) &&
      started >= headAt && finished >= started && finished <= cutoff ? check.conclusion : 'missing or pending';
  }
  return out;
}

const read = path => api('GET', repoPath(path));
const list = (path, key) => paginate(repoPath(path), key);
const entry = e => e ? `${e.mode} ${e.type} ${e.sha}` : '';
const identical = (a, b) => a.size === b.size && [...a].every(([k,v]) => entry(v) === entry(b.get(k)));

function history(get) {
  const cache = new Map();
  async function files(sha) {
    requireProof(SHA.test(sha), 'Missing commit identity.');
    if (!cache.has(sha)) {
      const c = await get('/git/commits/' + sha);
      requireProof(c.sha === sha && SHA.test(c.tree?.sha), 'Missing tree identity.');
      const t = await get('/git/trees/' + c.tree.sha + '?recursive=1');
      requireProof(t.sha === c.tree.sha && t.truncated === false && t.tree?.length, 'Incomplete tree.');
      const entries = new Map();
      for (const e of t.tree) {
        if (e.type === 'tree') continue;
        requireProof(e.path && !entries.has(e.path) && SHA.test(e.sha) && ['blob','commit'].includes(e.type) &&
          /^(100644|100755|120000|160000)$/.test(e.mode), 'Invalid tree entry.');
        entries.set(e.path, e);
      }
      cache.set(sha, entries);
    }
    return cache.get(sha);
  }
  async function ancestor(a, b) {
    requireProof(SHA.test(a) && SHA.test(b), 'Missing ancestry identity.');
    if (a === b) return;
    const x = await get(`/compare/${a}...${b}?per_page=1`);
    requireProof(x.base_commit?.sha === a && x.merge_base_commit?.sha === a && x.behind_by === 0 && x.status === 'ahead',
      'Cannot prove approved main ancestry.');
  }
  return { files, ancestor };
}

// A current check on a task branch is only useful if its base has inherited the
// approved checker. A new protected rules change requires another main sync.
async function approvedRules(base, main, h, protectedPaths) {
  const before = await h.files(base), current = await h.files(main);
  const protectedOnly = t => new Map([...t].filter(([path]) => matchesAny(path, protectedPaths)));
  requireProof(before.has('scripts/ci/core-route.mjs') && identical(protectedOnly(before), protectedOnly(current)),
    'Sync the approved main rules into integration/lemma before landing tasks.');
}

export async function checkTaskBase(pr, protectedPaths, get = read) {
  const main = await get('/git/ref/heads/main');
  requireProof(main.ref === 'refs/heads/main', 'Missing main ref.');
  const sha = main.object?.sha;
  const h = history(get);
  await h.ancestor(INITIAL, sha);
  const comparison = await get(`/compare/${sha}...${pr.base.sha}?per_page=1`);
  const common = comparison.merge_base_commit?.sha;
  requireProof(comparison.base_commit?.sha === sha && SHA.test(common) && common !== INITIAL, 'Missing approved main sync.');
  await h.ancestor(INITIAL, common);
  await approvedRules(pr.base.sha, sha, h, protectedPaths);
}

// Compare complete trees, not just the API file list. A task that overlaps a
// previous landing must absorb that landing before its reviewed bytes can land.
function overlay(files, before, source) {
  const expected = new Map(before);
  const regular = e => e?.type === 'blob' && ['100644','100755'].includes(e.mode);
  for (const f of files) {
    const path = f.filename, old = f.previous_filename || path;
    const a = before.get(old), b = source.get(path);
    requireProof(['added','modified','removed','renamed'].includes(f.status) &&
      (f.status === 'renamed') === !!f.previous_filename &&
      (f.status === 'added' ? !a : regular(a)) &&
      (f.status === 'removed' ? !b && a.sha === f.sha : regular(b) && b.sha === f.sha) &&
      (f.status !== 'renamed' || (!source.has(old) && !before.has(path))), 'Unexpected task file or mode: ' + path);
    expected.delete(old);
    if (b) expected.set(path, b);
  }
  requireProof(!identical(expected, before), 'No task delta.');
  return expected;
}

async function mainSync(c, previous, lastMain, main, h, protectedPaths) {
  const incoming = c.parents[1].sha;
  requireProof(incoming !== previous && incoming !== lastMain, 'Duplicate main sync.');
  await h.ancestor(lastMain, incoming);
  await h.ancestor(incoming, main);
  const before = await h.files(previous), old = await h.files(lastMain), next = await h.files(incoming);
  const expected = new Map(before);
  for (const path of new Set([...old.keys(), ...next.keys()])) {
    const from = entry(old.get(path)), to = entry(next.get(path));
    if (from === to) continue;
    // #2221 pinned a UTC test clock outside CI. Only its original main transition qualifies.
    const utcFixture = path === 'tests/mcp/audit/native-delivery.test.ts' &&
      lastMain === '75ba1702aa259112204228e6900541f79b2580ae' &&
      from === '100644 blob 3ff7ac56e8ab1e1f5fd9c85381e367998e503077' &&
      to === '100644 blob cece77dea3b428edf1d1b10a5ef8a4bf8f513f1b';
    if (utcFixture) await h.ancestor('c1274cc9f041e261840eb30d0970a635bff329d5', incoming);
    requireProof((matchesAny(path, protectedPaths) || /^tests\/unit\/ci\//.test(path) || utcFixture) &&
      from === entry(before.get(path)), 'Not an approved CI-only sync: ' + path);
    if (next.has(path)) expected.set(path, next.get(path));
    else expected.delete(path);
  }
  requireProof(!identical(expected, before) && identical(expected, await h.files(c.sha)), 'Main sync tree mismatch.');
  return incoming;
}

const directAgent = 'Agent: chat-912454#wnmf';
function direct(c) {
  const message = c.commit?.message?.trimEnd() || '';
  return message.split(/\r?\n/).at(-1) === directAgent && message.match(/^Agent:/gim)?.length === 1 &&
    !/^Co-Authored-By:.*\b(?:GPT|ChatGPT|Claude|Gemini|Astra|Terra|Luna)\b/im.test(message);
}

// Preserve the published actor of this one integration sync. Future syncs and
// every repair still require the direct Agent. The merge itself must pass mainSync.
function syncActor(c) {
  if (c.sha !== '64d623a2c307ef273f775ec7625d3e7aa6a31caa') return direct(c);
  return c.commit?.tree?.sha === 'd7fbda8fbf92a671c83c56c00a86c8050189ac36' &&
    c.parents[0].sha === 'feee9c4ac9d87dc098deb01dcdbb0712dad64c51' &&
    c.parents[1].sha === '4ce1a3335896c4863ae735f156d2c78d6fe6827b' &&
    c.commit.message?.trimEnd() === [
      'Sync the approved retention and UTC fixture rules from main',
      '',
      'Brings #2221, #2227 and #2228 into integration/lemma so core task scope checks and planners can run on current rules.',
      '',
      'Agent: claude-C-core-sync-1',
    ].join('\n');
}


// Two squashes published on 21 December cannot pass the ordinary proof and cannot
// be rewritten. Each record pins one of them; every check it does not name still applies.
// #2243 adds one investigation note. The owner's account merged it by hand, so it has
// GitHub's default message, no Ready and a skipped fast-gate.
const handMerged = {
  number: 2243, head: 'e52122ac8a5a6a62173d806cc30c606f5a5a2066',
  squash: '06a9041af15e82e2b2eba50660aa12a0e26e6f20',
  parent: 'e5cb88061144d325738cc840eed8d617210b2ded',
  tree: '48dbc19f356a9d2fe96ac001901c55dfd0bb1b66',
};
// #2246 landed before #2247 and changed other lines of this one file. The published
// tree is their clean merge. Pin the file as it was before, as reviewed and as landed.
const overlapped = {
  number: 2247, head: '5c72f932e7cc184ad9506f4ae983c0c680ca801c',
  squash: '5c6f60ac8ca94054cc1e188a1f673ac824c7cdbe',
  parent: 'f8f0ea9aac2c7daa41accdbd65f7ff1e152c97cf',
  tree: 'a275580c763921bfaad597e1d1ba1c188b3784fa',
  path: 'src/features/ritual/v7/CloseDayV7.tsx',
  before: '100644 blob 8fba5f98e72cddccfac9a756687c931d261b3e70',
  reviewed: '100644 blob 404029927a59ac34038e223041cae98763e41686',
  landed: '100644 blob 7129875b71d3d8b24e8a77cdd49a8fea86f0a7d5',
};
const published = (x, c, task) => c.sha === x.squash && c.parents[0].sha === x.parent &&
  c.commit?.tree?.sha === x.tree && task.number === x.number && task.head.sha === x.head;

function absorbOverlap(c, task, before, expected, landed) {
  const { path, ...x } = overlapped;
  if (published(x, c, task) && entry(before.get(path)) === x.before &&
      entry(expected.get(path)) === x.reviewed && entry(landed.get(path)) === x.landed)
    expected.set(path, landed.get(path));
}

// GitHub lists at most 250 commits of a pull request. Its comparison with the
// landing parent pages past that. The recorded count and head must still match.
async function taskCommits(task, parent, many) {
  const all = task.commits > 250 ? await many(`/compare/${parent}...${task.head.sha}`, 'commits')
    : await many(`/pulls/${task.number}/commits`);
  requireProof(all.length && all.length === task.commits && all.at(-1).sha === task.head.sha &&
    new Set(all.map(c => c.sha)).size === all.length, 'Incomplete task commit list.');
  return all;
}

// The aggregate result alone cannot prove the full suite. Match the immutable
// PR number/head step in the plan and every member of one completed attempt.
export async function fullCycle(number, head, many = list, focus = null) {
  if (!Number.isSafeInteger(number) || !SHA.test(head)) return null;
  const runs = await many(`/actions/runs?head_sha=${head}&event=pull_request`, 'workflow_runs');
  const run = runs.filter(r => r.workflow_id === 406408827 && r.head_sha === head &&
    r.head_branch === INTEGRATION && r.event === 'pull_request').sort((a,b) => b.id - a.id)[0];
  if (!run || !Number.isSafeInteger(run.id) || !(run.run_attempt > 0) ||
      run.path !== '.github/workflows/pr-gate.yml' || !core(run.repository) || !core(run.head_repository) ||
      run.status !== 'completed' || !['success','failure','timed_out'].includes(run.conclusion)) return null;
  if (focus && !await earlierFinals(number,head,runs,run.id,many)) return null;
  const jobs = await many(`/actions/runs/${run.id}/attempts/${run.run_attempt}/jobs`, 'jobs');
  const matrix = Array.from({length:16}, (_,i) => `e2e-affected-${i+1}-of-16`);
  const ui = Array.from({length:4}, (_,i) => `ui-audit / chromium UI gates (${i+1}/4)`);
  const required = ['changes','typecheck-lint','unit-affected','smoke-e2e','sql','fast-gate', ...matrix, ...ui];
  const proof = focus && threeRounds({number,head,role:'final',body:focus.body,run,jobs});
  // A failed focused run withholds the full suite. It cannot authorize an
  // integration repair. Post-sync cycles need three passes and every suite.
  if (focus && proof?.state !== 'green') return null;
  const suites = new Set(['smoke-e2e',...matrix,...ui]);
  const selected = [];
  for (const name of required) {
    const rows = jobs.filter(j => j.name === name);
    const job = rows[0];
    if (rows.length !== 1 || job.run_id !== run.id || job.run_attempt !== run.run_attempt ||
        job.head_sha !== head || job.status !== 'completed' ||
        !['success','failure','timed_out'].includes(job.conclusion)) return null;
    if (proof) {
      if (suites.has(name) || name === 'fast-gate') {
        if (!(Date.parse(job.started_at) >= proof.end)) return null;
      } else {
        if (!(Date.parse(job.started_at) <= Date.parse(job.completed_at) &&
            Date.parse(job.completed_at) <= proof.from)) return null;
        if (name === 'changes' && job.conclusion !== 'success') return null;
      }
    }
    selected.push(job);
  }
  if (selected[0].conclusion !== 'success' || !selected[0].steps?.some(s =>
    s.name === `Full core integration PR ${number} at ${head}` && s.conclusion === 'success')) return null;
  return run.conclusion === 'success' && selected.every(j => j.conclusion === 'success') ? 'green' : 'red';
}

async function repair(c, previous, tasks, board, protectedPaths, replay, h, get) {
  const detail = await get('/commits/' + c.sha);
  const files = detail.files;
  requireProof(detail.sha === c.sha && detail.parents?.length === 1 && detail.parents[0].sha === previous &&
    detail.commit?.message === c.commit.message && files?.length && files.length < 300 &&
    files.length === new Set(files.map(f => f.filename)).size, 'Incomplete repair delta.');
  const groups = new Map();
  for (const f of files) {
    const id = [...tasks.keys()].find(key => board[key].scope_open === false &&
      matchesAny(f.filename, board[key].scope || []));
    requireProof(id && !matchesAny(f.filename, protectedPaths) && !f.previous_filename &&
      !/^(android\/|NEXT\.md$)/.test(f.filename) && !manifest.test(f.filename),
      'Repair outside an explicit landed task Scope.');
    if (!groups.has(id)) groups.set(id, []);
    groups.get(id).push(f);
  }
  // Reapply test and additive migration guards on the same task paths. Do
  // not inherit authorizations from prose on an earlier PR.
  for (const [id, group] of groups) {
    const task = tasks.get(id);
    await replay({ ...task, changed_files: group.length, body: task.body.split(/\r?\n/)[0] }, group, id, previous);
  }
  const actual = await h.files(c.sha);
  requireProof(identical(overlay(files, await h.files(previous), actual), actual), 'Unreported repair delta.');
}

// Only closed task PRs identify the commits. Re-read each candidate, bind its
// recorded head, full delta and CI signature, then run the normal Scope rules.
export async function integrationHistory(p, board, replay, protectedPaths, get = read, many = list) {
  requireProof(native(p) && p.state === 'open' && p.title === FINAL_TITLE && p.head.ref === INTEGRATION &&
    p.base.ref === 'main' && board && !boardTaskFor(p.number, p.title, board), 'Bad integration identity or missing task board.');
  const open = await many('/pulls?state=open&base=main&head=Mymayankyadav%3Aintegration%2Flemma');
  requireProof(open.length === 1 && open[0].number === p.number && open[0].head?.sha === p.head.sha &&
    open[0].base?.sha === p.base.sha && open[0].head.ref === INTEGRATION && open[0].base.ref === 'main', 'Ambiguous integration PR.');
  const rows = await many('/pulls?state=closed&base=integration%2Flemma');
  const commits = await many(`/pulls/${p.number}/commits`);
  const heads = new Set(commits.map(c => c.sha));
  requireProof(commits.length && commits.length === p.commits && heads.size === commits.length &&
    commits.at(-1).sha === p.head.sha, 'Incomplete integration history.');
  const h = history(get), tasks = new Map(), numbers = new Set(), authors = commitTrailers(commits);
  let previous = commits[0].parents?.[0]?.sha;
  let lastMain = previous;
  let locked = false;
  await h.ancestor(INITIAL, lastMain);
  await h.ancestor(lastMain, p.base.sha);
  for (const c of commits) {
    requireProof(SHA.test(c.sha) && c.parents?.[0]?.sha === previous && [1,2].includes(c.parents.length),
      'Integration history is not an ordered chain.');
    const matches = rows.filter(r => r.merge_commit_sha === c.sha && r.merged_at);
    if (c.parents.length === 2) {
      requireProof(syncActor(c) && matches.length === 0, 'A main sync requires the exact direct Agent and no task alias.');
      lastMain = await mainSync(c, previous, lastMain, p.base.sha, h, protectedPaths);
    } else if (!matches.length) {
      requireProof(tasks.size && direct(c) && !rows.some(r => r.head?.sha === c.sha || r.merge_commit_sha === c.sha) &&
        await fullCycle(p.number, previous, many, (await h.files(previous)).has(FOCUS_MARKER) ? {} : null), 'A repair requires the exact Agent and a completed full cycle on its parent.');
      await repair(c, previous, tasks, board, protectedPaths, replay, h, get);
    } else {
      requireProof(lastMain !== INITIAL && (await h.files(lastMain)).has('scripts/ci/core-route.mjs') &&
        matches.length === 1, 'A single merged task record and inherited main rules are required.');
      const row = matches[0], id = taskIdentity(row, board);
      requireProof(id && !tasks.has(id) && !numbers.has(row.number) && !heads.has(row.head.sha) &&
        row.number !== p.number && row.state === 'closed', 'Duplicate or invalid task.');
      const task = await get('/pulls/' + row.number);
      requireProof(taskIdentity(task, board) === id && task.number === row.number && task.state === 'closed' &&
        task.title === row.title && task.body === row.body && task.head.sha === row.head.sha && task.head.ref === row.head.ref &&
        task.merged === true && task.merge_commit_sha === c.sha && task.merged_at === row.merged_at &&
        owner(task.merged_by) && task.merged_by.type === 'User', 'Task PR and squash do not match.');
      const byHand = published(handMerged, c, task);
      const message = `${task.title} (#${task.number})\n\n${taskMessage(id, task.body)}`;
      requireProof(c.commit?.verification?.verified === true && c.commit.committer?.name === 'GitHub' &&
        (byHand || c.commit.message?.replace(/\r\n/g, '\n').trimEnd() === message), 'Missing signed task squash.');
      const source = await get('/commits/' + task.head.sha);
      const comments = await many(`/issues/${task.number}/comments`);
      const headAt = Date.parse(source.commit?.committer?.date), merged = Date.parse(task.merged_at);
      const ready = currentReady(comments.filter(x => Date.parse(x.created_at) <= merged), task.head.sha, headAt);
      requireProof(source.sha === task.head.sha && (byHand || ready && ready.at <= merged), 'Missing original current-head Ready.');
      const checks = await many(`/commits/${task.head.sha}/check-runs?filter=all`, 'check_runs');
      const states = coreChecks(checks, task.head.sha, headAt, merged);
      for (const name of byHand ? ['scope'] : ['fast-gate', 'scope']) {
        requireProof(states[name] === 'success', 'Missing original green ' + name + '.');
      }
      // Historical landings before the approved rules sync are immutable.
      // Every task after that sync needs all three original steps before merge.
      if ((await h.files(previous)).has(FOCUS_MARKER)) {
        requireProof(await taskRounds(task,checks,headAt,merged,many), 'Missing original three focused passes.');
      }
      const files = await many(`/pulls/${task.number}/files`);
      const error = taskFiles(task, files, board[id], id);
      requireProof(!error, error);
      await replay(task, files, id, previous);
      const before = await h.files(previous), landed = await h.files(c.sha);
      const expected = overlay(files, before, await h.files(task.head.sha));
      absorbOverlap(c, task, before, expected, landed);
      requireProof(identical(expected, landed), 'Squash differs from the reviewed task delta.');
      for (const author of commitTrailers(await taskCommits(task, previous, many))) authors.add(author);
      authors.add(parseLine1(task.body).agent);
      if (ready) authors.add(ready.agent);
      locked ||= board[id].lock;
      tasks.set(id, task); numbers.add(row.number); heads.add(task.head.sha);
    }
    previous = c.sha;
  }
  requireProof(tasks.size > 0, 'An integration must include a landed task.');
  await approvedRules(p.head.sha, p.base.sha, h, protectedPaths);
  return { ids: [...tasks.keys()], locked, authors };
}

// The integration is always owner-merged. This report is deliberately separate
// from Scope, so the final checks can go green before reviewers are ordered.
export function finalReadiness(ctx) {
  const { pr, history, comments, checks } = ctx;
  const head = pr.headSha, headAt = Date.parse(ctx.headCommitDate);
  const labels = new Set(pr.labels), reasons = [];
  const ready = currentReady(comments, head, headAt, ctx.sessions, ctx.now);
  const v = effectiveVerdicts({ comments: forHead(comments, head), headAt, headSha: head, sessions: ctx.sessions, now: ctx.now });
  const standing = [...v.byAgent.values()];
  const changes = standing.some(s => s.kind === 'changes');
  const trailers = new Set([...(history?.authors || []), ready?.agent, parseLine1(pr.body)?.agent]);
  const approvals = orderApprovals({ standing, head, orders: ctx.orders, trailers });
  const needed = history?.locked ? 2 : 1;
  if (!history?.ids?.length || pr.state !== 'open' || pr.draft || pr.headRef !== INTEGRATION ||
      pr.baseRef !== 'main' || pr.title !== FINAL_TITLE || pr.headRepo !== CORE) reasons.push('Waiting for a verified, non-draft integration.');
  if (!ready || !labels.has('ready')) reasons.push('Waiting for the ready label and current-head Ready.');
  if (changes || labels.has('changes-requested') || labels.has('hold') || ctx.s0?.length) reasons.push('Changes, hold or S0 freeze pending.');
  if (checks['fast-gate'] !== 'success' || checks.scope !== 'success' || ctx.e2eMode !== 'full' || ctx.fullCycle !== 'green')
    reasons.push('Waiting for current-head Scope and all selected PR checks.');
  const needsReview = !reasons.length && approvals.length < needed;
  if (approvals.length < needed) reasons.push(`${approvals.length} of ${needed} order-signed final approvals on ${head}.`);
  return { merge: false, ownerReady: !reasons.length, final: true, reviewRequired: true, needed, approvals, ready,
    reasons, needsReview, addChangesLabel: changes && !labels.has('changes-requested'), attempted: v.attempted,
    ignored: { invalid: v.invalid, locked: v.locked }, fullE2e: false };
}
