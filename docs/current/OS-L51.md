## OS-L51 — Browser navigation

With `osNav` enabled, Option B defaults to Today, Study, Money, Browser and More, with separate Capture. A device that explicitly selected Option A keeps that selection. Settings › Beta offers both choices. `v8Look` gives the dock OS-L50's appearance and enables the Browser destination, More screens and shortcut menus. The v7 dock and legacy destinations remain available with `v8Look` off.

On Android with `browserLinks` enabled, Browser resumes the last tab through `openBrowser()`. The keyboard dock shortcut and Last tab use the same path. The menu offers New tab only when the platform port advertises the separate atomic operation on the trusted Lemma WebView. At capacity the operation can refuse without replacing the selected page. An advertised operation that answers `unsupported` removes the shortcut. Watch Claude requires a report of an active session from this device and rechecks it before opening. The shell ignores stale feedback after a route or owner change.

The website and iPad open `/browser`. The Lemma bar opens workspace results in place and a web search in a separate tab. Recent web activity, collections, memories and Drive tasks come from the owner's existing Life data. Recent activity uses the same triage view as Life's web results, so dismissed or snoozed rows are excluded there too. Browser refreshes cached activity, collections and memories after changes in Life. Tabs, bookmarks, history, downloads and pinned answers explain that their data is on the phone. The destination contains no sample rows or third-party iframe.

Direct `/life/browser` visits retain the older workspace and its shared collection reading progress. Legacy links with an explicit Browser section open that section in the new destination.

The collection and recent activity links use the adapter in `src/features/browser-hub/openBeside.ts`. With `popOut` enabled, desktop links use the shared Open beside window from OS-L49. With the flag off or the window unavailable, the anchor opens a new tab. iPad keeps the Safari link and the shared drag-to-side hint. [OS-L49 PR #2057](https://github.com/Mymayankyadav/lemma/pull/2057)

More lists Life, Progress, Calendar, Reader, Tasks, Notebook, Security and Settings, with a textual count as well as a dot for attention. Notebook uses the existing quick-note editor and links to the standalone device Pad. Study and Money actions open from long press or the same item's accessible menu button.

On live Today the dock shows cached attention counts and starts its background refresh after the workspace boot. Opening More reads its counts immediately. The Today request-budget tests retain their existing limits and a separate case verifies the refresh after boot.

The legacy Capture sheet keeps its inset focus ring when the generic Kit stylesheet loads after the shell. The Night critique test checks autofocus, the absence of a second outline, the inset shadow, and the palette's focus border.

Option B warms the default 30-day range on idle when Progress opens. Preparing the read keeps the cold insight calculation out of the range fade and confines the work to the Progress screen. `v7-core-screen-motion.spec.ts` verifies the existing intermediate frames for Path tabs and Progress range changes.

### Done-line verification

| Requirement | Evidence |
| --- | --- |
| Default B, persisted A, original navigation with `osNav` off | `os-navigation-preference.test.ts` and `os-navigation.spec.ts` cover the device preference, Settings selection, reload and rollback. |
| Five links and separate Capture, 900 px rail, minimum sizes and one Study count | `os-navigation.spec.ts` checks the order and geometry at 390, 700 and 1100 px, 48 px targets, 12 px labels, 200% text and the Study header count. `v7-platform-audit.spec.ts` retains the 130% and 200% v7 badge checks. |
| Android last tab and capability-gated shortcuts | `os-l51-browser.spec.ts` runs the real adapter against fake ports at the trusted WebView origin. It covers the last tab, absent and unsupported capabilities, New tab below and at capacity, and Watch Claude with an active local session. `browser-new-tab.test.tsx`, `browser-sessions.test.ts` and `workspace-browser-links.test.tsx` cover the command, refusals, expiry, owner boundaries and stale navigation replies. |
| Website/iPad Browser, Lemma bar and real Life data | `os-l51-browser.spec.ts` verifies the two web destinations, no iframe, and where web searches and Lemma results open. `browser-destination.test.tsx` covers sample-free states, synced sections, safe URLs, retry and account changes. |
| Opening saved links | `browser-destination.test.tsx` checks safe collection and recent links. `browser-open-beside.test.ts` covers both flag states, a blocked popup, modifier and same-origin clicks, and an owner change. `os-l51-browser.spec.ts` opens a signed-in collection link with `popOut` on and off and measures the shared window invocation. |
| More, attention counts and Notebook | `navigation-attention.test.tsx` verifies the named rows and counts, owner and policy boundaries, and partial retry. `notebook.test.tsx` verifies existing notes, the editor and the device Pad link. |
| Long press and keyboard menus | `os-navigation.spec.ts` and `os-l51-dock.test.tsx` exercise real touch, keyboard activation, focus restoration and the first deliberate shortcut tap. |
| Day and Night at 390×844 and 1180×820 | `os-l51-captures.spec.ts` captures both navigation options, More, Notebook and the editor, Browser and its search, Beta Settings, availability routes, shortcut menus and the New tab capacity message. It names the v8 references and the v9 Browser override. |

### Integration

The branch includes OS-L50 from PR #2058, OS-L52's Today bar, OS-L57's external link confirmation and web triage, and the shared Reader test repair from PR #2070. It integrates OS-F5 from PR #2053 at `850ffcc0`. Browser uses the shared Lemma bar with `universalSearch` enabled and the existing Browser search sheet with it off. The adapter uses the original opener for Last tab and the A23 URL opener for addressed links when available. A23 URL support alone does not expose Last tab or atomic New tab. The Browser spec verifies the popup, indexed destination, and restored search on Back with the shared bar enabled.

The first independent review found two regressions. The existing Life browser collection-progress test and a new direct-route test cover the restored bare `/life/browser` route. The dock test reproduces an unsupported New tab reply that arrives after navigation and verifies the shortcut disappears without a stale notification.

The second review found that More counted an example reading-list warning that Life hides on first use. The attention count test compares both demo profiles and verifies the dock and Life row show the count for the current profile.

The updated spec's Android behavior is verified with fake capabilities. Android's installed bridge can continue to omit New tab and return `unsupported` for session discovery. The merge of OS-L49 at `0b8c6cc5` keeps its workspace and Reader link delegation while the Browser adapter uses the same handler for saved links.

Nothing left in the updated OS-L51 scope.
