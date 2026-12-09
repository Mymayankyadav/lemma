// Batched full suite on main (main-batch.yml; Owner, 9 Dec 2026; docs/current/ci-main-batching.md).
// ci.yml no longer starts on every push to main: its 11 jobs per merge shared the 20 GitHub runners with every PR gate
// and kept PR checks queued for hours. This script runs on each push to main and every 15 minutes, and dispatches
// ci.yml on main when the head is not covered by a full run yet (queued, running or finished) and
//   - there is no earlier full run on main, or
//   - an S0 main incident is open (a revert or incident fix must clear the freeze at once), or
//   - the head commit is a revert or an `incident #<n>` fix, or
//   - BATCH_MERGES or more commits landed since the head of the last full run, or
//   - the last full run started BATCH_MINUTES or more ago.
// A red full run still reverts every merge since the last green full run (revert.mjs), so a red batch is reverted
// together, in one revert PR.
import { api, paginate, repoPath, appendSummary, GhError } from './gh.mjs';

export const BATCH_MERGES = 3;
export const BATCH_MINUTES = 60;

const isRevertOrIncident = (s) => /^revert\b/i.test(s) || /^Revert "/.test(s) || /^incident #\d+/i.test(s);

/** The full runs that count: cancelled ones were replaced by a newer pending run or stopped by hand (pure). */
export const liveRuns = (runs) => (runs || []).filter((r) => !['cancelled', 'skipped'].includes(r.conclusion));

/**
 * Whether to start the full suite now (pure).
 * runs: ci.yml runs on main, any order; commitsSince: commits from the newest live run's head to `head`.
 */
export function decide({ head, headSubject = '', runs = [], commitsSince = 0, mainIncidentOpen = false, now = Date.now() }) {
  const live = liveRuns(runs);
  const covering = live.find((r) => r.head_sha === head);
  if (covering) return { run: false, reason: `head already covered by full run ${covering.id} (${covering.status === 'completed' ? covering.conclusion : covering.status})` };
  const last = live.reduce((a, r) => (!a || Date.parse(r.created_at) > Date.parse(a.created_at) ? r : a), null);
  if (!last) return { run: true, reason: 'no earlier full run on main' };
  if (mainIncidentOpen) return { run: true, reason: 'an S0 main incident is open' };
  if (isRevertOrIncident(headSubject)) return { run: true, reason: 'the head is a revert or an incident fix' };
  if (commitsSince >= BATCH_MERGES) return { run: true, reason: `${commitsSince} merges since the last full run` };
  const minutes = Math.floor((now - Date.parse(last.created_at)) / 60e3);
  if (minutes >= BATCH_MINUTES) return { run: true, reason: `the last full run started ${minutes} minutes ago` };
  return { run: false, reason: `batching: ${commitsSince} of ${BATCH_MERGES} merges since the last full run, which started ${minutes} minutes ago (limit ${BATCH_MINUTES})` };
}

async function main() {
  const branch = 'main';
  const head = (await api('GET', repoPath(`/commits/${branch}`))).sha;
  const headSubject = (await api('GET', repoPath(`/commits/${head}`))).commit.message.split('\n')[0];
  const runs = (await api('GET', repoPath(`/actions/workflows/ci.yml/runs?branch=${branch}&per_page=30`))).workflow_runs || [];
  const live = liveRuns(runs);
  const last = live.reduce((a, r) => (!a || Date.parse(r.created_at) > Date.parse(a.created_at) ? r : a), null);
  let commitsSince = 0;
  if (last && last.head_sha !== head) {
    try { commitsSince = (await api('GET', repoPath(`/compare/${last.head_sha}...${head}`))).ahead_by ?? BATCH_MERGES; }
    catch (e) { console.log(`compare failed (${e.message}); counting it as a full batch`); commitsSince = BATCH_MERGES; }
  }
  const open = await paginate(repoPath('/issues?labels=incident&state=open'));
  const mainIncidentOpen = open.some((i) => !i.pull_request && (i.body || '').includes('<!-- main-incident -->'));
  const d = decide({ head, headSubject, runs, commitsSince, mainIncidentOpen });
  console.log(`${head.slice(0, 8)} ${headSubject}\n${d.run ? 'start the full suite' : 'wait'}: ${d.reason}`);
  if (d.run) {
    await api('POST', repoPath('/actions/workflows/ci.yml/dispatches'), { ref: branch });
    // Wait until the new run is listed, so the next tick (or push) sees the head as covered.
    for (let i = 0; i < 12; i++) {
      await new Promise((r) => setTimeout(r, 10e3));
      const now = (await api('GET', repoPath(`/actions/workflows/ci.yml/runs?branch=${branch}&per_page=5`))).workflow_runs || [];
      if (now.some((r) => r.head_sha === head && !runs.some((o) => o.id === r.id))) break;
    }
  }
  appendSummary(`**Main full suite:** ${d.run ? 'started' : 'not started'} at \`${head.slice(0, 8)}\`: ${d.reason}.`);
}

if (import.meta.url === `file://${process.argv[1]}`) main().catch((e) => { console.error(e instanceof GhError ? e.message : e); process.exit(1); });
