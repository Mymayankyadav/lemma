## PR gate 16 affected-e2e shards, main CI 12 e2e shards (Owner, 16 Dec 2026)

First 12-shard PR-gate run (run 49795356180 on #2197's head, dispatched 12:21:27Z): runner queue time 3-6 s per job, setup (checkout, setup-node, `npm ci`, Chromium install) 25-35 s, and the test step took 693-1264 s per shard. Median about 13 min; the slowest shard (7) took 1264 s (21 min). The suite is the cost, not the runners, so the shard count goes up again:

- PR gate: `scripts/ci/e2e-plan.mjs` now uses 16 shards when shared code changed (`all`), still 4 otherwise. The 30-minute job limit, the audit-shard rule (`1 + head mod N`) and `approve.mjs` (it reads N from the check names) are unchanged.
- Main CI: `.github/workflows/ci.yml` runs `e2e-N-of-12` (was `-of-8`); `tests/unit/ci/workflow-sharding.test.ts` pins the new matrix and `--shard=N/12`. The 30-minute limit is unchanged.
- `tests/unit/ci/guard-e2e-claims.test.ts` follows the new total; `docs/current/ci-e2e-claims.md` and the `CURRENT.md` row name `e2e-N-of-12`.

The five slowest spec files in shard 7 of that run (summed test time from its JUnit report): `v12-audit.spec.ts` 420 s (17 tests), `surface-motion-audit.spec.ts` 145 s (20), `reader-read.spec.ts` 86 s (23), `tutor-writing-aid.spec.ts` 68 s (26), `v12-golden.spec.ts` 64 s (40). Shard 7 held 1200 s of tests in total, over 40 files. `v12-audit.spec.ts` alone is a third of it; it is the first candidate to split.

Watch: with `fullyParallel: true` a main-CI shard can end up with no test that saves a screenshot, and the shard's screenshot upload then fails (`if-no-files-found: error`, see incident-1932). With 12 shards instead of 8 each shard holds fewer cases, so this is more likely; if `e2e-N-of-12` fails on main for that reason, it is the incident-1932 signature.
