## Incident #2035: phone reader selection clearance

[PR #2036](https://github.com/Mymayankyadav/lemma/pull/2036) merged on 7 December 2026
as [a1a8d3a](https://github.com/Mymayankyadav/lemma/commit/a1a8d3a8abce1d8c4007dbdb293a333f5f7bac1e).

### Cause and fix

At 390 × 844 px on the incident base, `32464459fb72d13ca19b1fb577f73ef7c11faf19`,
the top of the passage-actions dock was at y=608 and the mark dock began at
y=712. The reader correctly published 236 px of clearance (844 − 608).
The phone test measured from the lower dock and expected 132 px (844 − 712).

The corrected assertion in `tests/e2e/reader/tools.spec.ts` measures from the
topmost visible fixed dock. It checks the empty notice contributes no initial
clearance, both docks and the footer fit without overlap, and dismissing the
selection restores the initial clearance. It also checks the Ask Claude
button, keyboard focus, Enter-to-highlight and the persisted anchor.

### Verification

The original builder ran out of disk space before Playwright or a fresh
self-review could start. The builder recorded zero completed fresh self-review
rounds. The PR subsequently received the `ready` label and a
[Ready comment for head `f73629a9b7d8383578403eb5ab09cc874dba9a99`](https://github.com/Mymayankyadav/lemma/pull/2036#issuecomment-7484503207).

The independent reviewer reproduced the old assertion failure on all three
attempts on the incident base. The corrected test passed on the first attempt
on the Ready head. All 82 Chromium cases passed across Reader Tools (51),
Ask (9) and Read (22), covering phone and wide layouts. The reviewer also
reported passing lint and green `scope` and `fast-gate` checks on that head.
[Reviewer’s runs and approval](https://github.com/Mymayankyadav/lemma/pull/2036#issuecomment-7484975403)
