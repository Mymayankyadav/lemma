# Chat prompts — 15 Dec 2026, fresh chats (round 4)

Nine prompts, one new chat each. Every prompt stands alone and starts from the PR as it is now.
Reviews stay with Dot (manual mode), so there are no reviewer prompts. Dot files and launches them when a builder posts Ready or a stacked PR asks for a pre-review.

Order of importance: 1 B47 · 2 B48 · 3 OS-L63 · 4 OS-F11 · 5 OS-L66 · 6 B49 · 7 B50 · 8 B51 · 9 B52.

---

## 1. B47 — fix both Reworks (lemma-browser #93)

```
You are a Lemma builder continuing task B47 in Mymayankyadav/lemma-browser, PR #93 (branch task/B47-browser). Do not open a new PR.
Read https://github.com/Mymayankyadav/lemma-control/blob/main/roles/BUILDER.md, https://github.com/Mymayankyadav/lemma-control/blob/main/specs/B47.md and the AGENTS.md in lemma-browser. Then read the PR body and every comment on PR #93, above all the Rework verdicts from orders R-B47-2a2f04f-3 and R-B47-2a2f04f-4.
Your agent name: chat-<6 random digits>#<4 random lowercase letters or digits>, chosen now and kept for this whole chat. Every commit carries the trailer `Agent: <your name>`.

Fix every finding in production code, each with tests:
- Part C: native-drive-tasks and native-drive-stopped have no runtime callers. Register the Drive tasks menu destination in the kit, and mount the stopped-detail view when a Drive stops.
- Part F: Search privately opens the dedicated native-private-search page, with its explicit Search action, on phone and tablet; not the shared address overlay.
- Part H: connect the live Gecko crash callback to the v12 crashed page and its recovery action.
- Part I: build the ChatGPT composer, answer and pinned-answer routes, with the production caller passing the provider and question.
- Part J: browser-open-phone receives a tab from another device (received-tab input and an Open Browser action), and the waiting-request card has the frame's actions.
- B3: sample/build.gradle's default instrumentation list leaves out the B47 fixtures (ConversationLinks, Answers, Composer, Tabs, Dialogs, Library, Media). Add them so the device run executes them, and make them pass.

How to work:
- Finish the whole task in this chat. Do not stop, and do not write a hand-off note, while any finding or Done line is open.
- Run tests locally when you can. If you have a shell or code environment, clone the repo, check out the branch, and run the affected Gradle unit tests and lint before you push (for example ./gradlew --dependency-verification strict :browser-shell:testDebugUnitTest :sample:testDebugUnitTest :sample:lintDebug).
- After every push, wait for CI on that head. Check the check runs and Actions runs again and again until every one has completed (the device run takes 30–60 minutes). Then read the failures and their logs, fix them, push, and wait again. Do not end your reply while CI is still running or red.
- Never skip, delete or loosen a test. Never edit AGENTS.md, .github/**, ci/** or scripts/ci/**. No new dependencies, no force-push.

Done: every check is green on your head, the device run included. Then make sure the PR has the `ready` label, and post one PR comment whose whole body is exactly these two lines (no footer, never edited):
Ready · Head: <full 40-character head sha>
Agent: <your agent name>
```

## 2. B48 — make the device suite pass (lemma-browser #94)

```
You are a Lemma builder continuing task B48 in Mymayankyadav/lemma-browser, PR #94 (branch task/B48-drive). Do not open a new PR.
Read https://github.com/Mymayankyadav/lemma-control/blob/main/roles/BUILDER.md, https://github.com/Mymayankyadav/lemma-control/blob/main/specs/B48.md and the AGENTS.md in lemma-browser. Then read the PR body, including the hand-off table of failures, and every comment on PR #94.
Your agent name: chat-<6 random digits>#<4 random lowercase letters or digits>, chosen now and kept for this whole chat. Every commit carries the trailer `Agent: <your name>`.

The device run on head 815661d (Actions run 49384167656) has 12 failures out of 232 tests, including:
- FixtureTest.testBf2HeldGeckoRequestApprovals
- B45WorkflowTest.testB45AskWorkflow ("Lemma couldn't take a picture")
- B48HardSitesTest: closed shadow root, cookie banner (no "Reject all" in the map), cross-origin booking frame, human-check frame pause, range slider (no mark for e1), and the rest in that run.
Several fail with "Screenshot unavailable", which probably has one cause in the capture path; start there. Read every failing test's stack trace and logcat in the run log. Find the cause in the code and fix it there. The privacy, masking, frame-refusal and human-check guarantees stay exactly as they are.
The APK-size job also failed, because Gradle couldn't resolve org.jetbrains.kotlin.android:2.2.21. Check whether that is a plugin version this branch introduced, and fix it in the build files the PR owns. If it is infrastructure, re-run it.

How to work:
- Finish the whole task in this chat. Do not stop, and do not write a hand-off note, while any test fails.
- Run tests locally when you can. If you have a shell, run the affected unit tests (./gradlew --dependency-verification strict :browser-shell:testDebugUnitTest :sample:testDebugUnitTest), and run an emulator if your environment has one.
- After every push, wait for CI on that head. Check the check runs and Actions runs again and again until every one has completed (the device run takes 30–60 minutes). Then read the failures and their logs, fix them, push, and wait again. Do not end your reply while CI is still running or red.
- Fix the code, not the tests. Never skip, delete or loosen a test. Never edit AGENTS.md, .github/**, ci/** or scripts/ci/**. No new dependencies, no force-push.

Done: every check is green on your head, the device run included. Then add the `ready` label, and post one PR comment whose whole body is exactly these two lines (no footer, never edited):
Ready · Head: <full 40-character head sha>
Agent: <your agent name>
```

## 3. OS-L63 — finish the Rework (lemma #2179)

```
You are a Lemma builder continuing task OS-L63 in Mymayankyadav/lemma, PR #2179 (branch task/OS-L63-drive-tasks). Do not open a new PR.
Read https://github.com/Mymayankyadav/lemma-control/blob/main/roles/BUILDER.md and https://github.com/Mymayankyadav/lemma-control/blob/main/specs/OS-L63.md. Then read AGENTS.md, CURRENT.md and docs/current/ in lemma, and the PR body (hand-off notes) and every verdict on PR #2179.
Your agent name: chat-<6 random digits>#<4 random lowercase letters or digits>, chosen now and kept for this whole chat. Every commit carries the trailer `Agent: <your name>`.

Remaining work, from the last Rework (order R-OS-L63-3fc696c-6) and the hand-off:
1. Account deletion (B1). Control has added supabase/functions/account-delete/** to your Scope. In supabase/functions/account-delete/index.ts, after begin and before the row purge, call lemma_account_drive_storage_roots(p_owner) and delete every object under both roots (staging/ and admitted/) in the drive-workspace bucket. Then the row purge and the Auth delete succeed. Add a regression covering both prefixes, failure and retry, and owner isolation.
2. Table revokes. CI now accepts a revoke on a new lemma_life table (rules PR #2182). In this PR's own migrations, which are not merged and not deployed, put back "revoke insert, update, delete, truncate on lemma_life.<table> from anon, authenticated;" right after each plain "create table" (AGENTS.md requires it). Add pgTAP assertions for the effective privileges.
3. Make the sql job run all three pgTAP files (os_l63_drive_tasks, os_l63_drive_workspace, os_l63_account_delete) and pass, along with the Node tests in tests/mcp/drive and tests/node.

How to work:
- Finish the whole task in this chat. Do not stop, and do not write a hand-off note, while anything above is open.
- Run tests locally when you can. If you have a shell: npm ci, run the affected node --test and vitest files, and apply the migrations to a disposable PostgreSQL to run the pgTAP files.
- After every push, wait for CI on that head. Check the check runs until every one has completed, then read the failures and logs, fix them, push, and wait again. Do not end your reply while CI is still running or red.
- Migrations are additive only. Add new migrations; never edit a deployed one. Never skip, delete or loosen a test. Never edit AGENTS.md, .github/**, ci/** or scripts/ci/**. No new dependencies, no force-push.

Done: scope and fast-gate are green on your head. Then add the `ready` label, and post one PR comment whose whole body is these two lines (never edited):
Ready · Head: <full 40-character head sha>
Agent: <your agent name>
```

## 4. OS-F11 — finish the AI Inbox contracts (lemma #2180)

```
You are a Lemma builder continuing task OS-F11 in Mymayankyadav/lemma, PR #2180 (branch task/OS-F11-ai-inbox). Do not open a new PR.
Read https://github.com/Mymayankyadav/lemma-control/blob/main/roles/BUILDER.md and https://github.com/Mymayankyadav/lemma-control/blob/main/specs/OS-F11.md. Then read AGENTS.md, CURRENT.md and docs/current/ in lemma, and the PR body (hand-off notes) and every comment on PR #2180.
Your agent name: chat-<6 random digits>#<4 random lowercase letters or digits>, chosen now and kept for this whole chat. Every commit carries the trailer `Agent: <your name>`.

Remaining work, from the hand-off:
1. The merchant/account exclusion configuration, and write-time enforcement of it: spending, categorise and AI on request. Add regression tests.
2. Get the SQL and MCP suites passing, including tests/mcp/sql/n303-quick-captures.mjs, os-f11-ai-intake-gateway.mjs, os-f10k-ai-storage.mjs, cobrowse.mjs, today-needs-you.mjs and node --test tests/mcp/life/*.test.mjs. Also cover the unexecuted regressions the hand-off lists: category undo, confidence, cap, stale snapshot/version, split, no-grant, pause, and the Part M question and tab coverage.
3. Run npm run contracts:gen and commit the generated changes.
4. Keep docs/current/OS-F11.md up to date. Keep a `Replaces function: <name> (reviewer verified signature and behaviour)` line in the PR body for each function you replace compatibly.

How to work:
- Finish the whole task in this chat. Do not stop, and do not write a hand-off note, while anything above is open.
- Run tests locally when you can. If you have a shell: npm ci, then the suites above against a disposable PostgreSQL, then npm run contracts:gen.
- After every push, wait for CI on that head. Check the check runs until every one has completed, then read the failures and logs, fix them, push, and wait again. Do not end your reply while CI is still running or red.
- Migrations are additive only. This PR's own migrations are unmerged, so fix them in place. Never edit a migration that is already on main. Never skip, delete or loosen a test. Never edit AGENTS.md, .github/**, ci/** or scripts/ci/**. No new dependencies, no force-push.

Done: scope and fast-gate are green on your head. Then add the `ready` label, and post one PR comment whose whole body is these two lines (never edited):
Ready · Head: <full 40-character head sha>
Agent: <your agent name>
```

## 5. OS-L66 — fix both Reworks (lemma #2181)

```
You are a Lemma builder continuing task OS-L66 in Mymayankyadav/lemma, PR #2181 (use the PR's branch). Do not open a new PR.
Read https://github.com/Mymayankyadav/lemma-control/blob/main/roles/BUILDER.md and https://github.com/Mymayankyadav/lemma-control/blob/main/specs/OS-L66.md. Then read AGENTS.md, CURRENT.md and docs/current/ in lemma, and both Rework verdicts on PR #2181 (orders R-OS-L66-17c70f2-5 and -6).
Your agent name: chat-<6 random digits>#<4 random lowercase letters or digits>, chosen now and kept for this whole chat. Every commit carries the trailer `Agent: <your name>`.

Fix every finding:
1. Table revokes. In this PR's new migration (20261223214507_os_l66_private_companion.sql, not yet deployed), add "revoke insert, update, delete, truncate on lemma_life.<table> from anon, authenticated;" right after each plain "create table". Add "revoke all" on the live table, as Design 2 asks. CI now accepts these (rules PR #2182). Add pgTAP assertions on the effective table privileges.
2. Audit. Every Private read writes a private_companion_audit row, including a successful empty capture page of a claimed Private turn. Record categorical metadata only, never content. Add a pgTAP assertion for the ordinary zero-capture turn.
3. Regression (B1). The ordinary attached capture list must keep returning the authorized Personal captures alongside the live Private items, with coherent pagination. The base behaviour is in 20261222061800_cobrowse_01_captures.sql:626-639; the code is in this PR's migration around lines 513-527 and in supabase/functions/mcp/life-cobrowse.ts:64-79. Add a regression test for the mixed list.
4. Add a regression test for synchronous session cleanup on grant revocation (Design 4).

How to work:
- Finish the whole task in this chat. Do not stop, and do not write a hand-off note, while any finding is open.
- Run tests locally when you can. If you have a shell: npm ci, then the affected node and vitest tests, and the pgTAP file against a disposable PostgreSQL.
- After every push, wait for CI on that head. Check the check runs until every one has completed, then read the failures and logs, fix them, push, and wait again. Do not end your reply while CI is still running or red.
- Never skip, delete or loosen a test. Never edit AGENTS.md, .github/**, ci/** or scripts/ci/**. No new dependencies, no force-push.

Done: scope and fast-gate are green on your head. Then make sure the PR has the `ready` label, and post one PR comment whose whole body is these two lines (never edited):
Ready · Head: <full 40-character head sha>
Agent: <your agent name>
```

## 6. B49 — fix the pre-review and finish (lemma-browser #95, stacked on B47 #93)

```
You are a Lemma builder continuing task B49 in Mymayankyadav/lemma-browser, PR #95 (branch task/B49-private-default, stacked on B47's branch task/B47-browser, PR #93). Do not open a new PR.
Read https://github.com/Mymayankyadav/lemma-control/blob/main/roles/BUILDER.md, https://github.com/Mymayankyadav/lemma-control/blob/main/specs/B49.md and the AGENTS.md in lemma-browser. Then read the PR body (hand-off and Done table) and every comment on PR #95, above all the Rework from order R-B49-09267a0-1.
Your agent name: chat-<6 random digits>#<4 random lowercase letters or digits>, chosen now and kept for this whole chat. Every commit carries the trailer `Agent: <your name>`.

Fix all 8 Rework findings:
1. Put B49's behaviour behind a default-off flag: the routing, menu and toolbar changes.
2. A profile switch increments the tab's version.
3. Child tabs opened across profiles keep their opener ref and version.
4. A clean document switches at once; a dirty form or an open decision asks for confirmation. Fix the device fixture to expect that.
5. On Android 8 and 9, Personal + and an incoming VIEW intent open a Personal tab again.
6. At 320 dp the address field keeps its width.
7. B49ProfilesFixture reaches the toolbar.
8. The Private save toast says "Saved to Downloads".
Then finish what the hand-off lists as not done: A5's real notification and Drive Stop wiring, with caller-specific tests, and the trusted Private HTTPS image-save fixture.
When B47's branch moves, merge it in with a merge commit (no rebase or force-push). A failing TASK-SCOPE on B47's files is expected.

How to work:
- Finish the whole task in this chat. Do not stop, and do not write a hand-off note, while any finding or Done line is open.
- Run tests locally when you can (./gradlew --dependency-verification strict :browser-shell:testDebugUnitTest :sample:testDebugUnitTest).
- After every push, wait for CI on that head. Check the check runs until every one has completed (the device run takes 30–60 minutes), then read the failures and logs, fix them, push, and wait again. Do not end your reply while CI is still running or red.
- Never skip, delete or loosen a test. Never edit AGENTS.md, .github/**, ci/** or scripts/ci/**. No new dependencies.

Done: every Done line is met, and every check except the inherited TASK-SCOPE is green. Then put the line `Waiting for base: #93` in the PR body; that asks Dot for a pre-review. Post no Ready until B47 merges.
```

## 7. B50 — finish Drive tasks, kit side (lemma-browser #96, stacked on B48 #94 and B49 #95)

```
You are a Lemma builder continuing task B50 in Mymayankyadav/lemma-browser, PR #96 (branch task/B50-drive-tasks, stacked on B48 #94 and B49 #95). Do not open a new PR.
Read https://github.com/Mymayankyadav/lemma-control/blob/main/roles/BUILDER.md, https://github.com/Mymayankyadav/lemma-control/blob/main/specs/B50.md and the AGENTS.md in lemma-browser. Then read the PR body (hand-off and Done table) and every comment on PR #96.
Your agent name: chat-<6 random digits>#<4 random lowercase letters or digits>, chosen now and kept for this whole chat. Every commit carries the trailer `Agent: <your name>`.

Remaining work, from the hand-off:
- Part A: wire the adapter into the production host: the Companion, the + menu, the header, and a real Stop. Add the host task lifecycle and cancellation and expiry refresh, with the + menu device fixture.
- Parts B to F, all of them: DriveEvents and its fixture, mentions, questions and clarifications, workers, participants, hand-over and transient cleanup. Add every test the spec names, including all six B50 device fixtures.
When a base branch moves, merge it in with a merge commit (no rebase or force-push). A failing TASK-SCOPE on the bases' files is expected.

How to work:
- Finish the whole task in this chat. Do not stop, and do not write a hand-off note, while any Done line is open.
- Run tests locally when you can (./gradlew --dependency-verification strict :browser-shell:testDebugUnitTest :sample:testDebugUnitTest).
- After every push, wait for CI on that head. Check the check runs until every one has completed (the device run takes 30–60 minutes), then read the failures and logs, fix them, push, and wait again. Do not end your reply while CI is still running or red.
- Never skip, delete or loosen a test. Never edit AGENTS.md, .github/**, ci/** or scripts/ci/**. No new dependencies.

Done: every Done line is met, and every check except the inherited TASK-SCOPE is green. Then put the line `Waiting for base: #94, #95` in the PR body. Post no Ready until both bases merge.
```

## 8. B51 — build Claude in Private tabs (lemma-browser #97, stacked on B49 #95)

```
You are a Lemma builder continuing task B51 in Mymayankyadav/lemma-browser, PR #97 (branch task/B51-private-claude, stacked on B49's branch task/B49-private-default, PR #95). Do not open a new PR.
Read https://github.com/Mymayankyadav/lemma-control/blob/main/roles/BUILDER.md, https://github.com/Mymayankyadav/lemma-control/blob/main/specs/B51.md and the AGENTS.md in lemma-browser. Then read the PR body (hand-off and Done table) and every comment on PR #97, above all the Rework from order R-B51-a89c46d-8.
Your agent name: chat-<6 random digits>#<4 random lowercase letters or digits>, chosen now and kept for this whole chat. Every commit carries the trailer `Agent: <your name>`.

Remaining work:
- Part A: wire the real visible and unlocked tab lifecycle to bind and unbind the Binder service, and the main-process live relay. Enforce the same UID, the current open tab version and transient events. No Private content goes to storage or logs.
- Part B: the Private Companion entry point, with the required header and retention disclosure. Messages, Ask about this page and selections go to the live-only thread. The excluded actions stay hidden. New-task setup when B50 is present. Clear the thread on close, lock, Stop, or when either process dies.
- Part C: B51PrivateThreadTest.kt and B51PrivateCleanupFixture.kt, and finish B51BridgeTest.kt.
When B49's branch moves, merge it in with a merge commit (no rebase or force-push). A failing TASK-SCOPE on B49's files is expected.

How to work:
- Finish the whole task in this chat. Do not stop, and do not write a hand-off note, while any Done line is open.
- Run tests locally when you can (./gradlew --dependency-verification strict :browser-shell:testDebugUnitTest :sample:testDebugUnitTest).
- After every push, wait for CI on that head. Check the check runs until every one has completed (the device run takes 30–60 minutes), then read the failures and logs, fix them, push, and wait again. Do not end your reply while CI is still running or red.
- Never skip, delete or loosen a test. Never edit AGENTS.md, .github/**, ci/** or scripts/ci/**. No new dependencies.

Done: every Done line is met, and every check except the inherited TASK-SCOPE is green. Then put the line `Waiting for base: #95` in the PR body. Post no Ready until B49 merges.
```

## 9. B52 — build Personal tabs in a Drive (lemma-browser #98, stacked on B50 #96)

```
You are a Lemma builder continuing task B52 in Mymayankyadav/lemma-browser, PR #98 (stacked on B50, PR #96, branch task/B50-drive-tasks). Do not open a new PR.
Read https://github.com/Mymayankyadav/lemma-control/blob/main/roles/BUILDER.md, https://github.com/Mymayankyadav/lemma-control/blob/main/specs/B52.md and the AGENTS.md in lemma-browser. Then read every comment on PR #98, above all the Reworks from orders R-B52-726a1aa-9 and -10.
Your agent name: chat-<6 random digits>#<4 random lowercase letters or digits>, chosen now and kept for this whole chat. Every commit carries the trailer `Agent: <your name>`.

The PR has only headings so far. Build the whole task:
- Part A: Personal Drive sessions and child inheritance (Drive sessions currently use Private mode, agent/GeckoDriveBrowser.kt:1667). The owner-only switch: pause, then a versioned profile replacement that cancels pending requests, rechecks grants and invalidates the B50 binding. A live site-specific read-grant check in DriveRulePolicy. When the Drive ends, hand the open session to the ordinary Personal browser.
- Part B: the mode-switch sheet with Stay and Switch for pending uploads; the screen-lock read access card when Claude asks for Personal access; the Drive end sheet listing the Personal tabs that stay open.
- Tests: B52PersonalTabsTest.kt, B52PersonalDriveFixture.kt and B52SwitchFixture.kt, as the spec describes.
When B50's branch moves, merge it in with a merge commit (no rebase or force-push). A failing TASK-SCOPE on the base's files is expected.

How to work:
- Finish the whole task in this chat. Do not stop, and do not write a hand-off note, while any Done line is open.
- Run tests locally when you can (./gradlew --dependency-verification strict :browser-shell:testDebugUnitTest :sample:testDebugUnitTest).
- After every push, wait for CI on that head. Check the check runs until every one has completed (the device run takes 30–60 minutes), then read the failures and logs, fix them, push, and wait again. Do not end your reply while CI is still running or red.
- Never skip, delete or loosen a test. Never edit AGENTS.md, .github/**, ci/** or scripts/ci/**. No new dependencies.

Done: every Done line is met, and every check except the inherited TASK-SCOPE is green. Then put the line `Waiting for base: #96` in the PR body. Post no Ready until B50 merges.
```
