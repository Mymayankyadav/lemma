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

## Part B

Agent: chat-733572#re66. Branch: task/OS-F10-b-today-chrome (from main 77c7ce25a65db81dad6cf0760972c9c08f46f7bc).

### Changes
- Removed the Today Study details disclosure. Settings > Advanced > Stats for nerds retains the decision, schedule, queue, combined path fits, allowance, labelled daily review forecast, practice link and Atlas tuning. Human-readable dates and durations, passed deadline, and capacity explanation.
- Review hero distinguishes the live round from total due; visible Quick focus and Wrap up today copy. More retains existing Today actions plus workspace destinations. The v8 Sheet omits its default Cancel under v12; custom footer actions are kept.
- Scoped v12 CSS: fixed hub bar with reserved space and safe top inset; kit samples remain static. Nav/rail moved above page-owned layers and the old dock fade disabled. Needs you title/reason use one-line ellipsis.

### Regression coverage / self-review
- tests/unit/v12/os-f8-today.test.tsx: count, removed disclosure on/off, evening copy on/off.
- tests/unit/adaptive-ui/views.test.tsx: joined schedule/fit, formatted dates/durations, passed deadline, explained capacity, forecast axes.
- tests/unit/settings-v8/settings-search-rendered.test.tsx: renamed diagnostic breadcrumb.
- tests/e2e/os-f9-phone-fixes.spec.ts: More includes new workspace destinations, no Cancel, long Needs you title/reason, live fixture 20 of 23, badge and visible Quick focus.
- tests/e2e/v12-audit.spec.ts: nav hit targets on existing route matrix in day/night and fixed hub bar at a 40 px inset after scroll.
- Owner-changed assertions: OS-F9 More item list, live Review heading, settings-search diagnostics breadcrumb. No tests deleted, skipped, loosened or retried.
- Static review only: checked the touched source and regression assertions against the spec and existing routes, including Settings connections fallback and kit bar exception. The stacking change addresses the legacy dock fade and page-level z-index collisions; the actual device overlay has not been reproduced, so causal identification is not confirmed.

### Verification / blockers
No executable checkout in this chat container: git ls-remote failed because github.com could not resolve. GitHub connector used to create commits on the assigned branch only. No npx tsc -b, affected unit tests, affected Playwright specs (--trace off), or fast gate run; no Android emulator available. All new assertions remain unexecuted. Control must run the compiler, affected tests and fast gate, and check the nav/rail on device before treating Part B as Ready. Other custom v7 sheets and browser route availability need runtime verification. No golden-candidates or dependencies changed. Only outside-part file is this requested hand-off note.

## Part C

Agent: chat-583704#k9r2. Branch: `task/OS-F10-c-calendar-money`, based on `77c7ce25a65db81dad6cf0760972c9c08f46f7bc`.

- Calendar: replaced the over-grid illustration with a pointer-transparent hint in a free hour. Dedicated Day grid opens on now (one-third of viewport, clamped at day boundaries) or 08:00 local on other dates, with all hours available. Today's embedded grid retains its separate opening policy. Phone V12 day card starts collapsed, retaining date/zone column labels; legacy date controls remain available. Week/three-day already use an hour grid, with their existing accessibility text-list fallback.
- Money: removed the sticky overview action block and its CSS, kept capture via the shell + and an ordinary Ask Lemma before you buy link. Removed sticky bottom positioning from Money commitment actions and Money task/standalone submit actions; retained sticky top navigation. V12 overview drops the repeated heading/date, keeps Hide and tabs, links to settings when reserve is zero and safe-to-spend unavailable, and shows a single-line forecast action (add account if none exists). The empty illustration/nested card is removed; cannot visually confirm whether the reported stray dot came from it. Existing meaningful forecast-chart markers are not removed.
- Regression sources: `tests/e2e/os-f10c-calendar-money.spec.ts`, `tests/unit/money/os-f8-v12-money.test.tsx`, `tests/e2e/os-f6-money.spec.ts`, `tests/e2e/v7-n155-illustrations.spec.ts`, `tests/unit/v7/n155-illustrations.test.ts`. The old Money log-action locator in os-f6-money now exercises the shell + in both existing log flows, with an absence assertion for the removed action bar. The old V12 overview heading/date assertion now expects no heading; N155's old overlay assertion now expects a slot hint instead. No tests skipped, deleted or retried.
- Review: source inspection of shared DayGrid opening policy, legacy versus V12 header, free-slot click path, Money routes, missing data rendering and scope comparison against main. No changes to shared shell or golden candidates. No dependencies added. Review is incomplete without rendered checks.
- Blocked: the local runtime has no checkout or dependencies and GitHub DNS resolution failed (`git ls-remote`); GitHub connector permitted direct commits to the part branch only. `npx tsc -b`, affected unit tests and Playwright specs (`--trace off`) were **not run**; no pass claims. Control must run them, check the 10:15 phone layout and red dot, and verify bottom actions across all app screens (outside this part's scope). New regression tests are unexecuted and may need correction. No PR, labels or comments created.

## Part I

Agent: chat-864205#j7m3. Branch `task/OS-F10-i-mail`, based on `0ce60e6bf5a1de3d149378c235fe839205f66db8`.

- V12 Mail uses LifePanel's detail bar with Back to Life, one local search/filter control, live rule-tag and unread filtering, a compact reconnect banner, compact sender/time/subject/rule-chip/snippet rows, and a compact empty block. Existing v8 and v7 presentation retained; row actions reuse the existing action and Undo path, including swipe, hold and an accessible action menu (list icon, not ellipsis). No AI additions.
- Tags are applied in the existing mail feed before pagination, and the existing unread query key still drives read-cache eviction. Shared mail feed and query files changed narrowly for this purpose. The existing v12 route audit assertion for /life/mail changes from hub to detail per the Owner's decision. Added tests/e2e/os-f10i-mail.spec.ts. No other assertions intentionally changed. No new dependencies or golden files.
- Execution blocked: this chat cannot check out the repository (git ls-remote exit 128, github.com DNS resolution failed); connector writes only. No compiler, unit, Playwright or fast-gate results claimed. Control must run npx tsc -b, affected life feed/unit tests, life-v8 actions/unread/captures and v12 audit plus os-f10i-mail Playwright with --trace off. Review browser appearance, empty state and filter pagination on real fixtures, and validate all red-before/green-after regressions. Static review only; not Ready.

- Static self-review pass 1: corrected flag-off empty-state detection, preserved the original untagged query call signature, removed the duplicate V12 information-sheet Close footer, used the one-line banner for connected/disconnected Gmail too, guarded nested menu keyboard events, and constrained compact row flex sizing. Added regressions for reconnect, empty state, v12-off presentation, and adapter tag predicates before pagination in `tests/unit/life-feed.test.ts`. The visible non-ellipsis list icon is the deliberate direct, non-gesture row-action affordance. No additional tag origins are invented; current feed exposes a single rule kind. Runtime verification still blocked; the spec's exact compactness and day/night accessibility need rendered checks. Relevant recent notes were inspected, but the entire historical docs/current collection was not exhaustively read.

- Static self-review pass 2: clarified nested message detail's heading and Back destination; expanded the v12 tests for sender/time, line clipping, row/banner height, filter dot, swipe Snooze, direct Done/Undo and the information-sheet Close control. Part H owns the Life landing; coordinate its links and shared panel changes so the Mail list's detail tier and Back destination remain intact. The shared v12 audit expectation changes only Mail's route tier; Control should merge that one assertion alongside other parts' audit changes. No PR, labels, comments, force push, or writes to the integration branch/main were made. No tests executed, including the new assertions.
