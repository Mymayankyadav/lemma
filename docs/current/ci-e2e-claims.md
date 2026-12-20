## PR gate: one audit e2e shard, reviewers' E2E claims (9 Dec 2026)

- Before: every core PR head with the `ready` label ran all affected Playwright specs in the PR gate, on 4 runners, or
  16 when shared code (`src/app/**` and the rest of the `all` list in `ci/test-map.json`) changed, which is every Beta 2
  PR. Each fix pushed in review ran them again. With 20 concurrent runners for the account, gates and reviews queued.
- Codex reviewers already run the PR's Playwright specs in Chromium on the head they review. The Owner chose to trust
  that claim (9 Dec 2026, for every task, 🔒 included).
- Now `scripts/ci/e2e-plan.mjs` (the `changes` job of `.github/workflows/pr-gate.yml`) runs ONE audit shard, shard
  `1 + (first 8 hex digits of the head) mod N` of the usual N (16 or 4). It runs every shard for a PR with the `full-e2e`
  label, a CI-opened PR (`Agent: ci`), a `rules:` PR (`Agent: owner-setup*`) or when it cannot read the PR.
- A reviewer writes a line `E2E: <passed>/<total> passed` in the verdict (Playwright cases run on that head).
  `scripts/ci/approve.mjs` tells an audited head from a full run by the `e2e-affected-<i>-of-<N>` check runs. On an
  audited head it merges only when one counted approval carries a passing claim and none carries a failing one.
  Otherwise, once the approvals are in and `fast-gate` is green, it starts the PR gate again and adds `full-e2e`, so
  every shard runs on that head before the merge. `review-merge.yml` now has `actions: write` for that dispatch.
- Typecheck, lint, unit, smoke e2e, SQL, ui-audit and `scope` still run on every PR. Main's batched full suite
  (`docs/current/ci-main-batching.md`) is the backstop: a failure there reverts the batch.
- No test, threshold or budget changed.
