## Main CI runs the full suite in batches (9 Dec 2026)

- Until now `.github/workflows/ci.yml` (check, 8 e2e shards, mcp-sql, ui-audit) started on every push to `main`. All
  of those jobs share the account's 20 concurrent GitHub runners with every PR gate (up to 8 e2e shards per PR when
  `src/app/**` changes), so during Beta 2 PR gates and reviews waited in the queue for hours.
- `ci.yml` now starts on `main` only by dispatch from the new `.github/workflows/main-batch.yml`
  (`scripts/ci/main-batch.mjs`), which runs on each push to `main` and every 15 minutes. It starts the full suite when
  the head of `main` has no full run yet (queued, running or finished) and 3 or more merges landed since the last full
  run, or that run started an hour ago or more, or the head is a revert or an `incident #<n>` fix, or an S0 main
  incident is open. A run cancelled while pending (replaced by a newer one) does not count.
- `ci.yml` still runs on every push to `selftest/main`, and the `recheck` dispatch, `revert` and `main-green` jobs are
  unchanged. `scripts/ci/revert.mjs` now counts dispatched full runs as green (it used to count push runs only), so
  "the merges since the last green run" are the merges since the last green full run.
- Cost: a red full run can cover up to about 3 merges, and the revert takes them all back in one revert PR (several
  PRs reverted together was already possible when runs queued). Merges in the meantime are tested by their own PR gate
  only, as before for merges that landed while a full run was in progress.
- No test, threshold or budget changed.
- Update (Owner, 9 Dec 2026): GitHub's 15-minute schedule never fired on 9 Dec (no scheduled run between 06:47 and
  09:35 UTC), so one or two merges followed by a quiet spell stayed untested until the next merge. `main-batch.yml`
  now also runs whenever a PR's `scope` or `PR gate` workflow finishes (`workflow_run`, which runs main's code on
  main, never the PR's). The rule is unchanged: nothing runs while nothing new has merged; otherwise the full suite
  starts at the third merge since the last full run or an hour after that run started, whichever comes first.
