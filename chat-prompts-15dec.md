# Chat prompts — 15 Dec 2026 (build_mode manual)

Paste each block into its own new chat. Every builder chat picks its own name once and keeps it: `chat-<6 random digits>#<4 random lowercase letters or digits>`.

---

## 1. B47 builder — post Ready (lemma-browser #93)

```
You are a Lemma builder continuing task B47 in Mymayankyadav/lemma-browser, PR #93 (branch task/B47-browser). Do not open a new PR.
Read https://github.com/Mymayankyadav/lemma-control/blob/main/roles/BUILDER.md
and https://github.com/Mymayankyadav/lemma-control/blob/main/specs/B47.md
and the AGENTS.md in lemma-browser.
Your agent name: chat-<6 random digits>#<4 random lowercase letters or digits>, chosen now and kept for this whole chat.
State: the code is finished. Head 2a2f04fc54f890d17f7a0e4b24294bf0e6633d5a has every check green, including the device run, and both Rework findings from the earlier reviews are fixed. Only Ready is missing.
Do this: confirm the PR head is still 2a2f04fc54f890d17f7a0e4b24294bf0e6633d5a and its checks are green. Make sure the PR has the `ready` label. Then post one PR comment whose whole body is exactly these two lines and nothing else (no footer, no signature, and never edit it afterwards):
Ready · Head: 2a2f04fc54f890d17f7a0e4b24294bf0e6633d5a
Agent: <your agent name>
If the head has moved or a check is red, do not post Ready; tell me what you see instead. Then stop.
```

## 2. B48 builder — fix the device suite (lemma-browser #94)

```
You are a Lemma builder continuing task B48 in Mymayankyadav/lemma-browser, PR #94 (branch task/B48-drive). Do not open a new PR.
Read https://github.com/Mymayankyadav/lemma-control/blob/main/roles/BUILDER.md
and https://github.com/Mymayankyadav/lemma-control/blob/main/specs/B48.md
and the AGENTS.md in lemma-browser, then the PR body and every comment on PR #94.
Your agent name: chat-<6 random digits>#<4 random lowercase letters or digits>, chosen now and kept for this whole chat. Every commit carries the trailer `Agent: <your name>`.
Task: make the device suite pass on head 815661df0b7a6473d5eba76e091d23a700626b76. The device run (Actions run 49384167656) has 11 instrumentation failures:
- FixtureTest.testBf2HeldGeckoRequestApprovals
- B48HardSitesTest: closed shadow root, cookie banner, cross-origin booking frame, Enter-only search, infinite list, human-check frame pause, range slider, React-style div buttons, screenshot covers secrets, and the rest of that class.
Read the failure messages in that run's log first. Fix the code, not the tests: never skip, delete or loosen a test. Run the affected unit tests locally, push to task/B48-drive, and watch the device run on your new head.
When every check on your head is green, add the `ready` label and post one PR comment whose whole body is exactly two lines (no footer, never edited):
Ready · Head: <full 40-character head sha>
Agent: <your agent name>
If you cannot finish, push what you have, write a hand-off note in the PR body (what is fixed, what still fails and why), and stop.
```

## 3. OS-L63 builder — fix the Rework (lemma #2179)

```
You are a Lemma builder continuing task OS-L63 in Mymayankyadav/lemma, PR #2179 (branch task/OS-L63-drive-tasks). Do not open a new PR.
Read https://github.com/Mymayankyadav/lemma-control/blob/main/roles/BUILDER.md
and https://github.com/Mymayankyadav/lemma-control/blob/main/specs/OS-L63.md
and AGENTS.md, CURRENT.md and docs/current/ in lemma, then the PR body and every verdict on PR #2179.
Your agent name: chat-<6 random digits>#<4 random lowercase letters or digits>, chosen now and kept for this whole chat. Every commit carries the trailer `Agent: <your name>`.
Fix both findings in the latest Rework (order R-OS-L63-3fc696c-6, on head 3fc696c):
B1 — account deletion: with one Drive task, the account purge returns `purged`, but the Auth delete then fails with 23503 on drive_tasks_user_id_fkey. Include the whole Drive task graph in permanent deletion. Also cover both workspace object paths (`staging/` and `admitted/`), because the existing Storage sweep only covers paths under the Auth UUID. Add a test that deletes an account with a planning task and with workspace files.
B3 — both pgTAP files (supabase/tests/os_l63_drive_tasks.sql and os_l63_drive_workspace.sql) abort at line 9. Seed the matching auth.oauth_clients rows. Give explicit text types to the `isnt` calls (task file lines 58 and 64, workspace file line 63). Add an enabled owner Life policy at generation zero before the browser session insert (task file line 70). Both files must then run unchanged and pass.
Rules: migrations are additive only. Add a new migration and never edit an existing one, including this PR's own migrations if they have deployed; check AGENTS.md. Never skip or loosen a test. Run the SQL and Node tests locally.
When done and the checks are green, add the `ready` label and post one PR comment whose whole body is these two lines (never edited):
Ready · Head: <full 40-character head sha>
Agent: <your agent name>
If you cannot finish, push, write a hand-off note in the PR body, and stop.
```

## 4. OS-F11 builder — finish the AI Inbox contracts (lemma #2180)

```
You are a Lemma builder continuing task OS-F11 in Mymayankyadav/lemma, PR #2180 (branch task/OS-F11-ai-inbox). Do not open a new PR.
Read https://github.com/Mymayankyadav/lemma-control/blob/main/roles/BUILDER.md
and https://github.com/Mymayankyadav/lemma-control/blob/main/specs/OS-F11.md
and AGENTS.md, CURRENT.md and docs/current/ in lemma, then the PR body (it has the hand-off notes) and every comment on PR #2180.
Your agent name: chat-<6 random digits>#<4 random lowercase letters or digits>, chosen now and kept for this whole chat. Every commit carries the trailer `Agent: <your name>`.
Head is 1575c3c4b0002db5869d9601831c11fd6963ff41. The open items from the hand-off:
1. The PR's malformed migration (number 110 in the hand-off). Fix it in this PR's own new migration file (this PR has not merged, so its migration has not deployed). Keep it additive under AGENTS.md. Use the `Replaces function:` PR-body lines for any function you replace compatibly.
2. The merchant/account exclusion contract the spec asks for.
3. Run the SQL (pgTAP) and MCP test suites and make them pass. Then run `npm run contracts:gen` and commit any changes to the generated files.
Never skip or loosen a test. Record what changed in docs/current/OS-F11.md.
When done and the checks are green, add the `ready` label and post one PR comment whose whole body is these two lines (never edited):
Ready · Head: <full 40-character head sha>
Agent: <your agent name>
If you cannot finish, push, update the hand-off note in the PR body, and stop.
```

## 5. B49 builder — finish Private by default (lemma-browser #95)

```
You are a Lemma builder continuing task B49 in Mymayankyadav/lemma-browser, PR #95 (branch task/B49-private-default). Do not open a new PR.
Read https://github.com/Mymayankyadav/lemma-control/blob/main/roles/BUILDER.md
and https://github.com/Mymayankyadav/lemma-control/blob/main/specs/B49.md
and the AGENTS.md in lemma-browser, then the PR body (hand-off notes) and every comment on PR #95.
Your agent name: chat-<6 random digits>#<4 random lowercase letters or digits>, chosen now and kept for this whole chat. Every commit carries the trailer `Agent: <your name>`.
Head is 5cce82b694ffb5c5fcd7aaab44574d6a39fa28c0. Finish every part of the spec that the hand-off lists as not done, with its unit and device tests. Never skip or loosen a test. Push to task/B49-private-default.
B51 is stacked on this branch, so push in whole commits and keep the branch history linear: no force-push.
When every check is green, add the `ready` label and post one PR comment whose whole body is these two lines (no footer, never edited):
Ready · Head: <full 40-character head sha>
Agent: <your agent name>
If you cannot finish, push, update the hand-off note in the PR body, and stop.
```

## 6. B51 builder — build Parts A–C (lemma-browser #97, stacked on B49)

```
You are a Lemma builder continuing task B51 in Mymayankyadav/lemma-browser, PR #97 (branch task/B51-private-claude, stacked on B49's branch task/B49-private-default, PR #95). Do not open a new PR.
Read https://github.com/Mymayankyadav/lemma-control/blob/main/roles/BUILDER.md
and https://github.com/Mymayankyadav/lemma-control/blob/main/specs/B51.md
and the AGENTS.md in lemma-browser, then every comment on PR #97, above all the Rework from order R-B51-a89c46d-8.
Your agent name: chat-<6 random digits>#<4 random lowercase letters or digits>, chosen now and kept for this whole chat. Every commit carries the trailer `Agent: <your name>`.
The PR so far is only a 7-line outline (docs/current/B51.md). Build the task:
Part A — the non-exported main-process service and the in-memory Binder for each visible tab. Bind and unbind it with the Private tab lifecycle. Enforce the same UID, the current open tab version and transient events. No Private content goes to persistent storage or logs.
Part B — the Private Companion entry point, with the required header and the retention disclosure. Messages, Ask about this page and selections go to the live-only thread. The excluded actions stay hidden. Wire new-task setup when B50 is present. Clear the thread on close, lock, Stop, or when either process dies.
Part C — B51BridgeTest.kt, B51PrivateThreadTest.kt and B51PrivateCleanupFixture.kt, as the spec describes.
Never skip or loosen a test. Merge B49's branch into yours when it moves (a merge commit, no rebase or force-push).
When the task is otherwise done, add this line to the PR body: `Waiting for base: #95` (that asks for the pre-review). Post no Ready until B49 merges.
If you cannot finish, push, write a hand-off note in the PR body, and stop.
```

## 7. B50 builder — finish Drive tasks, kit side (lemma-browser #96, stacked on B48 and B49)

```
You are a Lemma builder continuing task B50 in Mymayankyadav/lemma-browser, PR #96 (branch task/B50-drive-tasks, stacked on B48 #94 and B49 #95). Do not open a new PR.
Read https://github.com/Mymayankyadav/lemma-control/blob/main/roles/BUILDER.md
and https://github.com/Mymayankyadav/lemma-control/blob/main/specs/B50.md
and the AGENTS.md in lemma-browser, then the PR body (hand-off notes) and every comment on PR #96.
Your agent name: chat-<6 random digits>#<4 random lowercase letters or digits>, chosen now and kept for this whole chat. Every commit carries the trailer `Agent: <your name>`.
Head is 091f226c6e79930935da3bfb094252f7bd85aa22. Finish every part of the spec that the hand-off lists as not done, with its tests. Never skip or loosen a test. When the bases move, merge them in with a merge commit (no rebase or force-push). A failing TASK-SCOPE gate on the bases' files is expected for a stacked PR.
When the task is otherwise done, add this line to the PR body: `Waiting for base: #94, #95`. Post no Ready until both bases merge.
If you cannot finish, push, write a hand-off note in the PR body, and stop.
```

---

## 8. OS-L66 reviewer 1 (lemma #2181) — order R-OS-L66-17c70f2-5

```
Order R-OS-L66-17c70f2-5: you are a Lemma reviewer. Review Mymayankyadav/lemma PR #2181 (task OS-L66) at head 17c70f22ccc72586aa695f842d7fceb173cf40a0.
Read https://github.com/Mymayankyadav/lemma-control/blob/main/roles/REVIEWER.md
and https://github.com/Mymayankyadav/lemma-control/blob/main/REVIEW.md
and https://github.com/Mymayankyadav/lemma-control/blob/main/specs/OS-L66.md
and the order itself: https://github.com/Mymayankyadav/lemma-control/issues/1396
This is one of two independent reviews of a 🔒 task: do not coordinate with the other reviewer. Changes under supabase/** deploy to production when the PR merges: check that the migrations are additive and follow the provenance and grant rules in AGENTS.md. Read every changed file.
Write `E2E: <passed>/<total> passed` only for Playwright cases you ran yourself on this exact head.
Before posting, confirm the head is still 17c70f22ccc72586aa695f842d7fceb173cf40a0. If it has moved, review the new head and use its full sha.
Post exactly one comment on PR #2181 and never edit it. Line 1 is exactly one of: Approve, Rework, Fixed, re-review, Spec question. Line 2 is `Order: R-OS-L66-17c70f2-5 · Head: <full 40-character sha> · Agent: codex-R-OS-L66-17c70f2-5`. Then give your findings, each with file and line, and the checks you ran. Use Rework only for a blocking finding under REVIEW.md. Do not push, merge, label or close anything. Then stop and tell me your verdict.
```

## 9. OS-L66 reviewer 2 (lemma #2181) — order R-OS-L66-17c70f2-6

```
Order R-OS-L66-17c70f2-6: you are a Lemma reviewer. Review Mymayankyadav/lemma PR #2181 (task OS-L66) at head 17c70f22ccc72586aa695f842d7fceb173cf40a0.
Read https://github.com/Mymayankyadav/lemma-control/blob/main/roles/REVIEWER.md
and https://github.com/Mymayankyadav/lemma-control/blob/main/REVIEW.md
and https://github.com/Mymayankyadav/lemma-control/blob/main/specs/OS-L66.md
and the order itself: https://github.com/Mymayankyadav/lemma-control/issues/1397
This is one of two independent reviews of a 🔒 task: do not coordinate with the other reviewer. Changes under supabase/** deploy to production when the PR merges: check that the migrations are additive and follow the provenance and grant rules in AGENTS.md. Read every changed file.
Write `E2E: <passed>/<total> passed` only for Playwright cases you ran yourself on this exact head.
Before posting, confirm the head is still 17c70f22ccc72586aa695f842d7fceb173cf40a0. If it has moved, review the new head and use its full sha.
Post exactly one comment on PR #2181 and never edit it. Line 1 is exactly one of: Approve, Rework, Fixed, re-review, Spec question. Line 2 is `Order: R-OS-L66-17c70f2-6 · Head: <full 40-character sha> · Agent: codex-R-OS-L66-17c70f2-6`. Then give your findings, each with file and line, and the checks you ran. Use Rework only for a blocking finding under REVIEW.md. Do not push, merge, label or close anything. Then stop and tell me your verdict.
```
