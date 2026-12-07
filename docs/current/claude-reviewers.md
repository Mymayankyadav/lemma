## Claude reviewers for Claude-crew tasks (rules, 6 Dec 2026)

The Owner took GPT out of the flow for tasks whose GPT builders and reviewers were stopped by OpenAI's cybersecurity filter (BF2 in lemma-browser and OS-L28 here, marked `crew: claude` on the lemma-control board). Control starts Claude sessions to build and review them.

- CI now accepts a reviewer signed `claude-<order id>` as well as `codex-<order id>` (`scripts/ci/lib.mjs` `orderSigned`, used by `approve.mjs` and `board.mjs`). Every other approval rule is unchanged: the order must be an `order-reviewer` issue in lemma-control, the verdict must name the head, the approver has no `Agent:` commit trailer in the PR, one approval per order, two for a 🔒 task.
- `claude-<B|C|D|R>-…` is a valid agent name everywhere `validAgentName` is used (scope, verdicts, sweep).
- Control files a Claude-crew reviewer order with only the `order-reviewer` label, so the launcher (Dot) never starts a GPT session for it.
- Tests: `tests/unit/ci/guard-v40.test.ts` ("a Claude-crew reviewer signs claude-<order>", "a claude-<order> approval merges like a codex one").
