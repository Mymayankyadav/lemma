// CORE-ROUTE: a verified board task goes only to integration/lemma after
// current-head Ready, Scope and PR checks. The integration PR reports signed
// final approvals to Mayank and can never enter the automatic merge path.
// Legacy non-board PRs retain their existing approval rules.
// CI merges, agents do not. Reviewers comment exactly
//     Approve · Agent: <name>
// or  Changes requested · Agent: <name>: <what to change>
// and authors comment `Ready · Agent: <author>` when they believe the item's Done is met. This script
// (review-merge.yml: issue_comment, workflow_run of PR gate / scope, workflow_dispatch):
//   1. labels the PR needs-review when the author's Ready is newer than the last push and fast-gate and scope pass
//      (and removes the label again after a push or when checks stop passing);
//   2. adds changes-requested when a standing "Changes requested" verdict exists;
//   3. squash-merges with CI_BOT_TOKEN when ALL of these hold:
//      - an agent PR (N<id>, bug #n, incident #n) on the default branch, not a draft, from this repository;
//      - an Approve whose Agent differs from the PR's, newer than the head commit (a push voids earlier verdicts);
//      - only valid agent names count (lemma-<n>, chat-<n>#<tag>, owner-setup*, priority, ci), and a chat number locked
//        by another session (see sessions.mjs) is ignored; per agent only the LATEST verdict counts;
//      - no standing "Changes requested" and no changes-requested label (the author's push removes it);
//      - fast-gate and scope green on the head; no S0 freeze, except for the incident's own fix PR.
// v4 (tasks on the lemma-control board, see board.mjs): Ready is `Ready · Head: <sha>` + `Agent: <name>` by any valid
// agent (a continuation builder may finish another agent's PR); approvals are order-signed (`Approve` then
// `Order: <id> · Head: <sha> · Agent: codex-<id>` or `claude-<id>`), from an order-reviewer issue in lemma-control, by an agent with no
// `Agent:` commit trailer in the PR, one per order; 2 for a task with lock: true, else 1; the PR carries the `ready`
// label and no `hold` label. Legacy N-items that are not on the board keep the rules above until Control retires them.
// v4.2: an `incident #<n>` fix PR also counts an order-signed approval (same checks as for a task), besides the v3 form.
// ALL_OPEN=1 (ci.yml, after a green main) evaluates every open PR labelled needs-review, oldest first, so approvals that
// arrived during an S0 freeze are not left waiting for a new comment or check.
// `rules:` PRs, reverts and calibration PRs are never merged here. The script reads everything through the API from
// the default branch and never runs PR code. Without CI_BOT_TOKEN it refuses to merge.
import { readFileSync } from 'node:fs';
import { api, paginate, repoPath, addLabels, parseLine1, GhError, REPO, appendSummary } from './gh.mjs';
import { taskRounds } from './focused-proof.mjs';
import { CORE, INTEGRATION, FINAL_TITLE, coreChecks, currentReady, finalCandidate, finalReadiness, fullCycle, taskIdentity, taskMessage } from './core-route.mjs';
import { classifyTitle, verifyIntegration, verifyTask } from './scope.mjs';
import { botToken, botOpts, requiredStates, classifyMergeError } from './automerge.mjs';
import { renderFeedback, upsertFeedback } from './feedback.mjs';
import { agentKey, validAgentName, NAME_FORMATS, chatParts, orderSigned } from './lib.mjs';
import { forHead, parseVerdict, parseReady, effectiveVerdicts, needsReviewWanted, validReady, isTrusted } from './verdicts.mjs';
import { loadSessions, saveSessions, checkSession, touchSession, lockMessage } from './sessions.mjs';
import { loadBoard, boardTaskFor, reviewerOrderIds, commitTrailers, orderApprovals } from './board.mjs';
import { FULL_LABEL } from './e2e-plan.mjs';

export { parseVerdict, parseReady };

/**
 * Owner, 9 Dec 2026 (docs/current/ci-e2e-claims.md): the reviewer's own e2e result, a line `E2E: <passed>/<total> passed`
 * (Playwright cases run on the approved head) anywhere in the verdict. Pure; null when the line is missing.
 */
export function e2eClaim(body) {
  const m = /^\s*E2E:\s*(\d+)\s*\/\s*(\d+)\s+passed\b/im.exec(String(body || ''));
  return m ? { passed: Number(m[1]), total: Number(m[2]) } : null;
}

/**
 * How the PR gate ran the affected e2e specs on a head, from its check runs (pure): 'none' (no e2e shard ran),
 * 'full' (the latest run of every shard i-of-N succeeded) or 'audit' (only some shards: scripts/ci/e2e-plan.mjs).
 */
export function e2eMode(checkRuns) {
  const latest = new Map();
  for (const r of checkRuns || []) {
    if (!/^e2e-affected-\d+-of-\d+$/.test(r.name || '')) continue;
    const prev = latest.get(r.name);
    if (!prev || Date.parse(r.started_at || 0) > Date.parse(prev.started_at || 0)) latest.set(r.name, r);
  }
  if (!latest.size) return 'none';
  const ok = new Map();
  for (const [name, r] of latest) {
    const [, i, n] = /^e2e-affected-(\d+)-of-(\d+)$/.exec(name).map(Number);
    if (!ok.has(n)) ok.set(n, new Set());
    if (r.conclusion === 'success') ok.get(n).add(i);
  }
  for (const [n, done] of ok) if (n > 0 && done.size === n) return 'full';
  return 'audit';
}

/**
 * Pure decision. ctx = {
 *   pr: { number, title, body, draft, state, baseRef, headSha, headRepo, labels: string[] },
 *   defaultBranch, repo, comments: [{ id, body, created_at, author_association }], headCommitDate (ISO),
 *   checks: { 'fast-gate', scope }, s0: number[], sessions?: {chat-<n>: {tag, seen}}, now?: ms,
 *   board?: tasks from board/tasks.json, boardError?: string, orders?: Set of reviewer order ids, trailers?: Set of names,
 *   e2eMode?: 'none'|'audit'|'full' (absent: no claim is needed) }
 * Returns { merge, reasons, approval, addChangesLabel, attempted, ignored: {invalid, locked}, needsReview, fullE2e }.
 * fullE2e: the approvals are there but carry no passing E2E claim, so CI must run every e2e shard (full-e2e label).
 */
export function evaluateMerge(ctx) {
  const { pr } = ctx;
  if (pr.headRef === INTEGRATION || pr.title === FINAL_TITLE) return finalReadiness(ctx);
  const intoIntegration = pr.baseRef === INTEGRATION;
  const reasons = [];
  const kind = classifyTitle(pr.title).kind;
  const line1 = parseLine1(pr.body);
  const labels = new Set(pr.labels);
  const now = ctx.now ?? Date.now();
  const authorKey = line1 ? agentKey(line1.agent) : null;
  const found = boardTaskFor(pr.number, pr.title, ctx.board);
  const task = found ? ctx.board[found.id] : null;
  if (kind === 'task' && !ctx.board) reasons.push(`the task board could not be read (${ctx.boardError || 'no board'}); the next event retries`);
  if (pr.state !== 'open') reasons.push('the PR is not open');
  if (pr.draft) reasons.push('the PR is a draft');
  if (intoIntegration) {
    if (ctx.repo !== CORE || pr.headRepo !== CORE || !task || task.done !== false ||
        !['task', 'item', 'bug'].includes(kind) || taskIdentity(ctx.raw, ctx.board) !== found?.id ||
        ctx.raw?.head.sha !== pr.headSha || ctx.raw?.title !== pr.title || ctx.raw?.body !== pr.body ||
        ctx.raw?.number !== pr.number || ctx.raw?.head.ref !== pr.headRef) reasons.push('a live same-repository board task with its exact Task and Agent is required');
  } else if (ctx.repo === CORE && (task || kind === 'task' || (line1?.task && ['item','bug'].includes(kind) && !ctx.board))) {
    reasons.push('core board tasks can only land on integration/lemma');
  } else if (pr.baseRef !== ctx.defaultBranch) reasons.push(`the base branch is ${pr.baseRef}, not ${ctx.defaultBranch}`);
  if (pr.headRepo && pr.headRepo !== ctx.repo) reasons.push('the head branch is in another repository');
  if (!['item', 'bug', 'incident', 'task'].includes(kind) || (kind === 'task' && !task)) reasons.push(`a "${kind ?? 'unknown'}" PR is not merged by CI (only board tasks, N<id>, bug #n and incident #n PRs are; the Owner or Control merges rules: PRs)`);
  if (!line1) reasons.push('line 1 of the PR body is not "Task: <ID> · Agent: <name>"');
  else if (line1.agent.toLowerCase() === 'ci') reasons.push('CI-opened PRs keep their own landing path');
  else if (!validAgentName(line1.agent)) reasons.push(`the PR's Agent name "${line1.agent}" is not valid (use ${NAME_FORMATS})`);

  const headAt = new Date(ctx.headCommitDate).getTime();
  const comments = forHead(ctx.comments, pr.headSha);
  const v = effectiveVerdicts({ comments, headAt, headSha: pr.headSha, sessions: ctx.sessions || {}, now });
  const standing = [...v.byAgent.values()];
  const signed = () => orderApprovals({ standing, head: pr.headSha, orders: ctx.orders, trailers: ctx.trailers }).filter((x) => x.key !== authorKey);
  const legacyApprovals = standing.filter((x) => x.kind === 'approve' && x.key !== authorKey && x.format !== 'order');
  // v4.2 (Mayank, 7 Dec 2026): an `incident #<n>` fix PR is not on the board, but its reviewer is started by an
  // order in lemma-control and signs order-style; that approval counts too (#2024 sat approved behind its own S0).
  const approvals = intoIntegration ? [] : task ? signed() : kind === 'incident' ? [...signed(), ...legacyApprovals] : legacyApprovals;
  const needed = intoIntegration ? 0 : task?.lock ? 2 : 1;
  const selfApprovals = standing.filter((x) => x.kind === 'approve' && x.key === authorKey);
  const changes = standing.filter((x) => x.kind === 'changes');
  const addChangesLabel = changes.length > 0 && !labels.has('changes-requested');

  const ready = intoIntegration ? currentReady(comments, pr.headSha, headAt, ctx.sessions, now) : authorKey ? validReady({ comments, headAt, authorKey, headSha: pr.headSha, anyAuthor: !!task, sessions: ctx.sessions || {}, now }) : null;
  if (!ready) {
    reasons.push(task ? `there is no "Ready · Head: ${pr.headSha}" comment (with "Agent: <name>" on the next line) after the last push`
      : `the author has not commented exactly "Ready · Agent: ${line1?.agent ?? '<author>'}" after the last push with the current Head footer`);
  }
  if (task) {
    if (!labels.has('ready')) reasons.push('the ready label is missing (the builder adds it with Ready; fast-gate runs only with it)');
    if (labels.has('hold')) reasons.push('the hold label is on: the Owner or Control is holding this PR');
  }
  if (changes.length) {
    reasons.push(`changes were requested by ${changes[0].agent}: ${changes[0].what}`);
  } else if (task && approvals.length < needed) {
    const stale = v.stale.filter((x) => x.kind === 'approve');
    reasons.push(`${approvals.length} of ${needed} order-signed approval(s) on ${pr.headSha.slice(0, 7)}${task.lock ? ' (a 🔒 task needs 2, from different orders)' : ''}`);
    for (const x of standing.filter((s) => s.kind === 'approve' && !approvals.includes(s))) {
      const why = x.format !== 'order' ? 'it is not order-signed ("Approve", then "Order: <id> · Head: <sha> · Agent: codex-<id>")'
        : !orderSigned(x.agent, x.order) ? `it is not signed codex-${x.order} (or claude-${x.order})`
        : !ctx.orders?.has(x.order) ? `order ${x.order} is not a reviewer order in lemma-control`
        : ctx.trailers?.has(x.agent) ? `${x.agent} has a commit in this PR`
        : x.key === authorKey ? 'it has the same Agent name as the PR author' : 'another approval already uses that order';
      reasons.push(`the approval by "${x.agent}" is ignored: ${why}`);
    }
    if (stale.length) reasons.push(`the approval by ${stale.pop().agent} is void: it names another head or predates the last push`);
  } else if (!intoIntegration && !approvals.length) {
    for (const s of selfApprovals) reasons.push(`the approval by "${s.agent}" is ignored: it has the same Agent name as the PR author`);
    // the valid formats and the lock message are explained once, in the agent-names comment
    for (const n of v.invalid) reasons.push(`the verdict by "${n}" is ignored: not a valid Agent name (see the agent-names comment)`);
    for (const l of v.locked) reasons.push(`a verdict by ${l.base} is ignored: that chat number is in use by another session (see the agent-names comment)`);
    if (v.stale.some((x) => x.kind === 'approve')) reasons.push(`the approval by ${v.stale.filter((x) => x.kind === 'approve').pop().agent} is void: a commit was pushed after it. Approve again after reviewing the new head`);
    if (v.attempted) reasons.push('there is no valid approval (comment exactly "Approve · Agent: <your name>", with a current Head footer and a valid name different from the PR author)');
  }
  if (labels.has('changes-requested') || addChangesLabel) reasons.push('the changes-requested label is present (the author\'s next push removes it; then a fresh approval is needed)');
  // Owner, 9 Dec 2026: the PR gate ran one audit shard; the approvals vouch for the rest. Merge only when an approval on
  // this head carries a passing `E2E: <passed>/<total> passed` claim and none carries a failing one; otherwise every
  // shard runs first (full-e2e label, gate started again by handle()).
  let fullE2e = false;
  if (ctx.e2eMode === 'audit') {
    const bodyOf = (a) => (ctx.comments.find((x) => x.id === a.id) || {}).body;
    const claims = approvals.map((a) => ({ agent: a.agent, claim: e2eClaim(bodyOf(a)) }));
    const failing = claims.filter((x) => x.claim && x.claim.passed < x.claim.total);
    const passing = claims.filter((x) => x.claim && x.claim.total > 0 && x.claim.passed === x.claim.total);
    if (failing.length || !passing.length) {
      reasons.push(failing.length
        ? `the approval by ${failing[0].agent} reports E2E ${failing[0].claim.passed}/${failing[0].claim.total} passed, so CI runs every affected e2e shard (${FULL_LABEL}) before merging`
        : `CI ran one audit e2e shard on ${pr.headSha.slice(0, 7)}, and no approval on it carries a passing "E2E: <passed>/<total> passed" line; CI runs every affected shard (${FULL_LABEL}) before merging`);
      fullE2e = (!intoIntegration || (!!ready && !reasons.slice(0, -1).length)) && approvals.length >= needed && ctx.checks['fast-gate'] === 'success' && !labels.has(FULL_LABEL);
    }
  }
  for (const n of ['fast-gate', 'scope']) if (ctx.checks[n] !== 'success') reasons.push(`${n} is ${ctx.checks[n] ?? 'missing'} on the current head (it must be green)`);
  const own = (ctx.s0 || []).some((n) => new RegExp(`^incident #${n}\\b`).test(pr.title));
  if ((ctx.s0 || []).length && !own) reasons.push(`merges are frozen by S0 incident(s) ${ctx.s0.map((n) => '#' + n).join(', ')}; only the incident's own fix PR ("incident #<n> …") merges`);

  const needsReview = !intoIntegration && !(ctx.repo === CORE && task) && pr.state === 'open' && needsReviewWanted({ authorKey, comments, headAt, headSha: pr.headSha, anyAuthor: !!task, checks: ctx.checks, labels, draft: pr.draft, isCi: authorKey === 'ci', sessions: ctx.sessions || {}, now });
  return {
    merge: reasons.length === 0 && !!ready && approvals.length >= needed,
    intoIntegration, reviewRequired: !intoIntegration, task: found?.id ?? null,
    reasons, approval: approvals[0] || null, approvals, ready: ready || null, addChangesLabel, attempted: v.attempted,
    ignored: { invalid: v.invalid, locked: v.locked }, needsReview, fullE2e,
  };
}

// Produce success text only after both current signals have passed the gate.
export function mergeTexts(res, prBody) {
  if (res.merge && res.intoIntegration && res.ready?.format === 'v4' && res.task && parseLine1(prBody)?.item === res.task) {
    return { commitMessage: taskMessage(res.task, prBody), note: 'Squashed to integration/lemma after Ready and green core checks.' };
  }
  if (!res.merge || !res.ready || !res.approval) throw new Error('Ready and approval required');
  const author = parseLine1(prBody || '')?.agent ?? 'unknown';
  const names = (res.approvals?.length ? res.approvals : [res.approval]).map((a) => a.agent).join(', ');
  const by = `Approved by Agent: ${names}`;
  const note = `Merged by CI after the approval by ${names}.`;
  return { commitMessage: `Agent: ${author}\n${by}\nMerged by CI (scripts/ci/approve.mjs).`, note };
}

async function loadContext(number) {
  const pr = await api('GET', repoPath(`/pulls/${number}`));
  const comments = await paginate(repoPath(`/issues/${number}/comments`));
  const headAt = Date.parse((await api('GET', repoPath(`/commits/${pr.head.sha}`))).commit.committer.date);
  const routed = pr.base.ref === INTEGRATION || finalCandidate(pr);
  const runs = await paginate(repoPath(`/commits/${pr.head.sha}/check-runs${routed ? '?filter=all' : ''}`), 'check_runs');
  const checks = routed ? coreChecks(runs, pr.head.sha, headAt) : await requiredStates(pr.head.sha);
  // Bind the live gate at both loadContext reads, including the refresh
  // immediately before merge. The Ready label and Scope still stand alone.
  if (pr.base.ref === INTEGRATION && checks['fast-gate'] === 'success' &&
      !await taskRounds(pr,runs,headAt)) checks['fast-gate'] = 'missing three current focused passes';
  const e2e = e2eMode(runs);

  const incidents = await paginate(repoPath('/issues?state=open&labels=S0,incident'));
  const line1 = parseLine1(pr.body || '');
  const chatNames = new Set([line1?.agent, ...comments.map((c) => parseVerdict(c.body)?.agent || parseReady(c.body)?.agent)].filter((n) => n && chatParts(n)));
  const reg = chatNames.size ? await loadSessions() : { issue: null, map: {} };
  let board = null;
  let boardError = null;
  let orders = new Set();
  let trailers = new Set();
  try { board = await loadBoard(); } catch (e) { boardError = e.message; console.log(`::warning::${e.message}`); }
  let history, cycle;
  if (finalCandidate(pr)) {
    if (pr.state === 'open' && !pr.draft && pr.base.ref === 'main' && pr.head.ref === INTEGRATION && pr.title === FINAL_TITLE) {
      history = await verifyIntegration(pr, board);
      cycle = await fullCycle(number, pr.head.sha, undefined, {body:pr.body ?? ''});
      orders = await reviewerOrderIds(api);
    }
  } else if (pr.base.ref !== INTEGRATION && (boardTaskFor(number, pr.title, board) || classifyTitle(pr.title).kind === 'incident')) {
    orders = await reviewerOrderIds(api);
    trailers = commitTrailers(await paginate(repoPath(`/pulls/${number}/commits`)));
  }
  return {
    board, boardError, orders, trailers, history, fullCycle: cycle, raw: pr,
    pr: { number, title: pr.title, body: pr.body || '', draft: pr.draft, state: pr.state, baseRef: pr.base.ref, headSha: pr.head.sha, headRef: pr.head.ref, headRepo: pr.head.repo?.full_name, labels: pr.labels.map((l) => l.name) },
    defaultBranch: process.env.DEFAULT_BRANCH || (await api('GET', repoPath(''))).default_branch,
    repo: REPO, comments, headCommitDate: new Date(headAt).toISOString(), checks, e2eMode: e2e,
    s0: process.env.SELFTEST_IGNORE_S0 === 'true' ? [] : incidents.filter((i) => !i.pull_request).map((i) => i.number),
    sessions: reg.map, registry: reg.issue,
  };
}

async function dropLabel(number, name) {
  try { await api('DELETE', repoPath(`/issues/${number}/labels/${encodeURIComponent(name)}`)); console.log(`#${number}: ${name} removed`); }
  catch (e) { if (!(e instanceof GhError && e.status === 404)) throw e; }
}

/** One comment (edited in place) that explains invalid names and locked chat numbers. */
async function explainNames(number, res, ctx) {
  const items = [];
  for (const n of res.ignored.invalid) items.push(`"${n}" is not a valid Agent name, so its verdict is ignored. Valid names: ${NAME_FORMATS}.`);
  for (const l of res.ignored.locked) items.push(`${lockMessage(l)}; its verdict is ignored.`);
  if (items.length) await upsertFeedback({ pr: number, gate: 'agent-names', text: renderFeedback({ gate: 'agent-names', sha: ctx.pr.headSha, ok: false, items }) });
}

function messageForOwner(ctx, res, message) {
  return renderFeedback({ gate: 'final-review', sha: ctx.pr.headSha, ok: res.ownerReady,
    items: [message], note: message });
}

async function handle(number) {
  const ctx = await loadContext(number);
  const res = evaluateMerge(ctx);
  console.log(`#${number}: merge=${res.merge} needs-review=${res.needsReview} ${JSON.stringify(res.reasons)}`);
  if (ctx.pr.state !== 'open') return res;
  // session lock: record chat activity that was accepted
  if (ctx.registry) {
    let changed = false;
    for (const c of ctx.comments) {
      const a = (parseVerdict(c.body) || parseReady(c.body))?.agent;
      if (a && chatParts(a) && isTrusted(c) && checkSession(ctx.sessions, a, Date.now()).ok) changed = touchSession(ctx.sessions, a, c.created_at) || changed;
    }
    if (changed) await saveSessions(ctx.registry, ctx.sessions);
  }
  await explainNames(number, res, ctx);
  const labels = new Set(ctx.pr.labels);
  if (res.addChangesLabel) { await addLabels(number, ['changes-requested']); console.log(`#${number}: changes-requested added`); }
  if (res.needsReview && !labels.has('needs-review')) { await addLabels(number, ['needs-review']); console.log(`#${number}: needs-review added`); }
  if (!res.needsReview && labels.has('needs-review')) await dropLabel(number, 'needs-review');
  if (res.final) {
    const message = res.ownerReady
      ? `Final review complete for ${ctx.pr.headSha}. Only Mayank merges this integration.`
      : 'Only Mayank merges this integration. ' + res.reasons.join(' ');
    console.log(message);
    if (!ctx.pr.draft) await upsertFeedback({ pr: number, gate: 'final-review', text: messageForOwner(ctx, res, message) });
    return res;
  }
  if (res.fullE2e) {
    // The dispatched planner can read the PR immediately. Publish its full-run
    // input before dispatch, and allow the next sweep to retry a refused dispatch.
    try {
      await addLabels(number, [FULL_LABEL]);
      try {
        await api('POST', repoPath('/actions/workflows/pr-gate.yml/dispatches'), { ref: ctx.pr.headRef, inputs: { pr: String(number), base: ctx.pr.baseRef } });
      } catch (error) {
        await dropLabel(number, FULL_LABEL);
        throw error;
      }
      console.log(`#${number}: PR gate started again with every e2e shard (${FULL_LABEL})`);
    } catch (e) { console.log(`::warning::#${number}: could not start the full e2e run: ${e.message.slice(0, 200)}`); }
  }
  if (!res.merge) {
    if (res.attempted) {
      const text = renderFeedback({ gate: 'merge', sha: ctx.pr.headSha, ok: false, items: res.reasons });
      await upsertFeedback({ pr: number, gate: 'merge', text });
    }
    return res;
  }
  if (!botToken()) {
    const text = renderFeedback({ gate: 'merge', sha: ctx.pr.headSha, ok: false, items: ['CI_BOT_TOKEN is not configured, so CI will not merge (a merge by GITHUB_TOKEN would not start the full suite on main). Ask the Owner.'] });
    await upsertFeedback({ pr: number, gate: 'merge', text });
    return { ...res, merge: false };
  }
  if (res.intoIntegration) {
    await verifyTask(ctx.raw, ctx.board, ctx.sessions);
    // Tree verification can take time. Refresh all mutable approvals, holds,
    // incidents, checks and the board before the final live PR comparison.
    const fresh = await loadContext(number);
    const decision = evaluateMerge(fresh);
    if (!decision.merge || !decision.intoIntegration || decision.task !== res.task ||
        decision.ready?.id !== res.ready.id || fresh.pr.headSha !== ctx.pr.headSha ||
        JSON.stringify(fresh.board[res.task]) !== JSON.stringify(ctx.board[res.task])) {
      throw new Error('The task changed during verification. Re-evaluate on the next event.');
    }
    const live = await api('GET', repoPath(`/pulls/${number}`));
    const labels = new Set(live.labels.map(l => l.name));
    if (taskIdentity(live, ctx.board) !== res.task || live.state !== 'open' || live.draft ||
        live.head.sha !== ctx.pr.headSha || live.head.ref !== ctx.pr.headRef || live.base.sha !== ctx.raw.base.sha ||
        live.title !== ctx.pr.title || live.body !== ctx.pr.body || !labels.has('ready') || labels.has('hold') ||
        labels.has('changes-requested')) throw new Error('The task changed during verification. Re-evaluate on the next event.');
  }
  const texts = mergeTexts(res, ctx.pr.body);
  try {
    await api('PUT', repoPath(`/pulls/${number}/merge`), {
      merge_method: 'squash', sha: ctx.pr.headSha, commit_title: `${ctx.pr.title} (#${number})`,
      commit_message: texts.commitMessage,
    }, botOpts());
    console.log(`#${number}: squash-merged`);
    const fixed = res.intoIntegration ? null : issueClosedByMerge(ctx.pr.title);
    if (fixed) {
      try {
        await api('POST', repoPath(`/issues/${fixed}/comments`), { body: `Fixed by #${number}, merged by CI. Closing automatically (v2.8), which also lifts an S0 merge freeze this issue held. Reopen with evidence if the problem is still there.` });
        await api('PATCH', repoPath(`/issues/${fixed}`), { state: 'closed', state_reason: 'completed' });
        console.log(`#${number}: closed issue #${fixed}`);
        if (classifyTitle(ctx.pr.title).kind === 'incident') res.liftedFreeze = true;
      } catch (e) { console.log(`::warning::#${number}: could not close issue #${fixed}: ${e.message.slice(0, 200)}`); }
    }
    await upsertFeedback({ pr: number, gate: 'merge', text: renderFeedback({ gate: 'merge', sha: ctx.pr.headSha, ok: true, note: texts.note }), createIfMissing: false });
    return res;
  } catch (e) {
    const kind = classifyMergeError(e);
    const why = kind === 'blocked' ? `the ruleset refused the merge (${e.message.slice(0, 200)}); CI does not bypass it` : kind === 'retry' ? `GitHub said the base moved or the PR is not mergeable yet (${e.message.slice(0, 200)}); the next check completion or approval comment retries` : `merge failed: ${e.message.slice(0, 200)}`;
    await upsertFeedback({ pr: number, gate: 'merge', text: renderFeedback({ gate: 'merge', sha: ctx.pr.headSha, ok: false, items: [why] }) });
    console.log(`::warning::#${number}: ${why}`);
    return { ...res, merge: false };
  }
}

/** Pure (v2.8): the issue a merged `bug #<n> …` or `incident #<n> …` PR resolves, else null. #1149's fix (#1158) merged
 *  at 23:14 IST but the issue stayed open, so its S0 label froze every other merge for 8 hours overnight. */
export function issueClosedByMerge(title) {
  const c = classifyTitle(title);
  return c.kind === 'bug' || c.kind === 'incident' ? c.number : null;
}

/** Pure: PR numbers, oldest first and without repeats, from one or more issues listings that were filtered by label
 * (issues without pull_request are skipped). */
export const waitingPrNumbers = (...listings) => [...new Set(listings.flatMap((issues) => issues || []).filter((i) => i.pull_request).map((i) => i.number))].sort((a, b) => a - b);

/** Every open PR that may be waiting to merge: legacy `needs-review` PRs and v4 board PRs, which carry `ready` (v4.3). */
async function allWaiting() {
  return waitingPrNumbers(
    await paginate(repoPath('/issues?state=open&labels=needs-review')),
    await paginate(repoPath('/issues?state=open&labels=ready')));
}

async function prNumbers() {
  const event = process.env.GITHUB_EVENT_PATH ? JSON.parse(readFileSync(process.env.GITHUB_EVENT_PATH, 'utf8')) : {};
  if (process.env.PR_NUMBER) return [Number(process.env.PR_NUMBER)];
  // ci.yml main-green (v1.7) and the review-merge sweep (v4.3): an S0 freeze that ends re-evaluates nothing by itself,
  // so look at every PR that is waiting.
  if (process.env.ALL_OPEN === '1') return allWaiting();
  if (event.issue?.pull_request) return [event.issue.number];
  const sha = event.workflow_run?.head_sha;
  if (sha) {
    const prs = await api('GET', repoPath(`/commits/${sha}/pulls`));
    return prs.filter((p) => p.state === 'open').map((p) => p.number);
  }
  return [];
}

async function main() {
  const numbers = await prNumbers();
  const lines = ['## review-merge', ''];
  const done = new Set();
  let lifted = false;
  for (const n of numbers) {
    const r = await handle(n);
    done.add(n);
    lifted ||= !!r.liftedFreeze;
    lines.push(`- #${n}: ${r.final ? (r.ownerReady ? 'final review passed, Mayank merges' : 'awaiting final review') : r.merge ? 'merged' : 'not merged'}${r.needsReview ? ' · needs-review' : ''}${r.reasons.length ? ' — ' + r.reasons.join('; ') : ''}`);
  }
  // v4.3 (Mayank, 7 Dec 2026): merging an incident fix closes its issue and lifts the S0 freeze; GITHUB_TOKEN closes
  // start no workflow, so re-evaluate every waiting PR now instead of leaving approved PRs frozen until main is green.
  if (lifted) {
    for (const n of (await allWaiting()).filter((x) => !done.has(x))) {
      const r = await handle(n);
      lines.push(`- #${n} (after the freeze lifted): ${r.final ? (r.ownerReady ? 'final review passed, Mayank merges' : 'awaiting final review') : r.merge ? 'merged' : 'not merged'}${r.reasons.length ? ' — ' + r.reasons.join('; ') : ''}`);
    }
  }
  if (!numbers.length) lines.push('- no pull request for this event');
  appendSummary(lines.join('\n'));
}

if (import.meta.url === `file://${process.argv[1]}`) main().catch((e) => { console.error(e instanceof GhError ? e.message : e); process.exit(1); });
