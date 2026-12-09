## PR gate `sql` job: 20-minute limit (7 Dec 2026)

- The `sql` job in `.github/workflows/pr-gate.yml` had `timeout-minutes: 12`. Its passing runs now take 11 to 12
  minutes, so on 7 Dec about half of the core PR runs that ran it were cancelled at the limit with every test green
  (for example #2006 at ea89b44, cut off during `tests/mcp/sql/task-series.mjs`), which failed `fast-gate`.
- The limit is now 20 minutes. No test, threshold or budget changed.

## Main CI `mcp-sql` job: 20-minute limit (9 Dec 2026)

- The `mcp-sql` job in `.github/workflows/ci.yml` had `timeout-minutes: 10`. Its passing runs on `main` take 8 to 10
  minutes (8m50s at f9edb08, 8m08s at 0f07a4e), and the run after OS-F5's merge (850ffcc) was cancelled at 10m12s.
- A cancelled `mcp-sql` is not a failure, so `main-green` and `revert` are both skipped and the newest SQL tests never
  finish on `main`. On 8 Dec the revert job then blamed the wrong merge for incident #2069 (OS-L57, whose own run had
  been cancelled this way).
- The limit is now 20 minutes, as for the PR gate's `sql` job above. No test, threshold or budget changed.
