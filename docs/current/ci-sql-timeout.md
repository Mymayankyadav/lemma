## PR gate `sql` job: 20-minute limit (7 Dec 2026)

- The `sql` job in `.github/workflows/pr-gate.yml` had `timeout-minutes: 12`. Its passing runs now take 11 to 12
  minutes, so on 7 Dec about half of the core PR runs that ran it were cancelled at the limit with every test green
  (for example #2006 at ea89b44, cut off during `tests/mcp/sql/task-series.mjs`), which failed `fast-gate`.
- The limit is now 20 minutes. No test, threshold or budget changed.
