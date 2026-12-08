## OS-L52 — Today: the Lemma bar and Needs you

Task: OS-L52 · Agent: chat-491857#zw61

Stacked on OS-L50, PR #2058 (`task/OS-L50-v8-foundation`).

### What changed

The `v8Look` Today header keeps the date and Settings entry, and places the shared 48 px `UniversalBarSlot` above an urgency-ordered Needs you list. The overview below it keeps its existing layout. The default-off flag and the shared AppBar, ListRow, Sheet, Snackbar/useUndo, Skeleton and Banner come from OS-L50.

The list shows at most five items, followed by See all (N): waiting browser approvals, running Drive sessions, bills due today through three days ahead, Life mail deadlines, due reviews, finished research reports when their schema/data exists, and the book in progress. Each row has a text-and-icon status chip, a primary action and an overflow menu. Empty lists render nothing. Life's hide setting removes its rows; Money's hide, lock and amount-reveal settings apply to bills.

Approval Open re-wakes the existing private approval request and hands off to the connected phone; no website action grants access. Deny and Mark paid use immediate feedback and receipt-bound Undo. Drive Stop ends only the selected session and fences subsequent commands/results. Calendar handoff opens a prefilled new-block editor. Reader navigation uses the existing account-scoped bookmark/cache without another first-paint request.

`home_summary()` has one compatible replacement in `20261222061900_today_needs_you.sql`. A preference on the existing Home/workspace RPC requests opts into the additive `needsYou` projection. All original keys and values remain; old requests do not receive the new key. The migration also adds owner-only, audited action RPCs and a private denial receipt table. It does not grant website approval authority or broaden OAuth access.

The OS-F5 call is isolated in `lemmaBar.ts`: when its `universalSearch` flag exists and is enabled, the bar dispatches the existing `v7:search` contract; otherwise it opens the current Search sheet. Research integration checks for OS-L47's table and `done`/Reader-report contract before projecting a report. Missing companion schemas return no rows.

Built against: OS-F5 #2053 at `9faa732889405e94c6f681b1eea217e16192b463`; OS-L47 #2054 at `f4e70dbd6dd5e84737bb3fb52e094cfe4387fd8f`.

### Done-line evidence

| Done line | Implementation and verification |
| --- | --- |
| Full-width 48 px Lemma bar; date/Settings retained; search adapter | `V7Today.tsx`, `lemmaBar.ts`, and `V7Shell.tsx`; three adapter tests cover OS-F5 absent, off and on. The browser suite checks full-width bounds, control height and Search focus return. |
| All seven sources, urgency order, five rows/See all, every action and Undo | `todayNeedsYouModel.ts`, `TodayNeedsYou.tsx`, `todayNeedsYouActions.ts`; 17 focused unit tests cover ordering, limits, expiry, all actions, failed actions/Undo, calendar editor handoff, phone handoff, lock/masking, account boundaries, and cached Reader routes. The existing semantic-icon audit also passes. |
| Existing Home requests; compatible and owner-only SQL | Ten data tests exercise actual Supabase request builders, source preferences, old summaries, demo reload/Undo and account-profile separation. `tests/mcp/sql/today-needs-you.mjs` applies the real migration history, compares every existing field in Home/exam/Money/workspace summaries before and after, and runs `supabase/tests/today_needs_you.sql` with two owners, OAuth, stale/delivered approval receipts, targeted Stop and real Money action history. |
| Loading, cached error with Retry, one first-use action, hidden Life | Two executable state unit tests cover shared skeletons, cached Retry and the single first-use action. The browser suite covers these states and hidden Life. |
| Flag-off unchanged; requests <= 3 and DOM <= 1,500 | Four live-fixture budget cases exercise flag on/off at phone and desktop sizes without changing thresholds. Existing v7-specific scene fixtures explicitly opt out of `v8Look` and retain their assertions. |
| Candidate captures | `tests/e2e/v8-today.spec.ts` defines all six required families at 390x844 and 1180x820 in day/night: 24 candidate PNGs under `docs/v7/golden-candidates/v8/`. Approved goldens are untouched. |

### Tests run

- Focused Today integration: 32 tests passed (17 Needs you, two states, three adapter, ten data).
- Semantic icon audit plus Needs you: 23 tests passed.
- Search, saved-copy and Quiet Today regressions: 35 tests passed.
- Typecheck and whitespace checks passed on the initial integrated implementation.
- The SQL migration/owner-action suite and Reader ACL regression passed; the private receipt-table adjustment is being rechecked.
- Playwright discovers 33 new cases, including 24 captures; 94 cases across the new and affected legacy suites.
- Chromium execution is unavailable: the installed launcher points to a missing binary and the one Playwright installation attempt returned HTTP 403. Browser assertions, request/DOM measurements and PNG generation have not run locally.
- Full-unit results and the final checks after updating the stacked base will be recorded below.

### Self-review

Pending the fresh reviewer on the complete published diff.

### Notes for Control

- Current Android exposes only a global Stop wake. The selected Drive Stop closes/fences the Core session immediately; a native action already executing cannot be recalled by this web task's API. Android/FCM changes are outside OS-L52 Scope.
- Browser captures and their visual comparison remain for an environment with Chromium. No candidate or approved PNG is represented as generated locally.
- Implementation is complete. Final validation and fresh-agent review are in progress. Ready is held while the stacked base is open.

Waiting for base: #2058
