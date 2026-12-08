## OS-L51 — Browser navigation

Task: OS-L51 · Agent: chat-638204#r8mz

### What changed

With `osNav` enabled, a device without an explicit navigation choice uses Option B: Today, Study, Money, Browser and More. A stored Option A remains Option A, including across Beta toggles and reloads. Settings keeps both choices. With `osNav` disabled the original navigation is unchanged.

OS-L50's `v8Look` controls the new Browser destination, More screen and shortcut menus. Its tokens, AppBar, UniversalBarSlot, ListRow, feedback components and dock measurements are reused. The existing v7 look and legacy Browser/More content remain when `v8Look` is disabled. No new flag, dependency, migration or protected file is added.

Browser opens `/browser` on the website and iPad. A saved `/life/browser` link redirects there with its section query when the v8 navigation is enabled. The top Lemma bar uses the existing Search sheet and route results; its explicit Search the web action opens a separate browser tab. The destination has no iframe or sample rows, including in demo mode. Collections, memories, Drive tasks and recent web activity use existing owner-scoped Life data, with loading, retry and empty states. Caches follow the signed-in session. Tabs, bookmarks, history, downloads and pinned answers explain that their data remains on the phone. Pinned answers currently have Android local persistence and no synced reader in core.

Saved web links are normal safe HTTP(S) anchors with `target="_blank"` and `rel="noopener noreferrer"`. They participate in OS-L49's shared Open beside handler when that independently gated task lands. The search action remains an explicit new tab. No unsupported pop-out API or new flag is introduced by this task.

On an Android host advertising the browser bridge with `browserLinks` on, the dock opens `openBrowser()` without a URL, resuming the last tab. A native unsupported reply falls back to `/browser`; validation or policy refusal stays in place with a retry message. The Browser shortcut menu offers New tab and Last tab. Watch Claude is available only after a successful native read confirms an unexpired active local session, and it rechecks before opening. Owner changes invalidate pending UI actions. The installed Android facade currently returns `unsupported` for session discovery, so Watch is omitted on that host; see the exact capability gap below.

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
| More destinations, counts and owner boundaries | `tests/unit/v7/navigation-attention.test.tsx` covers the Browser card, eight links, exact Life/Security counts, stale/expired requests, account changes, feature-off reads and partial-source retry. |
| Notebook reference | `tests/unit/v8/notebook.test.tsx` reads existing notes, creates a note through the existing editor, and verifies Back to More and the separate device Pad link. The capture matrix includes the overview and editor. |
| Long press and keyboard/screen-reader equivalents | `tests/unit/v7/os-l51-dock.test.tsx`; `os-navigation.spec.ts` checks a real touch hold, menu-button focus, Escape, review start and purchase flow. `workspace-browser-links.test.tsx` and `browser-sessions.test.ts` cover verified native Watch discovery, expiry, owner changes and rejection of another phone's synced session. `browser-new-tab.test.tsx` verifies that the native handoff cannot navigate over the current page. Two native capability gaps remain below. |
| Independent flags and equivalent Browser routes | `navigation-availability.test.tsx`, `navigation-attention.test.tsx`, `notebook.test.tsx` and `os-l51-browser.spec.ts` cover Money/Reader off, Pad off, Notebook → More after switching to A, and `/browser/`. |
| Shared rail, target size, readable labels and Study badge | `os-navigation.spec.ts` checks order, geometry, 48 px targets, 12 px labels, the shared Study count, 200% text and keyboard access to overflowing links. |
| Day/night captures at 390×844 and 1180×820 | `tests/e2e/os-l51-captures.spec.ts` writes attached captures for both navigation options, More, Browser, Beta Settings, Notebook and its editor, Study/Money/Android Browser menus, Browser search and New tab. Page captures name their v8 reference; v9 §11 takes precedence for Browser. |
| Flag-off regression coverage | Existing v7 tests remain; dedicated `osNav`/`v8Look` off cases retain the original routes, ordinary links and look. |

### Tests and self-review

Two independent self-review rounds completed. Round 1 reported nine findings. Scoped fixes cover partial Life counts, shell rollback routing, the More/Notebook references, Android fixture detection/onboarding, a real search-result E2E, the overlay capture matrix, and restoration of the flag-off reading-focus audit alongside v8. Direct New tab remains a native capability gap; the scoped handoff avoids the native URL launcher's tab replacement at capacity.

Round 2 reported four findings: the same New tab gap, cross-device Watch selection, unavailable destination links, and trailing-slash Browser handling. The last three have regression coverage and scoped fixes. The unverified owner-wide Watch fallback was removed because the WebView device key does not identify the native Browser device. The focused run passes 84 tests in 13 files. A third and final fresh review follows.

The full unit run completed 788 files: 6,572 passed, one existing skipped test, and one environment-only failure asserting the process timezone is UTC (this host is Asia/Calcutta). `TZ=UTC npm test -- tests/unit/audit/editor-data.test.tsx --maxWorkers=1` then passed both tests. The production build, PWA and asset checks passed before the later scoped review fixes; final checks will be recorded at handoff.

The initial affected run passed 1,346 tests and exposed one inherited OS-L50 static Settings assertion; the newer OS-L50 base already corrects it.

Local Playwright execution and captures are unavailable: `npx playwright install chromium` received HTTP 403; `/usr/bin/chromium` points to an absent `/usr/lib/chromium/chromium`. The suites and capture generation are included for CI. No approved golden is overwritten or claimed as captured locally.

Stacked on OS-L50, PR #2058. Ready is withheld until the base merges and `origin/main` is merged with tests rerun, as ordered.

### Remaining

Final integration checks and the third fresh-subagent review are in progress. The exact unfinished behavior is the two native capability gaps below; no direct new-tab creation or installed-host Watch discovery is claimed.

### Notes for Control

- **B2, native New tab:** direct creation needs an atomic native bridge operation that creates or refuses without reusing the selected tab. This PR supplies the safe native Tabs → New tab handoff within core's allowed scope. The current [bridge contract](https://github.com/Mymayankyadav/lemma-android/blob/ab4a68ead0ebfdf92849cd91dac2d5c2635cc8d4/bridge/web/contract.ts) has no such operation, and [capacity instrumentation](https://github.com/Mymayankyadav/lemma-android/blob/ab4a68ead0ebfdf92849cd91dac2d5c2635cc8d4/app/browser/src/androidTest/java/io/github/mymayankyadav/lemma/browser/BrowserEntryInstrumentation.java) verifies URL launches replace the selected tab at capacity.
- **B2, installed-host Watch discovery:** [LifeBridgeFacade](https://github.com/Mymayankyadav/lemma-android/blob/ab4a68ead0ebfdf92849cd91dac2d5c2635cc8d4/android/app/src/main/java/io/github/mymayankyadav/lemma/bridge/LifeBridgeFacade.java) advertises `browserSessions` but returns `unsupported`. No exposed read attests the native Life device ID. Account-wide rows can belong to another phone, and the WebView's `lemma.deviceKey` is not the native signing-key registration. This PR shows Watch only for verified local native sessions; the installed host needs its advertised discovery implemented.
- The named Notebook overview is at `/more/notebook`; existing `/pad` URLs retain their standalone offline/auth behavior. Moving the overview to exact `/pad` requires coordinating the excluded App.tsx route and the device Pad family.
