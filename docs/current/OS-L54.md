## OS-L54 — Dense Entries, local search, due-first Bills and verdicts

Task: OS-F6 · Member: OS-L54 · Agent: chat-313383#7ous

Built after OS-L53 in the same OS-F6 PR. All new Money presentation uses the existing default-off, Beta-on `v8Look` flag. The existing ledger, forecast calculations, tables and payment permissions are unchanged.

### What changed and Done evidence

| Done | Implementation | Verification |
| --- | --- | --- |
| Dense Entries | `V8Entries` uses two-line foundation `ListRow`s with tabular, right-aligned amounts, sticky day headings and day/period totals. Account, category and date filters are chips. The existing entry editor and split form open in foundation sheets; Edit, Split and Delete are available from the row menu and swipe strip. | `os-l54-entries.test.tsx` covers filtering, totals, masking and immutable Delete/Undo; `os-f6-money.spec.ts` covers search/chips, menus, swipes, editors and their four viewport/theme combinations. |
| Delete with Undo | Delete removes the row immediately and keeps owner/session-scoped optimistic state across navigation and reload, backed by the durable intent journal. The original versioned ledger reversal is submitted only after the five-second Undo window; Undo cancels that write and restores the row. Conflicts restore the row and refresh existing data. | The Entries unit regression navigates away and back before Undo, and verifies that expiry creates the existing immutable reversal. |
| On-device search | `entrySearchAdapter.ts` adapts OS-L44's `parseMoneyIntent(query, today)` activity results to ledger filters. The existing bounded merchant and note matching handles plain words and works before the parser merges. Text, account and category chips, and parsed filters run on-device against the loaded ledger window. Typed words and parsed private text stay out of URLs, query keys and requests. | Adapter-present/absent tests and equivalent-filter examples in `os-l54-entries.test.tsx`; `tests/unit/v7/search-privacy.test.tsx` records calls after loading and checks that typing makes no network request. The E2E test also records requests and checks the URL. |
| Bills need attention first | Manual obligations due within seven days, including overdue bills, lead the screen. Mark paid and both swipe actions share an immediate optimistic state and a five-second cancellable versioned write. The next-seven-days panel includes scheduled income/outgoings and active recurring occurrences, deduplicating explicit paid, skipped or scheduled occurrences. Recurring and other commitments follow. | `os-l54-commitments.test.tsx` covers grouping and totals, Mark paid/Undo, actual swipe gestures, account/version boundaries and masking. |
| Budget pace and Entries drill-in | Envelopes compare the existing spent amount against elapsed time in their existing fixed or recurring period. Tapping a category opens Entries with its exact category and date range in router state. No private query is placed in the URL. | Fixed and recurring period calculations and real router-state navigation in `os-l54-commitments.test.tsx`; responsive `money-budgets` captures. |
| Verdict banners and Check price layout | Decisions journal/detail, Wishlist, Shopping list and Kite basket show Buy/Wait/Skip with the existing proof or purchase evaluator's reason. Known prices use current policy/envelope inputs; missing-price shopping items retain the evaluator's Wait result. A basket retains its accepted-plan, fresh-proof and native handoff guards. Each layout has an OS-L48 slot. | `os-l54-verdicts.test.tsx` and existing `handoff-recovery.test.tsx`; `os-f6-kite.spec.ts` uses synthetic signed-in/native fixtures and asserts that rendering does not call a Money mutation or launch a provider. |
| Touch targets and dock clearance | The new rows, chips, row menus and sheets use OS-L50 components. Money controls and portal forms have 48 px targets. Ledger, bill actions and form actions reserve the dock safe area. | The E2E matrix checks page overflow at 390×844 and 1180×820 in day and night. Captures include the entry menu, edit/split sheets and filter sheet, Bills, Budgets and all verdict surfaces. |

### Parallel dependencies

- **OS-L50 #2058:** started at `7cf9fe4b378663a96c7f4ac94654bb5d370b8f0b`; merged the base's subsequent fixes at `174ddf4fa66a213a2e96aa603bc50abf49098711` with a normal two-parent merge.
- **OS-F5 #2053 / OS-L44:** verified on pre-merge head `7e6e8c708343fb0dce95b63d88cb9edcac87cf4b` and merged main `850ffcc092d44ad5622c7ebbed2a7c9dd3a1e7df`. The adapter imports `parseMoneyIntent(query, today)` and applies its activity intent to local ledger filters. `os-l54-entries.test.tsx` checks `food in November`, the strict amount threshold in `over 500 last week`, plain `chai`, the text fallback with no parser, and payee matching. `search-privacy.test.tsx` exercises the merged parser through the live Entries view.
- **OS-L48 #2056:** inspected `47d6485ced3a70c847b3d51ec4d14c3d635fa671`. The unmerged PR exposes `CheckPrice` from `PriceCheck.tsx` with `mode` and an optional `itemName`. Supply `itemName` from a dedicated product-name field or leave it unset for the user to enter a name in the chooser. The four `data-money-check-price-slot` markers identify its locations beside the verdicts in Decisions, Wishlist, Shopping list and Kite basket.

### Design and verification

Read the control v9 review and the v8 `money-spend`, `money-entry*`, `money-bills`, `money-budgets`, `money-decision`, `money-wishlist`, `money-shopping-list` and `money-kite-basket` families on `assets-v9`. The v9 fixes take precedence. The existing five legacy Money browser suites explicitly select `-v8Look`, leaving their assertions unchanged.

Targeted Entries/privacy, Bills/Budgets, verdict and handoff unit tests pass. The bundle's completed test results, 200 distinct Money captures and all three independent self-review rounds are recorded in `docs/current/OS-F6.md` and the PR body.

### Status

The Check price slots follow the spec's unmerged-dependency behavior. Round 1 added durable Delete/Mark paid recovery and fixed recurring week totals. Round 2 reads complete owner-scoped classification metadata before replacing an edited live entry, preserving split notes and tags. Editing the amount or category requires preserving a multi-part classification. Unit UI and ledger SQL regressions verify the saved replacement. Bills respect the existing monthly date anchors and count the shipped demo's legacy unlinked salary occurrence once, while retaining separate identically named live obligations. Both cases have regressions.

Round 3 extends the complete classification read to Split and its inverse, using the classification's own version. Notes/tags are retained on edited parts and restored in full on Undo. The fallback Uncategorised choice resolves the canonical category instead of retaining the previous one. `os-f6-entry-edit-preservation.test.tsx` exercises both paths, including stale versions and an account change.

An active manual recurring expense due in the next seven days now appears in Needs you even without an explicit obligation. Mark paid/Skip durably create that occurrence and apply its status; partial failure resumes only the unfinished original command. Live uses the existing series link, and demo uses a stable occurrence ID because its older command omits that link. The rendered action, Undo and retry tests use the existing demo API. Purchase-only reserve policy review keeps the cash forecast unchanged. Shopping list does not reuse title-only proof for an unverified quantity/total, and Wishlist passes actual safe-to-spend and the separate owner-rule block into the existing evaluator.

The Bill API exposes no transition from paid or skipped back to scheduled. The app saves the intent immediately on the device and sends the exact versioned command after Undo expires. [The bundle note](OS-F6.md) records all three independent review rounds and their verification.

The journal marks cached Money reads stale when a write settles after leaving Money. Bills waits for current commitments before showing due actions or weekly totals, including after midnight when the next day's query has no cached result. `os-f6-live-journal.spec.ts` holds the refresh open in both cases and checks that the old Mark paid action stays hidden. The paid row and weekly out total update after one live-shaped write.

The PR review follow-up makes the original entry note searchable locally alongside its split note, reads due bills beyond the historical snapshot, and moves Save split to the sheet footer. The privacy, commitments and responsive Entries tests cover these paths. OS-L50 is merged into `main` and the bundle branch includes it.

With the Lemma bar enabled, the Entries toolbar search still focuses the local field. Ctrl+K opens the Lemma bar in Money scope. `os-f6-money.spec.ts` checks both entry points and exercises category, amount and plain text queries alongside the existing filter chips.

The continuation verifies the Entries and Bills reads in a live-shaped browser session and checks the existing RLS policies in PGlite. The browser checks the second page of commitments and taps the first Split amount field in both themes and viewport sizes. A successful reversal stays hidden from cached Entries when its Undo window expires on another screen. `os-f6-live-journal.spec.ts` checks that returning to Entries after a single reversal keeps the original row hidden.

Live replacement reads the original ledger description and the complete split classification. A note edit updates the field the editor showed, and unrelated edits preserve both. The unit and browser regressions and `money-interactions.mjs` verify that “January deposit” survives a merchant correction or a change to its distinct “Apartment” split note.

The v8 entry detail’s Replace page now uses the same preservation checks as the Entries Edit sheet. `os-f6-entry-edit-preservation.test.tsx` verifies that a merchant-only change from that page keeps the original ledger description and both splits, including their notes and tags.

An authenticated PGlite reproduction showed that replacing an entry can overwrite a newer split note when a concurrent edit advances only the classification version. Control assigned the atomic version check to a separate core bug. [Issue #2077](https://github.com/Mymayankyadav/lemma/issues/2077)

Entries counts a movement restored by reversing a reversal on its new posting date. Restored transfers stay out of spending totals. Historical links outside the loaded date window provide context for the current posting, and the linked audit records remain available. The Entries unit test checks the totals and filters. Both browser suites cover reversal Undo, the audit link, and a restored live debit with an older original.

Entries uses the app's normal cache refresh policy for its loaded ledger window. The browser regression returns to Money after a ledger entry arrives from another session and checks that the entry appears. Searches still run locally against the loaded window.
