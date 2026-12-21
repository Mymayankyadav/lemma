# OS-L90 · Approved views in Search

## Result and controls

A local match can offer a link to study time or spending. A view also needs the action bar, universal search, custom views, a live owner, a still-current session and a matching version, digest and grant for `search.result`. Review runs the existing synthetic tests. The search host supplies a bounded projection after acceptance. No search text goes into a package, a grant or the renderer.

The weekly answer, labelled legend, stacked chart, day details and accessible table come from the same seven ordered columns of subject minutes. The host uses the current study week and checks that the approved calculation preserved the input values before attaching subject labels. Partial and empty weeks have distinct copy. A missing renderer falls back to the table. A failed calculation shows **Unknown** and offers a retry.

**Open**, **Inspect** and **Remove** belong to the host. Inspect shows the approved fields and expiry. Row and chart selection only change the local detail line. The Money result needs its own explicit read and visible amounts. Concealment, expiry, query changes, account changes and revocation discard the active result and its accessible labels. The ordinary route remains available.

## Independent placement grants

The additive migration reuses the OS-L80 package lifecycle and records separate authorizations for `search.result` and `money.widget`. A Money placement requires the Money workspace and never covers Search. Tutor, goal and run grants still have independent lifetimes. Browser roles cannot write the new table directly. Owner export, deletion and account cascades cover the extra grants.

## Verification

| Check | Observed result |
| --- | --- |
| Focused Search and widget Vitest cases | 11 passed, including 285 minutes split into 195 for Topology and 90 for Analysis |
| Broader widget, search, habits and Money suites | 211 passed in 18 files including the focused cases |
| Existing widget proposal tests | Five passed |
| Placement runner | 46 checks passed in both PostgreSQL 17.12 and PGlite, covering two owners, expiration, revocation, independent placements, export and deletion |
| Existing OS-L80 package runner | 50 PGlite checks passed |
| Generated contracts, repository lint and TypeScript | Passed |

After adding source timestamps and exclusions to Money readings, `vitest run tests/unit/search/action-widget.test.tsx tests/unit/widgets/search-slot.test.ts tests/unit/money-files/measures.test.ts` passed 48 cases in three files. These include all 12 then-current Search placement and host cases. The PGlite placement runner passed all 46 checks after the combined branch reached 371 migrations.

Search now shows **Amount hidden** until an owner reveals amounts for this visit, even when the general blur setting is off. The owner can still choose **Open spending**. A change to the visit reveal clears the active widget, and the existing permission check still runs at read time. All eight tests passed with `vitest run --maxWorkers=1 tests/unit/search/action-widget.test.tsx`, including the new case that checks the hidden state, absence of a version lookup and the ordinary spending destination.

A synthetic Chromium host exercised the shared view at 390 × 844 and 1180 × 820 in light and dark themes at 200% text. Keyboard selection preserved the action count. The same 285 minutes appeared in the chart and table. Revocation removed the table and its spoken labels.

The detached integration checks used the local action bar and Money measure sources. Recheck the final combined stack and physical TalkBack behavior before release. In particular, test the spoken summary and table at increased text size, then revoke Search access while retaining the independent Money grant.
