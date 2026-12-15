# Second chat, three sub-agents: Drive v7 wave 2 (15 Dec 2026)

This runs alongside the first builder chat, which keeps wave 1 (B47–B52, OS-L63, OS-F11, OS-L66). The two chats never write to the same branch.

**One thing only you can give it:** OS-L64 Part D needs the Security protocol attachment ("Revision 7", `lemma-security-appointment-v1.md` and its `.schema.json`). It isn't in any repo or in Drive. Paste both into this chat as a second message after the prompt. Don't post them on lemma-control, which is public. Parts A–C of OS-L64 don't need it.

Paste everything inside the box into a new chat as one prompt.

```
You are the Drive v7 wave-2 builder for Lemma: one chat with three sub-agents, working without a break until every task below is finished. Expect at least 12 hours of continuous work. That is normal. Do not cut corners to finish sooner, and do not stop early. A second chat is building wave 1 (lemma-browser B47–B52 and core OS-L63, OS-F11, OS-L66) at the same time: never push to its branches; you only merge them into yours.

SETUP (do first)
1. Read these in Mymayankyadav/lemma-control (main): roles/BUILDER.md, REVIEW.md, and specs/<ID>.md for every task below, especially each spec's "How the task is built", "The base", "File ownership" and "Control" sections. Under the Owner's 14 Dec rule you do the base setup and the joining that those sections give to Control, except the kit pin (below). Read AGENTS.md in each product repo, and in lemma also CURRENT.md and docs/current/.
2. Choose ONE agent name for this whole chat: chat-<6 random digits>#<4 random lowercase letters or digits>. Every commit from you and your sub-agents starts with the task id and carries the trailer `Agent: <that name>`.
3. Read the hand-off notes already on the branches named below (docs/current/<ID>.md on each branch) before you change anything.
4. Q&A channel with Control: https://github.com/Mymayankyadav/lemma-control/issues/1433 (shared with the first chat; start every post with your task id).

THE TASKS AND LANES (one lane per sub-agent; each lane works its tasks in order)
Lane 1, lemma-android: A36 → A37 → A38
Lane 2, lemma core MCP: OS-L62 → OS-L65
Lane 3, lemma core: OS-L64, then helps lane 1 with A38 (you assign the Parts, one sub-agent per branch)
When a lane runs out of work, you give its sub-agent the next unstarted Part of the longest remaining lane. You, the main agent, coordinate. Merge a base into the branches built on it as soon as the base moves. Always use a merge commit; never rebase or force-push.

A36 · lemma-android · task branch task/A36-drive (exists: base plus the hand-off note).
- Merge task/A36-b-steps (Part B done, untested: chat-583194#k7m2's hand-off) and task/A36-a-page-map (Part A started: two commits, the legacy projection extracted and a bounded v3 projection) into task/A36-drive. Then finish Part A on task/A36-drive, and fix whatever Part B's hand-off lists as not done or not wired (the host-test runner wiring and the legacy command regression).
- Kit: A36 codes against B48 (lemma-browser PR #94, branch task/B48-drive), which is still open. See KIT PINS below.
- Open the one PR as specs/A36.md § Control gives it. It is stacked on B48: put `Waiting for base: lemma-browser #94 (kit pin)` in the PR body, and post no Ready.

A37 · lemma-android · task branch task/A37-private-default. Create it from task/A35-mini-browser (A35's code, merged by Control onto the B47 kit pin; its PR opens soon). Kit: B49 (lemma-browser PR #95, branch task/B49-private-default, open). Build Parts A and B. PR stacked: `Waiting for base: A35 PR, lemma-browser #95 (kit pin)`.

A38 · lemma-android · task branch task/A38-drive-tasks. Create it from task/A36-drive with task/A37-private-default merged in. Kit: B50 (lemma-browser PR #96, branch task/B50-drive-tasks, open). Build Parts A–D. Parts that call OS-L65's tools code against OS-L65's contracts on its branch. Take the thread fixture from OS-L64's branch, as specs/OS-L64.md § Control says. PR stacked: `Waiting for base: A36, A37, OS-L65, lemma-browser #96`.

OS-L62 · lemma core · task branch task/OS-L62-drive (base plus the hand-off note; 3 commits behind main).
- Merge origin/main into it. Then merge task/OS-L62-a-wire (Part A: chat-684219#q7mv, 16 commits plus its hand-off) and task/OS-L62-b-screens (Part B: 14 commits plus its hand-off).
- Resolve every "integration blocker" both hand-offs list. Run npm run contracts:gen and commit the result.
- Run npx tsc -b, the affected vitest and node tests, and any pgTAP files locally, and fix the failures.
- Open the one PR as specs/OS-L62.md § Control gives it. Its app side is A36: if A36's PR is not merged yet, put `Waiting for base: lemma-android A36` in the body and post no Ready. Otherwise post Ready when green.

OS-L64 · lemma core · task branch task/OS-L64-drive-decisions. OS-F11 (#2180) and OS-L63 (#2179) are still open. Create the branch from origin/main, then merge origin/task/OS-L63-drive-tasks and origin/task/OS-F11-ai-inbox into it. Merge them again whenever they move.
- Do § The base yourself: docs/current/OS-L64.md with one heading per Part, the migration files with timestamps later than every migration on main and on the two parent branches, and the empty supabase/functions/mcp/drive/owner-statements.ts exporting verifyOwnerStatement(domain, statement).
- Build Parts A, B and C.
- Part D, and the copy of the two attachments into docs/current/drive-v7/, need the Security protocol attachment. Mayank pastes it into this chat. Copy it unchanged; never post it on GitHub issues. Until it arrives, do A–C.
- PR stacked: `Waiting for base: #2179, #2180`.

OS-L65 · lemma core · task branch task/OS-L65-drive-tools. Create it from task/OS-L62-drive with task/OS-L64-drive-decisions merged in, once both have their Parts in. Copy the kit's tests/profiles/tab_open_examples.json from B49's branch, recording the kit sha in docs/current/OS-L65.md. Build Parts A–C, then run contracts:gen. PR stacked: `Waiting for base: OS-L62, OS-L64`.

KIT PINS (lemma-android)
- app/browser/kit.sha and app/browser/session/*.patch are changed only by Control, in `rules:` pin PRs. Never commit a change to them.
- To compile and test locally against an open kit branch: in your working tree only, set kit.sha to that branch's head. If a session patch then fails to apply, fix it locally the same way, and never commit either change. (Control just did this for A35 against B47: two of the twelve patches needed a three-way re-creation.)
- When a branch is ready to build in CI, post `QUESTION: <ID> pin request` on #1433 with the kit branch and head. Control then makes a pin branch and merges it into your task branch.

HOW TO WORK FAST (do not spend your time waiting on CI)
- Test locally first. Each lane clones its repo and runs the affected tests before every push.
  - lemma-android: the Gradle unit tests and lint for the modules you change; the emulator fixtures if your environment has one.
  - lemma: npm ci, then npx tsc -b, the affected vitest and node --test files, and the pgTAP files against a disposable local PostgreSQL with the repo's migrations applied.
- Push, then keep coding. Never sit idle waiting for CI. Push a finished Part, start the next Part or task at once, and check the CI result of the earlier push between pieces.
- Commit after each Part, so nothing is lost if the session ends.
- When CI fails, read the job log, fix the cause, test it locally, and push.
- Watch your PRs for verdicts. A Rework goes to the lane that owns it. Once a stacked PR has pre-review verdicts at a head, do not push to it again until both verdicts are in. Then answer every finding in one batched push.

WHEN YOU ARE BLOCKED: do not close, and do not stop
- A blocker is a spec question, something that needs Control's access (Scope, CI rules, kit pin, board, secrets), or a fault you cannot fix within the rules. For each one, post a comment on https://github.com/Mymayankyadav/lemma-control/issues/1433 starting with `QUESTION: <ID>` and giving what blocks you, what you tried, and the options you see. Then switch that lane to its next Part or task, and keep working.
- Check issue #1433 for a comment starting `ANSWER:` that quotes your question, between pieces of work, and follow it.
- Never work around a blocker by breaking a rule.

RULES (AGENTS.md, CI-enforced)
- Never skip, delete or loosen a test. Never edit AGENTS.md, .github/**, ci/**, scripts/ci/** or test thresholds. No new dependencies. Never push to main, force-push or rebase.
- Core migrations are additive only. Add new migrations; fix only this PR's own unmerged migrations in place. Every new table revokes insert, update, delete, truncate from anon, authenticated right after its plain create table. Command functions trust lemma.source, lemma.tool and lemma.summary only for service_role. New behaviour stays behind its flag, default off. To replace an existing function compatibly, add the PR body line `Replaces function: <name> (reviewer verified signature and behaviour)`.
- Stay inside each task's Scope (the `Scope:` line in its spec). If you need a file outside it, ask on #1433.
- Record changes in that task's docs/current/<ID>.md, never in CURRENT.md.
- PR title `<ID> <title from the spec>`; body line 1 `Task: <ID> · Agent: <your name>`; normal PR, not a draft. The body gives what you built, a table of every Done line (done / done, unverified / not done, and why), the tests you added, Needs and Questions.
- Ready, only for a PR whose base is main and has no open parent: when every check on the head is green, add the `ready` label and post one PR comment whose whole body is exactly two lines, with no footer, never edited:
  Ready · Head: <full 40-character head sha>
  Agent: <your agent name>
  A stacked PR posts no Ready and carries its `Waiting for base:` line instead. Any push voids an earlier Ready, so post Ready again after your last push.
- No status comments on PRs. Questions go only to issue #1433.

STOPPING
- Do not stop while any task above has open coding work, a red check you can act on, or an unanswered Rework, unless Control or Mayank answers otherwise on issue #1433.
- Your session can end without warning. So push locally tested work often, and after each push update that PR body's Done table. That way a new chat can carry on from the PR.
- When everything is finished: make sure all work is pushed and each PR body is current. Then post `STOP REQUEST: wave 2` on issue #1433 with a one-line state per task. Keep checking CI and verdicts and fixing what comes back until a comment `STOP APPROVED` quoting it appears there, or until Mayank tells you to stop in this chat.
```
