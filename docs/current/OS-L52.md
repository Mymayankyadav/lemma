## OS-L52 — Today: the Lemma bar and Needs you

Task: OS-L52 · Agent: chat-491857#zw61

Stacked on OS-L50, PR #2058 (`task/OS-L50-v8-foundation`), starting at `7cf9fe4b378663a96c7f4ac94654bb5d370b8f0b` and merged forward to `174ddf4fa66a213a2e96aa603bc50abf49098711`.

### What changed

The `v8Look` Today header keeps the date and Settings entry, and places the shared 48 px `UniversalBarSlot` above an urgency-ordered Needs you list. The overview below it keeps its existing layout. The default-off flag and the shared AppBar, ListRow, Sheet, Snackbar/useUndo, Skeleton and Banner come from OS-L50.

The list shows at most five items, followed by See all (N): waiting browser approvals, running Drive sessions, bills due today through three days ahead, Life mail deadlines, due reviews, finished research reports when their schema/data exists, and the book in progress. Each row has a text-and-icon status chip, a primary action and an overflow menu. Empty lists render nothing. Life's hide setting removes its rows; Money's hide, lock and amount-reveal settings apply to bills.

Approval Open re-wakes the existing private approval request and hands off to the connected phone; no website action grants access. Deny and Mark paid use immediate feedback and receipt-bound Undo. Approval Undo restores a still-current, unexpired request consistently after either chat result-reading path; only a subsequent phone decision can grant access. Stop uses the existing global Life Stop: it advances the policy generation, revokes grants, ends sessions, cancels commands and queues the native phone wake. Calendar handoff opens a prefilled new-block editor. Reader navigation restores an account-scoped bookmark/cache when present, and explicitly carries the section and layer for progress-only books.

`home_summary()` has one compatible replacement in `20261222061900_today_needs_you.sql`. A preference on the existing Home/workspace RPC requests opts into the additive `needsYou` wire projection. All original keys and values remain; old requests do not receive the new key. Client adapters place the new work inside `life.needsYou`, so the existing study-cache redaction removes approval details, mail, research, reading and Money values from both the tab handoff and durable offline snapshot. The migration also adds owner-only, audited action RPCs and a private denial receipt table. It does not grant website approval authority or broaden OAuth access.

Demo bill payments use the real shared Money command and ledger. Undo validates the paid bill's version and restores only that bill through the existing demo engine, preserving other records and receipts and recomputing Money's derived state. Today, the Money card, Bills and the saved demo agree after both actions. The demo projection keeps the persona's example day across mutations.

The OS-F5 call is isolated in `lemmaBar.ts`: when its `universalSearch` flag exists and is enabled, the bar dispatches the existing `v7:search` contract; otherwise it opens the current Search sheet. Research integration checks for OS-L47's table and `done`/Reader-report contract before projecting a report. Missing companion schemas return no rows.

Built against: OS-F5 #2053 at `9faa732889405e94c6f681b1eea217e16192b463`; OS-L47 #2054 at `f4e70dbd6dd5e84737bb3fb52e094cfe4387fd8f`.

### Done-line evidence

| Done line | Implementation and verification |
| --- | --- |
| Full-width 48 px Lemma bar; date/Settings retained; search adapter | `V7Today.tsx`, `lemmaBar.ts`, and `V7Shell.tsx`; three adapter tests cover OS-F5 absent, off and on. The browser suite checks full-width bounds, control height and Search focus return. |
| All seven sources, urgency order, five rows/See all, every action and Undo | `todayNeedsYouModel.ts`, `TodayNeedsYou.tsx`, `todayNeedsYouActions.ts`; 18 focused unit tests cover ordering, limits, expiry, all actions, failed actions/Undo, calendar editor handoff, phone handoff, lock/masking, account boundaries, and the real Reader resolver. Four additional demo Money regressions cover the shared ledger/card/saved snapshot, unrelated edits and receipts, stale Undo and profile changes. The existing semantic-icon audit also passes. |
| Existing Home requests; compatible and owner-only SQL | Twelve data tests exercise actual Supabase request builders, source preferences, old summaries, both offline persistence paths, demo reload/Undo and account-profile separation. `tests/mcp/sql/today-needs-you.mjs` applies the real migration history, compares every existing field in Home/exam/Money/workspace summaries before and after, and runs `supabase/tests/today_needs_you.sql` with two owners, OAuth, both approval-result reading paths, native Stop transport, stopped-session fences and real Money action history. |
| Loading, cached error with Retry, one first-use action, hidden Life | Two executable state unit tests cover shared skeletons, cached Retry and the single first-use action. The browser suite covers these states and hidden Life. |
| Flag-off unchanged; requests <= 3 and DOM <= 1,500 | Four live-fixture budget cases exercise flag on/off at phone and desktop sizes without changing thresholds. Existing v7-specific scene fixtures explicitly opt out of `v8Look` and retain their assertions. |
| Candidate captures | `tests/e2e/v8-today.spec.ts` defines all six required families at 390x844 and 1180x820 in day/night: 24 candidate PNGs under `docs/v7/golden-candidates/v8/`. Approved goldens are untouched. |

### Tests run

- Before self-review fixes: all 69 integrated tests passed, including the Today, semantic-icon, capability-registry, Settings, calendar, foundation consent and shell checks. Search, saved-copy and Quiet Today regressions also passed (35 tests).
- The initial full unit run completed 772 files: 6,480 tests passed, five failed and one was already skipped. All five failing tests passed on targeted reruns after the icon/private-table fixes, updating OS-L50, and running the timezone-specific test with `TZ=UTC`. The final eight push-worker tests passed, including all three production build modes.
- The production build passed, including TypeScript, Vite, PWA validation and asset lint. An earlier overlapping build was killed; the separate run passed.
- The first self-review fix suite passed 34 tests (18 Needs you, four real demo Money, twelve data).
- The SQL migration/owner-action suite passed after the review fixes. Reader ACL regression passed. The additive migration guard returned no findings.
- Repository lint and whitespace checks passed. Final typecheck and checks after self-review are recorded at completion.
- Playwright discovers 33 new cases, including 24 captures; 94 cases across the new and affected legacy suites.
- Chromium execution is unavailable: the installed launcher points to a missing binary and the one Playwright installation attempt returned HTTP 403. Browser assertions, request/DOM measurements and PNG generation have not run locally.

### Self-review

Round 1: five blockers, all fixed with regression coverage: private data persisted in the study cache; Stop omitted the native wake; Undo depended on the approval-result read path; demo Mark paid did not update Money; progress-only Continue reading lost its section and layer. Round 2 will review the entire updated diff independently.

### Notes for Control

- Browser captures and their visual comparison remain for an environment with Chromium. No candidate or approved PNG is represented as generated locally.
- Implementation is complete. The next fresh-agent review and final validation are in progress. Ready is held while the stacked base is open.

Waiting for base: #2058
