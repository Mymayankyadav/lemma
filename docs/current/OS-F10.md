# OS-F10 — phone review fixes, phase 1

## Part A

Agent: chat-583217#q8m2 · branch `task/OS-F10-a-study-status` · base `77c7ce25a65db81dad6cf0760972c9c08f46f7bc`.

### Changes and regression coverage

- R3/R5: Review and Cards select one `loading | empty | ready | error` branch. Review waits for decks, items, settings, home, round restore and, only for a zero-due queue, library/next-due and first-use paths. Cards owns the paginated library state; first-card UI consumes it rather than running a competing library query. Standalone Capture retains its own validation. Cached successful rows remain visible during a refresh or refresh failure. OS-F9's reconciliation stays in the loading branch until the read completes; the existing Retry path is retained. Initial skeletons have a reserved hero/row footprint in v12. Tests: `os-f10-study-status.test.ts`, `os-f9-review-disagreement.test.tsx`, `first-card-path-identity.test.tsx`, and the twelve 100 ms staggered-response cases in `v7-n195-live-first-study.spec.ts` (both looks × both screens × empty/due/paused).
- R7: a settled nonempty library with no due cards uses Nothing due / Practice instead; no competing Start or Customise or repeated queue-clear copy. The future-only Playwright case asserts the action and both empty detail messages; the existing next-review-date regression is retained.
- Forecast identity is scheduling data, not fetch timestamps. Identical refreshes keep the key; changed card or review data can change it. The unit version/zero-bucket tests and N151 real QueryClient forecast call-count regression cover this. A successful all-zero forecast uses the requested explanatory line. In-flight forecast/memory reads are not confused with confirmed zero data.
- Memory uses the bounded live insight aggregate for counts and recall (raw demo history remains supported); zero reviews show the requested single line. The existing aggregate has no median answer duration, so Typical answer stays unavailable for aggregate-only data rather than fabricating a number. The unit aggregate regression and v12 Playwright label fit/real-count case cover this; labels use responsive columns and single lines only in v12.
- First-card CTA uses the Cards filled-primary class in v12; the staggered empty scenarios check the class. Legacy first-card styling remains unchanged. All behavioral changes apply with v12 enabled or disabled; no golden changes.
- Inspected Paths (single projects read), Atlas (single model read), and Practice (initial topic read); no analogous cold skeleton/first-use collision identified in those components. Atlas's separate background-error handling and dependent CTA copy were not changed; no browser verification of these three screens was possible.

### Self-review / verification

Reviewed the branch diff against base using GitHub's compare API and inspected related query/adapter contracts and existing regressions. Corrected the first-use path dependency and OS-F9 guard's premature unrelated library read; added ownership, guard, data-version, aggregate and UI sampling regressions. No existing assertion deleted or weakened. No dependencies, lint ratchet, or golden candidates changed.

**Execution blocked:** the connected GitHub API can read and write the branch but this runtime has no repository checkout or installed project dependencies. `git ls-remote https://github.com/Mymayankyadav/lemma.git HEAD` exited 128 (Could not resolve host: github.com), including on a second attempt. Consequently `npx tsc -b`, affected unit tests and Playwright specs with `--trace off` could not be executed. All new regression results, red-before/green-after checks, skeleton sizing and both-look browser behavior are unverified. Do not treat this hand-off as a passing gate.

### Control hand-off

- Run `npx tsc -b`; targeted unit tests `tests/unit/v7/os-f10-study-status.test.ts`, `tests/unit/v7/os-f9-review-disagreement.test.tsx`, `tests/unit/v7/n151-as-of.test.tsx`, `tests/unit/v7/n195-review-selection.test.tsx`, `tests/unit/cards/first-card-path-identity.test.tsx`, and affected Review/Cards suites. Run `tests/e2e/v7-n195-live-first-study.spec.ts` and affected first-use, review, cards, and v12 specs with `--trace off`. Validate the new regression cases against the base where possible and run the fast gate on the merged PR.
- Coordinate with Part D: direct resource-based invalidation should cover `path-review-forecast`, `next-study-due`, `v7-cards` and existing `cards` / `cards-page` keys on relevant scheduling/library writes, including changes to future cards whose due count and deck data may be unchanged. Do not reintroduce fetch timestamps. Direct feed/cache edits intentionally left to D.
- Only source paths in Review/Cards, their tests, and this required hand-off were changed. No PR, labels, comments or changes to main.
