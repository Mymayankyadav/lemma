## OS-F6 — Money: one review sheet, an answer-first overview, a fast Log sheet and dense Entries

Task: OS-F6 · Agent: chat-313383#7ous

PR: https://github.com/Mymayankyadav/lemma/pull/2059 · Branch: `task/OS-F6-money`

### Bundle order and implementation

1. **OS-L53** was implemented and pushed first in `1c572454ecf3d94c6ead89334ffb4e28388f72b2`: one counted review queue, review/entry sheets and Undo, canonical route redirects, forecast-derived answer strip and chart/day breakdown, Log from every entry point, real confirmation destinations, product-copy cleanup, shared v8 controls and dock clearance. Per-Done evidence is in `OS-L53.md`.
2. **OS-L54** follows in this same PR: dense Entries with local search/filter adapter, daily totals, Edit/Split/Delete and swipe actions with Undo; due-first Bills, weekly in/out and budget pace/drills; reasoned verdict banners on all four specified surfaces and documented Check price slots. Per-Done evidence is in `OS-L54.md`.

All product changes use `v8Look` (default off, enabled by Beta testing in OS-L50). There is no schema, Money engine calculation, rule/permission or package-manifest change. Existing native payment/order confirmation guards remain in force.

### Built against

- Stacked start: OS-L50 #2058, `task/OS-L50-v8-foundation`, initial `7cf9fe4b378663a96c7f4ac94654bb5d370b8f0b`.
- Normal two-parent foundation update: merge `63aa8caa880f3ff174440241afbfa06b677744ae`, containing OS-L50 `174ddf4fa66a213a2e96aa603bc50abf49098711`.
- OS-F5 #2053 / OS-L44: `9faa732889405e94c6f681b1eea217e16192b463` (no Money parser yet). Entries retains the existing text behavior with one tested optional parser adapter, as the spec directs.
- OS-L48 #2056: `f5bae8e3bb9b1722b1653a4bd2f1411f62d8176a` (claim only). Check price has four documented insertion slots; no placeholder executable action was added.

### Verification

- `npm run contracts:gen`: passed; generated files unchanged.
- `npm run typecheck`: passed.
- `npm run build`: passed, including PWA release artifact and asset lint checks.
- `npx vitest run tests/unit/money tests/unit/v7/n302-capture-menu.test.tsx tests/unit/v7/os-l53-capture-menu.test.tsx tests/unit/v7/search-privacy.test.tsx`: **48 files, 383 tests passed** after the round-three corrections.
- `node scripts/ci/lint.mjs`: **3,300 files passed**.
- `PGLITE_MODULE=<scratch PGlite module> node tests/mcp/money-ledger.mjs`: passed, including full classification Undo restoration and edited replacement preservation of split notes/tags.
- `PGLITE_MODULE=<scratch PGlite module> node tests/mcp/money-interactions.mjs`: passed, including the real proposal conflict guard, one-effect idempotency, and final approval failure retaining the pending replacement.
- Chromium: **185 distinct cases verified**, including **134 flag-off cases and 51 v8 cases**. The full eight-suite run passed 181 cases and found four overly strict label locators in the new live-editor captures; all four passed after switching to their accessible role/name. The final rebuilt application then passed all **10 affected review/editor/journal cases** after preserving the foundation checkbox layout. The browser evidence includes **200 distinct Money captures** at 390×844 and 1180×820, in day and night.
- The standard Chromium download failed with HTTP 403. A separate scratch-only Chromium 158 executable runs Playwright successfully. No repository dependency or test assertion was changed to accommodate it. Synthetic native fixtures render Kite without sending a payment/order command.

### Independent self-review

Round 1: fresh reviewer on `e6263887c3bca1e5b2542f04fbec4d48ab913b09` against main `8115552cdbc8ef367f2f76d5ac0287bb293ce59d`. Eight findings: missing proposal evidence; inactive ordinary Edit/fake draft approval; volatile delayed writes; dropped split metadata; reservation impact; recurring week totals; missing Saved payees navigation; lost Entries context when cancelling Log.

Fixes use existing audited commands only. The review regression suite and persistent-action suite cover approval evidence/masking, ordinary Edit saving, no false draft approval, complete split preservation, reservation impact, recurring dedup, reload, remaining Undo, retry idempotency and owner isolation. The SQL forward classification and inverse both preserve split notes/tags. The live browser regression verifies non-extractable encryption and one original command after reload; native payee and Log-origin browser regressions cover navigation. Focused unit verification: **5 files / 32 tests passed**. A second fresh reviewer follows the fix push.

Round 2: a new independent reviewer examined `f3521c5a04e8ad2143adec395d50cce6b6619e29` against the same main. Eleven findings were reported. Ten are corrected with regressions: suggestion approval evidence; proposal/suggestion collision; supported nested proposal editors; concurrent proposal edit ordering and recoverable partial failure; Reject on posted review items; live replacement split metadata; live envelope Allowance; duplicate seeded Salary; uncategorised Wishlist hard-rule handling; and the ambiguous browser Undo selector. The remaining finding's misleading completion notice and focused expired Undo are corrected: notices say saved on this device and actions expire at their durable deadline. Its strict immediate-server-write requirement remains the API gap below.

Round 3 (final): a third fresh reviewer examined `c5cbbc004a669e2903b7833dc1bbed2485b8f2c1` against the same main and reported ten blocking findings. Eight are corrected in full: permanent account deletion of the journal; full Split save/Undo annotations; offline Log Undo with no ledger side effect; the fallback Uncategorised choice; purchase-rule cash-impact explanation; actions for inferred recurring bills; Shopping list proof quantity mismatch; and Wishlist hard-cap rationale. The editable-categorisation portion of the ordinary-review-actions finding is also corrected. The two remaining API requirements are listed below. No fourth review was started.

The final-round implementation is in `4a7206fee340f4c7c8610ceaf6301a90e9d73ae2`. Final browser validation also corrected the new capture selector and excluded the shared checkbox from the generic form-label grid rule. Its regression checks retain the square mark and a touch target of at least 48 px.

The live journal now shares the existing Money outbox's owner deletion boundary and non-extractable encryption key. Account changes clear decoded state and timers. Offline Log captures only enter the automatic outbox after Undo expires. Split writes use the authoritative classification version and inverse; live categorisation edits preserve recorded/proposed notes and tags, check owner/version/watermark, and retain a replacement for fresh review if its source changes while it is created. Regression coverage is in `os-f6-entry-edit-preservation`, `os-f6-categorisation-proposal`, `os-f6-pending-changes`, `os-l53-review`, `os-l54-commitments`, `os-l54-verdicts` and `os-f6-live-journal`.

### Status

Both members have been built in this one PR, all three independent review rounds are complete, and final production/browser validation has finished. **Exact open Done gaps / Notes for Control:** terminal decisions and bills are durably accepted locally, then written after their five-second Undo expiry. The current APIs have no inverse that can satisfy both an immediate server write and exact Undo. Source-pending bank facts also cannot be posted/discarded by the available commands, so Approve is disabled and Later does not claim rejection. These limitations require a Control decision or backend work outside the task scope; no unsupported command, hidden double debit or out-of-scope backend change is used. The stacked base remains unmerged at the latest check (OS-L50 head `440bbc7df4be5814133e3f58526cdc52b57ed70a`), so the PR has no `ready` label or Ready comment.

Continuation after #2058 merges: fetch main, merge `origin/main` into this branch without rebase or force-push, resolve any conflicts, rerun the required checks, push, then post Ready in the Builder format. Both members and the three-round review history stay in this PR.

Waiting for base: #2058
