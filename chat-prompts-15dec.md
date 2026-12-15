# Chat prompts — 15 Dec 2026, round 2

Round 1 chats stopped early: the prompt allowed a hand-off, and the chats had no shell. These prompts forbid stopping early and make CI the test runner.

- **Prompt A** goes to the 6 builder chats from round 1 that handed off: B48, B49, B50, B51, OS-L63 and OS-F11. Paste it into the **same chat**, with that chat's extra line from the list under it.
- **Prompts B, C and D** each go to a **new** chat.

---

## A. Paste into each round-1 builder chat that handed off (same chat, same agent name)

```
Continue this task now, in this same chat, under the same agent name. Your hand-off came too early: Done lines are still open, and I want them finished, not described.

Rules for the rest of this chat:
1. Do not stop, and do not write a hand-off note, while any Done line in the spec is open. Keep working in this reply for as long as it takes. Implement everything that remains, with its tests.
2. You have no shell. That is expected, and it is never a reason to stop or to label work "unverified". CI is your test runner. Push your commits to the PR branch, then read the check results and logs for your new head (Actions runs, check runs and job logs). Fix what fails and push again. Repeat.
3. If CI is still running when you have nothing left to write, end your reply with exactly this one line: WAITING FOR CI on <full head sha>. I will reply "continue", and then you read the results and carry on. That is the only allowed pause.
4. Never skip, delete or loosen a test. Never edit AGENTS.md, .github/**, ci/** or scripts/ci/**. No force-push. Merge a moved base branch with a merge commit.
5. Finished means every Done line is met and every check on your head is green; a stacked PR's inherited TASK-SCOPE failure doesn't count against you. Then add the `ready` label and post one PR comment whose whole body is exactly these two lines (no footer, never edited):
Ready · Head: <full 40-character head sha>
Agent: <your agent name>
A stacked PR instead puts the line `Waiting for base: #<base PR>` in its PR body and posts no Ready until its base merges.
```

**Extra line for each chat**, pasted under prompt A:

- **B48 chat:** `The device run on your head is the evidence. Open each failing test's stack trace and logcat in the run log, find the cause in the code, and fix it there. Start with the cookie banner and shadow root map cases and the "Screenshot unavailable" cases; they probably share a cause. Then do the Gecko held-request case and B45WorkflowTest. Privacy and masking guarantees stay exactly as they are.`
- **B49 chat:** `Finish A5 (the real notification and Drive Stop wiring, with caller-specific tests) and the trusted Private HTTPS image-save fixture. Then get the full gate and device suite green on your head.`
- **B50 chat:** `Wire the adapter into the production host (Companion, the + menu and the header, with a real Stop). Then build Parts B to F with their events, fixtures and tests.`
- **B51 chat:** `Wire the real visible and unlocked tab lifecycle and the main-process live relay. Then build Part B (the Private Companion UI and live-only thread) and Part C (B51PrivateThreadTest and B51PrivateCleanupFixture).`
- **OS-L63 chat:** `Control expanded your Scope: supabase/functions/account-delete/** is now in it (lemma-control specs/OS-L63.md). In index.ts, after begin and before the row purge, call lemma_account_drive_storage_roots(p_owner) and delete every object under both roots in drive-workspace. Add a regression for both prefixes, failure and retry, and owner isolation. Control also fixed CI (rules PR #2182, merged): a revoke on a new lemma_life table now passes MIGRATION-ADDITIVE. So in your own unmerged migrations, put back "revoke insert, update, delete, truncate on lemma_life.<table> from anon, authenticated;" right after each plain "create table" (AGENTS.md requires it). Make sure the sql job runs your three pgTAP files and passes.`
- **OS-F11 chat:** `Build the merchant/account exclusion configuration and enforce it at write time: spending, categorise and AI on request, with regression tests. Then make the sql and MCP jobs pass on your head, and commit the output of npm run contracts:gen (if no job runs it, write the generated files exactly as the generator would and let the contracts test check them).`

---

## B. OS-L66 builder (new chat) — fix the two Reworks on lemma #2181

```
You are a Lemma builder continuing task OS-L66 in Mymayankyadav/lemma, PR #2181 (branch from the PR). Do not open a new PR.
Read https://github.com/Mymayankyadav/lemma-control/blob/main/roles/BUILDER.md
and https://github.com/Mymayankyadav/lemma-control/blob/main/specs/OS-L66.md
and AGENTS.md, CURRENT.md and docs/current/ in lemma, then both Rework verdicts on PR #2181 (orders R-OS-L66-17c70f2-5 and -6, on head 17c70f2).
Your agent name: chat-<6 random digits>#<4 random lowercase letters or digits>, chosen now and kept for this whole chat. Every commit carries the trailer `Agent: <your name>`.
Fix all three findings:
1. Table revokes: right after each plain "create table" in this PR's new migration (20261223214507_os_l66_private_companion.sql, not yet deployed), add "revoke insert, update, delete, truncate on lemma_life.<table> from anon, authenticated;". Add "revoke all" on the live table as Design 2 asks. CI now accepts these on new lemma_life tables (rules PR #2182, merged). Add pgTAP assertions on the effective table privileges.
2. Audit: every Private read writes a private_companion_audit row, including a successful empty capture page of a claimed Private turn. Record categorical metadata only, never content. Add a pgTAP assertion for the ordinary zero-capture turn.
3. Regression (B1): the ordinary attached capture list must keep returning the authorized Personal captures alongside the live Private items, with coherent pagination. Base behaviour is in 20261222061800_cobrowse_01_captures.sql:626-639; the code is in the migration around lines 513-527 and in supabase/functions/mcp/life-cobrowse.ts:64-79. Add a regression test for the mixed list.
Also add a regression test for the synchronous session cleanup on grant revocation (Design 4).

Rules: do not stop, and do not write a hand-off, while any finding or Done line is open. You have no shell; that is expected. CI is your test runner: push, read the check results and logs for your head, fix, and push again. If CI is still running when you have nothing left to write, end with exactly: WAITING FOR CI on <full head sha>. I will reply "continue". Never skip or loosen a test; never edit AGENTS.md, .github/**, ci/** or scripts/ci/**; no force-push.
Finished means all checks green on your head. Then add the `ready` label and post one PR comment whose whole body is these two lines (never edited):
Ready · Head: <full 40-character head sha>
Agent: <your agent name>
```

---

## C. B47 reviewer 1 (new chat) — order R-B47-2a2f04f-1

```
Order R-B47-2a2f04f-1: you are a Lemma reviewer. Review Mymayankyadav/lemma-browser PR #93 (task B47, 🔒 two approvals) at head 2a2f04fc54f890d17f7a0e4b24294bf0e6633d5a.
Read https://github.com/Mymayankyadav/lemma-control/blob/main/roles/REVIEWER.md
and https://github.com/Mymayankyadav/lemma-control/blob/main/REVIEW.md
and https://github.com/Mymayankyadav/lemma-control/blob/main/specs/B47.md
and the order: https://github.com/Mymayankyadav/lemma-control/issues/1398
This PR has 2 earlier Rework verdicts on a0f63d6 (orders R-B47-a0f63d6-1 and -2). Read them first and check each finding is fixed. Control accepted that the task and stopped views are host-callable rather than mounted routes (kit scope). This is one of two independent reviews; do not coordinate with the other reviewer. Read every changed file. All checks on this head are green, including the device run; check them yourself.
Before posting, confirm the head is still 2a2f04fc54f890d17f7a0e4b24294bf0e6633d5a.
Post exactly one comment on PR #93, and never edit it. Line 1 is exactly one of: Approve, Rework, Fixed, re-review, Spec question. Line 2 is exactly: Order: R-B47-2a2f04f-1 · Head: <full 40-character sha> · Agent: codex-R-B47-2a2f04f-1
Then give your findings, each with file and line, and the checks you looked at. Add no footer or signature. Use Rework only for a blocking finding under REVIEW.md, never for style. Do not push, merge, label or close anything. Then stop and tell me your verdict.
```

## D. B47 reviewer 2 (new chat) — order R-B47-2a2f04f-2

```
Order R-B47-2a2f04f-2: you are a Lemma reviewer. Review Mymayankyadav/lemma-browser PR #93 (task B47, 🔒 two approvals) at head 2a2f04fc54f890d17f7a0e4b24294bf0e6633d5a.
Read https://github.com/Mymayankyadav/lemma-control/blob/main/roles/REVIEWER.md
and https://github.com/Mymayankyadav/lemma-control/blob/main/REVIEW.md
and https://github.com/Mymayankyadav/lemma-control/blob/main/specs/B47.md
and the order: https://github.com/Mymayankyadav/lemma-control/issues/1399
This PR has 2 earlier Rework verdicts on a0f63d6 (orders R-B47-a0f63d6-1 and -2). Read them first and check each finding is fixed. Control accepted that the task and stopped views are host-callable rather than mounted routes (kit scope). This is one of two independent reviews; do not coordinate with the other reviewer. Read every changed file. All checks on this head are green, including the device run; check them yourself.
Before posting, confirm the head is still 2a2f04fc54f890d17f7a0e4b24294bf0e6633d5a.
Post exactly one comment on PR #93, and never edit it. Line 1 is exactly one of: Approve, Rework, Fixed, re-review, Spec question. Line 2 is exactly: Order: R-B47-2a2f04f-2 · Head: <full 40-character sha> · Agent: codex-R-B47-2a2f04f-2
Then give your findings, each with file and line, and the checks you looked at. Add no footer or signature. Use Rework only for a blocking finding under REVIEW.md, never for style. Do not push, merge, label or close anything. Then stop and tell me your verdict.
```
