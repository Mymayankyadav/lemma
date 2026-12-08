## OS-L54 — Dense Entries, local search, due-first Bills and verdicts

Task: OS-F6 · Member: OS-L54 · Agent: chat-313383#7ous

Built after OS-L53 in the same OS-F6 PR. All new Money presentation uses the existing default-off, Beta-on `v8Look` flag. The existing ledger, forecast calculations, tables and payment permissions are unchanged.

### What changed and Done evidence

| Done | Implementation | Verification |
| --- | --- | --- |
| Dense Entries | `V8Entries` uses two-line foundation `ListRow`s with tabular, right-aligned amounts, sticky day headings and day/period totals. Account, category and date filters are chips. The existing entry editor and split form open in foundation sheets; Edit, Split and Delete are available from the row menu and swipe strip. | `os-l54-entries.test.tsx` covers filtering, totals, masking and immutable Delete/Undo; `os-f6-money.spec.ts` covers search/chips, menus, swipes, editors and their four viewport/theme combinations. |
| Delete with Undo | Delete removes the row immediately and keeps owner/session-scoped optimistic state across navigation and reload, backed by the durable intent journal. The original versioned ledger reversal is submitted only after the five-second Undo window; Undo cancels that write and restores the row. Conflicts restore the row and refresh existing data. | The Entries unit regression navigates away and back before Undo, and verifies that expiry creates the existing immutable reversal. |
| On-device search | `entrySearchAdapter.ts` is the only OS-L44 integration seam. An available `parseMoneyEntryFilters` function produces structured filters. Without it, the existing bounded merchant/note text matching remains available. Text, account/category chips and parsed filters are applied on-device to a bounded ledger window. Neither the typed words nor parsed private text enter a URL, query key or request. | Adapter-present/absent tests and equivalent-filter examples in `os-l54-entries.test.tsx`; `tests/unit/v7/search-privacy.test.tsx` records calls after loading and proves typing makes no network request; the E2E test also records requests and checks the URL. |
| Bills need attention first | Manual obligations due within seven days, including overdue bills, lead the screen. Mark paid and both swipe actions share an immediate optimistic state and a five-second cancellable versioned write. The next-seven-days panel includes scheduled income/outgoings and active recurring occurrences, deduplicating explicit paid, skipped or scheduled occurrences. Recurring and other commitments follow. | `os-l54-commitments.test.tsx` covers grouping and totals, Mark paid/Undo, actual swipe gestures, account/version boundaries and masking. |
| Budget pace and Entries drill-in | Envelopes compare the existing spent amount against elapsed time in their existing fixed or recurring period. Tapping a category opens Entries with its exact category and date range in router state. No private query is placed in the URL. | Fixed and recurring period calculations and real router-state navigation in `os-l54-commitments.test.tsx`; responsive `money-budgets` captures. |
| Verdict banners and Check price layout | Decisions journal/detail, Wishlist, Shopping list and Kite basket show Buy/Wait/Skip with the existing proof or purchase evaluator's reason. Known prices use current policy/envelope inputs; missing-price shopping items retain the evaluator's Wait result. A basket retains its accepted-plan, fresh-proof and native handoff guards. Each layout has an OS-L48 slot. | `os-l54-verdicts.test.tsx` and existing `handoff-recovery.test.tsx`; `os-f6-kite.spec.ts` uses synthetic signed-in/native fixtures and asserts that rendering does not call a Money mutation or launch a provider. |
| Touch targets and dock clearance | The new rows, chips, row menus and sheets use OS-L50 components. Money controls and portal forms have 48 px targets. Ledger, bill actions and form actions reserve the dock safe area. | The E2E matrix checks page overflow at 390×844 and 1180×820 in day and night. Captures include the entry menu, edit/split sheets and filter sheet, Bills, Budgets and all verdict surfaces. |

### Parallel dependencies

- **OS-L50 #2058:** started at `7cf9fe4b378663a96c7f4ac94654bb5d370b8f0b`; merged the base's subsequent fixes at `174ddf4fa66a213a2e96aa603bc50abf49098711` with a normal two-parent merge.
- **OS-F5 #2053 / OS-L44:** inspected `9faa732889405e94c6f681b1eea217e16192b463`. This head has the search index work but no Money parser. Per the explicit parallel-build instruction, Entries keeps the existing text behavior until the parser lands. The single adapter documents its optional function contract and tests both availability states.
- **OS-L48 #2056:** inspected `f5bae8e3bb9b1722b1653a4bd2f1411f62d8176a`, which contains its task claim and no Check price component. The documented insertion points are `data-money-check-price-slot="decision|wishlist|shopping-list|kite-basket"`; they are adjacent to each verdict. There is no placeholder payment or browser action.

### Design and verification

Read the control v9 review and the v8 `money-spend`, `money-entry*`, `money-bills`, `money-budgets`, `money-decision`, `money-wishlist`, `money-shopping-list` and `money-kite-basket` families on `assets-v9`. The v9 fixes take precedence. The existing five legacy Money browser suites explicitly select `-v8Look`, leaving their assertions unchanged.

Targeted Entries/privacy, Bills/Budgets, verdict and handoff unit tests pass. The bundle's consolidated test results, captures and fresh independent self-review are recorded in `docs/current/OS-F6.md` and the PR body when verification finishes.

### Status

The optional parser and Check price integration follow the spec's explicit unmerged-dependency behavior. Round 1 added durable Delete/Mark paid recovery and fixed recurring week totals. Round 2 reads complete owner-scoped classification metadata before replacing an edited live entry, preserving all split notes/tags; a multi-part classification cannot be silently collapsed by an amount/category change. Unit UI and actual ledger SQL regressions verify the saved replacement. Bills now respect the existing monthly date anchors and count the shipped demo's legacy unlinked salary occurrence once, while retaining separate identically named live obligations. Both cases have regressions.

The current Bill API exposes no transition from paid/skipped back to scheduled: its intent is saved immediately on the device, and the exact versioned command is sent after Undo expires. Full-bundle verification and fresh independent review continue; the stacked-base Ready rule remains in force.
