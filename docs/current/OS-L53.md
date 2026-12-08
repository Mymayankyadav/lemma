## OS-L53 — One Money review queue, overview and Log sheet

Task: OS-F6 · Member: OS-L53 · Agent: chat-313383#7ous

Built first in the OS-F6 bundle, on OS-L50 PR #2058 at `7cf9fe4b378663a96c7f4ac94654bb5d370b8f0b`. Product changes are behind the existing default-off, Beta-on `v8Look` flag.

### What changed and Done evidence

| Done | Implementation | Verification |
| --- | --- | --- |
| Foundation components and unchanged flag-off Money | Money's v8 frame uses `AppBar`; shared rows use `ListRow`; review, forecast breakdown and Log use `Sheet`; command notices use the foundation `Snackbar`. The frame and primary actions reserve `--dock-safe-area`. Legacy branches remain selected with the flag off. | Existing `tests/unit/money/ui.test.tsx`, `capture-draft.test.tsx`, `routes.test.ts`, and `tests/unit/v7/n302-capture-menu.test.tsx`; explicit flag-off E2E case in `os-f6-money.spec.ts`. |
| One counted To review queue | `/money/to-review` combines pending chat proposals, investment proposals, review suggestions, uncategorised/pending ledger evidence and due wishlist checks. Version and source keys remove duplicates, including a ledger entry already represented by a category suggestion. The study Inbox links to this count. A sheet shows provenance, the existing forecast impact, and Approve, Edit and Reject. | `os-l53-review.test.tsx`: source merge/dedup, actual proposal approval and rejection, Undo, classification inverse, expiry and hidden values. |
| Immediate review and five-second Undo | Queue changes are visible immediately. Commands with an audited inverse write immediately and undo against the returned version. Commands without an inverse have a five-second cancellable pending write; the owned snackbar is dismissed at expiry, including while hovered. Legacy draft evidence and investment-plan declines use owner/version-scoped session review state because the existing command API has no corresponding status mutation. Pending evidence is never copied into a second entry. | Real demo commands and deterministic clock tests in `os-l53-review.test.tsx`. |
| Answer-first overview | `/money` has Balance, Reserve, Safe to spend and, when envelopes exist, Allowance. It uses existing snapshot/forecast functions. The chart clips the axis, marks below-reserve dates, and opens a day's original values and events. Bills and waiting decisions follow it; detailed confidence and what-if controls remain available. | `os-l53-overview.test.tsx`: original outputs at 90/95/99, conservative/missing-chart fallback, private DOM, clipped chart and day breakdown. Existing forecast presentation and assumption tests remain intact. |
| Fast Log sheet everywhere | `/money/log` opens a sheet over the invoking Money view, including dock and Capture entry points. Amount comes first with a decimal keypad; recent categories/accounts are chips; date starts today. Save uses existing commands, idempotency and offline handling, with Undo. | Capture routing tests in `os-l53-capture-menu.test.tsx`; `os-f6-money.spec.ts` exercises Overview, dock and Capture Log, Save and Undo; existing capture-draft coverage. |
| Confirmation destinations | Historical created, corrected, reviewed and statement-commit URLs explicitly redirect. Actual entry, account, holding and supply changes return to real screens with a snackbar. Statement commit offers the existing rollback command and returns to Entries; receipt/investment imports also return to their real destination. | Table-driven `os-l53-routes.test.ts`; every retired URL exercised in `os-f6-money.spec.ts`. |
| No product scaffolding | Retired aliases, preview and fixture paths redirect. Product actions use Review/Plan wording. Demo-only explanatory labels do not leak prototype wording; live labels are retained. | `os-l53-scaffolding.test.tsx`: 46 actual server/client-rendered canonical and first-use cases; visible-copy E2E audit. |
| Segmented navigation and touch controls | Section tabs use the foundation segmented control, stick below the app bar and collapse on downward scrolling. Rows, switches/checkbox labels and actions meet the 48 px minimum. Numeric fields request the numeric/decimal keyboard while retaining native validation; spinners are suppressed in v8. Primary form actions and the overview action bar clear the dock. | `os-l53-controls.test.tsx`, shared component tests from OS-L50, and the responsive E2E capture matrix. |

### Design references and browser verification

Read the v9 Money review and the v8 `money-overview`, `money-review`, `money-log` and `money-spend` reference images on control's `assets-v9` branch. The v9 fixes take precedence over their prototype layouts. Approved Study/Today goldens are unchanged.

`tests/e2e/os-f6-money.spec.ts` includes 390×844 and 1180×820, day and night, with `v8Look` on. It records each changed canonical Money screen plus the review, Log and forecast breakdown sheets (172 image outputs in the initial L53 matrix). Playwright test discovery succeeds. Local browser execution is unavailable: `npx playwright install chromium` returns HTTP 403. CI must execute the browser cases and produce these captures; no unexecuted capture is claimed as verified.

### Status

Nothing left in the OS-L53 implementation. Full-bundle tests and fresh independent self-review are recorded in `docs/current/OS-F6.md` and the OS-F6 PR before completion. OS-L54 follows in this same PR.
