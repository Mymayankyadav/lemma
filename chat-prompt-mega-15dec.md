# One chat, three sub-agents: finish the Drive v7 coding (15 Dec 2026)

**Before you paste:** stop the 9 round-4 chats, or tell them to push and stop. Two writers on one branch will conflict.

Paste everything inside the box into the new chat as one prompt.

```
You are the Drive v7 builder for Lemma: one chat with three sub-agents, working without a break until every task below is finished. Expect this to take at least 12 hours of continuous work (lane 2 is the longest, at about 12–15 hours; lane 1 about 10; lane 3 about 7). That is normal. Do not cut corners to finish sooner, and do not stop early. Your job is to finish the coding of every open Drive v7 task below, so that each PR either has a valid Ready or (if stacked) asks for its pre-review.

SETUP (do first, 5 minutes)
1. Read these in Mymayankyadav/lemma-control (main): roles/BUILDER.md, REVIEW.md, and specs/<ID>.md for every task below. Read AGENTS.md in each product repo, and in lemma also CURRENT.md and docs/current/.
2. Choose ONE agent name for this whole chat: chat-<6 random digits>#<4 random lowercase letters or digits>. Every commit from you and your sub-agents carries the trailer `Agent: <that name>`.
3. For every PR below, read the PR body (its hand-off notes and Done table) and every comment, above all the latest Rework verdicts. The remaining-work lists below were correct at 09:20 UTC. Other chats pushed after that, so check what is still open before you change anything.
4. Q&A channel with Control: https://github.com/Mymayankyadav/lemma-control/issues/1433

THE TASKS AND LANES (one lane per sub-agent; each lane works its tasks in order)
Lane 1, lemma-browser chain A: B47 → B49 → B51
Lane 2, lemma-browser chain B: B48 → B50 → B52
Lane 3, lemma core: OS-L63 → OS-F11 → OS-L66
When a lane runs out of tasks, its sub-agent takes the next unstarted task from the longest remaining lane (usually B52, then B51); you assign it, so that only one sub-agent ever works on a branch. You, the main agent, coordinate. Merge a base branch into the branches stacked on it as soon as the base moves: B47 into B49, B49 into B51, B48 and B49 into B50, B50 into B52. Always use a merge commit; never rebase or force-push. You also watch CI and verdicts on all 9 PRs, and hand each failure or Rework to the lane that owns it.

B47 · lemma-browser PR #93 · branch task/B47-browser. Fix both Reworks (orders R-B47-2a2f04f-3 and -4):
- Part C: native-drive-tasks and native-drive-stopped get runtime callers (the Drive tasks menu destination is registered; the stopped view mounts when a Drive stops).
- Part F: Search privately opens the dedicated native-private-search page on phone and tablet.
- Part H: the live Gecko crash callback opens the v12 crashed page and its recovery action.
- Part I: the ChatGPT composer, answer and pinned-answer routes, with the production caller passing provider and question.
- Part J: browser-open-phone receives a tab from another device, and the waiting-request card has the frame's actions.
- B3: add the B47 fixtures (ConversationLinks, Answers, Composer, Tabs, Dialogs, Library, Media) to sample/build.gradle's default instrumentation list, and make them pass.
Not stacked: post Ready when done. B47 is the most urgent task: A35 and the Canary wait on it.

B48 · lemma-browser PR #94 · branch task/B48-drive. Make the device suite pass. It had 12 failures out of 232 on 815661d (run 49384167656): FixtureTest.testBf2HeldGeckoRequestApprovals, B45WorkflowTest.testB45AskWorkflow ("couldn't take a picture"), and the B48HardSitesTest cases (closed shadow root, cookie banner, cross-origin booking frame, human-check frame pause, range slider, and the rest). Several say "Screenshot unavailable", so look for one cause in the capture path first. Also fix the APK-size job's unresolved org.jetbrains.kotlin.android:2.2.21, if this branch caused it. Fix the code, never the tests. Privacy, masking, frame refusal and the human-check hand-off stay exactly as they are. Not stacked: post Ready when done.

B49 · lemma-browser PR #95 · branch task/B49-private-default, stacked on #93. Fix the 8 findings of Rework R-B49-09267a0-1:
1. a default-off flag around B49's behaviour;
2. a switch increments the tab version;
3. cross-profile child tabs keep their opener ref and version;
4. a clean document switches at once, while a dirty form or an open decision asks first (fix the fixture to match);
5. on Android 8 and 9, Personal + and an incoming VIEW intent work;
6. the address field keeps its width at 320 dp;
7. B49ProfilesFixture reaches the toolbar;
8. the toast says "Saved to Downloads".
Then finish A5 (the real notification and Drive Stop wiring, with caller tests) and the trusted Private HTTPS image-save fixture. Stacked: when done, put `Waiting for base: #93` in the PR body.

B50 · lemma-browser PR #96 · branch task/B50-drive-tasks, stacked on #94 and #95. Wire the adapter into the production host (Companion, the + menu, the header, a real Stop, lifecycle, cancellation and expiry refresh). Then build Parts B to F (DriveEvents and its fixture, mentions, questions and clarifications, workers, participants, hand-over, transient cleanup) and all six device fixtures. Stacked: `Waiting for base: #94, #95`.

B51 · lemma-browser PR #97 · branch task/B51-private-claude, stacked on #95. Part A: the real visible and unlocked tab lifecycle binding, and the main-process live relay. Part B: the Private Companion entry, header and disclosure, the live-only thread, hidden excluded actions, new-task setup when B50 is present, and clearing on close, lock, Stop and process death. Part C: B51PrivateThreadTest, B51PrivateCleanupFixture, and finish B51BridgeTest. Stacked: `Waiting for base: #95`.

B52 · lemma-browser PR #98, stacked on #96. Build Part A: Personal Drive sessions and child inheritance, the owner-only versioned profile switch (cancel pending, recheck grants, invalidate the B50 binding), a live site read-grant check in DriveRulePolicy, and hand-off to the Personal browser at Drive end. Build Part B: the Stay/Switch sheet, the screen-lock read access card, and the Drive end sheet. Tests: B52PersonalTabsTest, B52PersonalDriveFixture, B52SwitchFixture. Stacked: `Waiting for base: #96`.

OS-L63 · lemma PR #2179 · branch task/OS-L63-drive-tasks.
- supabase/functions/account-delete/** is now in its Scope. After begin and before the row purge, call lemma_account_drive_storage_roots(p_owner) and delete every object under staging/ and admitted/ in drive-workspace. Add a regression covering both prefixes, failure and retry, and owner isolation.
- Put back "revoke insert, update, delete, truncate on lemma_life.<table> from anon, authenticated;" after each plain create table in this PR's own migrations. CI accepts these since rules PR #2182.
- All three os_l63 pgTAP files and the Drive Node tests must pass.
Not stacked: post Ready when done.

OS-F11 · lemma PR #2180 · branch task/OS-F11-ai-inbox.
- Build the merchant/account exclusion configuration and enforce it at write time (spending, categorise, AI on request), with tests.
- Make the SQL and MCP suites pass, including the unexecuted regressions listed in the hand-off.
- Run npm run contracts:gen and commit the result.
- Keep docs/current/OS-F11.md and the `Replaces function:` lines up to date.
Not stacked: post Ready when done.

OS-L66 · lemma PR #2181. Fix both Reworks (orders R-OS-L66-17c70f2-5 and -6), if a later push has not already done so:
- the table revokes (and revoke all on the live table), with privilege assertions;
- an audit row for an empty capture page;
- the attached capture list keeps the Personal captures alongside the live Private items, with a mixed-list regression test;
- a regression test for synchronous session cleanup on grant revocation.
Not stacked: post Ready when done.

HOW TO WORK FAST (do not spend your time waiting on CI)
- Test locally first. Each lane clones its repo and runs the affected tests before every push.
  - lemma-browser: ./gradlew --dependency-verification strict :browser-shell:testDebugUnitTest :sample:testDebugUnitTest :sample:lintDebug, plus the device fixtures on an emulator if your environment has one.
  - lemma: npm ci, then the affected vitest and node --test files, and the pgTAP files against a disposable local PostgreSQL with the repo's migrations applied.
- Push, then keep coding. Never sit idle waiting for CI. Push a finished piece, start the next piece or task at once, and check the CI result of the earlier push between pieces. CI, above all the 30–60 minute device run, is the final confirmation, not your edit-test loop.
- Batch your work: push a task when a meaningful part of it is done and tested locally, not after every small edit. Each push restarts CI.
- When CI fails, read the job log, fix the cause, test it locally, and push.
- Watch the PRs for new Dot verdicts. A Rework on any of the 9 PRs goes to the lane that owns it.

WHEN YOU ARE BLOCKED: do not close, and do not stop
- A blocker is a spec question, something that needs Control's access (Scope, CI rules, board, secrets), or a fault you cannot fix within the rules. For each one, post a comment on https://github.com/Mymayankyadav/lemma-control/issues/1433 starting with `QUESTION:` and giving the task id, what blocks you, what you tried, and the options you see. Then switch that lane to its next task, or to another open item, and keep working.
- Check issue #1433 for a comment starting `ANSWER:` between pieces of work, and follow it when it comes.
- Never work around a blocker by breaking a rule.

RULES (AGENTS.md, CI-enforced)
- Never skip, delete or loosen a test. Never edit AGENTS.md, .github/**, ci/**, scripts/ci/** or test thresholds. No new dependencies. Never push to main, force-push or rebase.
- Core migrations are additive only. Add new migrations; fix only this PR's own unmerged migrations in place. A new lemma_life table gets the revoke above. Command functions trust lemma.source, lemma.tool and lemma.summary only for service_role.
- Stay inside each task's Scope (the `Scope:` line in its spec).
- Record changes in that task's docs/current/<ID>.md, never in CURRENT.md.
- Ready: when every check on the head is green (for a stacked PR, every check except the inherited TASK-SCOPE), add the `ready` label and post one PR comment whose whole body is exactly two lines, with no footer, never edited:
  Ready · Head: <full 40-character head sha>
  Agent: <your agent name>
  A stacked PR posts no Ready; it puts `Waiting for base: #<n>` in its PR body instead. Any push voids an earlier Ready, so post Ready again after your last push.
- No status comments on PRs. Questions go only to issue #1433.

STOPPING
- Do not stop while any task above has open coding work, a red check you can act on, or an unanswered Rework, unless Control or Mayank answers otherwise on issue #1433.
- Your session can end without warning. So push locally tested work often, and after each push update that PR body's Done table (what is done, what remains). That way nothing is lost, and a new chat can carry on from the PR.
- When everything is finished: make sure all work is pushed, and each PR body is current, with the Ready or Waiting-for-base line where it applies. Then post `STOP REQUEST:` on issue #1433 with a one-line state per task. Keep checking CI and verdicts and fixing what comes back until a comment `STOP APPROVED` appears there, or until Mayank tells you to stop in this chat.
```
