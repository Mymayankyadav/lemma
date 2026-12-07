## CI: approved PRs are re-evaluated when an S0 freeze lifts (v4.3)

Before: the "re-evaluate every waiting PR" sweep (`ALL_OPEN=1`, run by ci.yml main-green) listed only PRs with the legacy
`needs-review` label, so v4 board PRs (which carry `ready`) were skipped. Merging an incident fix closed its issue with
GITHUB_TOKEN, which starts no workflow, so an approved PR stayed frozen until something else touched it (seen on B24,
OS-F3 #1991 and OS-L28 #2016 on 7 Dec 2026; Control re-dispatched review-merge by hand each time).

Now (scripts/ci/approve.mjs, .github/workflows/review-merge.yml):
- the sweep lists open PRs labelled `needs-review` or `ready`;
- when review-merge merges an `incident #<n>` fix and closes the incident, the same run re-evaluates every other waiting PR;
- review-merge also sweeps on a schedule (minutes 7, 27 and 47), a backstop for incidents CI closes elsewhere
  (signature reconcile, deploy recovery). It merges only what every merge rule already allows.

Tests: tests/unit/ci/guard-v43.test.ts.

### The label-dispatched PR gate hands back to review-merge

The `ready` label starts the PR gate by workflow_dispatch with GITHUB_TOKEN, and that run's completion starts no
workflow_run. When the approvals arrived before fast-gate finished, review-merge never saw the green gate (OS-L38 #2033
waited until Control re-dispatched it). The PR gate's new `remerge` job (after a green fast-gate on workflow_dispatch)
dispatches review-merge for that PR. GitHub runs this repository's schedules irregularly, so the scheduled sweep is only a
backstop. Test: tests/unit/ci/guard-v43-gate.test.ts.
