## OS-L51 — Browser navigation

Task: OS-L51 · Agent: chat-638204#r8mz

### What changed

With `osNav` enabled, a device without an explicit navigation choice uses Option B: Today, Study, Money, Browser and More. A stored Option A remains Option A, including across Beta toggles and reloads. Settings keeps both choices. With `osNav` disabled the original navigation is unchanged.

OS-L50's `v8Look` controls the new Browser destination, More screen and shortcut menus. Its tokens, AppBar, UniversalBarSlot, ListRow, feedback components and dock measurements are reused. The existing v7 look and legacy Browser/More content remain when `v8Look` is disabled. No new flag, dependency, migration or protected file is added.

Browser opens `/browser` on the website and iPad. A saved `/life/browser` link redirects there with its section query when the v8 navigation is enabled. The top Lemma bar uses the existing Search sheet and route results; its explicit Search the web action opens a separate browser tab. The destination has no iframe or sample rows, including in demo mode. Collections, memories, Drive tasks and recent web activity use existing owner-scoped Life data, with loading, retry and empty states. Caches follow the signed-in session. Tabs, bookmarks, history, downloads and pinned answers explain that their data remains on the phone. Pinned answers currently have Android local persistence and no synced reader in core.

Saved web links are normal safe HTTP(S) anchors with `target="_blank"` and `rel="noopener noreferrer"`. They expose the ordinary external-link contract for OS-L49's shared Open beside handler. That independently gated task has not landed, so the combined flag-on behavior is not verified here. The search action remains an explicit new tab. No unsupported pop-out API or new flag is introduced by this task.

On an Android host advertising the browser bridge with `browserLinks` on, the dock opens `openBrowser()` without a URL, resuming the last tab. A native unsupported reply falls back to `/browser`; validation or policy refusal stays in place with a retry message. The Browser shortcut menu offers New tab and Last tab. Watch Claude is available only after a successful native read confirms an unexpired active local session, and it rechecks before opening. Owner changes invalidate pending UI actions. Pending native replies and Watch verification are also tied to their original route visit, so later navigation cannot be redirected, launch the native browser, or show an old error. The installed Android facade currently returns `unsupported` for session discovery, so Watch is omitted on that host; see the exact capability gap below.

New tab uses an explicit native handoff: open Lemma Browser without a URL, then choose Tabs → New tab. The installed bridge has no atomic new-tab operation or personal tab-capacity read. Its URL launcher can replace the selected tab's address at the 24-tab limit, so this shortcut never sends a URL. The native tab control enforces capacity. No unsupported native request is invented.

More retains the reference's Browser and Claude card, with Open Browser and Drive tasks, then lists Life, Progress, Calendar, Reader, Tasks, Notebook, Security and Settings. Its badge is the sum of Life and Security attention. Life uses reconnect/sync errors plus pending non-collection reviews. Security counts pending, unexpired requests for the current enabled policy generation and active connections. Both rows show a dot, a text count and an accessible description. A failed read offers Retry while retaining every successful sibling's count.

The Notebook overview displays existing quick notes, New note through the existing quick-capture editor, and Back to More. It lives at `/more/notebook` because registering an authenticated `/pad` overview would intercept existing checkpoint query URLs and break the standalone cold-offline route. Open device Pad preserves access to `/pad` and its existing auth/offline behavior. No new persistence format is added.

Independently disabled Money and Reader features keep named availability pages with a link to Beta settings. The optional device Pad link is present only when that route is enabled. More remains reachable from a saved Notebook URL after switching to Option A. Valid `/browser/` URLs use the same search adapter and dock selection as `/browser`.

Study shortcuts open Start review, Cards and Atlas; Money shortcuts open Log money and Check a purchase. Long press, the keyboard menu button, Shift+F10 and the context-menu key reach the same menu. Escape returns focus. Menu buttons become visible on keyboard focus while the resting dock keeps the foundation's compact layout. Scrolling and focus reveal wrapped destinations at 200% text. The shared v8 rail begins at 900 px and uses the same order. Study's visible badge and accessible count use the same due count and `99+` display convention as the Study header.

### Done-line verification

| Requirement | Evidence |
| --- | --- |
| Default B; explicit A retained; `osNav` off unchanged | `tests/unit/v7/os-navigation-preference.test.ts`; `tests/e2e/os-navigation.spec.ts` tests both layouts, persisted Settings choice and flag-off navigation. |
| Exactly five Option B links plus separate Capture | The release-audit cases in `os-navigation.spec.ts` retain 320/700/1100 px checks and add v8 coverage at 390/700/1100 px. |
| Android last tab and native refusals | `tests/unit/platform/browser.test.ts`; `os-l51-native-fixture.test.ts` verifies the actual E2E fixture against the real adapter; `tests/e2e/os-l51-browser.spec.ts` covers 390/700/1100 px and wide keyboard navigation. |
| Website/iPad Browser; no frames or samples; real synced data | `tests/unit/v8/browser-destination.test.tsx` covers demo isolation, real data, safe links, errors/retry, phone-only sections and account changes; `os-l51-browser.spec.ts` covers website/iPad and the old Browser link. |
| Lemma results in place, web search in another tab | `tests/unit/v8/browser-search.test.tsx` mounts the real Search sheet and router; `os-l51-browser.spec.ts` observes the separate browser page and the unchanged Lemma route. |
| More destinations, counts and owner boundaries | `tests/unit/v7/navigation-attention.test.tsx` covers the Browser card, eight links, exact Life/Security counts, stale/expired requests, account changes, feature-off reads and partial-source retry. `tests/unit/v8/more-browser.test.tsx` covers current native replies and deferred replies after Study, Drive or query navigation. |
| Notebook reference | `tests/unit/v8/notebook.test.tsx` reads existing notes, creates a note through the existing editor, and verifies Back to More and the separate device Pad link. The capture matrix includes the overview and editor. |
| Long press and keyboard/screen-reader equivalents | `tests/unit/v7/os-l51-dock.test.tsx`; `os-navigation.spec.ts` checks a real touch hold, menu-button focus, Escape, review start and purchase flow. `workspace-browser-links.test.tsx` and `browser-sessions.test.ts` cover verified native Watch discovery, expiry, owner changes and rejection of another phone's synced session. `browser-new-tab.test.tsx` verifies that the native handoff cannot navigate over the current page. Two native capability gaps remain below. |
| Independent flags and equivalent Browser routes | `navigation-availability.test.tsx`, `navigation-attention.test.tsx`, `notebook.test.tsx` and `os-l51-browser.spec.ts` cover Money/Reader off, Pad off, Notebook → More after switching to A, and `/browser/`. |
| Shared rail, target size, readable labels and Study badge | `os-navigation.spec.ts` checks order, geometry, 48 px targets, 12 px labels, the shared Study count, 200% text and keyboard access to overflowing links. |
| Day/night captures at 390×844 and 1180×820 | `tests/e2e/os-l51-captures.spec.ts` writes attached captures for both navigation options, More, Browser, Beta Settings, Money/Reader availability, Notebook and its editor, Study/Money/Android Browser menus, Browser search and New tab. Page captures name their v8 reference; v9 §11 takes precedence for Browser. |
| Flag-off regression coverage | Existing v7 tests remain; dedicated `osNav`/`v8Look` off cases retain the original routes, ordinary links and look. |

### Tests and self-review

Self-review: 3; findings fixed per round: 7, 3, 1; last round: three blocking findings, one fixed and two native capability gaps still open. Every reviewer was fresh and authored none of the implementation. Review stopped at the three-round cap.

Round 1 reported nine findings. Seven scoped fixes cover partial Life counts, shell rollback routing, the More/Notebook references, Android fixture detection/onboarding, a real search-result E2E, the overlay capture matrix, and restoration of the flag-off reading-focus audit alongside v8. The New tab handoff avoids the native URL launcher's tab replacement at capacity; it does not claim direct creation.

Round 2 reported four findings: the same New tab gap, cross-device Watch selection, unavailable destination links, and trailing-slash Browser handling. The last three were fixed with regression coverage. The unverified owner-wide Watch fallback was removed because the WebView device key does not identify the native Browser device.

Round 3 reported the two native gaps and a delayed-action navigation race. The race is fixed: a More response cannot replace newer Study, Drive or query navigation, and a stale Watch verification cannot launch the native browser or show an old message. Eight new regression cases failed before the fix; the complete focused run then passed 94 tests in 14 files, including the two current-response controls. The fix was pushed before integration of OS-L50's final review fixes. No fourth review was started.

After integrating the final base, its inherited tablet-keyboard fixture was updated to assert both explicit A → Calendar and default B → Money; the production route behavior already matched the specification.

The final implementation also merges OS-L50 head `3fd7d632612b14ecf000281ff289d41010042af4`, retaining its 700 px tablet keyboard behavior while the visual rail begins at 900 px. All task changes are behind the specified flags; inherited OS-L50 files are the only expected scope report exceptions.

Tests run:

- `npm ci --no-audit --no-fund` — passed.
- `TZ=UTC npm run build` — passed on the final integrated implementation. This runs `tsc -b`, Vite, the PWA release checks and the 55-asset/Day/Night contrast checks.
- `node scripts/ci/lint.mjs` — passed, 3,288 files.
- `TZ=UTC npm test -- tests/unit/v8 tests/unit/v7/navigation-attention.test.tsx tests/unit/v7/workspace-browser-links.test.tsx tests/unit/app/routes-lazy.test.ts tests/unit/platform/os-l51-native-fixture.test.ts --maxWorkers=3` — 94 tests in 14 files passed after all third-round fixes.
- `TZ=UTC npm test -- --maxWorkers=4` — 791 files completed: 790 passed and one inherited tablet-keyboard fixture failed because it expected the former default A. Tests: 6,603 passed, one failed and one existing skip. That fixture was corrected to cover explicit A and default B; the focused rerun below passes.
- `TZ=UTC npm test -- tests/unit/v8/shell.test.tsx tests/unit/v7/os-navigation-preference.test.ts tests/unit/v7/workspace-browser-links.test.tsx --maxWorkers=2` — 52 tests in three files passed, including both tablet navigation choices.
- `npx playwright test tests/e2e/os-navigation.spec.ts tests/e2e/os-l51-browser.spec.ts tests/e2e/os-l51-captures.spec.ts tests/e2e/ui-audit-shell.spec.ts --list` — 100 tests discovered; discovery is not an execution pass.
- `git diff --check` — passed.

An earlier complete unit run passed 6,572 tests and hit one environment assertion requiring UTC, while this host defaults to Asia/Calcutta. Its two-test file passed with `TZ=UTC`; the final full run above uses the same required timezone. The initial affected run passed 1,346 tests and exposed one inherited OS-L50 static Settings assertion; the later OS-L50 base corrects it.

Unavailable suites, per the permitted environment exception:

- Playwright execution, screenshot generation, smoke/affected E2E and UI browser audits: `npx playwright install chromium` received HTTP 403; `/usr/bin/chromium` points to an absent `/usr/lib/chromium/chromium`. Capture tests are included for CI; no local captures or visual-comparison pass are claimed, and no approved golden was overwritten.
- SQL integration: local PostgreSQL/Docker and the isolated CI SQL harness are absent. No SQL source was changed. CI's fast-gate can run the remaining suites on the pushed head.

### Remaining

The two exact unfinished behaviors are direct native New tab creation and active local-session discovery on the installed Android host, detailed below. The scoped handoff and verified-session path are implemented and tested; neither is presented as completing the missing native capabilities. Combined Open beside verification and browser captures remain as explicitly recorded integration/environment limits.

Stacked on OS-L50, PR #2058. Waiting for base: #2058. Ready is withheld while that base is unmerged. Once it merges, the continuation must fetch and merge `origin/main` without rebasing or force-pushing, resolve any conflicts, rerun the tests, push and then post Ready.

### Notes for Control

- **B2, native New tab:** direct creation needs an atomic native bridge operation that creates or refuses without reusing the selected tab. This PR supplies the safe native Tabs → New tab handoff within core's allowed scope. The current [bridge contract](https://github.com/Mymayankyadav/lemma-android/blob/ab4a68ead0ebfdf92849cd91dac2d5c2635cc8d4/bridge/web/contract.ts) has no such operation, and [capacity instrumentation](https://github.com/Mymayankyadav/lemma-android/blob/ab4a68ead0ebfdf92849cd91dac2d5c2635cc8d4/app/browser/src/androidTest/java/io/github/mymayankyadav/lemma/browser/BrowserEntryInstrumentation.java) verifies URL launches replace the selected tab at capacity.
- **B2, installed-host Watch discovery:** [LifeBridgeFacade](https://github.com/Mymayankyadav/lemma-android/blob/ab4a68ead0ebfdf92849cd91dac2d5c2635cc8d4/android/app/src/main/java/io/github/mymayankyadav/lemma/bridge/LifeBridgeFacade.java) advertises `browserSessions` but returns `unsupported`. No exposed read attests the native Life device ID. Account-wide rows can belong to another phone, and the WebView's `lemma.deviceKey` is not the native signing-key registration. This PR shows Watch only for verified local native sessions; the installed host needs its advertised discovery implemented.
- The named Notebook overview is at `/more/notebook`; existing `/pad` URLs retain their standalone offline/auth behavior. Moving the overview to exact `/pad` requires coordinating the excluded App.tsx route and the device Pad family.
- Open beside remains pending integration with OS-L49's shared handler (PR #2057). Browser saved links already use safe ordinary external anchors; the combined `popOut`-on behavior has not been verified on this head.
