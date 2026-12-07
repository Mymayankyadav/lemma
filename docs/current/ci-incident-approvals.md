## Incident fix PRs accept the reviewer order's signed approval (v4.2, 7 Dec 2026)

- `scripts/ci/approve.mjs` counted only the v3 form `Approve · Agent: <name>` (with a `Head:` footer) on an
  `incident #<n>` PR, because incident PRs are not board tasks. Reviewers are started by orders in lemma-control and
  sign order-style (`Approve` / `Order: <id> · Head: <sha> · Agent: codex-<id>`), so incident #2023's fix #2024 sat
  approved, with green checks, behind its own S0 until the Owner merged it by hand.
- Now an incident PR also counts an order-signed approval, with the same checks as for a board task: the order is an
  `order-reviewer` issue in lemma-control, the approval is signed `codex-<order>` or `claude-<order>`, it names the
  current head, and the approver has no commit in the PR. The v3 form still counts. One approval is needed.
- Incident PR body line 1 stays the legacy form `Agent: <name> · Item: incident #<n>` (the v4 `Task:` form allows no
  spaces in the ID).
- Test: `tests/unit/ci/guard-v40.test.ts` › "an incident fix PR counts an order-signed approval …".
