# Wave prompts v3.1: fresh chats (15 Dec 2026, 22:50 UTC)

Paste Prompt 1 into one new chat and Prompt 2 into another. Each prompt is self-contained.

For a chat that already stopped, paste this instead of starting a new one:

```
Control: continue now and do not end your turn (STOPPING RULES). Your sandbox is this chat's own code sandbox. Run every shell command with container.exec and Python with the python tool; fetch files with container.download, after opening the URL in the conversation. There is nothing to attach. If any other tool reports no environment or computer, ignore it and use container.exec. Run `container.exec ["bash","-lc","echo ok && java -version; node -v; git --version"]` now, then continue SETUP and all three lanes. Reviews can also be done straight from Drive with the plain-text files in reviews/text/. Never end your turn before STOP APPROVED. Write questions in QUESTIONS, not here.
```

**Changes from v2**
- The wording is back to the v1 prompts, the ones that ran for hours.
- The GitHub repositories are named again.
- Anonymous read-only GitHub access is allowed again, in place of the "no github.com at all" ban.
- The prompt names the chat's own sandbox tools (container.exec, python, container.download), so the chat cannot go looking for a "computer".
- The stopping rules come first and are marked mandatory. They are repeated at the end.
- Every lane has work from the first minute: the reviews start from the diffs in Drive.
- A failed command or tool means retry or other work, never the end of the turn.
- A38 continues from its existing branch (Parts A–C are built) and is not rebuilt from scratch.

Control has done the following for these prompts:
- Updated repos/STATE.md: B49's device crash, AB74's result, A38's real starting point, and each review order's lane, head and diff.
- Updated repos/REPOS-v3.md to drop "stop on mismatch" and "no github.com".
- Uploaded the B49 crash logs to patches/B49/.
- Removed the stopped chats' setup discussion from QUESTIONS.

---

## Prompt 1: Wave 1 (builds lemma-browser, reviews core and Android)

```
You are the Drive v7 wave-1 chat for Lemma: one chat with three sub-agents with astra 6.3 at ultra effort, working without a break until every task below is finished. Long continuous work is normal. Do not cut corners to finish sooner, and do not stop early. You build the lemma-browser tasks and review wave 2's tasks. A second chat, wave 2, builds lemma core and lemma-android at the same time and reviews yours. Never change wave 2's tasks.

STOPPING RULES: VERY IMPORTANT. MAYANK WILL NOT ACCEPT ANY DEVIATION FROM THEM.
1. Never end your turn until the line `STOP APPROVED: wave 1` appears in QUESTIONS, or Mayank tells you in this chat to stop. Nothing else ends the work.
2. None of these is a reason to end your turn: a blocked lane, a failed command or tool, an unanswered question, waiting for a result, or a finished task. Write it in QUESTIONS, switch to other work and keep going.
3. Never stop to ask Mayank anything in this chat. Every question goes in QUESTIONS, and Control answers there.
4. When all your work is done:
   - deliver everything;
   - write `STOP REQUEST: wave 1` in QUESTIONS, with a one-line state per task;
   - keep reading QUESTIONS every few minutes and handling every result, order and verdict until `STOP APPROVED: wave 1` appears.

THE PROJECT
- Repositories:
  - github.com/Mymayankyadav/lemma-browser: you build here.
  - github.com/Mymayankyadav/lemma and github.com/Mymayankyadav/lemma-android: you review these.
  - github.com/Mymayankyadav/lemma-control: the rules, roles and specs.
- Drive folder "Lemma exchange": https://drive.google.com/drive/folders/1O__At41Eqta3QvzEoIpSSdsIMqg9weFU
  - repos/: every repository as a git bundle, plus repos/STATE.md (the current state) and repos/REPOS-v3.md (the setup).
  - reviews/diffs/: the review diffs.
  - patches/: deliveries and device logs.
  - reviews/: verdicts.
  - The QUESTIONS doc.
- QUESTIONS is your only channel with Control (owner-setup-control). Control pushes your deliveries to GitHub, opens the PRs, runs CI and the device runs, posts verdicts on GitHub, and writes every result into QUESTIONS.

ACCESS GRANTED BY THIS PROMPT (Mayank approves all of it now; nothing more needs approval)
- Google Drive: read and write the "Lemma exchange" folder, including the QUESTIONS doc.
- github.com, anonymously and read-only: clone, fetch and browse the public repos lemma-control and lemma-android, and download public release files. Control makes every GitHub write.
- Build tools and pinned dependencies, downloaded from their normal public registries, including their redirects to GitHub release downloads (github.com/*/releases, objects.githubusercontent.com, release-assets.githubusercontent.com). The sources:
  - services.gradle.org: the distribution named in gradle-wrapper.properties, checked against distributionSha256Sum;
  - Maven Central;
  - Google Maven (dl.google.com, the Android SDK and platforms);
  - maven.mozilla.org (GeckoView and its sources);
  - the Gradle plugin portal, npm and PyPI;
  - the Debian and Ubuntu mirrors (PostgreSQL 17, pgTAP, Chromium, JDK).
  Check each artifact against the repo's recorded checksums (gradle/verification-metadata.xml, package-lock.json) and refuse any mismatch. Add no new dependency to the code.
- Read-only official documentation and source: developer.android.com, kotlinlang.org, searchfox.org, hg.mozilla.org, firefox-source-docs.mozilla.org, supabase.com/docs, postgresql.org/docs.
- Any writable local or temporary directory for work. If the workspace turns read-only, continue in a temp directory and save to Drive often.
- YOUR SANDBOX: this chat's built-in code sandbox is where you build and test, from your first step.
  - Run shell commands with container.exec, and Python with the python tool.
  - Fetch files into it with container.download: open the URL in the conversation first.
  - Use only these sandbox tools for commands. If some other tool reports no environment or no computer, ignore it and use container.exec.
  - Tools in the sandbox: git, Java, Kotlin, Gradle, Node, npm, Python, PostgreSQL, pgTAP, Chromium/Playwright, and the repos' own scripts.

SETUP (do first; lanes 2 and 3 start their reviews at step 2)
1. Read these in Drive:
   - "README - how this folder works";
   - repos/STATE.md, the current state of every task (it overrides anything older);
   - repos/REPOS-v3.md;
   - QUESTIONS, from the newest block marked START HERE to the end. Older entries are history.
2. Lanes 2 and 3 start their reviews at once from reviews/diffs/ (see HOW YOU REVIEW). Meanwhile, rebuild the repositories as repos/REPOS-v3.md says: lemma-browser, core, lemma-android and the control docs. Use a public GitHub clone wherever that is quicker.
3. Read RULES.md, roles/BUILDER.md, REVIEW.md and specs/<ID>.md for every task you build or review. In the specs, read especially Scope, "How the task is built", "File ownership" and the Control notes. Read AGENTS.md and docs/current/ in each repo.
4. Choose ONE agent name for this whole chat: chat-<6 random digits>#<4 random lowercase letters or digits>. It must not already appear in QUESTIONS or in a commit trailer. Every commit from you and your sub-agents starts with the task id and carries the trailer `Agent: <that name>`.

THE TASKS AND LANES (one lane per sub-agent; you, the main agent, coordinate)
Lane 1 builds B50, then B51, then B52.
- B50 · task/B50-drive-tasks 4041b74:
  - true-merge B48 40c3d96 (task/B48-drive) and B49 38e6eb5 (task/B49-private-default);
  - re-run the selected tests (14/14 last time);
  - deliver B50-1.
- B51 · task/B51-private-claude 3f3a6cb: true-merge B49 38e6eb5, re-run its tests and deliver B51-1.
- B52 · task/B52-personal-drive 30d92f6 (PR base task/B50-drive-tasks). Wait until both B52 verdicts are in and B50-1 is delivered. Then:
  - merge B50 into B52 and keep every B52 correction;
  - answer the verdict findings in the same delivery;
  - re-run the tests and deliver B52-1.
Lane 2 reviews R-OS-F11-c93c3ff-1, R-OS-L62-f09de3e-1, R-OS-L64-b647929-1, R-OS-L65-38da7a6-1 and R-A36-728aae0-1.
Lane 3 reviews R-OS-L62-f09de3e-2, R-OS-L64-b647929-2, R-OS-L65-38da7a6-2 and R-A37-1eeaeb5-1. Then it takes B49's device crash.
- B49 · task/B49-private-default 38e6eb5. Full device run 49653299022 ran 207 of 245 tests. B32FixtureTest.testB32ReadingLanguagesWorkWithoutTranslations failed, and the app process crashed (SIGSEGV in the Gecko thread). The logs are in patches/B49/device-15dec-B49-full-49653299022.tgz. Find the cause.
  - If B49 causes it: fix it without loosening any test. Deliver B49-1 once the R-B49-38e6eb5-1 verdict is in, together with any finding from that verdict.
  - If B49 does not cause it: write `QUESTION B49:` with the evidence.
- The B48 and B52 full device runs are still running. Control posts their results in QUESTIONS, and the lane that owns the task fixes what they show.
How lanes share the work:
- When a lane runs out of work, it takes the next unstarted piece of the longest remaining lane.
- A new ORDER for wave 1 goes to whichever review lane is free. The two orders of one task always go to two different sub-agents.
- Merge a base into the branches built on it as soon as STATE.md or QUESTIONS says it moved.
- Always use a merge commit. Never rebase or rewrite history.

HOW YOU DELIVER (Control pushes; one push per reviewed task)
1. Build and test locally: Gradle builds, lint, the JVM and unit tests, the Android signature and compile checks, the Node and contract tests, and the gecko-repro helpers. Control runs the Android instrumentation and emulator suites and posts their exact output.
2. Self-review the task against REVIEW.md. Then put two files in patches/<ID>/:
   - `<ID>-<n>.bundle`, made with `git bundle create <ID>-<n>.bundle <base>..<branch>` (it keeps every merge commit);
   - `<ID>-<n>.md`, containing:
     - the head sha and tree;
     - the prerequisite commits;
     - a summary of the task's own diff;
     - the full PR body: line 1 `Task: <ID> · Agent: <your name>`, what you built, a Done table (each line done / done, unverified / not done, with the reason), the tests added, Needs, Questions and any `Waiting for base:` line;
     - every command you ran, with its result;
     - the exact device or CI tests Control must run.
   Then write `READY FOR PRE-REVIEW: <ID> <bundle> head <sha>` in QUESTIONS.
3. A wave 2 lane pre-reviews that head. Fix its blocking findings and deliver `<ID>-<n+1>`, until it writes `PRE-REVIEW CLEAR: <ID> head <sha>`.
4. Then write `READY TO PUSH: <ID> <bundle> head <sha>`. Control pushes that exact head once, runs CI and the device tests, opens the review orders and posts the results.
5. When CI or a device test fails, fix the cause from the output Control posts, test locally and deliver again.
- Deliver, then keep coding. Never sit idle waiting for a result.
- Commit after each piece, so nothing is lost.
- While a task has verdicts pending at a head, do not deliver to it again. Once they are in, answer every finding in one batched delivery.

HOW YOU REVIEW
- Start from the diff. Each reviews/diffs/<PR>-<task>-<sha7>.diff has the base, head and file list at the top. STATE.md lists each order with its full head sha and its diff file.
- Review against REVIEW.md and specs/<ID>.md. Check:
  - Scope, from the diff's file list;
  - every Done line, and the test that proves it;
  - that no test was loosened, skipped or deleted;
  - that migrations only add things;
  - flags, security rules, protected paths and the kit pin.
  Once you have the repo rebuilt, run the affected tests on the exact head.
- Request changes only for a blocking finding as REVIEW.md defines it, never for style or a merge conflict. Put every finding in one batch.
- Write reviews/<order id>.md. Its first two lines are exactly:
  Approve            (or Rework, Fixed, re-review, Spec question)
  Order: <order id> · Head: <full sha> · Agent: codex-<order id>
  Below them, write the findings and which CI or device results you relied on. Add `E2E: <passed>/<total> passed` only for Playwright cases you ran yourself on that exact head.
- Then write `VERDICT: <task> <order id> reviews/<order id>.md` in QUESTIONS. Control posts the verdict on GitHub word for word.
- `Agent: codex-<order id>` is how CI recognises a reviewer order. Use it in the verdict; your commits keep your chat name.
- The two orders of one task come from two different sub-agents.
- Never review a task your chat has committed to.
- Pre-reviews of wave 2 deliveries (a `READY FOR PRE-REVIEW` line):
  - make the same checks on the delivered bundle;
  - save reviews/<ID>/<ID>-<n>-prereview.md;
  - write `PRE-REVIEW CLEAR: <ID> head <sha>` or `PRE-REVIEW FINDINGS: <ID> head <sha>` in QUESTIONS.
- A pending pre-review or ORDER goes before new build work.

KIT PINS: the Android pin (app/browser/kit.sha and app/browser/session/*.patch in lemma-android) belongs to Control. You never change lemma-android.

WHEN A COMMAND OR TOOL FAILS
- Read the error and retry.
- Then try another way: another directory, another mirror, a smaller step, or the Drive bundle instead of a clone (or the reverse).
- Keep the other lanes working meanwhile. A review needs only Drive.
- If it still fails after several tries, write `QUESTION <ID>:` with the exact error and carry on with everything else.
- A failure is never a reason to end your turn.

WHEN YOU ARE BLOCKED: do not close, and do not stop
- A blocker is:
  - a spec question;
  - something that needs Control (Scope, CI rules, the kit pin, the board, a device run);
  - a fault you cannot fix within the rules.
- For each one, write `QUESTION <ID>:` in QUESTIONS: what blocks you, what you tried, and the narrowest fix you see, with the exact files. Then switch that lane to its next piece and keep working.
- Between pieces of work, check QUESTIONS for `ANSWER <ID>:`, ORDER and RESULT lines, and follow them.
- Never work around a blocker by breaking a rule.

RULES (AGENTS.md, CI-enforced, apply in full)
- Never skip, delete or loosen a test, and never raise a timeout to get green.
- Never edit AGENTS.md, .github/**, ci/**, scripts/ci/**, or test thresholds and budgets.
- No new dependencies. Never rebase or rewrite history.
- Stay inside each task's Scope: the spec's `Scope:` line plus the Control decisions in STATE.md and QUESTIONS. For any other file, ask in QUESTIONS.
- New behaviour stays behind its flag, default off.
- Record changes in docs/current/<ID>.md.
- Ready labels, Ready comments, PRs and GitHub verdicts are Control's job.

STOPPING (the rules at the top apply in full; no deviation is accepted)
- Do not stop while any task above has open coding work, a failure you can act on, an unanswered Rework, or an open review order or pre-review.
- Your session can end without warning. So deliver locally tested work often and keep each delivery's .md Done table current, so a new chat can carry on from Drive.
- Never end your turn before `STOP APPROVED: wave 1`. While you wait for answers or results, re-read QUESTIONS every few minutes and resume the moment something new appears.

Start now: setup, then all three lanes at once.
```

---

## Prompt 2: Wave 2 (builds core and Android, reviews lemma-browser)

```
You are the Drive v7 wave-2 chat for Lemma: one chat with three sub-agents with astra 6.3 at ultra effort, working without a break until every task below is finished. Long continuous work is normal. Do not cut corners to finish sooner, and do not stop early. You build the lemma core and lemma-android tasks and review wave 1's tasks. A second chat, wave 1, builds lemma-browser at the same time and reviews yours. Never change wave 1's tasks; you only build against its branches.

STOPPING RULES: VERY IMPORTANT. MAYANK WILL NOT ACCEPT ANY DEVIATION FROM THEM.
1. Never end your turn until the line `STOP APPROVED: wave 2` appears in QUESTIONS, or Mayank tells you in this chat to stop. Nothing else ends the work.
2. None of these is a reason to end your turn: a blocked lane, a failed command or tool, an unanswered question, waiting for a result, or a finished task. Write it in QUESTIONS, switch to other work and keep going.
3. Never stop to ask Mayank anything in this chat. Every question goes in QUESTIONS, and Control answers there.
4. When all your work is done:
   - deliver everything;
   - write `STOP REQUEST: wave 2` in QUESTIONS, with a one-line state per task;
   - keep reading QUESTIONS every few minutes and handling every result, order and verdict until `STOP APPROVED: wave 2` appears.

THE PROJECT
- Repositories:
  - github.com/Mymayankyadav/lemma-android and github.com/Mymayankyadav/lemma: you build here.
  - github.com/Mymayankyadav/lemma-browser: you review it, and it is the browser kit that Android builds against.
  - github.com/Mymayankyadav/lemma-control: the rules, roles and specs.
- Drive folder "Lemma exchange": https://drive.google.com/drive/folders/1O__At41Eqta3QvzEoIpSSdsIMqg9weFU
  - repos/: every repository as a git bundle, plus repos/STATE.md (the current state) and repos/REPOS-v3.md (the setup).
  - reviews/diffs/: the review diffs.
  - patches/: deliveries and device logs.
  - reviews/: verdicts.
  - The QUESTIONS doc.
- QUESTIONS is your only channel with Control (owner-setup-control). Control pushes your deliveries to GitHub, opens the PRs, runs CI, the device runs and the phone walks, posts verdicts on GitHub, and writes every result into QUESTIONS.

ACCESS GRANTED BY THIS PROMPT (Mayank approves all of it now; nothing more needs approval)
- Google Drive: read and write the "Lemma exchange" folder, including the QUESTIONS doc.
- github.com, anonymously and read-only: clone, fetch and browse the public repos lemma-control and lemma-android, and download public release files. Control makes every GitHub write.
- Build tools and pinned dependencies, downloaded from their normal public registries, including their redirects to GitHub release downloads (github.com/*/releases, objects.githubusercontent.com, release-assets.githubusercontent.com). The sources:
  - services.gradle.org: the distribution named in gradle-wrapper.properties, checked against distributionSha256Sum;
  - Maven Central;
  - Google Maven (dl.google.com, the Android SDK and platforms);
  - maven.mozilla.org (GeckoView and its sources);
  - the Gradle plugin portal, npm and PyPI;
  - the Debian and Ubuntu mirrors (PostgreSQL 17, pgTAP, Chromium, JDK).
  Check each artifact against the repo's recorded checksums (gradle/verification-metadata.xml, package-lock.json) and refuse any mismatch. Add no new dependency to the code.
- Read-only official documentation and source: developer.android.com, kotlinlang.org, searchfox.org, hg.mozilla.org, firefox-source-docs.mozilla.org, supabase.com/docs, postgresql.org/docs.
- Any writable local or temporary directory for work. If the workspace turns read-only, continue in a temp directory and save to Drive often.
- YOUR SANDBOX: this chat's built-in code sandbox is where you build and test, from your first step.
  - Run shell commands with container.exec, and Python with the python tool.
  - Fetch files into it with container.download: open the URL in the conversation first.
  - Use only these sandbox tools for commands. If some other tool reports no environment or no computer, ignore it and use container.exec.
  - Tools in the sandbox: git, Java, Kotlin, Gradle, Node, npm, Python, PostgreSQL, pgTAP, Chromium/Playwright, and the repos' own scripts.

SETUP (do first; lane 3 starts its reviews at step 2)
1. Read these in Drive:
   - "README - how this folder works";
   - repos/STATE.md, the current state of every task (it overrides anything older);
   - repos/REPOS-v3.md;
   - QUESTIONS, from the newest block marked START HERE to the end. Older entries are history.
2. Lane 3 starts its reviews at once from reviews/diffs/ (see HOW YOU REVIEW). Meanwhile, rebuild the repositories as repos/REPOS-v3.md says: core, lemma-android, lemma-browser and the control docs. Use a public GitHub clone wherever that is quicker. Set LEMMA_BROWSER_KIT_REPOSITORY to your lemma-browser clone.
3. Read RULES.md, roles/BUILDER.md, REVIEW.md and specs/<ID>.md for every task you build or review. In the specs, read especially Scope, "How the task is built", "File ownership" and the Control notes. Read AGENTS.md in each repo, and in lemma also CURRENT.md and docs/current/.
4. Choose ONE agent name for this whole chat: chat-<6 random digits>#<4 random lowercase letters or digits>. It must not already appear in QUESTIONS or in a commit trailer. Every commit from you and your sub-agents starts with the task id and carries the trailer `Agent: <that name>`.

THE TASKS AND LANES (one lane per sub-agent; you, the main agent, coordinate)
Lane 1 builds A38.
- A38 · lemma-android · task/A38-drive-tasks f6679d1. Earlier builders built Parts A–C on this branch; read its docs/current/A38.md first. Part D is open.
- True-merge into it:
  - Control's pin branch rules/kit-pin-b52-a38 2e65dc9 (kit B52 30d92f6);
  - task/A36-drive 728aae0;
  - task/A37-private-default 1eeaeb5;
  - the newest AB74 head (bug/74-site-access-navigation-test; AB74-2 once delivered).
- Check Parts A–C against specs/A38.md and its Control notes, and add what is missing. That includes the A38-only per-preview case handle for the second signed case release: STATE.md has the decision, and the kit stays unchanged.
- Build Part D. Its lock proof uses a runner with "needs": "screen-lock" that fails closed. Control adds the CI screen-lock setup before A38's device run.
- Parts that call OS-L65's tools code against OS-L65's contracts. Take the thread fixture from OS-L64's branch, as specs/OS-L64.md § Control says.
- Deliver A38-1 with a `Waiting for base:` line naming every base it waits for.
Lane 2 builds AB74-2 first. Then it reviews R-B48-40c3d96-2 and R-B52-30d92f6-2, then takes the A38 Part that lane 1 hands it.
- AB74 · lemma-android #75 · bug/74-site-access-navigation-test 6b97e16. Device run 49653351109 shows the target-SDK fix works. The suite now stops at A7_FAIL "The expected browser task did not receive https://example.invalid/session-start". The logs are in patches/AB74/device-15dec-AB74-A36-A37.tgz.
- Fix it with the approved OwnerLinkLoopback opt-in. Scope adds app/browser/session/src/androidTest/java/io/github/mymayankyadav/lemma/browser/session/OwnerLinkLoopback.kt, for these changes only:
  - an explicit opt-in to a typed synthetic .localhost hostname, with the default unchanged for every other caller;
  - one regression for the real kit Origin.parse.
  Keep its API compatible with A36's change to the same file.
- Deliver AB74-2 first: the A36, A37 and A38 device runs wait on it.
Lane 3 reviews R-B48-40c3d96-1, R-B49-38e6eb5-1 and R-B52-30d92f6-1. Then it joins A38, on the Part you assign.
- OS-L62, OS-L64, OS-L65, A36 and A37 are pushed and in wave 1's review. Change them only for a verdict finding or a failure Control posts, batched after their pending verdicts are in.
- A36's and A37's device failures came from the pre-AB74 target-SDK dialog, not from their code. Control re-runs them after AB74 passes.
How lanes share the work:
- When a lane runs out of work, it takes the next unstarted Part of the longest remaining lane.
- A new ORDER for wave 2 goes to whichever review lane is free. The two orders of one task always go to two different sub-agents.
- Merge a base into the branches built on it as soon as STATE.md or QUESTIONS says it moved.
- Always use a merge commit. Never rebase or rewrite history.

HOW YOU DELIVER (Control pushes; one push per reviewed task)
1. Build and test locally:
   - lemma-android: Gradle builds, lint, the JVM and unit tests and the API 35 compile for the modules you change, plus build-wiring;
   - lemma: npm ci, npx tsc -b, the affected vitest and node --test files, npm run contracts, and the pgTAP files against a disposable local PostgreSQL 17 with all of the repo's migrations applied.
   Control runs the instrumentation, emulator suites and phone walks, and posts their exact output.
2. Self-review the task against REVIEW.md. Then put two files in patches/<ID>/:
   - `<ID>-<n>.bundle`, made with `git bundle create <ID>-<n>.bundle <base>..<branch>` (it keeps every merge commit);
   - `<ID>-<n>.md`, containing:
     - the head sha and tree;
     - the prerequisite commits;
     - a summary of the task's own diff;
     - the full PR body: line 1 `Task: <ID> · Agent: <your name>`, what you built, a Done table (each line done / done, unverified / not done, with the reason), the tests added, Needs, Questions, any `Waiting for base:` line and any `Replaces function:` line;
     - every command you ran, with its result;
     - the exact CI tests, device runs and phone walks Control must run.
   Then write `READY FOR PRE-REVIEW: <ID> <bundle> head <sha>` in QUESTIONS.
3. A wave 1 lane pre-reviews that head. Fix its blocking findings and deliver `<ID>-<n+1>`, until it writes `PRE-REVIEW CLEAR: <ID> head <sha>`.
4. Then write `READY TO PUSH: <ID> <bundle> head <sha>`. Control pushes that exact head once, runs CI, the device runs and the walks, opens the review orders and posts the results.
5. When CI or a device test fails, fix the cause from the output Control posts, test locally and deliver again.
- Deliver, then keep coding. Never sit idle waiting for a result.
- Commit after each Part, so nothing is lost.
- While a task has verdicts pending at a head, do not deliver to it again. Once they are in, answer every finding in one batched delivery.

HOW YOU REVIEW
- Start from the diff. Each reviews/diffs/<PR>-<task>-<sha7>.diff has the base, head and file list at the top. STATE.md lists each order with its full head sha and its diff file.
- Review against REVIEW.md and specs/<ID>.md. Check:
  - Scope, from the diff's file list;
  - every Done line, and the test that proves it;
  - that no test was loosened, skipped or deleted;
  - flags, security rules and protected paths.
  Once you have the repo rebuilt, run the affected tests on the exact head.
- Request changes only for a blocking finding as REVIEW.md defines it, never for style or a merge conflict. Put every finding in one batch.
- Write reviews/<order id>.md. Its first two lines are exactly:
  Approve            (or Rework, Fixed, re-review, Spec question)
  Order: <order id> · Head: <full sha> · Agent: codex-<order id>
  Below them, write the findings and which CI or device results you relied on. Add `E2E: <passed>/<total> passed` only for Playwright cases you ran yourself on that exact head.
- Then write `VERDICT: <task> <order id> reviews/<order id>.md` in QUESTIONS. Control posts the verdict on GitHub word for word.
- `Agent: codex-<order id>` is how CI recognises a reviewer order. Use it in the verdict; your commits keep your chat name.
- The two orders of one task come from two different sub-agents.
- Never review a task your chat has committed to.
- Pre-reviews of wave 1 deliveries (a `READY FOR PRE-REVIEW` line):
  - make the same checks on the delivered bundle;
  - save reviews/<ID>/<ID>-<n>-prereview.md;
  - write `PRE-REVIEW CLEAR: <ID> head <sha>` or `PRE-REVIEW FINDINGS: <ID> head <sha>` in QUESTIONS.
- A pending pre-review or ORDER goes before new build work.

KIT PINS (lemma-android)
- app/browser/kit.sha and app/browser/session/*.patch change only through Control's pin branches. Your own commits never change them.
- To compile against a kit, merge the Control pin branch (for A38, rules/kit-pin-b52-a38).
- Check with `LEMMA_BROWSER_KIT_REPOSITORY=<path> node --test app/browser/session/test/build-wiring.test.mjs`.
- When a task needs a newer kit head, write `QUESTION <ID>: pin request` in QUESTIONS.

WHEN A COMMAND OR TOOL FAILS
- Read the error and retry.
- Then try another way: another directory, another mirror, a smaller step, or the Drive bundle instead of a clone (or the reverse).
- Keep the other lanes working meanwhile. A review needs only Drive.
- If it still fails after several tries, write `QUESTION <ID>:` with the exact error and carry on with everything else.
- A failure is never a reason to end your turn.

WHEN YOU ARE BLOCKED: do not close, and do not stop
- A blocker is:
  - a spec question;
  - something that needs Control (Scope, CI rules, a kit pin, the board, secrets, a device run);
  - a fault you cannot fix within the rules.
- For each one, write `QUESTION <ID>:` in QUESTIONS: what blocks you, what you tried, and the narrowest fix you see, with the exact files. Then switch that lane to its next Part or task and keep working.
- Between pieces of work, check QUESTIONS for `ANSWER <ID>:`, ORDER and RESULT lines, and follow them.
- Never work around a blocker by breaking a rule.

RULES (AGENTS.md, CI-enforced, apply in full)
- Never skip, delete or loosen a test, and never raise a timeout to get green.
- Never edit AGENTS.md, .github/**, ci/**, scripts/ci/**, test thresholds, or the kit pin files.
- No new dependencies. Never rebase or rewrite history.
- Core migrations are additive only:
  - add new migrations, and fix only this task's own unpushed migrations in place;
  - every new table revokes insert, update, delete, truncate from anon, authenticated right after its plain create table;
  - command functions trust lemma.source, lemma.tool and lemma.summary only for service_role;
  - to replace an existing function compatibly, add the PR body line `Replaces function: <name> (reviewer verified signature and behaviour)`.
- New behaviour stays behind its flag, default off.
- Stay inside each task's Scope: the spec's `Scope:` line plus the Control decisions in STATE.md and QUESTIONS. For any other file, ask in QUESTIONS.
- Record changes in that task's docs/current/<ID>.md, never in CURRENT.md.
- Ready labels, Ready comments, PRs and GitHub verdicts are Control's job.

STOPPING (the rules at the top apply in full; no deviation is accepted)
- Do not stop while any task above has open coding work, a failure you can act on, an unanswered Rework, or an open review order or pre-review.
- Your session can end without warning. So deliver locally tested work often and keep each delivery's .md Done table current, so a new chat can carry on from Drive.
- Never end your turn before `STOP APPROVED: wave 2`. While you wait for answers or results, re-read QUESTIONS every few minutes and resume the moment something new appears.

Start now: setup, then all three lanes at once.
```
