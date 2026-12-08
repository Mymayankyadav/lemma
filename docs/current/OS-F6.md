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

### Verification so far

- `npm run contracts:gen`: passed; generated files unchanged.
- `npm run typecheck`: passed.
- `npm run build`: passed, including PWA release artifact and asset lint checks.
- `npx vitest run tests/unit/money tests/unit/v7/n302-capture-menu.test.tsx tests/unit/v7/os-l53-capture-menu.test.tsx tests/unit/v7/search-privacy.test.tsx`: **47 files, 365 tests passed** after the round-two corrections.
- `node scripts/ci/lint.mjs`: **3,297 files passed**.
- `PGLITE_MODULE=<scratch PGlite module> node tests/mcp/money-ledger.mjs`: passed, including full classification Undo restoration and edited replacement preservation of split notes/tags.
- `PGLITE_MODULE=<scratch PGlite module> node tests/mcp/money-interactions.mjs`: passed, including the real proposal conflict guard, one-effect idempotency, and final approval failure retaining the pending replacement.
- Chromium: retired redirects; actual Log Save/Undo from Overview/Capture; Money click/Ctrl+K search scope; every canonical product-copy case; Entries local search/chips; Edit/Split/swipe/Delete Undo; and the synthetic signed-in Kite basket render all pass. Initial phone overview/review/Log captures pass. The complete responsive matrix plus five unchanged flag-off Money suites passed: **177 browser tests** on the first review head. The reviewed fixes are being rerun before completion.
- The standard Chromium download failed with HTTP 403. A separate scratch-only Chromium 158 executable runs Playwright successfully. No repository dependency or test assertion was changed to accommodate it. Synthetic native fixtures render Kite without sending a payment/order command.

### Independent self-review

Round 1: fresh reviewer on `e6263887c3bca1e5b2542f04fbec4d48ab913b09` against main `8115552cdbc8ef367f2f76d5ac0287bb293ce59d`. Eight findings: missing proposal evidence; inactive ordinary Edit/fake draft approval; volatile delayed writes; dropped split metadata; reservation impact; recurring week totals; missing Saved payees navigation; lost Entries context when cancelling Log.

Fixes use existing audited commands only. The review regression suite and persistent-action suite cover approval evidence/masking, ordinary Edit saving, no false draft approval, complete split preservation, reservation impact, recurring dedup, reload, remaining Undo, retry idempotency and owner isolation. The SQL forward classification and inverse both preserve split notes/tags. The live browser regression verifies non-extractable encryption and one original command after reload; native payee and Log-origin browser regressions cover navigation. Focused unit verification: **5 files / 32 tests passed**. A second fresh reviewer follows the fix push.

Round 2: a new independent reviewer examined `f3521c5a04e8ad2143adec395d50cce6b6619e29` against the same main. Eleven findings were reported. Ten are corrected with regressions: suggestion approval evidence; proposal/suggestion collision; supported nested proposal editors; concurrent proposal edit ordering and recoverable partial failure; Reject on posted review items; live replacement split metadata; live envelope Allowance; duplicate seeded Salary; uncategorised Wishlist hard-rule handling; and the ambiguous browser Undo selector. The remaining finding's misleading completion notice and focused expired Undo are corrected: notices say saved on this device and actions expire at their durable deadline. Its strict immediate-server-write requirement remains the API gap below. The final fresh review will inspect the complete new diff.

### Status

Both members are implemented in this one PR; final independent review and the frozen production-build browser matrix remain in progress. **Exact open Done gap:** terminal decisions and bills are durably accepted locally, then written after their five-second Undo expiry. The current APIs have no inverse that can satisfy both an immediate server write and exact Undo. Source-pending bank facts also cannot be posted/discarded by the available commands. These limitations require a Control decision or backend work outside the task scope; no unsupported command, hidden double debit or out-of-scope backend change is used. The stacked base remains unmerged at the latest check, so the PR has no `ready` label or Ready comment.

Waiting for base: #2058
