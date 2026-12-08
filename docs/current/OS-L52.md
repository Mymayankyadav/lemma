## OS-L52 — Today: the Lemma bar and Needs you

Task: OS-L52 · Agent: chat-731846#n4xq

### Current continuation contract

Control's 8 Dec 2026 22:20 UTC note in `lemma-control/specs/OS-L52.md` resolves the previous hand-off and external rework. Immediate Deny with Undo applies to a queued approval, serialized with the phone claim and confirmed only after commit. Claimed or raced approvals use **Deny on phone** and retain their website state. Open and Watch preserve the selected item in the existing phone wake and in-app handoff; exact native routing is not required. Granting remains phone-only.

Exact native routing and claimed-approval web Deny/Undo are later work explicitly excluded by Control. OS-L52 has no Android dependency and does not wait for one. The historical companion-gap notes below describe the earlier spec, not this continuation's acceptance criteria.

This continuation is verifying every current Done line and the selected-item wake/handoff tests, followed by fresh independent self-review. Current-session test results and the final completion statement will replace the historical hand-off before Ready.

Built on OS-L50, PR #2058, from `7cf9fe4b378663a96c7f4ac94654bb5d370b8f0b` through `174ddf4fa66a213a2e96aa603bc50abf49098711`. After OS-L50 landed as `6af24b095c8ff04e70d6c8c76bb26e0453a3cc08`, this branch merged `origin/main`, took the published foundation, and kept the Today integration in the shared shell.

### What changed

The `v8Look` Today header keeps the date and Settings entry, and places the shared 48 px `UniversalBarSlot` above an urgency-ordered Needs you list. The overview below it keeps its existing layout. The default-off flag and the shared AppBar, ListRow, Sheet, Snackbar/useUndo, Skeleton and Banner come from OS-L50.

The list shows at most five items, followed by See all (N): waiting browser approvals, running Drive sessions, bills due today through three days ahead, Life mail deadlines, due reviews, finished research reports when their schema/data exists, and the book in progress. Each row has a text-and-icon status chip, a primary action and an overflow menu. Empty lists render nothing. Life's hide setting removes its rows; Money's hide, lock and amount-reveal settings apply to bills.

Approval Open validates the selected pending request, re-wakes its existing private command if still queued, and shows its phone handoff. Watch shows the handoff for the selected Drive task. The sheet offers **Open Browser on this phone** as a separate local launch and keeps the selected item visible. Approval remains on the phone. Exact native selection requires the companion contract below.

Deny starts immediately for queued requests, and offers success and receipt-bound Undo after the server confirms the phone has not claimed the request. The existing policy-row lock serializes Deny with the native claim. Already-claimed requests offer **Deny on phone**; a racing claim leaves the row visible and offers the same handoff. This avoids reporting a web refusal as a cancellation of an already-open native prompt. Exact web Deny/Undo for claimed prompts remains a companion-contract gap described below. Queued-request Undo restores a still-current, unexpired request consistently after either chat result-reading path; only a subsequent phone decision can grant access.

Mark paid uses the Money command and receipt-bound Undo. Stop uses the existing global Life Stop: it advances the policy generation, revokes grants, ends sessions, cancels commands and queues the native phone wake. Calendar handoff opens a prefilled new-block editor. Reader navigation restores an account-scoped bookmark/cache when present, and explicitly carries the section and layer for progress-only books.

`home_summary()` has one compatible replacement in `20261222061900_today_needs_you.sql`. A preference on the existing Home/workspace RPC requests opts into the additive `needsYou` wire projection. All original keys and values remain; old requests do not receive the new key. Client adapters place the new work inside `life.needsYou`, so the existing study-cache redaction removes approval details, mail, research, reading and Money values from both the tab handoff and durable offline snapshot. The migration also adds owner-only, audited action RPCs and a private denial receipt table. It does not grant website approval authority or broaden OAuth access.

Demo bill payments use the real shared Money command and ledger. Undo validates the paid bill's version and restores only that bill through the existing demo engine, preserving other records and receipts and recomputing Money's derived state. Today, the Money card, Bills and the saved demo agree after both actions. The demo projection keeps the persona's example day across mutations.

The OS-F5 call is isolated in `lemmaBar.ts`: when its `universalSearch` flag exists and is enabled, the bar dispatches the existing `v7:search` contract; otherwise it opens the current Search sheet. Research integration checks for OS-L47's table and `done`/Reader-report contract before projecting a report. Missing companion schemas return no rows.

Built against: OS-F5 #2053 at `9faa732889405e94c6f681b1eea217e16192b463`; OS-L47 #2054 at `f4e70dbd6dd5e84737bb3fb52e094cfe4387fd8f`.

### Done-line evidence

| Done line | Implementation and verification |
| --- | --- |
| Full-width 48 px Lemma bar; date/Settings retained; search adapter | `V7Today.tsx`, `lemmaBar.ts`, and `V7Shell.tsx`; three adapter tests cover OS-F5 absent, off and on. The browser suite checks full-width bounds, control height and Search focus return. |
| All seven sources, urgency order, five rows/See all, every action and Undo | `todayNeedsYouModel.ts`, `TodayNeedsYou.tsx`, `todayNeedsYouActions.ts`; 22 focused unit tests cover ordering, limits, expiry, actions, failed actions/Undo, native and claimed-request handoffs, calendar editor handoff, lock/masking, account boundaries, and the real Reader resolver. Four additional demo Money regressions cover the shared ledger/card/saved snapshot, unrelated edits and receipts, stale Undo and profile changes. The existing semantic-icon audit also passes. Claimed-request web Deny/Undo and exact native session selection have the two companion gaps below. |
| Existing Home requests; compatible and owner-only SQL | Twelve data tests exercise actual Supabase request builders, source preferences, old summaries, both offline persistence paths, demo reload/Undo and account-profile separation. `tests/mcp/sql/today-needs-you.mjs` applies the real migration history, compares every existing field in Home/exam/Money/workspace summaries before and after, and runs `supabase/tests/today_needs_you.sql` with two owners, OAuth, both approval-result reading paths, native Stop transport, stopped-session fences and real Money action history. |
| Loading, cached error with Retry, one first-use action, hidden Life | Two executable state unit tests cover shared skeletons, cached Retry and the single first-use action. The browser suite covers these states and hidden Life. |
| Flag-off unchanged; requests <= 3 and DOM <= 1,500 | Four live-fixture budget cases exercise flag on/off at phone and desktop sizes without changing thresholds. Existing v7-specific scene fixtures explicitly opt out of `v8Look` and retain their assertions. |
| Candidate captures | `tests/e2e/v8-today.spec.ts` produced 24 candidate PNGs under `docs/v7/golden-candidates/v8/`. They cover `today-after`, `today-connected`, `today-empty`, `today-loading`, `today-error` and `life-today-hidden` at 390×844 and 1180×820, in day and night. |

### Tests run

- Before self-review fixes: all 69 integrated tests passed, including the Today, semantic-icon, capability-registry, Settings, calendar, foundation consent and shell checks. Search, saved-copy and Quiet Today regressions also passed (35 tests).
- The initial full unit run completed 772 files: 6,480 tests passed, five failed and one was already skipped. All five failing tests passed on targeted reruns after the icon/private-table fixes, updating OS-L50, and running the timezone-specific test with `TZ=UTC`. The final eight push-worker tests passed, including all three production build modes.
- The production build passed, including TypeScript, Vite, PWA validation and asset lint. An earlier overlapping build was killed; the separate run passed.
- The first self-review fix suite passed 34 tests (18 Needs you, four real demo Money, twelve data).
- The second self-review fix suite passed all 22 Needs you cases and the SQL replay, including both orderings of Deny versus the native claim, unchanged claimed authority, no false Undo receipt, and both queued-request result-reading paths. The earlier combined affected run passed 67 cases across ten files.
- After the third review and the wrong-phone launch fix, the final affected run passed **103 tests in 14 files**. It includes all five OS-L52 unit suites, workspace boot/reentry, the semantic-icon audit, capability registry, migration version inventory, Settings, Calendar editor and Search regressions. Exact command:

  ```sh
  TZ=UTC LEMMA_PERF=off npm test -- --maxWorkers=2 \
    tests/unit/home/today-needs-you.test.tsx \
    tests/unit/home/today-demo-money.test.ts \
    tests/unit/home/today-v8-states.test.tsx \
    tests/unit/home/today-lemma-bar.test.ts \
    tests/unit/data/today-needs-you.test.ts \
    tests/unit/home/life-workspace-boot.test.ts \
    tests/unit/home/life-workspace-reentry.test.tsx \
    tests/unit/v7/n156-icons.test.tsx \
    tests/unit/contract/capability-registry.test.ts \
    tests/unit/repo/migration-versions.test.ts \
    tests/unit/v7/a-assets.test.tsx \
    tests/unit/audit/editor-data.test.tsx \
    tests/unit/v7/search-privacy.test.tsx \
    tests/unit/v7/search-browser.test.tsx
  ```
- The SQL migration/owner-action suite passed after the review fixes. Reader ACL regression passed. The additive migration guard returned no findings.
- The final `node tests/mcp/sql/today-needs-you.mjs` replay passed, with `PGLITE_MODULE` pointing to the scratch runtime installation. No project dependency was added.
- Final `node scripts/ci/lint.mjs`: **3,274 files OK**. Whitespace checks passed. `TZ=UTC NODE_OPTIONS=--max-old-space-size=3072 npm run typecheck` passed.
- Final production pipeline completed in separate commands: `TZ=UTC NODE_OPTIONS=--max-old-space-size=3072 npx vite build` passed, then `TZ=UTC npm run postbuild` passed. PWA artifacts were verified and **55 assets** passed lint, including Day/Night mark contrast. A combined build attempt was interrupted during the environment reset; all its checking/build stages then passed separately on the final code.
- Playwright discovers 33 new cases, including 24 captures; 94 cases across the new and affected legacy suites.

### Validation after merging main

- The same 14-file Vitest command passed all 103 tests on the merged branch.
- `node tests/mcp/sql/today-needs-you.mjs` passed against the full migration history with the repository CI version of the isolated PGlite harness.
- `node tests/mcp/sql/life-today.mjs` passed with the same harness, including the civil-date and workspace-boot regressions.
- `TZ=UTC LEMMA_PERF=off npm run e2e -- --config /workspace/.lemma-playwright.config.mts --workers=3 --reporter=list tests/e2e/v8-today.spec.ts` passed all 33 cases using system Chromium. It built the app with flag overrides enabled and verified the 3-request and 1,500-node budgets at both sizes with `v8Look` on and off.
- Visually compared all 12 phone captures with the six v8 family references in both modes. The captures show the bar above Needs you, the published Today overview, one primary first-use step, shared loading skeletons and cached content under the Retry banner. Reviewed the 12 desktop captures for the same states and ordering.
- The four v7 Today capture cases in `tests/e2e/v7-screens.spec.ts` passed on this branch and main. All 12 PNG frames matched byte for byte. The Life Today civil-date case passed on a single-worker rerun.
- A production Vite build with the default flag configuration passed PWA validation and all 55 asset checks.
- The repository lint passed, and the local scope evaluator reported zero failures and zero warnings, including its protected-path and additive migration checks.

### Self-review

Round 1: five blockers, all fixed with regression coverage: private data persisted in the study cache; Stop omitted the native wake; Undo depended on the approval-result read path; demo Mark paid did not update Money; progress-only Continue reading lost its section and layer.

Round 2: two blockers. Added a native-launch fallback and closed the false-denial security path by accepting web Deny only before the phone claim and handing claimed requests to the phone, with UI and SQL regressions. Full claimed-request web Deny/Undo still needed companion support.

Round 3, final: the fresh reviewer inspected the entire diff at `ead9c283c11c5037f7aa7a32c108753a073fe52a`, ran all 43 tests in the five task-specific suites and the real SQL replay, and checked current Android sources. It reported two B1(1)/B2 findings: the claimed-request Done gap and a wrong-phone launch in the round-2 fallback. The builder removed automatic generic launching when the selected session is unknown, kept the phone handoff, and added regressions for both Open and Watch plus the explicitly labelled local launch. Both exact companion gaps below remain. No fourth review was started, as instructed.

The continuation checked the merged diff against the spec and review rubric. The shell keeps main's keyboard handling alongside the Today search adapter. The feature and migration match the reviewed implementation. The two companion gaps still apply to current Android main.

### Rework on the first external review

The rework removed automatic `browserOpen({})` from the Open and Watch actions. Session enumeration alone cannot select an approval or Drive task. The regression tests select the second of two rows and verify the exact Core wake or Stop target, the selected handoff, and that generic launch requires its own button. Both regressions failed on the reviewed head because the matched session triggered an untargeted launch. [Review R-OS-L52-5f45fa2-1](https://github.com/Mymayankyadav/lemma/pull/2060#issuecomment-7527128065)

The rubric check for the rework confirmed that the existing claimed-request guard and owner-scoped wake remain in force. The 103 affected unit tests, both SQL replays, TypeScript, repository lint and all 33 Today Chromium cases passed. Chromium reran the four request and DOM budget checks and generated the 24 capture states. The external review's claimed Deny/Undo, exact native routing and target-contract coverage remain blocked on the Android contract.

### Notes for Control

- Exact remaining behavior gap: web Deny with Undo cannot cancel an already-claimed Android approval. Android main `ab4a68ead0ebfdf92849cd91dac2d5c2635cc8d4`, `CommandGateway.java:691–714`, checks only local lifetime after claim; `SiteAccessCoordinator.java:335–355` journals the grant before Core accepts its result and retains it for recovery. Existing native Revoke targets an installed origin or an already-known grant, and global Stop cancels unrelated work and cannot be undone. Completing this case requires a companion contract that prevents a chat-origin grant from activating after Core refusal and defines reopening after Undo. No Android file or existing security contract was changed outside Scope. Today instead directs claimed requests to phone Deny and never represents them as denied on the website.
- Exact remaining behavior gap: installed Android cannot select the requested approval/Drive session through the web bridge. `LifeBridgeFacade.java:50–61,201–218` returns `unsupported` for `browserSessions` and accepts URL launches through `browserOpen`. The exact approval `BrowserEntry.accessIntent` is wired to the phone notification. An owner-validated companion route must accept the selected approval request or Drive session on the enrolled device. Use that contract for the exact Open and Watch integration tests.
