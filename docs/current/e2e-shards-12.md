## PR gate: 12 affected-e2e shards instead of 8 when shared code changed (Owner, 16 Dec 2026)

The PR gate's `e2e-affected` job runs `npm run e2e -- $FILES --shard=<i>/<N>`. When shared code changed (`all`), N was 8; it is now 12. Narrower selections stay at 4. The 30-minute job limit is unchanged. The shard count comes only from `scripts/ci/e2e-plan.mjs` (`pr-gate.yml` reads it as `e2e_total`).

Why: on #2195 (OS-L65, head a7a0c787) shard 5 of 8 selected 485 Playwright tests on one worker and was cancelled by the 30-minute limit after 455 passing cases, which failed `fast-gate` with no failing test.

Playwright runs with `fullyParallel: true` (`playwright.config.ts`), so `--shard` splits by test case, not by file; the audit specs spread over the shards instead of clustering in one file's shard, and each of the 12 shards takes about a third fewer cases than before.

Changed: `scripts/ci/e2e-plan.mjs` (8 to 12), the matching comment in `pr-gate.yml`, `docs/current/ci-e2e-claims.md`, and `tests/unit/ci/guard-e2e-claims.test.ts`, whose expected total and shard list follow the new count. Not changed: the main CI workflow (`ci.yml`, 8 shards, pinned by `tests/unit/ci/workflow-sharding.test.ts`), the 30-minute limit, the audit-shard rule (`1 + head mod N`), `approve.mjs` (it reads N from the check names), and every other test, threshold and budget.
