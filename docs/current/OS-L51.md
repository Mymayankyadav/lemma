## OS-L51 — Browser navigation

Task: OS-L51 · Agent: codex-C-OS-L51-2

### What changed

With `osNav` enabled, a device without an explicit navigation choice uses Option B: Today, Study, Money, Browser and More. A stored Option A remains Option A, including across Beta toggles and reloads. Settings keeps both choices. With `osNav` disabled the original navigation is unchanged.

OS-L50's `v8Look` controls the new Browser destination, More screen and shortcut menus. Its tokens, AppBar, UniversalBarSlot, ListRow, feedback components and dock measurements are reused. The existing v7 look and legacy Browser/More content remain when `v8Look` is disabled. No new flag, dependency, migration or protected file is added.

Browser opens `/browser` on the website and iPad. A saved `/life/browser` link redirects there with its section query when the v8 navigation is enabled. The top Lemma bar uses the existing Search sheet and route results; its explicit Search the web action opens a separate browser tab. The destination has no iframe or sample rows, including in demo mode. Collections, memories, Drive tasks and recent web activity use existing owner-scoped Life data, with loading, retry and empty states. Caches follow the signed-in session. Tabs, bookmarks, history, downloads and pinned answers explain that their data remains on the phone. Pinned answers currently have Android local persistence and no synced reader in core.

Saved web links use HTTP(S) anchors with `target="_blank"` and `rel="noopener noreferrer"`. Open beside depends on the shared OS-L49 handler in PR #2057. Web search opens its own tab.

On an Android host advertising the browser bridge with `browserLinks` on, the dock calls `openBrowser()` to resume the last tab. An `unsupported` reply falls back to `/browser`. Validation or policy refusal shows a retry message. The Browser shortcut menu offers New tab and Last tab. Watch Claude requires a verified active local session and rechecks it before opening. Pending replies and Watch checks expire when the owner changes or leaves the current route visit. Returning with Back starts a fresh visit even when the history entry keeps its key. The installed Android facade returns `unsupported` for session discovery, so that host omits Watch Claude.

New tab uses an explicit native handoff: open Lemma Browser without a URL, then choose Tabs → New tab. The installed bridge has no atomic new-tab operation or personal tab-capacity read. Its URL launcher can replace the selected tab's address at the 24-tab limit, so this shortcut never sends a URL. The native tab control enforces capacity. No unsupported native request is invented.

More retains the reference's Browser and Claude card, with Open Browser and Drive tasks, then lists Life, Progress, Calendar, Reader, Tasks, Notebook, Security and Settings. Its badge is the sum of Life and Security attention. Life uses reconnect/sync errors plus pending non-collection reviews. Security counts pending, unexpired requests for the current enabled policy generation and active connections. Both rows show a dot, a text count and an accessible description. A failed read offers Retry while retaining every successful sibling's count.

The Notebook overview displays existing quick notes, New note through the existing quick-capture editor, and Back to More. It lives at `/more/notebook` because registering an authenticated `/pad` overview would intercept existing checkpoint query URLs and break the standalone cold-offline route. Open device Pad preserves access to `/pad` and its existing auth/offline behavior. No new persistence format is added.

Independently disabled Money and Reader features keep named availability pages with a link to Beta settings. The optional device Pad link is present only when that route is enabled. More remains reachable from a saved Notebook URL after switching to Option A. Valid `/browser/` URLs use the same search adapter and dock selection as `/browser`.

Study shortcuts open Start review, Cards and Atlas. Money shortcuts open Log money and Check a purchase. Long press, the keyboard menu button, Shift+F10 and the context-menu key reach the same menu. A release from the opening touch gesture cannot activate an item in that menu. Escape returns focus. Menu buttons become visible on keyboard focus while the resting dock keeps the foundation's compact layout. Scrolling and focus reveal wrapped destinations at 200% text. The shared v8 rail begins at 900 px and uses the same order. Study's visible badge and accessible count use the same due count and `99+` display convention as the Study header.

### Done-line verification

| Requirement | Evidence |
| --- | --- |
| Default B; explicit A retained; `osNav` off unchanged | `tests/unit/v7/os-navigation-preference.test.ts`; `tests/e2e/os-navigation.spec.ts` tests both layouts, persisted Settings choice and flag-off navigation. |
| Exactly five Option B links plus separate Capture | The release-audit cases in `os-navigation.spec.ts` retain 320/700/1100 px checks and add v8 coverage at 390/700/1100 px. |
| Android last tab and native refusals | `tests/unit/platform/browser.test.ts`; `os-l51-native-fixture.test.ts` verifies the E2E fixture against the real adapter. `workspace-browser-links.test.tsx` covers stale replies after Back returns to the launch entry. `tests/e2e/os-l51-browser.spec.ts` covers 390/700/1100 px and wide keyboard navigation. |
| Website/iPad Browser; no frames or samples; real synced data | `tests/unit/v8/browser-destination.test.tsx` covers demo isolation, real data, safe links, errors/retry, phone-only sections and account changes; `os-l51-browser.spec.ts` covers website/iPad and the old Browser link. |
| Lemma results in place, web search in another tab | `tests/unit/v8/browser-search.test.tsx` mounts the real Search sheet and router; `os-l51-browser.spec.ts` observes the separate browser page and the unchanged Lemma route. |
| Saved Browser links | `browser-destination.test.tsx` checks safe new-tab anchors. Open beside requires OS-L49's `popOut` flag and shared link handler. |
| More destinations, counts and owner boundaries | `tests/unit/v7/navigation-attention.test.tsx` covers the Browser card, eight links, exact Life/Security counts, stale/expired requests, account changes, feature-off reads and partial-source retry. `tests/unit/v8/more-browser.test.tsx` covers current native replies and deferred replies after Study, Drive or query navigation. |
| Notebook reference | `tests/unit/v8/notebook.test.tsx` reads existing notes, creates a note through the existing editor, and verifies Back to More and the separate device Pad link. The capture matrix includes the overview and editor. |
| Long press and keyboard/screen-reader equivalents | `tests/unit/v7/os-l51-dock.test.tsx` checks that releasing onto a shortcut leaves the menu open and a new tap works. `os-navigation.spec.ts` checks a real touch hold, menu-button focus, Escape, review start and the purchase flow. `workspace-browser-links.test.tsx` and `browser-sessions.test.ts` cover verified local Watch discovery, expiry, owner changes and rejection of another phone's synced session. `browser-new-tab.test.tsx` verifies the native handoff. Two native capability gaps remain below. |
| Independent flags and equivalent Browser routes | `navigation-availability.test.tsx`, `navigation-attention.test.tsx`, `notebook.test.tsx` and `os-l51-browser.spec.ts` cover Money/Reader off, Pad off, Notebook → More after switching to A, and `/browser/`. |
| Shared rail, target size, readable labels and Study badge | `os-navigation.spec.ts` checks order, geometry, 48 px targets, 12 px labels, the shared Study count, 200% text and keyboard access to overflowing links. `v8-foundation.spec.ts` checks the enlarged active tab beside a running Focus session for explicit A (Calendar) and default B (More). |
| Day/night captures at 390×844 and 1180×820 | `tests/e2e/os-l51-captures.spec.ts` writes attached captures for both navigation options, More, Browser, Beta Settings, Money/Reader availability, Notebook and its editor, Study/Money/Android Browser menus, Browser search and New tab. Page captures name their v8 reference; v9 §11 takes precedence for Browser. |
| Flag-off regression coverage | Existing v7 tests remain; dedicated `osNav`/`v8Look` off cases retain the original routes, ordinary links and look. |

### Integration and self-review

OS-L50 merged in PR #2058. Merge commit `e6531615` brings `origin/main` at `6af24b09` into the existing OS-L51 branch. The merged foundation supplies the shared visual tokens, styles and fixtures. The final diff has 48 paths, all inside OS-L51's Scope.

The first continuation used three independent self-review rounds. The first reproduced delayed Android dock replies after Back revisited the launch entry. Both regression cases failed first and passed with the per-visit guard. The second verified that fix. The third compared the More, Notebook and both dock choices with the v8 references, including the wide rail. Browser follows v9 §11. Reviewers confirmed the three external capability gaps below.

Chromium also reproduced a touch release moving focus to Atlas and selecting it immediately after the Study menu opened. The dock suppresses the synthesized mouse events from that release. The regression checks that the first shortcut keeps focus and that the next deliberate tap activates its chosen item. The availability capture fixtures now open the intended route with each feature disabled and verify its URL.

### Tests run

- `TZ=UTC LEMMA_PERF=off npm test -- --maxWorkers=2 --reporter=dot` ran the full non-timing unit suite. The run reported 785 files and 6,574 tests passed. Test or setup timeouts affected five files. An isolated one-worker run of those five files passed all 28 tests.
- Affected unit runs covered 133 tests in 18 files. The parallel run passed 125, and the shell suite passed all 14 on rerun. On the final touch handler, the dock, native Browser links and shell suites passed all 57 tests.
- `TZ=UTC VITE_ALLOW_FLAG_OVERRIDES=1 VITE_FLAGS=-v6Shell,-v7Shell npm run build` passed TypeScript, Vite, PWA artifact validation and the 55-asset Day/Night contrast checks.
- `TZ=UTC LEMMA_PERF=off npm run e2e` passed 166 distinct cases across the original run and one-worker reruns using the installed Chromium. Suites covered `os-navigation`, `os-l51-browser`, `os-l51-captures`, `navigation-motion`, `ui-audit-shell` and `v8-foundation`. The one-worker reruns cover earlier timeouts, the corrected availability fixtures, the real touch release with keyboard focus preserved, and the active dock tab at 200% text in both choices.
- All 56 OS-L51 captures were generated at the requested dimensions in Day and Night, and their PNG dimensions were verified.
- `node scripts/ci/lint.mjs` passed across 3,287 files. `git diff --check` passed.
- Device tests not runnable here (no KVM). Chromium uses the fake Android port. SQL integration uses CI's PostgreSQL harness.

### Rework verification

The fast gate exposed an Option B sizing override that grew the v7 Study badge from the shared 24×18 geometry to about 29.3×18. The dock now reuses the shared badge sizing. The Browser and More hover rules are gated on hover-capable input. More uses a separate keyboard row highlight and an inset focus outline.

- Both original large-text platform tests reproduced the badge failure at 130% and 200% before the fix. A system Chromium rerun passed 53 cases in `v7-platform-audit`, `os-navigation`, `os-l51-browser` and the eight Browser and More cases from `os-l51-captures`. The captures were checked at 390×844 and 1180×820 in Day and Night. A focused Browser check confirmed More's 2 px keyboard outline at both widths.
- `TZ=UTC LEMMA_UI_AUDIT_BASE_URL=http://127.0.0.1:4178/lemma/ npm run audit:ui:gates -- --project=chromium tests/e2e/ui-design-lint.spec.ts -g 'static style rules'` passed. The static test reads the source and runs the existing design ratchet.
- `TZ=UTC LEMMA_PERF=off npm test` passed all 82 selected unit cases in `os-navigation-preference`, `navigation-attention`, `os-l51-dock`, `workspace-browser-links`, `shell`, `browser-destination` and `more-browser` with one worker.
- The test build passed TypeScript, Vite, PWA artifact verification and Day/Night contrast checks. `node scripts/ci/lint.mjs` and `git diff --check` passed.

One fresh self-review found no new blocker in the CSS changes and confirmed that each formal Rework finding below still requires upstream work. [Rework verdict](https://github.com/Mymayankyadav/lemma/pull/2061#issuecomment-7528013705)

### Remaining

Direct native New tab creation, installed-host Watch Claude discovery, and Browser's Open beside integration depend on the capabilities below.

### Notes for Control

- **B2, native New tab:** direct creation needs an atomic native bridge operation that creates or refuses without reusing the selected tab. This PR supplies the safe native Tabs → New tab handoff within core's allowed scope. The current [bridge contract](https://github.com/Mymayankyadav/lemma-android/blob/ab4a68ead0ebfdf92849cd91dac2d5c2635cc8d4/bridge/web/contract.ts) has no such operation, and [capacity instrumentation](https://github.com/Mymayankyadav/lemma-android/blob/ab4a68ead0ebfdf92849cd91dac2d5c2635cc8d4/app/browser/src/androidTest/java/io/github/mymayankyadav/lemma/browser/BrowserEntryInstrumentation.java) verifies URL launches replace the selected tab at capacity.
- **B2, installed-host Watch discovery:** [LifeBridgeFacade](https://github.com/Mymayankyadav/lemma-android/blob/ab4a68ead0ebfdf92849cd91dac2d5c2635cc8d4/android/app/src/main/java/io/github/mymayankyadav/lemma/bridge/LifeBridgeFacade.java) advertises `browserSessions` but returns `unsupported`. No exposed read attests the native Life device ID. Account-wide rows can belong to another phone, and the WebView's `lemma.deviceKey` is not the native signing-key registration. This PR shows Watch only for verified local native sessions; the installed host needs its advertised discovery implemented.
- The named Notebook overview is at `/more/notebook`; existing `/pad` URLs retain their standalone offline/auth behavior. Moving the overview to exact `/pad` requires coordinating the excluded App.tsx route and the device Pad family.
- **B2, Open beside:** the `/browser` saved links use ordinary external anchors. OS-L49 needs to supply the `popOut` flag and shared handler through [PR #2057](https://github.com/Mymayankyadav/lemma/pull/2057).
- `pr-gate` covers TypeScript and lint, affected unit and Chromium E2E tests, smoke, UI audit and SQL. `full-e2e` runs the full Playwright suite. The OS-L51 diff has zero `.github/` paths.
