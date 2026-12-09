## OS-F6 — Money: one review sheet, an answer-first overview, a fast Log sheet and dense Entries

Task: OS-F6 · Agent: codex-C-OS-F6-1

PR: https://github.com/Mymayankyadav/lemma/pull/2059 · Branch: `task/OS-F6-money`

### Bundle order and implementation

1. **OS-L53** was implemented and pushed first in `1c572454ecf3d94c6ead89334ffb4e28388f72b2`: one counted review queue, review/entry sheets and Undo, canonical route redirects, forecast-derived answer strip and chart/day breakdown, Log from every entry point, real confirmation destinations, product-copy cleanup, shared v8 controls and dock clearance. Per-Done evidence is in `OS-L53.md`.
2. **OS-L54** follows in this same PR: dense Entries with local search/filter adapter, daily totals, Edit/Split/Delete and swipe actions with Undo; due-first Bills, weekly in/out and budget pace/drills; reasoned verdict banners on all four specified surfaces and documented Check price slots. Per-Done evidence is in `OS-L54.md`.

All product changes use `v8Look` (default off, enabled by Beta testing in OS-L50). There is no schema, Money engine calculation, rule/permission or package-manifest change. Existing native payment/order confirmation guards remain in force.

### Built against

- Stacked start: OS-L50 #2058, `task/OS-L50-v8-foundation`, initial `7cf9fe4b378663a96c7f4ac94654bb5d370b8f0b`.
- Normal two-parent foundation update: merge `63aa8caa880f3ff174440241afbfa06b677744ae`, containing OS-L50 `174ddf4fa66a213a2e96aa603bc50abf49098711`.
- OS-L50 merged into `main` at `6af24b095c8ff04e70d6c8c76bb26e0453a3cc08`. The published two-parent merge `a177519bcfa19b6c64136754322b8cf9afb8f09b` incorporates it and matches the locally tested tree.
- OS-F5 #2053 / OS-L44: `7464f635aa1a6f5ee3d944f8eb3c20c9cca56316`. The parser and date module are identical at `4a45004c60e78fd25ad406a1087e0b894a0bfbb3`. The adapter uses the published parser when present and keeps local text search while it is unmerged.
- OS-L48 #2056: `19d84ab8c711ec4d045c65fea6362cbcd1785bf8`. The four layouts retain documented slots for `CheckPrice`, whose latest interface takes `mode` and an optional `itemName`.

### Post-merge verification

- `npm run contracts:gen`: passed; generated files unchanged.
- `npm run typecheck` and `VITE_ALLOW_FLAG_OVERRIDES=1 VITE_FLAGS=-v6Shell,-v7Shell npm run build` passed, including the PWA artifact and asset checks.
- `npm test -- --maxWorkers=2` passed **423 tests in 53 files**. The selection covered `tests/unit/money`, the Capture and search privacy tests, the flags test, and the shared v8 ListRow, Sheet, Snackbar and shell tests.
- `node scripts/ci/lint.mjs` passed across **3,301 files**.
- `node tests/mcp/money-ledger.mjs` passed with scratch PGlite, including full classification Undo and replacement split notes and tags.
- `node tests/mcp/money-interactions.mjs` passed with scratch PGlite, including proposal version conflicts, idempotency, and preserving a pending replacement when approval fails.
- `npm run e2e -- tests/e2e/money tests/e2e/os-f6` verified **193 cases across 10 suites** on the production build with the workspace Chromium 156 executable. The parallel run passed 174 cases. The 19 cases that timed out passed with one worker using the same build and test limits. Playwright produced **200 distinct OS-F6 captures**, at 390×844 and 1180×820 in day and night.
- Android device tests not runnable here (no KVM). The Kite and journal browser suites exercise the native bridge with synthetic fixtures.

### Foundation accessibility follow-up

Money section segments use route links with `aria-current`. The v8 foundation supplies scroll controls and keeps the current link visible when available width or text size changes. The section segments still collapse on downward scrolling.

`tests/e2e/v8-foundation.spec.ts` checks masked and revealed amounts in the new Overview figures, Bills summary, Entries day headings and shared row value slots. It also opens the forecast details and checks the selected Invest tab at 320 px and 200% text. All six Money cases and the isolated Life dock retry passed. The focused Money unit rerun passed 88 tests in four files.

Money's sticky bars, tabs and row headings use the foundation stacking tokens. The forecast chart applies hover styling on hover-capable devices and retains visible keyboard focus. The Chromium static style gate passed with the existing limits.

### Independent self-review

Round 1: fresh reviewer on `e6263887c3bca1e5b2542f04fbec4d48ab913b09` against main `8115552cdbc8ef367f2f76d5ac0287bb293ce59d`. Eight findings: missing proposal evidence; inactive ordinary Edit/fake draft approval; volatile delayed writes; dropped split metadata; reservation impact; recurring week totals; missing Saved payees navigation; lost Entries context when cancelling Log.

Fixes use existing audited commands only. The review regression suite and persistent-action suite cover approval evidence/masking, ordinary Edit saving, no false draft approval, complete split preservation, reservation impact, recurring dedup, reload, remaining Undo, retry idempotency and owner isolation. The SQL forward classification and inverse both preserve split notes/tags. The live browser regression verifies non-extractable encryption and one original command after reload; native payee and Log-origin browser regressions cover navigation. Focused unit verification: **5 files / 32 tests passed**. A second fresh reviewer follows the fix push.

Round 2: a new independent reviewer examined `f3521c5a04e8ad2143adec395d50cce6b6619e29` against the same main. Eleven findings were reported. Ten are corrected with regressions: suggestion approval evidence; proposal/suggestion collision; supported nested proposal editors; concurrent proposal edit ordering and recoverable partial failure; Reject on posted review items; live replacement split metadata; live envelope Allowance; duplicate seeded Salary; uncategorised Wishlist hard-rule handling; and the ambiguous browser Undo selector. The remaining finding's misleading completion notice and focused expired Undo are corrected: notices say saved on this device and actions expire at their durable deadline. Its strict immediate-server-write requirement remains the API gap below.

Round 3 (final): a third fresh reviewer examined `c5cbbc004a669e2903b7833dc1bbed2485b8f2c1` against the same main and reported ten blocking findings. Eight are corrected in full: permanent account deletion of the journal; full Split save/Undo annotations; offline Log Undo with no ledger side effect; the fallback Uncategorised choice; purchase-rule cash-impact explanation; actions for inferred recurring bills; Shopping list proof quantity mismatch; and Wishlist hard-cap rationale. The editable-categorisation portion of the ordinary-review-actions finding is also corrected. The two remaining API requirements are listed below. No fourth review was started.

The final-round implementation is in `4a7206fee340f4c7c8610ceaf6301a90e9d73ae2`. Final browser validation also corrected the new capture selector and excluded the shared checkbox from the generic form-label grid rule. Its regression checks retain the square mark and a touch target of at least 48 px.

The live journal now shares the existing Money outbox's owner deletion boundary and non-extractable encryption key. Account changes clear decoded state and timers. Offline Log captures only enter the automatic outbox after Undo expires. Split writes use the authoritative classification version and inverse; live categorisation edits preserve recorded/proposed notes and tags, check owner/version/watermark, and retain a replacement for fresh review if its source changes while it is created. Regression coverage is in `os-f6-entry-edit-preservation`, `os-f6-categorisation-proposal`, `os-f6-pending-changes`, `os-l53-review`, `os-l54-commitments`, `os-l54-verdicts` and `os-f6-live-journal`.

The continuation checked the merged diff against both member specs and `REVIEW.md`. The 25 conflicted foundation files took the versions from `main`. The obsolete `v8-tokens.css` was removed because the merged foundation supplies its roles and tokens in `v8-roles.css`. The local scope check passed on all 81 changed paths.

### PR review follow-up

- Overview and Bills share an owner-scoped read of scheduled obligations, this week's occurrences and active recurring payments. The regression covers 50 historical paid bills, a current bill, a recurring payment, deduplication and weekly totals.
- Entries loads original notes alongside the classified entries in each owner-scoped ledger page. The live-shaped privacy test searches both the original note and the split note and checks for requests, URLs and query-key contents while typing.
- Split uses the sheet footer for Save. The capture tests check the tappable area of the first amount field on initial open, and the classification regressions verify saving and Undo.

### Continuation by `codex-C-OS-F6-5`

The branch includes the four in-scope fixes published on `c29930682bbb4ceff57b4bb7dda40fae92af2c3e`. Browser regressions exercise the shared Bills read past the first page, the private original note and split note, and the first tap in Split across the four viewport and theme combinations. PGlite verifies the capped snapshot, application-role isolation, and the original description before and after replacement.

Three independent self-review rounds covered the complete diff against `main`. The first reproduced the merchant link losing its filter on Log cancel and a live deletion reappearing after leaving Money. The second reproduced loss of the original note on a merchant-only edit and missing spending after Undo reversed a reversal. The third found the restored row type lost during day grouping and a distinct ledger description overwritten when editing the visible split note. All six have fixes and regression coverage.

- The verification build at `8669d566a6dbfcdb95e899581874b46a7bd2e653` passed TypeScript, PWA artifact validation, asset lint, and repository lint. `npm run contracts:gen` left the checkout clean.
- Vitest passed 417 tests in 53 files covering Money, Capture, flags, search privacy, and the shared v8 controls. Both Money SQL suites passed with the repository's pinned PGlite version.
- Playwright passed 103 cases across `tests/e2e/os-f6`, `tests/e2e/money-entry-decisions.spec.ts`, and `tests/e2e/v8-foundation.spec.ts`. The Money matrix produced 200 captures at 390×844 and 1180×820 in day and night. Chromium 156 was available in the workspace. The pinned Playwright browser download returned HTTP 403.
- The static Chromium design check passed with the existing limits. The scope check passed on all 83 changed paths.

### Continuation by `codex-C-OS-F6-6`

Self-review found that an expired categorisation proposal or one with an older watermark could hide the entry's current suggestion. The queue now applies its approval checks to the latest version before hiding another row. Rejecting a stale suggestion also keeps the uncategorised entry available. The second round reproduced an open sheet keeping its Approve button after expiry. The queue now refreshes its rows and controls at each proposal deadline. Four new `os-l53-review.test.tsx` regressions fail before their fixes and pass with them.

The authenticated SQL recheck confirmed that a terminal proposal decision cannot be undone through `money_command` and a pending bank debit cannot be posted or reversed through that API. The two server changes below still require Control to update Scope or provide the commands upstream.

The same SQL review reproduced loss of existing split notes and tags when accepting a category suggestion. The queue now prevents that command from overwriting recorded details. It opens the full editor for a proposal and offers the ledger entry link for a suggestion. The last self-review verified that the linked category editor needed the same protection and that older suggestions needed a lookup beyond the 50-entry snapshot. Both paths have regression coverage. The category suggestion command still needs complete, version-checked splits and an inverse as part of the server work below.

### Continuation by `codex-C-OS-F6-7`

Self-review found that Replace from the v8 entry detail could discard splits and the original ledger description. The page now runs the same owner-scoped read and preservation checks as the Edit sheet. The replacement-page case in `os-f6-entry-edit-preservation.test.tsx` failed before the fix and verifies the complete payload afterward.

### Continuation by `codex-C-OS-F6-8`

The review journal now compares the persisted encrypted record before a tab can claim or cancel a change. A cancelling tab and a sending tab cannot both succeed on the same record. A tab that observes another tab's active send reads that record until it settles, then refreshes the queue and updates the pending card. If the claim stays unchanged for 30 seconds, it offers an explicit retry with the original operation ID. Local regressions cover both race orders, cleanup after a successful send and idempotent replay after the sender disappears. Chromium IndexedDB probes verified that a successful Undo produces no Money command and that a conflict reaches both tabs with one command.

The Entries adapter uses the upstream `parseMoneyIntent` export. It passes the current ledger date to the shared parser and translates its activity intent to local category, date, payee and amount filters. The fallback stays local while OS-F5 is unmerged. The adapter regression tests use the published result shape, including the date and amount queries in the spec.

The authenticated SQL review also reproduced loss of a concurrent classification edit during Replace. The Money command checks the entry version, while a classification-only edit advances a different version. Exact protection requires the replacement command to check the classification version in the same write.

### Continuation by `codex-C-OS-F6-9`

A deferred bill payment used to leave the cached Bills view unchanged when the journal finished outside Money. The journal now marks inactive Money reads stale without fetching them in the background. Bills waits for the current commitments read before offering payment actions, including when the local date rolls over. `os-f6-live-journal.spec.ts` holds the reads open in both cases and verifies that the old Mark paid action stays hidden and the paid row and weekly total refresh after one write. The Check price slots record the latest unmerged component interface.

### Notes for Control

- Terminal proposal decisions reach the server after the five-second cancellation window. Immediate Approve and Reject with exact Undo require a version-checked inverse that restores the proposal and its financial effects.
- Pending bank evidence needs an audited, version-checked Approve, Edit and Reject command with Undo that resolves the original entry and preserves a single ledger debit. Current matching commands link to entries already posted.
- Category suggestion acceptance needs a single server command that retains existing splits, notes and tags and supports an audited Undo of the classification and suggestion status.
- Entry replacement needs an atomic server check of both the original entry and classification versions so a concurrent split edit cannot be overwritten.
- The task workflow checks covered Money unit tests, the Playwright behavior and capture matrix, and the ledger and proposal SQL suites. The repository's `pr-gate` runs the affected unit and Chromium checks, and its SQL job discovers both Money suites through `tests/mcp/sql/money.mjs`. Main CI runs the full browser suite. The scope check confirms that the diff contains no workflow files.
