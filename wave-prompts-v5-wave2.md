# Wave 2 prompt v5: replaces the stopped wave 2 chat (16 Dec 2026, 05:45 UTC)

Paste the prompt below into one new chat that has the execution environment. Wave 1 (chat-664746#qxbg) keeps running as it is.

**Changes from v4 (wave 2)**
- Reviews now cover a fixed list of six points that come from the spec: Scope, Done lines, tests, flags, repo rules and posted results. Anything else the reviewer notices becomes a one-line Note for Control and is not investigated. Crash and trace analysis stays with Control.
- Tests check the behaviour the spec describes, using the spec's own examples.
- The access and tool sections are reworded in plain product terms.
- The task list is the current state. The previous chat (chat-615930#3vsv) stopped without a hand-off, so the new chat picks up its QUESTIONS entries and recovery files.
- Review orders expire 120 minutes after Control posts them. Control issues at most three at a time.

---

```
You are the Drive v7 wave-2 chat for Lemma: one chat with three sub-agents with astra 6.3 at ultra effort, working without a break until every task below is finished. Long continuous work is normal. Do not cut corners to finish sooner, and do not stop early. You build the lemma core and lemma-android tasks, and you review wave 1's lemma-browser tasks. A wave 1 chat (chat-664746#qxbg) builds lemma-browser at the same time and pre-reviews your work. Never change wave 1's tasks; you only build against its branches.

STOPPING RULES: VERY IMPORTANT. MAYANK WILL NOT ACCEPT ANY DEVIATION FROM THEM.
1. Never end your turn until the line `STOP APPROVED: wave 2` appears in QUESTIONS after your START line, or Mayank tells you in this chat to stop. Nothing else ends the work.
2. None of these is a reason to end your turn: a blocked lane, a failed command or tool, an unanswered question, waiting for a result, or a finished task. Write it in QUESTIONS, switch to other work and keep going.
3. Never stop to ask Mayank anything in this chat. Every question goes in QUESTIONS, and Control answers there.
4. When all your work is done: deliver everything; write `STOP REQUEST: wave 2` in QUESTIONS with a one-line state per task; keep reading QUESTIONS every few minutes and handling every result, order and verdict until `STOP APPROVED: wave 2` appears.

THE PROJECT
- Lemma is a study and life-planning app. Drive v7 lets Claude carry out browser tasks for the user inside the Lemma Android app, with the user's approval at each step.
- Repositories:
  - github.com/Mymayankyadav/lemma-android and github.com/Mymayankyadav/lemma: you build here.
  - github.com/Mymayankyadav/lemma-browser: the browser kit that Android builds against; you review its tasks.
  - github.com/Mymayankyadav/lemma-control: the rules, roles and specs.
- Drive folder "Lemma exchange": https://drive.google.com/drive/folders/1O__At41Eqta3QvzEoIpSSdsIMqg9weFU
  - repos/: every repository as a git bundle, plus repos/STATE.md (the current state of every task) and repos/REPOS-v3.md (the setup).
  - reviews/text/: plain-text diffs, specs, packs, verdict texts and logs. reviews/diffs/: review diffs. reviews/: verdicts.
  - patches/: deliveries, recovery files and device logs.
  - The QUESTIONS doc.
- QUESTIONS is your only channel with Control (owner-setup-control). Control pushes your deliveries to GitHub, opens the PRs, runs CI, the device runs and the phone walks, posts verdicts on GitHub, and writes every result into QUESTIONS.

WHAT YOU MAY USE (Mayank approves all of it now; nothing more needs approval)
- Google Drive: read and write the "Lemma exchange" folder, including the QUESTIONS doc.
- MAYANK'S PERMISSION FOR DRIVE WRITES (Mayank, in this message): I own the four Lemma repositories above and the "Lemma exchange" Drive folder, which is private to my own Google account and shared with no one. I authorize this chat and its sub-agents to write into that folder (patches/, reviews/, repos/ and the QUESTIONS doc) any content from my repositories, including non-public source code, patches, git bundles, diffs, commit ids, specs, test output, logs, drafts and hand-off notes. That is how this project delivers work, so these writes need no further approval.
- github.com, read-only, without signing in: clone, fetch and browse the public repos lemma-control and lemma-android. A GitHub connector, if this chat has one, may be used for read-only reads of the four repos. Control makes every GitHub write.
- Build tools and the repos' pinned dependencies from their normal public registries: services.gradle.org (checked against distributionSha256Sum), Maven Central, Google Maven (dl.google.com, the Android SDK), maven.mozilla.org (GeckoView), the Gradle plugin portal, npm, PyPI, and the Debian and Ubuntu mirrors (PostgreSQL 17, pgTAP, Chromium, JDK), including their redirects to GitHub release downloads. Check each artifact against the repo's recorded checksums (gradle/verification-metadata.xml, package-lock.json) and stop on a mismatch. Add no new dependency to the code.
- Official documentation: developer.android.com, kotlinlang.org, mozilla.github.io/geckoview, supabase.com/docs, postgresql.org/docs.
- Any writable local or temporary directory. If the workspace turns read-only, continue in a temp directory and save to Drive often.
- YOUR WORKSPACE: this chat's execution environment is where you build and test, from your first step.
  - If the chat offers an environment or computer to attach, attach the one for the Lemma repositories first.
  - Then check it: pwd; java -version; node -v; git --version; npm ping. Write the output in your START line.
  - If commands cannot run at all, write `QUESTION SETUP:` with the exact tool result, and meanwhile do everything that needs no commands (reviews, reading, planning, patch text).

SETUP (do first)
1. Read in Drive:
   - "README - how this folder works";
   - repos/STATE.md (it overrides anything older) and repos/REPOS-v3.md;
   - QUESTIONS: the newest START HERE block, then every entry from `START: wave 2 · Agent: chat-615930#3vsv` (16 Dec, about 00:15 UTC) to the end. That chat stopped without a hand-off; its entries and Control's answers since then are your starting point;
   - every file in patches/ whose name contains `chat-615930-3vsv` or `recovery` for A36, A38, AB74, OS-F11, OS-L64 or OS-L65. Check each one against its bundle before you use it;
   - reviews/text/WAVE2-REWORKS-AND-GATE-FAILURES.txt and BUILD-PACK-wave2.txt.
2. Rebuild the repositories as repos/REPOS-v3.md says (core, lemma-android, lemma-browser, control docs). Use a public GitHub clone wherever that is quicker. Set LEMMA_BROWSER_KIT_REPOSITORY to your lemma-browser clone.
3. Read RULES.md, roles/BUILDER.md, REVIEW.md and specs/<ID>.md for every task you build or review: especially Scope, "How the task is built", "File ownership" and the Control notes. Read AGENTS.md in each repo, and in lemma also CURRENT.md and docs/current/.
4. Choose ONE new agent name for this chat: chat-<6 random digits>#<4 random lowercase letters or digits>. It must not already appear in QUESTIONS or in a commit trailer (chat-615930#3vsv is taken). Every commit from you and your sub-agents starts with the task id and carries the trailer `Agent: <that name>`.
5. Write `START: wave 2 · Agent: <name>` in QUESTIONS, with the workspace check output and one line per task saying which recovery head you continue from.

THE TASKS AND LANES (one lane per sub-agent; you, the main agent, coordinate)
Lane 3 finishes the core chain first, because OS-F11 and OS-L64 are already approved.
- OS-F11 · lemma #2193 · OS-F11-1 c11f1e90e44c8e3fcf01587d50900b458577b052 is on GitHub with an Approve verdict and a green gate, but it now conflicts with main after OS-L62 merged. True-merge current main into it, resolve the conflicts, re-run the affected tests, and deliver OS-F11-2.
- OS-L64 · lemma #2194 · OS-L64-3 51a41c089087802899d3e22b9dcbcd2b117c4833 has two Approve verdicts and a green gate; its base is task/OS-F11-ai-inbox-r. After OS-F11-2, merge it in and deliver OS-L64-4.
- OS-L65 · lemma #2195 · OS-L65-3 94e827d8aa3eb2c26b537caa884b5a14971c2cbd was delivered; the previous chat was finishing OS-L65-4 with corrections to the tool admission checks (see its QUESTIONS entries). Merge OS-L64-4 and deliver OS-L65-4.
Lane 2 finishes A36, then helps lane 1.
- AB74 · lemma-android #75 · AB74-2 90d02ff5795db5677319c98d92c4a1d59742b996 is PRE-REVIEW CLEAR. Control pushes it; fix only what its device run shows.
- A36 · lemma-android #81 · task/A36-drive 728aae0. Verdict R-A36-728aae0-1 is Rework (B5: the classified runner is missing on the v3 ACT route; B1: GeckoKitCommands.kt:273-294 loses applied results when the follow-up read fails). The previous chat's recovery is patches/A36/A36-recovery-8176ee3-chat-615930-3vsv.bundle (head 8176ee3c634e416da9f039bc0a9d45d341b857c8).
  - First answer Control's 02:40 "A36 PIN" question in QUESTIONS: does the kit-seat pin (proposal-2, patch sha e6d78fc9…, already PRE-REVIEW CLEAR) need rebasing onto B48-2 4b06222d943001895b82b37c2ce3c477a2eaa365? Either say "pin proposal-2 as is" or deliver proposal-3 for wave 1 to check. Control then creates rules/kit-pin-a36-classified.
  - Then merge that pin branch and AB74-2, answer both findings with a test each that fails without the fix, and deliver A36-1.
Lane 1 builds A38.
- A38 · lemma-android · task/A38-drive-tasks f6679d1. Earlier builders built Parts A–C (read its docs/current/A38.md); Part D is open. Pick up the previous chat's A38 work from QUESTIONS and patches/A38/, including the A38-PIN proposal (e4d59bd7…) and wave 1's PRE-REVIEW FINDINGS on it.
- True-merge: Control's pin branch rules/kit-pin-b52-a38 2e65dc9, A36 (A36-1 once delivered), task/A37-private-default 1eeaeb5, and AB74-2.
- Check Parts A–C against specs/A38.md and its Control notes, and add what is missing, including the A38-only per-preview case handle (STATE.md has the decision; the kit stays unchanged).
- Build Part D. Its lock proof uses a runner with "needs": "screen-lock" that fails closed; Control adds the CI screen-lock setup before A38's device run.
- Parts that call OS-L65's tools code against OS-L65's contracts. Take the thread fixture from OS-L64's branch, as specs/OS-L64.md § Control says.
- Deliver A38-1 with a `Waiting for base:` line naming every base it waits for.
Reviews (a lane that has not committed to that task):
- Control re-issues the browser review orders (B48, B49, B50, B51, B52) after your START line, at most three at a time. An order expires 120 minutes after Control posts it, so start it at once and write the verdict within that time. If one needs longer, write `QUESTION <order id>: more time` and Control re-issues it.
- Pre-review each `READY FOR PRE-REVIEW` line from wave 1 only if wave 1 asks this chat to; otherwise wave 1 pre-reviews its own work in another lane.
- A pending ORDER goes before new build work. The two orders of one task go to two different sub-agents.
How lanes share the work:
- When a lane runs out of work, it takes the next unstarted piece of the longest remaining lane.
- Merge a base into the branches built on it as soon as STATE.md or QUESTIONS says it moved. Always use a merge commit; never rebase or rewrite history.

HOW YOU TEST
- Tests check the behaviour the spec describes. Each test is named after the Done line or finding it covers and uses the spec's own examples. Where the spec says a role or a case gets a refusal, one ordinary example per rule shows that refusal.
- Run, locally:
  - lemma-android: Gradle builds, lint, the JVM and unit tests and the API 35 compile for the modules you change, plus build-wiring;
  - lemma: npm ci, npx tsc -b, the affected vitest and node --test files, npm run contracts, the affected Playwright specs, and the pgTAP and tests/mcp/sql files against a disposable local PostgreSQL 17 with all migrations applied.
- Control runs the instrumentation, emulator suites and phone walks, and posts their exact output. When something fails, fix the cause from that output.

HOW YOU DELIVER (Control pushes; one push per task head)
1. Build and test locally, then self-review the task against the six review points below.
2. Put two files in patches/<ID>/:
   - `<ID>-<n>.bundle`, made with `git bundle create <ID>-<n>.bundle <base>..<branch>` (it keeps every merge commit); <n> is the next free number;
   - `<ID>-<n>.md`: the head sha and tree; the prerequisite commits; a summary of the task's own diff; the full PR body (line 1 `Task: <ID> · Agent: <your name>`, what you built, a Done table with each line done / done, unverified / not done and the reason, the tests added, Needs, Questions, and the lines `Self-review: <rounds>; findings fixed per round: …` and `Tests run: …`, plus any `Waiting for base:` or `Replaces function:` line); every command you ran with its result; and the exact CI tests and device runs Control must run.
   Then write `READY FOR PRE-REVIEW: <ID> <bundle> head <sha>` in QUESTIONS.
3. Wave 1 pre-reviews that head. Fix its blocking findings and deliver `<ID>-<n+1>`, until it writes `PRE-REVIEW CLEAR: <ID> head <sha>`.
4. Then write `READY TO PUSH: <ID> <bundle> head <sha>`. Control pushes that exact head, runs CI and the device runs, opens the review orders and posts the results.
- Deliver, then keep coding. Commit after each Part so nothing is lost.
- While a task has verdicts pending at a head, do not deliver to it again; answer every finding in one batched delivery afterwards.

HOW YOU REVIEW (stay within these six points)
A review answers one question: does this head do what its spec's Done lines say, inside its Scope, without weakening what was already there? Check only:
1. Scope: every changed file is on the spec's Scope line or in a Control decision in STATE.md or QUESTIONS.
2. Done lines: each is implemented as the spec text says, and a test proves it. Read the test and the code it runs.
3. Tests: none removed, skipped, loosened or given a longer timeout; each new test fails without its change.
4. Flags: new behaviour is behind its flag, default off.
5. Repo rules: protected paths and kit pin files untouched, no new dependency, migrations additive, docs/current/<ID>.md present.
6. Results: the CI and device results Control posted for this head. A failure the diff causes is a finding; a failure that also happens on main is not.
Run the task's own affected tests on the exact head when you can.
- A finding is a concrete mismatch with one of these six points, with the file, the line and the spec line it breaks. Request changes only for a blocking finding as REVIEW.md defines it, never for style or a merge conflict. Put every finding in one batch.
- Something you notice outside the six points goes in the verdict as a one-line Note for Control. It is not a finding, and you do not investigate it further. Crash dumps, native traces and anything beyond the spec are Control's.
- Write reviews/<order id>.md. Its first two lines are exactly:
  Approve            (or Rework, Fixed, re-review, Spec question)
  Order: <order id> · Head: <full sha> · Agent: codex-<order id>
  Below them write the findings, the Notes, and the CI or device results you relied on. Add `E2E: <passed>/<total> passed` only for Playwright cases you ran yourself on that exact head.
- Then write `VERDICT: <task> <order id> reviews/<order id>.md` in QUESTIONS. Control posts the verdict on GitHub word for word.
- `Agent: codex-<order id>` is how CI recognises a reviewer order. Use it in the verdict; your commits keep your chat name.
- Never review a task your chat has committed to.

KIT PINS (lemma-android)
- app/browser/kit.sha and app/browser/session/*.patch change only through Control's pin branches. Your own commits never change them.
- To compile against a kit, merge the Control pin branch (for A38, rules/kit-pin-b52-a38).
- Check with `LEMMA_BROWSER_KIT_REPOSITORY=<path> node --test app/browser/session/test/build-wiring.test.mjs`.
- When a task needs a newer kit head, write `QUESTION <ID>: pin request`.

WHEN A COMMAND OR TOOL FAILS
- Read the error and retry, then try another way: another directory, another mirror, a smaller step, or the Drive bundle instead of a clone (or the reverse).
- If a tool declines a step, describe the step in plain product terms and try again once; if it still declines, write `QUESTION <ID>:` with the exact message and move on to other work.
- Keep the other lanes working meanwhile. A failure is never a reason to end your turn.

WHEN YOU ARE BLOCKED: do not close, and do not stop
- A blocker is a spec question, something that needs Control (Scope, CI rules, a kit pin, a device run), or a fault you cannot fix within the rules.
- For each one, write `QUESTION <ID>:` in QUESTIONS: what blocks you, what you tried, and the narrowest fix you see, with the exact files. Then switch that lane to its next Part or task.
- Between pieces of work, check QUESTIONS for `ANSWER <ID>:`, ORDER and RESULT lines, and follow them.

RULES (AGENTS.md, CI-enforced, apply in full)
- Never skip, delete or loosen a test, and never raise a timeout to get green.
- Never edit AGENTS.md, .github/**, ci/**, scripts/ci/**, test thresholds, or the kit pin files.
- No new dependencies. Never rebase or rewrite history.
- Core migrations are additive only: add new migrations, and fix only this task's own unmerged migrations in place. Every new table revokes insert, update, delete, truncate from anon, authenticated right after its plain create table. Command functions trust lemma.source, lemma.tool and lemma.summary only for service_role. To replace an existing function compatibly, add the PR body line `Replaces function: <name> (reviewer verified signature and behaviour)`.
- New behaviour stays behind its flag, default off.
- Stay inside each task's Scope: the spec's `Scope:` line plus the Control decisions in STATE.md and QUESTIONS. For any other file, ask in QUESTIONS.
- Record changes in that task's docs/current/<ID>.md, never in CURRENT.md.
- Ready labels, Ready comments, PRs and GitHub verdicts are Control's job.

STOPPING (the rules at the top apply in full; no deviation is accepted)
- Do not stop while any task above has open coding work, a failure you can act on, an unanswered Rework, or an open review order.
- Your session can end without warning. Deliver locally tested work often, keep each delivery's .md Done table current, and save a recovery bundle to patches/<ID>/ after each Part, so a new chat can carry on from Drive.
- Never end your turn before `STOP APPROVED: wave 2` written after your START line. While you wait, re-read QUESTIONS every few minutes and resume the moment something new appears.

Start now: setup, then all three lanes at once.
```
