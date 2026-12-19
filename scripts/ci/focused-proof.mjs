// Real Actions jobs are the evidence. A preview, summary or job output alone
// never supplies a slot. All inputs to these checks come from the trusted gate.
import { createHash } from 'node:crypto';
import { focusedTests } from './core-focused.mjs';
import { paginate, repoPath } from './gh.mjs';

export const FOCUS_MARKER = 'scripts/ci/focused-proof.mjs';
const CORE = 'Mymayankyadav/lemma';
const list = (path,key) => paginate(repoPath(path),key);
const native = r => r?.id === 1434114168 && r.full_name === CORE;
const positive = n => Number.isSafeInteger(n) && n > 0;
const url = (run,job) => 'https://github.com/' + CORE + '/actions/runs/' + run + '/job/' + job;
const one = rows => rows.length === 1 ? rows[0] : null;
const slotName = name => /^core-focused(?:-|$| )/.test(name);
const time = Date.parse;

export function focusDigest(number,baseRef,head,body) {
  const paths = focusedTests(body);
  const line = body.split(/\r?\n/).find(s => s.startsWith('Focused tests:'));
  return createHash('sha256').update(JSON.stringify([number,baseRef,head,line,paths])).digest('hex');
}

function nativeRun(run,head,role) {
  const final = role === 'final';
  return positive(run?.id) && run.run_attempt === 1 && run.event === 'pull_request' &&
    native(run.repository) && native(run.head_repository) && run.head_sha === head &&
    (final ? run.workflow_id === 406408827 && run.head_branch === 'integration/lemma' :
      positive(run.workflow_id) && /^task\/.+/.test(run.head_branch)) &&
    run.path === '.github/workflows/' + (final ? 'pr-gate' : 'core-focused') + '.yml' &&
    run.status === 'completed' && Number.isFinite(time(run.created_at));
}

// The same check applies to live task merges, historical squashes and the final
// integration. Slot completion order is immaterial. Inside each runner the
// successful preparation and exit witness must enclose the real command step.
export function threeRounds({number,head,role,body,run,jobs,headAt=0,cutoff=Infinity}) {
  if (!['task','final'].includes(role) || !positive(number) || !/^[0-9a-f]{40}$/.test(head) ||
      !nativeRun(run,head,role) || !Array.isArray(jobs) || !Number.isFinite(headAt)) return null;
  const prefix = role === 'final' ? 'core-final-focus / ' : '';
  const row = name => {
    const j = one(jobs.filter(j => j.name === prefix + name));
    return positive(j?.id) && j.html_url === url(run.id,j.id) && j.status === 'completed' &&
      j.head_sha === head && j.run_id === run.id && j.run_attempt === 1 ? j : null;
  };
  const plan = row('focus-plan');
  if (plan?.conclusion !== 'success' || jobs.filter(j => j.name.startsWith(prefix) &&
      slotName(j.name.slice(prefix.length))).length !== 3) return null;
  const from = time(plan.started_at), planned = time(plan.completed_at);
  if (!(time(run.created_at) >= headAt && from >= time(run.created_at) && planned >= from)) return null;
  const title = 'Core ' + role + ' PR ' + number + ' at ' + head + ' plan ';
  const seen = new Set([plan.id]), slots = [];
  let key, red = false, end = planned;
  // A replay of a prior integration repair or an older selector must validate
  // that cohort's own common digest. A live decision always supplies the body.
  if (body !== undefined) {
    try { key = focusDigest(number,role === 'task' ? 'integration/lemma' : 'main',head,body); }
    catch { return null; }
  }
  for (const slot of [1,2,3]) {
    const job = row('core-focused-' + slot);
    if (!job || seen.has(job.id) || !Array.isArray(job.steps)) return null;
    seen.add(job.id);
    const a = time(job.started_at), b = time(job.completed_at);
    if (!(a >= planned && b >= a && b <= cutoff)) return null;
    const prep = one(job.steps.filter(s => s.name === 'Validate focused paths and runners'));
    const test = one(job.steps.filter(s => s.name.startsWith('Core ')));
    const exit = one(job.steps.filter(s => s.name === 'Every selected command exited'));
    if (prep?.conclusion !== 'success' || exit?.conclusion !== 'success' ||
        !['success','failure'].includes(test?.conclusion) || test.conclusion !== job.conclusion) return null;
    key ??= test.name.slice(title.length,title.length + 64);
    if (!/^[0-9a-f]{64}$/.test(key) || test.name !== title + key + ' slot ' + slot) return null;
    if (job.steps.indexOf(prep) >= job.steps.indexOf(test) || job.steps.indexOf(test) >= job.steps.indexOf(exit))
      return null;
    let cursor = a, prior = 0;
    for (const step of [prep,test,exit]) {
      const began = time(step.started_at), done = time(step.completed_at);
      if (step.status !== 'completed' || !positive(step.number) || step.number <= prior ||
          !(began >= cursor && done >= began && done <= b)) return null;
      cursor = done;
      prior = step.number;
    }
    if (job.steps.some(s => s !== test && ['failure','timed_out','cancelled'].includes(s.conclusion))) return null;
    red ||= test.conclusion === 'failure';
    end = Math.max(end,b);
    slots.push(job);
  }
  return {state:red ? 'red' : 'green',from,end,key,slots};
}

const jobsFor = (run,many) => many('/actions/runs/' + run.id + '/attempts/1/jobs','jobs');
const taskRuns = (head,many) => many('/actions/workflows/core-focused.yml/runs?head_sha=' + head +
  '&event=pull_request','workflow_runs');

// A same-head edit can replace the selection but never erase failed or
// unreadable runs. The workflow is serialized per PR and head only while
// planning a batch or collecting it. Its three slots run together.
export async function taskHistory(pr,checks,headAt,cutoff=Infinity,many=list,current=null) {
  const head = pr.head.sha;
  const runs = await taskRuns(head,many);
  // Actions list-by-head returns at most 1000 runs. Do not trust truncation.
  if (runs.length >= 1000 || checks.length >= 4900 || !Number.isFinite(headAt)) return null;
  const rows = checks.filter(c => slotName(c.name) && c.conclusion !== 'skipped' &&
    (!Number.isFinite(time(c.started_at)) || time(c.started_at) <= cutoff));
  const ids = new Set(), claimed = new Set(), workers = new Set();
  let latest = null;
  for (const run of runs.slice().sort((a,b) => a.id - b.id)) {
    if (current && run.id >= current) continue;
    if (time(run.created_at) > cutoff) continue;
    if (!nativeRun(run,head,'task') || run.head_branch !== pr.head.ref || ids.has(run.id)) return null;
    ids.add(run.id);
    const jobs = await jobsFor(run,many);
    const plan = one(jobs.filter(j => j.name === 'focus-plan'));
    const matrix = jobs.filter(j => slotName(j.name));
    // A draft, held PR or unchanged-selector event never runs a runner.
    if (plan && matrix.length && matrix.every(j => j.status === 'completed' && j.conclusion === 'skipped') &&
        ['skipped','success','failure'].includes(plan.conclusion)) continue;
    const proof = threeRounds({number:pr.number,head,role:'task',run,jobs,headAt,cutoff});
    if (proof?.state !== 'green' || run.conclusion !== 'success') return null;
    for (const job of proof.slots) {
      const check = one(rows.filter(c => c.details_url === job.html_url));
      if (!positive(check?.id) || claimed.has(check.id) || workers.has(job.id) || check.name !== job.name ||
          (job.check_run_url && job.check_run_url !== 'https://api.github.com/repos/' + CORE + '/check-runs/' + check.id) ||
          check.app?.id !== 15368 || check.app.slug !== 'github-actions' || check.head_sha !== head ||
          check.status !== 'completed' || check.conclusion !== 'success' ||
          !(time(check.started_at) >= headAt && time(check.completed_at) >= time(check.started_at) &&
            time(check.completed_at) <= cutoff)) return null;
      claimed.add(check.id);
      workers.add(job.id);
    }
    latest = proof;
  }
  return claimed.size === rows.length ? {latest} : null;
}

export async function taskRounds(pr,checks,headAt,cutoff=Infinity,many=list) {
  const history = await taskHistory(pr,checks,headAt,cutoff,many);
  if (!history?.latest || pr.base.ref !== 'integration/lemma') return false;
  try { return history.latest.key === focusDigest(pr.number,pr.base.ref,pr.head.sha,pr.body); }
  catch { return false; }
}

// Final runs have no separate dispatch. Check earlier attempts before a new
// full run and again at the merge boundary, including historical repairs.
export async function earlierFinals(number,head,runs,current,many=list) {
  if (runs.length >= 1000 || !positive(current) || runs.filter(r => r.id === current).length > 1) return false;
  const seen = new Set();
  for (const run of runs) {
    if (run.workflow_id !== 406408827 || run.id >= current || run.head_branch !== 'integration/lemma') continue;
    if (!nativeRun(run,head,'final') || seen.has(run.id)) return false;
    seen.add(run.id);
    const jobs = await jobsFor(run,many);
    if (jobs.length && jobs.every(j => j.status === 'completed' && j.conclusion === 'skipped')) continue;
    if (run.conclusion !== 'success' ||
        threeRounds({number,head,role:'final',run,jobs})?.state !== 'green') return false;
  }
  return true;
}
