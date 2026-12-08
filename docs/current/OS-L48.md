## OS-L48 · Mini browser in the workspace

Agent: `chat-445115#7bra`. Continued PR #2056 on
`task/OS-L48-mini-browser`; no second PR was opened.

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
  shopping-site IDs on this device; no site is preselected. Only the selected
  item name or symbol goes into the search query. The Store suffix in persisted
  purchase/wishlist titles and inline INR amounts are removed. No payment,
  trade, order, or Money mutation is triggered.
- Today, notes, cards, sources, and other workspace anchors use the same shell
  handler, with a source marker where applicable and `other` otherwise.
- Search supports **Alt+Enter** and a long-press/context menu **Open in mini
  browser** action on web results. Workspace result selection is unchanged.

The **Send page to tutor** chip follows A24's `window` CustomEvents, including
the closed payload with null page fields. State observation never calls the
context method. Tapping the chip requests title, URL, and selection. A24 can
require a native **Send to tutor** tap; the review explains that step and handles
the published `browserPeekContextReady` event. The native Send action can also
start the review directly. Neither path can bypass native consent. The review's
**Add to draft** appends quoted page data to the existing
composer without sending it. Cancel, destination changes, account changes, and
stale tab/URL replies cannot add unwanted context. The native state observer
survives navigation while the mini window remains open.

Docked layout uses the WebView's ordinary resize. It reads `--lemma-peek`
(`dock-bottom`, `dock-side`, or `none`), avoids subtracting native dimensions a
second time, removes the physical bottom inset at a bottom dock edge, and reveals
the already-focused control when it is outside the resized viewport.

### Done verification

| Specification requirement | Test/evidence |
| --- | --- |
| Default-off flag, OS-L48 doc comment, beta default on | `tests/unit/flags.test.ts` checks production, beta, and explicit disable. |
| A24 bridge methods/event and present/absent/error adapter paths | `tests/unit/platform/browser.test.ts` checks exact dispatch, per-method capability detection, trusted origin/path, web/iPad absence, refusals, malformed replies, state parsing, and listener cleanup. `tests/unit/mini/browser.test.tsx` checks source/mode mapping and fallback behavior. `tests/unit/platform/mini-browser-native-contract.test.tsx` consumes the pinned A24 fixtures for native capabilities, window events, null close, and consent. |
| Tutor lookup and links, including checkpoint/inline Tutor | `tests/unit/tutor/mini-browser.test.tsx` and `tests/unit/pad/pad-tutor-handoff.test.tsx` mount real surfaces with a fake native bridge and verify links, edited lookup terms, old-host fallback, and flag-off behavior. |
| Reader selection, references, and DOIs | `tests/unit/reader/mini-browser.test.tsx` mounts ReadingView/PdfOriginal, tests selected terms, external references, bare DOIs, local previews, PDF URI annotations, standalone Ask, and flag-off/web/iPad paths. |
| Check price on every listed Money surface | `tests/unit/money/check-price.test.tsx` checks wishlist, purchase decision, shopping list, and Kite with the flag on and off, chosen sites, owner isolation, old-host fallback, and terminal refusals. |
| Workspace links and Search actions | `tests/unit/v7/workspace-browser-links.test.tsx` extends the original external/same-origin/modifier/portal/nested-router/fallback cases with mini behavior and source mapping. `tests/unit/v7/mini-browser-search.test.tsx` checks Alt+Enter, long press, cancellation, context menu, legacy and peek-only hosts, flag off, and auth changes. `tests/unit/v7/mini-browser-search-preferences.test.tsx` mounts the real adapter and Ask prompt to verify ordinary Enter/click for every preference on full-capability and peek-only hosts. |
| Three preference values and native Browser settings row | `tests/unit/settings/browser-settings.test.tsx` and `tests/unit/mini/browser.test.tsx` check the mounted setting, persisted choices, Ask/Cancel, the exact settings bridge call, and errors. |
| Reviewed Send page to tutor with no early read or automatic send | `tests/unit/tutor/mini-browser.test.tsx` verifies no context call on state observation, one read on the chip tap, plain-data review, edited selection, Add to draft, unchanged send count, and stale/cancelled review responses. The real Pad handoff test covers the inline composer. |
| Native state handling and focused docked resize | `tests/unit/mini/browser.test.tsx` covers float/dock/bubble/full/closed transitions and stale context. `tests/unit/mini/layout.test.tsx` checks both dock orientations, ordinary resize, retained focus, close, and flag off. `tests/e2e/mini-browser.spec.ts` supplies the 390×844 fake-native dock/keyboard-strip/restore scenario. |
| Money data stays out of URLs | The Money entry tests assert the complete native dispatch and URL query, including persisted purchase/wishlist titles containing separate Store/payee text and a Kite item whose symbol is the sole query value; no payee, quantity, price, amount, exchange, side, other item, or financial command is included. |

### Tests run

Before self-review:

- `npm test -- tests/unit/money --maxWorkers=4` — 34 files, 236 tests passed.
- `npm test -- tests/unit/platform tests/unit/mini tests/unit/settings tests/unit/flags.test.ts tests/unit/v7/insight-edges.test.ts --maxWorkers=4` — 18 files, 143 tests passed.
- `npm test -- tests/unit/v7/workspace-browser-links.test.tsx tests/unit/v7/mini-browser-search.test.tsx tests/unit/mini/layout.test.tsx --maxWorkers=3` — 3 files, 69 tests passed.
- `npm test -- tests/unit/v7/search-browser.test.tsx` — the 12 existing Search browser cases passed as part of the integration run.
- `npm test -- tests/unit/reader/mini-browser.test.tsx tests/unit/tutor/mini-browser.test.tsx tests/unit/pad/pad-tutor-handoff.test.tsx` — 25 tests passed.
- `npm run typecheck` — passed, including the final PDF annotation addition.
- `npm run build` — passed, including PWA release-artifact and brand asset checks.
- `npm run contracts:gen`, `node scripts/ci/lint.mjs`, and `git diff --check` — passed.
- `npx playwright test tests/e2e/mini-browser.spec.ts --list` — discovers the required Chromium scenario. Execution is unavailable here: the pinned browser is absent, the download server returns HTTP 403, and `/usr/bin/chromium` is a launcher whose `/usr/lib/chromium/chromium` binary is absent. CI's fast-gate runs browser tests on the Ready head. No test was skipped or weakened.

First self-review regression checks: the three affected suites failed before
their fixes (9 failed, 29 passed), then passed with the fixes (38/38). The real
Search preference integration suite also passed (18/18). Second self-review
regressions failed before their fixes (9 failed, 31 passed). Updated native,
Tutor, Reader, Pad, settings, Search and layout checks passed (104/104), followed
by Money/workspace/legacy-port checks (72/72) and expanded native/settings checks
(12/12). The final post-review affected-test results and self-review record will
be added before Ready.

### Built against / Notes for Control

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

No new dependency, migration, protected path, native window, Drive capability,
or Private mode was added.

### Remaining

Nothing left in the core implementation. The fresh self-review and final
post-review test run are the remaining Ready steps; local Chromium execution is
unavailable for the environment reason above.
