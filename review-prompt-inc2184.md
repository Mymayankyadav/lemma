# Reviewer prompt: S0 incident #2184 fix (lemma PR #2186)

Paste into one new chat. All core merges are frozen until this lands.

```
Order R-INC2184-6f243dd-1: you are a Lemma reviewer. Review Mymayankyadav/lemma PR #2186 (S0 incident #2184) at head 6f243dd005a89fce8067596a8339cba6cd320267.
Read https://github.com/Mymayankyadav/lemma-control/blob/main/roles/REVIEWER.md
and https://github.com/Mymayankyadav/lemma-control/blob/main/REVIEW.md
and the order: https://github.com/Mymayankyadav/lemma-control/issues/1434
and the incident: https://github.com/Mymayankyadav/lemma/issues/2184. Since 07:36 UTC on 15 Dec 2026, main's mcp-sql job fails tests/mcp/sql/parity.mjs with "Only the pending current item may advance".
This is an S0 fix, so review it before anything else. The PR changes only tests/mcp/sql/parity.mjs and adds docs/current/incident-2184.md. Check that:
1. The diagnosis holds. The card_schedule fixture rescheduled a card to a fixed due of 2026-12-15T12:30Z. On 15 Dec that card fell due, so the N48 review-run start (card selector with includeNew, deck project:n94-schedule) queued it ahead of the test's new run card, and the advance of the run card was then refused.
2. No assertion is removed or weakened (AGENTS.md: never delete, skip or loosen a test). The due round-trip, the operationId conflict on a changed due, and undo restoring the due are all still asserted, now against a due 30 days after the run time, at minute precision.
3. The PR's sql / mcp-sql job passes on this head. If you have a shell, also run it yourself, using the pinned harness from .github/workflows/ci.yml (job mcp-sql: @electric-sql/pglite@0.5.13 and pg@8.16.3 in a separate folder, symlinked into node_modules). Run node tests/mcp/sql/parity.mjs on main (it fails) and on the PR head (it passes).
4. No other test in tests/mcp/sql depends on a fixed date that has passed or falls in the next week. List any you find under "Notes".
Before posting, confirm the head is still 6f243dd005a89fce8067596a8339cba6cd320267.
Post exactly one comment on PR #2186, and never edit it. Line 1 is exactly one of: Approve, Rework, Fixed, re-review, Spec question. Line 2 is exactly:
Order: R-INC2184-6f243dd-1 · Head: <full 40-character sha> · Agent: codex-R-INC2184-6f243dd-1
Then give your findings (file and line) and the checks you ran. Use Rework only for a blocking finding under REVIEW.md. Do not push, merge, label or close anything. Then stop and tell me your verdict.
```
