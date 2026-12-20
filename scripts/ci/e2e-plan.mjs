// Which e2e shards the PR gate runs (Owner, 9 Dec 2026; docs/current/ci-e2e-claims.md).
// Codex reviewers run the PR's Playwright specs themselves and write `E2E: <passed>/<total> passed` in their verdict.
// So the PR gate runs ONE audit shard of the affected specs, chosen by the head commit, instead of all 4 (or 16 when
// shared code changed). scripts/ci/approve.mjs merges an audited head only when an approval on it carries a passing
// claim and none carries a failing one; otherwise it adds the `full-e2e` label and starts the gate again, which then
// runs every shard. CI-opened PRs (`Agent: ci`: reverts, calibration), `rules:` PRs (`Agent: owner-setup*`) and PRs with
// `full-e2e` always run every shard.
// Main's batched full suite (main-batch.yml) is the backstop for anything the claims and the audit shard miss.
// Called by the `changes` job of pr-gate.yml; writes `mode`, `shards` (JSON) and `total` to $GITHUB_OUTPUT.
import { appendFileSync } from 'node:fs';
import { INTEGRATION } from './core-route.mjs';
import { api, repoPath, parseLine1 } from './gh.mjs';

export const FULL_LABEL = 'full-e2e';

/** Pure. all: shared code changed (16 shards) or not (4); labels and agent of the PR (agent null when unknown). */
export function planE2e({ all, labels = [], agent = null, headSha = '', pr = null, integration = false }) {
  const total = all ? 16 : 4;
  const every = Array.from({ length: total }, (_, i) => i + 1);
  if (integration) return { mode: 'full', shards: every, total, why: 'integration checks have no per-task reviewer claim' };
  if (!pr) return { mode: 'full', shards: every, total, why: 'no PR number' };
  if (labels.includes(FULL_LABEL)) return { mode: 'full', shards: every, total, why: `the ${FULL_LABEL} label` };
  if (!agent) return { mode: 'full', shards: every, total, why: 'no Agent on line 1' };
  // CI's own PRs land without approvals, and the Owner or Control merges `rules:` PRs by hand: no claim exists for either.
  if (/^(ci|owner-setup.*)$/i.test(agent)) return { mode: 'full', shards: every, total, why: `a PR by ${agent}` };
  const n = parseInt(String(headSha).slice(0, 8), 16);
  if (!Number.isFinite(n)) return { mode: 'full', shards: every, total, why: 'no head commit' };
  const shard = 1 + (n % total);
  return { mode: 'audit', shards: [shard], total, why: `audit shard ${shard} of ${total}; the approvals carry the E2E claim` };
}

async function main() {
  const pr = Number(process.env.PR_NUMBER) || null;
  let labels = [];
  let integration = false;
  let agent = null;
  let headSha = process.env.HEAD_SHA || '';
  if (pr) {
    try {
      const data = await api('GET', repoPath(`/pulls/${pr}`));
      integration = data.base?.ref === INTEGRATION || data.head?.ref === INTEGRATION;
      labels = data.labels.map((l) => l.name);
      agent = parseLine1(data.body || '')?.agent || null;
      headSha = headSha || data.head.sha;
    } catch (e) { console.log(`::warning::could not read PR #${pr} (${e.message.slice(0, 200)}); running every shard`); agent = null; }
  }
  const plan = planE2e({ all: process.env.ALL === 'true', labels, agent, headSha, pr, integration });
  console.log(`e2e plan: ${plan.mode} ${JSON.stringify(plan.shards)} of ${plan.total} (${plan.why})`);
  const out = process.env.GITHUB_OUTPUT;
  const lines = `mode=${plan.mode}\nshards=${JSON.stringify(plan.shards)}\ntotal=${plan.total}\n`;
  if (out) appendFileSync(out, lines); else process.stdout.write(lines);
}

if (import.meta.url === `file://${process.argv[1]}`) main().catch((e) => { console.error(e); process.exit(1); });
