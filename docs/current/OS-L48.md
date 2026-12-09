## OS-L48 · Mini browser in the workspace

PR #2056 on `task/OS-L48-mini-browser`. Initial implementation by
`chat-445115#7bra`. Merge continuations by `codex-C-OS-L48-5` and
`codex-C-OS-L48-6`. Review continuation by `codex-C-OS-L48-7`. CI continuation
by `codex-C-OS-L48-8`. Unified Lemma bar merge by `codex-C-OS-L48-9`.
Research Runs merge by `codex-C-OS-L48-10`. Money redesign merge by
`codex-C-OS-L48-11`. Browser dock integration by `codex-C-OS-L48-12`.

### What changed

The default-off `miniBrowser` flag is enabled in `betaDefaults`. On a capable
Android host, Lemma can open a link in the mini browser while the workspace stays
available. The bridge declarations and transport cover `browserPeek`,
`browserPeekSet`, `browserPeekClose`, `browserPeekContext`, `browserPeekState`, and
`browserSettingsOpen`. New methods and events require the trusted native Lemma
workspace origin and advertised capabilities.

`src/features/mini/browser.ts` is the small A24 integration adapter. It uses
the asynchronous `platformPort.life.supports('browserPeek')` through the platform
browser helper. The advertised method and A24's version-4 `lifeCapabilities`
response must both enable the native mini resource. UI subscribers update when
that reply arrives; a resource-off host does not offer Mini/Ask choices.
Valid capability replies are cached. A transient startup refusal is retried on
the next activation, and successful native session changes refresh discovery
for mounted views without repeated render-time requests.
A missing or explicitly unsupported mini opener uses the existing
`openBrowser(url)`. If neither method is available, existing external links keep
ordinary navigation and new native-only controls remain absent on web and iPad.
Native policy refusals and errors show an error instead of escaping through
another browser path. Full browser uses the existing opener, with A24's `full`
mode available on a peek-only host.

The device-local preference `lemma.mini-browser.open-links` supports Mini browser
(the default), Full browser, and Ask each time. Settings has a Browser section
and a row that calls `browserSettingsOpen()`. A pending Ask choice is cancelled
on session changes. Explicit Search mini-browser actions use floating mode;
ordinary Search Enter/click honors the preference. Tutor and Reader lookups use
docked mode and respect the preference.

The shared link policy is called by `V7Shell.tsx`'s
`openWorkspaceBrowserLink` and by standalone Reader/inline Tutor surfaces.
It retains same-origin navigation, modifier clicks, non-primary clicks,
downloads, already-handled clicks, and the original external-link attributes
when a fallback is required. It also fences asynchronous work after sign-out.

- Tutor messages offer **Look it up**, with the chosen terms reviewed before the
  lookup. Answer links use `from: tutor` in both workspace and inline Pad tutors.
- Reader selection actions offer **Look up**. External references, plain DOIs,
  DOI links, and safe external PDF URI annotations use `from: reader`. PDF links
  preserve the selectable text layer for drag and long-press selection. Local
  theorem/bookmark previews keep their existing behavior.
- Money wishlist, purchase decisions, shopping items, and individual Kite
  basket items offer **Check price**. Money settings stores the owner's chosen
  shopping-site IDs on this device. A Kite row uses its symbol after the Owner
  reveals the holding. Purchase, wishlist, and shopping items open an empty
  **Item name** field because their saved labels can include prices and payees.
  The selected site receives the product text the Owner enters, with its
  model numbers and units intact. Closing the sheet or changing accounts clears
  the draft. The action only opens a shopping search.
- Today, notes, cards, sources, and other workspace anchors use the same shell
  handler, with a source marker where applicable and `other` otherwise.
- Search supports **Alt+Enter** and a long-press/context menu **Open in mini
  browser** action on web results in both the legacy Search sheet and the
  unified Lemma bar. The unified bar retains its pinned-result action and
  uses its own typed, privacy-checked results.

The **Send page to tutor** chip follows A24's `window` CustomEvents, including
the closed payload with null page fields. State observation never calls the
context method. Tapping the chip requests title, URL, and selection. A24 can
require a native **Send to tutor** tap; the review explains that step and handles
the published `browserPeekContextReady` event. The native Send action can also
start the review directly. Neither path can bypass native consent. The review's
**Add to draft** appends quoted page data to the existing
composer without sending it. Cancel, destination changes, account changes, and
stale tab/URL replies cannot add unwanted context. The native state observer
starts before asynchronous discovery, buffers a document-load replay for the
current session, and exposes it only after capability succeeds. Disabled hosts
and account changes cannot reveal the buffered page. The observer survives
navigation while the mini window remains open.

Docked layout uses the WebView's ordinary resize. It reads `--lemma-peek`
(`dock-bottom`, `dock-side`, or `none`), avoids subtracting native dimensions a
second time, removes the physical bottom inset at a bottom dock edge, and reveals
the already-focused control when it is outside the resized viewport.

### Done verification

| Specification requirement | Test/evidence |
| --- | --- |
| Default-off flag, OS-L48 doc comment, beta default on | `tests/unit/flags.test.ts` checks production, beta, and explicit disable. |
| A24 bridge methods/event and present/absent/error adapter paths | `tests/unit/platform/browser.test.ts` checks exact dispatch, per-method capability detection, trusted origin/path, web/iPad absence, refusals, malformed replies, state parsing, and listener cleanup. `tests/unit/mini/browser.test.tsx` checks source/mode mapping and fallback behavior. `tests/unit/platform/mini-browser-native-contract.test.tsx` consumes the pinned A24 fixtures for native capabilities, window events, null close, and consent; it also verifies retry after startup refusals and session-bound state replay while discovery is pending. `tests/unit/platform/mini-browser-session.test.ts` exercises capability recovery through the real native session adapter. |
| Tutor lookup and links, including checkpoint/inline Tutor | `tests/unit/tutor/mini-browser.test.tsx` and `tests/unit/pad/pad-tutor-handoff.test.tsx` mount real surfaces with a fake native bridge and verify links, edited lookup terms, old-host fallback, and flag-off behavior. |
| Reader selection, references, and DOIs | `tests/unit/reader/mini-browser.test.tsx` mounts ReadingView/PdfOriginal, tests selected terms, external references, bare DOIs, local previews, PDF URI annotations, standalone Ask, and flag-off/web/iPad paths. |
| Check price on every listed Money surface | `tests/unit/money/check-price.test.tsx` checks wishlist, purchase decision, shopping list, and Kite with the flag on and off, chosen sites, owner isolation, old-host fallback, and terminal refusals. |
| Workspace links and Search actions | `tests/unit/v7/workspace-browser-links.test.tsx` extends the original external/same-origin/modifier/portal/nested-router/fallback cases with mini behavior and source mapping. `tests/unit/v7/mini-browser-search.test.tsx` checks Alt+Enter, long press, cancellation, context menu, legacy and peek-only hosts, flag off, and auth changes. `tests/unit/v7/mini-browser-search-preferences.test.tsx` mounts the real adapter and Ask prompt to verify ordinary Enter/click for every preference on full-capability and peek-only hosts. |
| Three preference values and native Browser settings row | `tests/unit/settings/browser-settings.test.tsx`, `browser-settings-v8.test.tsx` and `tests/unit/mini/browser.test.tsx` check the mounted settings, persisted choices, Ask/Cancel and the native settings call. The Beta Settings case in `tests/e2e/mini-browser.spec.ts` reaches the control through Settings search on a fake Android host. |
| Reviewed Send page to tutor with no early read or automatic send | `tests/unit/tutor/mini-browser.test.tsx` verifies no context call on state observation, one read on the chip tap, plain-data review, edited selection, Add to draft, unchanged send count, and stale/cancelled review responses. The real Pad handoff test covers the inline composer. |
| Native state handling and focused docked resize | `tests/unit/mini/browser.test.tsx` covers float/dock/bubble/full/closed transitions and stale context. `tests/unit/mini/layout.test.tsx` checks both dock orientations, ordinary resize, retained focus, close, and flag off. `tests/e2e/mini-browser.spec.ts` supplies the 390×844 fake-native dock/keyboard-strip/restore scenario. |
| Money data stays out of URLs | The mounted Money tests assert zero dispatch before the Owner provides an item name and chooses a site, then compare the full native query. They cover capture-created and saved titles, tracked supply labels carrying amounts or payees, numeric product names, and symbol-only Kite lookups after reveal. |

### Initial builder self-review

Three fresh GPT-6.2 Sol Max reviewers independently reviewed the whole diff
against the specification and REVIEW.md. None wrote implementation code. The
builder fixed each reported blocker with regression coverage and pushed after
each round:

1. Three findings: persisted Money merchant suffixes, ordinary Search link
   preferences, and PDF text selection beneath URI annotations.
2. Six findings: A24 window state delivery/null close, native context consent,
   capability discovery, Money price alternatives, Search Escape state, and a
   workspace task title mistaken for a legacy web-result row.
3. Three findings: retry after transient native discovery refusal, upper INR
   range amounts leaking from capture/saved titles, and restored native state
   arriving while capability discovery is pending.

Round three reported three blockers; all three were fixed. No reported finding
remains open. Review stopped at the required three-round cap; there was no
fourth review or claim that the third review originally returned no findings.

### Initial builder tests

- `TZ=UTC LEMMA_PERF=off npm test -- --maxWorkers=4` — all 779 test files passed: 6,593 tests passed and one existing conditional skip in `tests/unit/look-0.test.ts`. The final run uses UTC, as the existing editor-data timezone assertion requires.
- `TZ=UTC LEMMA_PERF=off npm test -- tests/unit/platform/mini-browser-native-contract.test.tsx tests/unit/platform/mini-browser-session.test.ts tests/unit/platform/browser.test.ts tests/unit/platform/port.test.ts tests/unit/mini tests/unit/money/check-price.test.tsx --maxWorkers=4` — all 77 tests in 7 files passed after the final fixes.
- `npx tsc -b` — passed after the final code changes.
- `npm run contracts:gen && npm run build && node scripts/ci/lint.mjs && git diff --check` — passed after the final code changes, including the PWA release artifacts, all 55 brand assets, and lint of 3,256 files.
- SQL/MCP local variants — 117 entry scripts passed using the existing CI-pinned PGlite/pg test harness. No project dependency or lockfile was changed. PostgreSQL-specific concurrency branches remain for CI.
- `npx playwright test tests/e2e/mini-browser.spec.ts --list` — discovers the required 390×844 Chromium scenario. The actual `LEMMA_PERF=off npx playwright test tests/e2e/mini-browser.spec.ts --workers=1` attempt stopped before assertions because the pinned Chromium executable is absent.

The affected selector requires all unit tests, 279 affected Playwright specs,
the separate smoke specs, and SQL because flags, shared fixtures, and V7Shell
changed. No test was skipped or weakened by this PR.

Regression evidence: round one failed before fixes (9 failed, 29 passed), then
passed (38/38), with the additional real Search preference suite passing
(18/18). Round two failed before fixes (9 failed, 31 passed), then the native,
Tutor, Reader, Pad, settings, Search, layout, Money, workspace, and legacy-port
checks passed. Round three failed before fixes (8 failed, 28 passed), then all
77 focused checks above passed, including native session recovery, buffered
state after capability discovery, owner/disabled-host fences, and captured and
saved price ranges.

Unavailable here; CI fast-gate runs the applicable checks on the Ready head:

- **Chromium:** the required mini-browser Playwright scenario, the affected
  Playwright suite, smoke suite, and browser UI audit cannot execute. The single
  browser download attempt returned HTTP 403. The system Chromium path is only
  a launcher; its binary is absent. No install retries were made.
- **Docker:** `tests/mcp/sql/life-data.mjs`,
  `tests/mcp/sql/life-embedding.mjs`, and `tests/mcp/sql/life-mcp.mjs` were
  attempted but hit `spawnSync docker ENOENT`. The last suite passed 97 of 98
  internal cases before its Docker-dependent GoTrue OAuth case could not run.
- **PostgreSQL 17 / Docker:** the following entry scripts could not run:
  `tests/mcp/notif1a-concurrency.mjs`, `tests/mcp/notif1b-concurrency.mjs`,
  `tests/mcp/sql/life-01-access.mjs`, `tests/mcp/sql/life-oauth-consent.mjs`,
  `tests/mcp/sql/first-study-concurrency.mjs`,
  `tests/mcp/sql/n239-relationship-concurrency.mjs`,
  `tests/mcp/sql/n299-path-delete-concurrency.mjs`,
  `tests/mcp/sql/n303-quick-capture-concurrency.mjs`, and
  `tests/mcp/sql/reader-concurrency.mjs`.
- **Android:** device tests not runnable here (no KVM). Native implementation
  and the Android web pin belong to A24/A3; this PR changes core only.

### Built against

Built against `Mymayankyadav/lemma-android#29` at
`135f72b997e78b6300f2a2d8a13ed14cd01b83be`, the A24 specification, and v9 plan
`05`/`07 §6`. A24 published implementation and fixtures during this session;
the adapter and fake hosts were updated to that exact head. The relevant
fixtures, with provenance, are pinned at
`tests/fixtures/mini-browser/a24-contract.json`: asynchronous native capability
detection, `small|medium|large` sizes, window state delivery, null closed state,
and native-tap-only context consent. This follows the latest Control note
allowing A24 and OS-L48 to build in parallel; the Android window and web pin are
outside this task.

Order C-OS-L48-5 merged `origin/main` at `a9958887dd29` into the PR branch.
The v8 shell, Reader selection toolbar, muted background settings and Life
link confirmation stay in place. With both flags enabled, the Reader toolbar
opens lookups docked and a confirmed Life link uses the mini browser. The v8
Reader keeps its Wikipedia lookup when the mini browser is off. No
PR-specific workflow was present. The repository's `pr-gate` and `full-e2e`
own the checks.

### Continuation review and verification

Three fresh reviewers checked the whole diff against REVIEW.md for this
continuation. The first two rounds found amounts left behind after Money
capture removed the start of a price range. The third round checked the
remaining compact and symbolic range spellings. The final round verified the
correction, including the preservation of model numbers and measurement units.
The merged v8 Reader and Life checks exercise both features together.

Headless Chromium also reproduced the Search field resetting before Alt+Enter
could open the web result. The Search wrapper now reads the bubbling change
event, after the existing field processes it. The 390 × 844 regression waits
for the actual web result and serves the compiled app at the trusted Android
origin from the local build. The fixture starts with the existing Android
welcome preference and checks dock, keyboard-strip and restored viewport
behavior.

- The focused platform, Reader, Tutor, Money, Settings, Search and shell run
  passed 1,137 tests. The three-file merge regression run passed 76 tests.
- The targeted run after the Search and range fixes passed 149 tests. The final
  Money run passed all 48 tests, including both capture-created decision and
  wishlist lookups for the new range spellings.
- The full unit run covered 806 files. It passed 6,855 tests and reported seven
  timeouts with one existing conditional skip. All 51 tests in the six affected
  files passed on a serial rerun, including the seven timed-out cases.
- Chromium 156 passed `tests/e2e/mini-browser.spec.ts` at 390 × 844. The test
  dispatched Alt+Enter to the fake native host, retained the focused value
  through the dock and keyboard strip, and restored the workspace without
  requesting page context.
- Across the Chromium run and reruns, 93 of 95 cases passed. The two remaining
  cases are the existing OS-L55 wide Reader toolbar test in Day and Night.
  Both timed out waiting for Ask after selecting the lower passage. Day
  reproduced at the same step on unmodified main `a9958887dd29`. Wide PDF Find
  in both themes and the Settings connector check passed on isolated reruns.
- Typecheck, contract generation, lint, the static UI ratchet, the production
  browser build, PWA and brand asset checks, and the scope diff passed.
- The local SQL/MCP run had 39 passing entry scripts. The two notification
  concurrency scripts, `first-study-concurrency.mjs`, and `life-01-access.mjs`
  require an isolated PostgreSQL service. Docker timed out in
  `life-embedding.mjs`. The full browser and SQL matrices run in CI. Device
  tests not runnable here (no KVM).

### C-OS-L48-6 merge and verification

Merged `origin/main` at `bcf2898ae6ee`. The shell keeps the mini-browser Search
wrapper and the v8 Today Lemma bar's opening, preloading, and focus restoration.
The new 390 × 844 case opens Today Search, dispatches the result through
Alt+Enter to the fake native host, clears the query on the first Escape, and
returns focus to the Lemma bar when the next Escape closes Search. The original
case still covers the dock, keyboard strip, and restored workspace.

Money Check price removes either remaining bound of a `between` range when
capture puts the other bound in the separate amount field. The purchase and
wishlist regressions cover both directions, compact amounts, `till` ranges,
and slash prices qualified by `each`. They also cover a grouped amount split
by the capture merchant parser and explicit budgets, shipping charges, and
tax left in the title. The saved wishlist case covers a compact range with a
currency marker. All 21 amount regressions reproduced a price or price fragment
in the query before the corresponding fixes and verify the exact item-only
query afterward. Tests also
verify that the query preserves numeric model identifiers, sizes, and an item
name that includes a count of shipping labels.

The affected unit run passed 378 tests in 31 files, including 70 Check price
cases. The command was:

```sh
TZ=UTC LEMMA_PERF=off npm test -- --maxWorkers=2 --reporter=dot \
  tests/unit/flags.test.ts tests/unit/platform tests/unit/mini \
  tests/unit/{tutor,reader}/mini-browser.test.tsx \
  tests/unit/settings/browser-settings.test.tsx tests/unit/money/check-price.test.tsx \
  tests/unit/pad/pad-tutor-handoff.test.tsx \
  tests/unit/v7/{workspace-browser-links,mini-browser-search,mini-browser-search-preferences,search-privacy,search-browser}.test.tsx \
  tests/unit/home/today-{lemma-bar.test.ts,needs-you.test.tsx,v8-states.test.tsx,v8-cache.test.tsx,mail-owner.test.tsx,demo-money.test.ts} \
  tests/unit/data/today-{needs-you,demo-storage}.test.ts \
  tests/unit/v8/shell.test.tsx tests/unit/ui/v8-universal-bar.test.tsx
```

- The CI-configured build passed with typecheck, PWA artifact validation, and
  all 55 brand assets. Contract generation, lint, the static UI ratchet, and
  `git diff --check` passed.
- `node tests/mcp/sql/today-needs-you.mjs` and
  `node tests/mcp/sql/life-today.mjs` passed using PGlite.
- Chromium 156 passed both `mini-browser.spec.ts` cases and all 33
  `v8-today.spec.ts` cases on the merged shell. The latter includes the four
  request and DOM budget checks and 24 Day/Night captures. Playwright ran with
  `TZ=UTC LEMMA_PERF=off`, one worker, and the local Chromium executable. The
  captures were written to a temporary directory. Both mini-browser cases and
  the nine Today behavior and budget cases passed again on the final build.
- All 53 paths in the PR diff are in the OS-L48 scope. The standard `pr-gate`
  and `full-e2e` provide CI coverage. This PR has zero workflow-file changes.
  Device tests not runnable here (no KVM).

The three fresh self-review rounds found two blockers, one blocker, and one
blocker respectively. Round one corrected the Search Escape assertion and
captured price bounds. Round two corrected the grouped amount fragment and
budget prefix. Round three found the other budget form and shipping and tax
amounts. The builder fixed that finding after the third review and verified
the new cases. All reported blockers are resolved.

### C-OS-L48-7 price lookup rework

The verdict on `a86215d` reproduced four shipping leaks across purchase
decisions and wishlist items, plus three cases where a numeric product name
was altered. All seven assertions failed on the reviewed head.

The outbound query now comes from a dedicated supply label, a Kite symbol,
or the product text the Owner supplies for that search. The price action
receives a dedicated supply label only when the shopping row's linked item
matches the row's name or the row has an empty title. A free-form shopping,
purchase, or wishlist title stays on its existing Money surface. The lookup
sheet opens with an empty field and enables its site buttons when the Owner
enters a product name. The name is held in the draft until submit or close,
and the request checks the current account, shopping site, and native capability.

`tests/unit/money/check-price.test.tsx` passes all 79 mounted cases. Its fake
native host receives `desk lamp` for both shipping wordings on each affected
surface after the Owner enters that name. The same dispatch assertions preserve
`Case for 3D printer`, `Adapter for 3.5mm jack`, and
`Cover for 13-inch MacBook Air`. Additional checks exercise close and reopen,
account change with an open lookup, an ambiguous tracked shopping row,
whitespace input, and the existing bridge fallback.

- The affected Vitest command above, expanded to run all of `tests/unit/money`,
  passed 609 tests in 64 files.
- Chromium 156 passed 25 cases in `mini-browser.spec.ts`, `v8-today.spec.ts`,
  `money-entry-decisions.spec.ts`, and `money-ui.spec.ts`. The run used
  `TZ=UTC LEMMA_PERF=off`, `--grep-invert 'golden candidate'`, and one worker.
  A separate 390 × 844 check opened a demo wishlist at the trusted Android
  origin, saved a title with shipping details, and verified that the fake
  native bridge received only `Case for 3D printer` after item entry and a site
  click.
- `node tests/mcp/sql/money.mjs`, `node tests/mcp/sql/today-needs-you.mjs`, and
  `node tests/mcp/sql/life-today.mjs` passed in PGlite.
- The CI-configured production build, TypeScript, PWA artifacts, brand asset
  validation, contract generation, lint, static UI ratchet, and scope checks
  passed. Device tests not runnable here (no KVM).

A fresh reviewer read the full diff against the spec and REVIEW.md and reported
zero blockers. All 53 changed paths are in scope. The repository's `pr-gate`
and `full-e2e` provide CI coverage, and the workflow-path diff is empty.

### C-OS-L48-8 fast-gate repair

All seven reported failures reproduced in Chromium 156 on `19d84ab`.
Emitting `MiniBrowserSearch-*.js` prevented the three navigation-motion
cases from intercepting the lazy `SearchSheet-*.js` request.
The feature now uses `src/features/search/SearchSheet.tsx` as the lazy entry.
The production chunk again matches the recovery tests, which abort the real
request, exercise automatic and manual retries, and verify that a dirty
Capture stays in the same document. The entry still delegates to workspace
Search and supplies the native web-result actions.

Merged `origin/main` at `f9edb081` to take the upstream Reader repair for
incident #2069. The four OS-L50 cases now exercise the Reader's `Import format`
radio group in both themes, checking contrast at 1180 px and label containment
at 320 px with 200% text. The merge also brings the Reader popup and scroll
timing repairs. The incident changes are in the base branch, and the OS-L48
diff stays within scope.

- The affected Vitest run passed 1,121 tests in 131 files, including the
  mini-browser contract, Money, Search, platform, and v7/v8 shell checks.
  It used `TZ=UTC LEMMA_PERF=off npm test -- --maxWorkers=2 --reporter=dot` with
  these selectors:

  ```text
  tests/unit/flags.test.ts tests/unit/platform tests/unit/mini
  tests/unit/tutor/mini-browser.test.tsx tests/unit/reader/mini-browser.test.tsx
  tests/unit/settings/browser-settings.test.tsx tests/unit/money
  tests/unit/pad/pad-tutor-handoff.test.tsx tests/unit/v7 tests/unit/v8/shell.test.tsx
  ```

- Chromium 156 passed all 79 Playwright cases in `navigation-motion.spec.ts`,
  `v8-foundation.spec.ts`, `reader/v8-reader.spec.ts`, and `mini-browser.spec.ts`.
  The run used `TZ=UTC LEMMA_PERF=off`, one worker, and the local Chromium
  executable. It passed the seven gate failures, all 12 Reader scenarios, and
  both 390 × 844 fake-native mini-browser scenarios.
- `TZ=UTC VITE_ALLOW_FLAG_OVERRIDES=1 VITE_FLAGS=-v6Shell,-v7Shell npm run build`
  passed and emitted `SearchSheet-BVVd0p5q.js`. TypeScript, PWA artifacts,
  brand assets, contract generation, lint, the static UI ratchet, and the
  scoped diff passed.
- `node tests/mcp/sql/money.mjs`, `node tests/mcp/sql/today-needs-you.mjs`, and
  `node tests/mcp/sql/life-today.mjs` passed in PGlite.

The fresh self-review found zero blockers in the diff against `f9edb081`.
All 53 PR paths are in scope. The standard `pr-gate` and `full-e2e` own the
checks, and the PR workflow diff is empty. Device tests not runnable here
(no KVM).

### C-OS-L48-9 merge with the unified Lemma bar

Merged `origin/main` at `850ffcc0`, which includes OS-F5 and OS-L46. The
shared adapter preserves A23's independently detected Browser results,
suggestions, tab opener, and settings alongside A24's asynchronous mini-browser
capability and events. Browser settings and Search Privacy remain separately
available when their corresponding feature flags are enabled.

The unified Lemma bar takes browser destinations from the current engine's
typed result. **Alt+Enter** and **Open in mini browser** from a long press use
the floating mini browser. Ordinary Enter and click honor the device preference,
and an older supported host uses its existing full browser opener. The
long-press menu keeps the pin action on results eligible for device history.
The legacy adapter runs for the legacy sheet, and the shared lazy entry keeps
the `SearchSheet` chunk name for in-document recovery. The combined tests
exercise the current result, exact native dispatch, Money query privacy, and
focus return to Today's opener on both search paths.

Cancelling **Ask each time** has its own adapter outcome. The unified bar
records the saved link and increments its open count only after the Owner
chooses a browser and the dispatch succeeds. The legacy sheet, workspace
links, and Check price consume cancellation without reporting a failed open.

- The affected Vitest run passed 1,358 tests in 148 files with
  `TZ=UTC LEMMA_PERF=off npm test -- --maxWorkers=2 --reporter=dot` and these
  selectors:

  ```text
  tests/unit/flags.test.ts tests/unit/platform tests/unit/mini tests/unit/search
  tests/unit/contracts tests/unit/data/searchEverything.test.ts
  tests/unit/home/today-lemma-bar.test.ts tests/unit/tutor/mini-browser.test.tsx
  tests/unit/reader/mini-browser.test.tsx tests/unit/settings/browser-settings.test.tsx
  tests/unit/money tests/unit/pad/pad-tutor-handoff.test.tsx tests/unit/v7
  tests/unit/v8/shell.test.tsx tests/unit/ui/v8-universal-bar.test.tsx
  ```

- Chromium 156 passed all 70 cases in `mini-browser.spec.ts`,
  `os-f5-lemma-bar.spec.ts`, `v7-n190-search.spec.ts`, `navigation-motion.spec.ts`,
  `v7-platform-audit.spec.ts`, `v8-today.spec.ts`, and `money-ui.spec.ts`. The
  tests ran against the production build with `TZ=UTC LEMMA_PERF=off`, one
  worker, and `--grep-invert 'golden candidate'`. Coverage included all three
  390 × 844 fake-native cases, OS-F5 keyboard and route-return behavior, and
  chunk-failure recovery with both Search paths and a dirty Capture draft.
- The production build emitted `SearchSheet-CLVIsbBT.js`. TypeScript, PWA
  artifacts, brand asset checks, contract generation, lint, and the static UI
  ratchet passed.
- The `search-index`, `cobrowse`, `today-needs-you`, `life-today`, and `money`
  SQL suites passed in the CI-pinned PGlite environment.

Two fresh reviewers checked the full diff against main. Round one found the
Ask cancellation history bug. The mounted prompt regression failed before
the fix and now checks zero dispatch or history on Cancel and a single open
after confirmation. Round two confirmed the fix and found no blocker.

The order review reproduced a Search field reset when a peek-only native host
finished capability discovery after typing began. The legacy sheet now retains
the same field throughout discovery. The mounted regression verifies that the
query and focus survive and that Alt+Enter opens the typed result.

The repository's scope evaluator passed all 56 PR paths without warnings.
The standard `pr-gate` and `full-e2e` provide CI coverage. The workflow diff is
empty. Device tests not runnable here (no KVM).

### C-OS-L48-10 merge with Research Runs

Merged `origin/main` at `444ab5fe` over the reviewed `649c1dc` head. The two
conflicts were the shared Beta defaults and their exact unit-test expectation.
`miniBrowser` and OS-L47's `researchRuns` each default off, activate together
on Beta devices, and retain their individual override checks. The merge
carries the reviewer’s Search input fix, including the mounted test that
types before peek-only capability discovery and then opens the preserved URL
with Alt+Enter.

- The affected Vitest run used `TZ=UTC LEMMA_PERF=off npm test -- --maxWorkers=2
  --reporter=dot` with the selectors below. It passed 2,956 tests. The heavy
  Atlas layout case reached the five-second test timeout during concurrent
  checks. `TZ=UTC LEMMA_PERF=off npm test -- tests/unit/v7/atlas-layout.test.ts
  --maxWorkers=1 --reporter=verbose` passed all three Atlas cases, including the
  heavy layout in 2.7 seconds. The two runs verified all 2,957 affected tests
  across 235 files.

  ```text
  tests/unit/flags.test.ts tests/unit/platform tests/unit/mini tests/unit/search
  tests/unit/contracts tests/unit/data/searchEverything.test.ts
  tests/unit/home/today-lemma-bar.test.ts tests/unit/tutor/mini-browser.test.tsx
  tests/unit/reader tests/unit/settings/browser-settings.test.tsx tests/unit/money
  tests/unit/pad/pad-tutor-handoff.test.tsx tests/unit/v7 tests/unit/v8/shell.test.tsx
  tests/unit/ui/v8-universal-bar.test.tsx tests/unit/life tests/unit/research
  ```

- Chromium 156 passed all 79 cases in `mini-browser.spec.ts`,
  `os-f5-lemma-bar.spec.ts`, `v7-n190-search.spec.ts`, `navigation-motion.spec.ts`,
  `v7-platform-audit.spec.ts`, `v8-today.spec.ts`, `money-ui.spec.ts`, and
  `life-hub.spec.ts`. The run used the production build, `TZ=UTC LEMMA_PERF=off`,
  one worker, and `--grep-invert 'golden candidate'`. It verified all three
  390 × 844 fake-native scenarios, dirty Capture recovery for both Search
  paths, and Research navigation from Life and the Lemma bar.
- The production build passed TypeScript, PWA and brand asset checks, and
  emitted `SearchSheet-Cap0tfoJ.js`. Contract generation and repository lint
  passed. The static style scan met all three limits, and
  `node scripts/ui-audit/ratchet-files.mjs compare origin/main` passed.
- The `search-index`, `cobrowse`, `today-needs-you`, `life-today`, `money`,
  and `research` SQL suites passed with CI-pinned PGlite 0.5.13. The Today
  projection passed with and without the Research migrations installed.
- `TZ=UTC node --import tsx --test tests/mcp/life/profile.test.mjs tests/mcp/life/research.test.mjs`
  passed all 41 connector tests.

The fresh self-review found no blocker in the full diff. Its focused flag,
legacy Search preference, and Lemma bar phone suites passed all 45 tests.

The repository's scope evaluator passed all 56 paths without warnings. The
workflow diff against `main` is empty. The standard `pr-gate` and `full-e2e`
run the checks. Device tests not runnable here (no KVM).

### C-OS-L48-11 merge with the Money redesign

Merged `origin/main` at `a7e3d558`, bringing in OS-F6's v8 Money layouts. The
purchase decision, active Wishlist item and shopping-list detail put Check
price in their verdict banners. Money settings retains the device-local
shopping-site choices. In the v8 Kite basket each revealed item has its own
lookup beside its order details. A masked row keeps the symbol and its lookup
concealed. The legacy views retain their existing lookup entry points.

The chooser fields and native dispatch still use only the explicit item name
or the dedicated supply label or symbol. The mounted tests exercise all four
surfaces in both Money layouts with `miniBrowser` on and off, and check that
no lookup launches a Kite handoff or sends a Money command.

- The focused Vitest run passed all 102 cases across `check-price.test.tsx`,
  `os-l54-verdicts.test.tsx` and `handoff-recovery.test.tsx`.
- The broader run with `TZ=UTC LEMMA_PERF=off npm test -- --maxWorkers=2
  --reporter=dot` passed 1,557 cases. The heavy Atlas layout timed out during
  concurrent checks. `TZ=UTC LEMMA_PERF=off npm test -- tests/unit/v7/atlas-layout.test.ts
  --maxWorkers=1 --reporter=verbose` passed all three Atlas cases, including
  the heavy layout at the same limit. The two runs verified all 1,558 cases
  across 164 files. The broader run selected:

  ```text
  tests/unit/flags.test.ts tests/unit/platform tests/unit/mini tests/unit/search
  tests/unit/contracts tests/unit/data/searchEverything.test.ts
  tests/unit/home/today-lemma-bar.test.ts tests/unit/tutor/mini-browser.test.tsx
  tests/unit/reader/mini-browser.test.tsx tests/unit/settings/browser-settings.test.tsx
  tests/unit/money tests/unit/pad/pad-tutor-handoff.test.tsx tests/unit/v7
  tests/unit/v8/shell.test.tsx tests/unit/ui/v8-universal-bar.test.tsx
  tests/unit/ui/v8-sheet.test.tsx tests/unit/ui/v8-snackbar.test.tsx
  tests/unit/ui/v8-list-row.test.tsx
  ```

- The new 390 × 844 Wishlist browser case opens the v8 detail and nested
  chooser, checks the empty item field and disabled destination, and observes
  exactly one `browserPeek` with the Owner-entered product name. The Wishlist
  stays open after the chooser closes.
- TypeScript, the production build, PWA and asset checks, contract generation,
  repository lint and the static UI scan passed. The build emitted
  `SearchSheet-DSiBhxmy.js`.
- Six suites passed in CI-pinned PGlite: Money, Search index, co-browsing,
  Today needs you, Life Today and Research. The Money runner includes the
  ledger Undo, owner-scoped reads and proposal-edit races from OS-F6.

The fresh reviewer found no blocker in the full diff. The scope evaluator
passed all 58 paths without warnings. The workflow diff against main is
empty. The standard `pr-gate` and `full-e2e` run the checks. Device tests not
runnable here (no KVM).

### C-OS-L48-11 merge with website and iPad Pop Out

While the Money checks ran, `origin/main` advanced to `0b8c6cc5` with OS-L49.
The second two-parent merge retains the native workspace link handler. When it
leaves an external click unhandled, the desktop Open beside path can handle it.
iPad keeps Safari navigation and the one-time hint. Reader retains its native
selection lookup inside the new desktop link watcher, and the Tutor merge
retains both the floating editor and the native Send page to tutor review.
Both `miniBrowser` and `popOut` default off and are enabled for Beta devices.

The second fresh reviewer found no blocker and passed all 123 focused flag,
workspace link, Pop Out, Reader and Tutor tests. The scope evaluator passed
all 58 paths without warnings against `0b8c6cc5`.

The rebuild passed TypeScript, contract generation, Vite, PWA, brand, lint and
static UI checks and emitted `SearchSheet-DQPxMK8E.js`. Git's merge check found
no conflicts with the later CI-only updates through `41c1cbb2`.

- Chromium 156 passed all 13 cases in `mini-browser.spec.ts` and
  `popout.spec.ts` on the final production build, with one worker. The four
  fake-native phone cases and nine desktop popup cases cover the native dock,
  the two Search paths, the Wishlist chooser, Reader's separate external
  window, live popup updates, and restoring the study view.
- The same Vitest selectors as the Money merge, plus `tests/unit/popout`,
  `tests/unit/tutor`, `tests/unit/reader/ask-`, `tests/unit/reader/v8-ask.test.tsx`
  and `tests/unit/focus`, passed 2,113 cases. Four contract-generator and
  asset-pipeline cases reached the five-second limit during the build.
  `TZ=UTC LEMMA_PERF=off npm test -- tests/unit/contracts/osl1-contracts.test.ts
  tests/unit/v7/g1-pipeline.test.tsx --maxWorkers=1 --reporter=verbose` passed
  all 61 cases in those files. These runs verified all 2,117 cases in 227 files.
- The four focused `navigation-motion.spec.ts` Search recovery cases passed
  on the final production build.
- The selected Money run covered `money-ui.spec.ts`,
  `money-entry-decisions.spec.ts`, `os-f6-kite.spec.ts`,
  `os-f6-live-journal.spec.ts`, and `os-f6-money.spec.ts`. It passed 41 of
  42 cases with one worker. The Beta settings case hit its 30-second test
  limit with the final page visible in the trace. A separate serial run
  passed that case and the Bills pagination case in 21.1 and 8.1 seconds.
  The final production build verified 60 distinct Chromium cases across
  the platform, Search recovery and Money runs.

The preceding build passed 50 Money and workspace Chromium cases before the
run was stopped to rebuild for the new base. Its Bills pagination case reached
the locator timeout. The same `Water bill` assertion also timed out on an
isolated checkout and production build of `main` at `0105fcc6`. The branch
trace shows both obligations pages returned HTTP 200. The case passed when
rerun with the browser alone on the final build.

The `pr-gate` workflow now runs one affected Chromium audit shard by default,
plus smoke, typecheck, lint, unit, SQL and build. The repository can run all
shards with `full-e2e`. The workflow diff for this PR is empty.

### C-OS-L48-12 merge with the Browser dock

Merged OS-L51 from `main` at `4a0276cf`. The Browser dock resumes the last
tab with an empty native request and checks the atomic New tab capability
independently. Workspace links and explicit mini-browser actions retain
their destination and source. Settings keeps both the navigation layout
choices and the Browser preferences.

The Browser destination's legacy Search now uses the shared mini-browser
handler around its existing search form and footer. On the first combined
build, the dock resumed correctly but Alt+Enter in that form made zero
`browserPeek` calls. The Chromium case “the Browser dock resumes the last
tab and its destination keeps the mini-browser Search action” covers both
native calls and the Browser destination's web-search footer.

The masked-Kite regression in `check-price.test.tsx` checks both layouts
before and after reveal. New mounted cases failed in both layouts when a
tracked supply label contained an inline amount. Independent review then
reproduced an unmarked shipping charge and payee being sent from that same
free-text field. Every shopping-list lookup now opens a blank Item name
field, including when the row title matches a tracked supply. Both layouts
verify that the native request contains only `Gel pens` for labels with
either `₹120` or `from Fixture payee with 300 in shipping`.

A24 merged in Android PR #29 at `b3631c94` (PR head `6e65913c`). Its v5
contract explicitly supports core's existing empty v4 capability request.
The pinned fixture records both versions. The native contract suite checks
the exact request and compatible reply version, window states and consent.

OS-L56 landed at `c4578e5a` during verification. Its new Beta Settings
screen bypassed the legacy Browser section. Three mounted regressions
covered the missing index entry, a direct link during capability discovery
and the native-settings-only host. Browser now participates in the v8
section index and search using the same device preference as legacy
Settings. A tap on Open browser settings calls the native bridge.

The full unit gate also exposed a race between the legacy Life Mail and
locked Money tests. A delayed Mail header read on unmodified `main` made
one Money snapshot call before the Money screen had even mounted. The Mail
case now waits for the Home response used by its header before the next
case changes flags. The locked Money case still requires zero snapshot calls.

The full Chromium gate exposed an intermittent timeout before the OAuth
sign-in button appeared. The same assertion had also timed out in OS-L56's
own gate. The PKCE fixture served a development entry with a disconnected
Vite client. It now builds the standalone consent page for each disposable
Supabase origin and serves its compiled assets. Both layouts verify the
hosted module, real grant approval, denial and recovery. The flag-off and
v8 traces contain no development-client requests or page errors.

### Remaining

Nothing left in the core implementation.
