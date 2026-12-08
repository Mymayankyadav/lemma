## OS-L44 · Lemma bar search engine and overlay

Agent `chat-701220#mp5e`. This is the second member of OS-F5.

### Engine

The bar recognises HTTP(S) addresses and bare hosts using the OS-L39 rule, slash commands, scope prefixes, safe calculations, and Money intent. It reads cash balances, safe-to-spend estimates, upcoming bills, posted spending and income, and the last matching payment from the existing Money snapshot. The deterministic Money parser resolves named months, rolling periods, and civil dates. Known Diwali dates come from the published central government calendars for [2025](https://mepz.gov.in/wp-content/uploads/2025/02/Holidayslist_2025.pdf) and [2026](https://cag.gov.in/en/pages/single/page-defence-new-delhi-holidaylist). A live snapshot with an incomplete period labels an expense or income total as a subtotal from the available entries. Category totals count the matching portions of split entries. Affordability opens the existing purchase check with the price and item in its draft.

The account index and optional phone providers run in parallel, with deadlines of 250 ms for the account index, 50 ms for phone browser matches and 300 ms for suggestions. The provider engine cancels obsolete and out-of-budget work. Address, command, answer and Money rows are computed on the client. The ordinary-text Web option is ready immediately for Ctrl+Enter. Its initial display merges with a fast account result or waits up to 50 ms so early relevant results can rank above it on the website. On compatible phones Web leads for general text, and an exact account title leads when it arrives in the initial result set. The engine fixes intent rows at the top, adds the exact-title, recency and prior-open scores, and orders groups by their best match. Once that order is visible, later matches append below it while Ask stays last. Saved links from the account and phone publish together as one group.

Calculations use `compileExpression` from the Reader’s safe maths parser. The answer provider also handles percentages, static unit conversions, civil dates and compound durations. A date answer can create a deadline through the existing API. Its snackbar Undo removes the version that the command created.

The command registry accepts additional definitions from feature modules. `/task` creates a task, `/note` saves text as a quick capture, `/timer` starts a timed Focus entry, and `/log` records a Money ledger entry using the selected account from the preview. Undo removes the created task or capture, discards the timer, or reverses the ledger entry. `/review` opens a current round or starts a new one, which Undo abandons while it is untouched. `/read` resumes the last book or opens the Reader library, and `/settings` opens a settings section. Undo returns a navigation action to its prior page while that destination is still current. A change of account invalidates a pending command or its Undo.

### Search privacy

The engine classifies Money queries before contacting the index or optional phone providers. Money scope, deterministic financial phrases and local matches to Money items stay on the device. The same guard covers explicit Web and Ask actions. The existing snapshot fetch carries no search text. The Money lock suppresses Money results, and hidden amounts are masked in their visible and accessible labels. The decision check receives its draft through app navigation state. This covers S-14. Only a selected non-Money Ask sends a prompt to Claude, using the entered query alone.

Search recents, pins and open counts are scoped to the current account or demo profile on the device. Money results, raw query actions and executable command previews are excluded from that history. Clear search history removes the current account’s recents, pins and counts, including both prior recents formats.

### Engine verification

| Done area | Automated evidence |
| --- | --- |
| Address, scope, command, Money and calculation intent | `tests/unit/search/intent-answers.test.ts` |
| Arithmetic, unit conversions, durations and civil dates | `tests/unit/search/intent-answers.test.ts` |
| Money period and payee matching, category splits, facts, truncated totals, amount masking and affordability | `tests/unit/search/money-search.test.ts` |
| Parallel deadlines, early and late rows, ranking, unified saved links and S-14 | `tests/unit/search/engine-history.test.ts` and `tests/unit/v7/search-privacy.test.tsx` |
| Reversible commands and extension registry | `tests/unit/search/commands.test.ts` exercises the demo data APIs for task, note, timer, ledger, review and deadline creation, Reader and Settings navigation, and the account boundary |
| Owner-scoped recents and pins, open counts, history clearing and validation of stored rows | `tests/unit/search/engine-history.test.ts` |

### Overlay, flags and settings

`universalSearch` defaults to false, is true in `betaDefaults`, and switches `SearchSheet` to the new component only when enabled. The existing search implementation stays intact for the disabled flag. The same shell event and Ctrl/Cmd+K open a full-screen phone overlay or a centred 640 px wide-screen panel. Money-route openers retain their scoped chip; selecting All clears it, including a typed scope prefix.

The field retains combobox/listbox semantics, announces each group and its total, and places answer rows first. Rows are 56 px tall, groups initially show four rows and expand in place, and the active option follows its identity through late results. Arrow keys and Enter open a result; Alt+Enter uses the ordinary browser until OS-L48; Ctrl+Enter uses the typed query rather than a suggestion; Tab visits the scope chips; the first Escape closes the bar. The phone action key is Go for addresses and Search otherwise. Back restores the query, scope, selection and expanded groups. The empty state shows device recents/pins, a true review-due or study-path suggestion and the hint line. Long-press pins an eligible result. Settings › Privacy clears recents, pins and counts.

| Overlay Done area | Evidence |
| --- | --- |
| Default off, beta on, explicit off override | `tests/unit/flags.test.ts` |
| Flag-off search preserved; URL/answer ordering; Enter/Alt+Enter/Ctrl+Enter; website fallback | `tests/unit/v7/search-browser.test.tsx`, including the retained OS-L39 cases |
| Group counts, four-row expansion, stable selection, idle guidance, long-press pinning and clear history | `tests/unit/v7/lemma-bar.test.tsx` |
| Money RPC/native/web exclusion, snapshot-load race, masking, lock changes and clearing the scope | `tests/unit/v7/search-privacy.test.tsx` |
| Phone/desktop open, type, group, Tab, Escape, Back, row geometry and Day/Night captures | `tests/e2e/os-f5-lemma-bar.spec.ts`, at 390×844 and 1180×820; the theme captures attach PNGs for visual review and preserve approved goldens |

The final bundle selection passes 374 tests across 36 files, including the engine, overlay, privacy, phone, shortcut and adjacent regression suites. Type checking, the production build (including PWA and asset checks), and lint pass. All nine selected Playwright tests are discovered successfully, but cannot execute here: the browser binary is absent, the bundled system Chromium launcher points to an absent binary, and the Playwright download endpoint returned HTTP 403. The UI and screenshot suites are recorded for CI rather than retried locally.

Independent self-review repairs use the full deterministic Money grammar before any provider starts; the privacy suite includes alternate supported phrases and disabled, locked and pending snapshots. The actual Spend route's click and Ctrl/Cmd+K now open the scoped bar with the flag on, and retain Search entries when it is off. Successful commands close the modal before exposing the app's Undo action. A newly started review is abandoned by the existing live API (or removed from the separate demo store); an optimistic version check preserves subsequent review progress.

`tests/unit/v7/lemma-bar-actions.test.tsx` mounts the real shell and Money page and exercises the real task, note, ledger and deadline APIs through the visible Undo button. Its nine tests pass; `commands.test.ts`, `intent-answers.test.ts`, the extended privacy suite and flags tests pass too. A phone Playwright regression covers the Spend opener and reachable Undo. Task edits in the shell and flags were placed in separate sections from the new v8 changes; a three-way content check against main preserves both without a merge commit or unrelated dependency changes.

The second review added regressions for financial hostnames and currency symbols in valid addresses, signed matching ledger amounts before calculator handling, and a failed initial Money fetch. Valid addresses retain Go outside explicit Money scope. Matching amounts remain private and masked; ordinary arithmetic still works. When enabled Money is locked or unavailable, external search waits for local classification and the bar explains how to unlock or retry; explicit on-device Browser scopes remain available. Date answers preserve the sign for past-until and future-since calculations and do not offer a past-until deadline action. The parser, mounted privacy/browser tests and actual Undo regression pass after these changes.

The third and final review fixed raw local Money matching independently of display masking, including `125 /-` notation. Returned labels and accessible text stay masked, and all amount forms recognized by the existing masker are reserved as Money before provider dispatch. Mounted regressions cover a matching note with amounts both hidden and revealed, bare amount notation and blocked Ctrl+Enter. Selecting a chip now removes any recognized textual prefix, including `@money` on a Money opener and `@all` on an All opener. Those new cases failed before their fixes and pass afterwards. The phone overlay's intermediate wrapper now participates in flex sizing, constraining the results pane; a Playwright regression expands 20 pinned rows, asserts an actual scroll range, scrolls to the last result, and checks that the footer stays in the viewport. Browser execution of this geometry check remains for CI.

Nothing left in OS-L44 implementation. Browser execution and visual capture verification remain for CI because this environment has no runnable browser.
