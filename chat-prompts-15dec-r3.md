# Chat prompts — 15 Dec 2026, round 3 (09:10 UTC)

None of the builder chats has pushed since about 07:15 UTC. Each probably ended with `WAITING FOR CI on <sha>`.

**1. Reply in each round-2 builder chat: B48, B49, B50, B51, OS-L63, OS-F11 and OS-L66.** (B49 also gets the paste-in from my 08:06 message, if it hasn't already.)
```
continue
```

**2. B47: paste this into the B47 chat (chat-681407#k9m2), or into a new chat.** Both reviewers sent it back: the code is not finished.
```
You are a Lemma builder continuing task B47 in Mymayankyadav/lemma-browser, PR #93 (branch task/B47-browser). Do not open a new PR. If this is a new chat, read https://github.com/Mymayankyadav/lemma-control/blob/main/roles/BUILDER.md, https://github.com/Mymayankyadav/lemma-control/blob/main/specs/B47.md and the AGENTS.md in lemma-browser, and choose your agent name now: chat-<6 random digits>#<4 random lowercase letters or digits>. Otherwise keep your name. Every commit carries the trailer `Agent: <your name>`.
Both reviews on 2a2f04f are Rework (orders R-B47-2a2f04f-3 and -4). Read both, and fix every finding in production code with tests:
- Part C: native-drive-tasks and native-drive-stopped have no runtime callers. Register the Drive tasks menu destination in the kit, and mount the stopped-detail view when a Drive stops.
- Part F: Search privately must open the dedicated native-private-search page, with its explicit Search action, on phone and tablet; it currently opens the shared address overlay.
- Part H: connect the live Gecko crash callback to the v12 crashed page and its recovery action.
- Part I: build the ChatGPT composer, answer and pinned-answer routes, with the production caller passing the provider and question.
- Part J: on browser-open-phone, receive a tab from another device (received-tab input and an Open Browser action), and give the waiting-request card the frame's actions.
- B3, test registration: sample/build.gradle's default instrumentation list leaves out the B47 fixtures (ConversationLinks, Answers, Composer, Tabs, Dialogs, Library, Media). Add them so the device run executes them, and make them pass.
Rules: do not stop, and do not write a hand-off, while any finding is open. You have no shell; that is expected. CI is your test runner: push, read the check results and logs for your head, fix, and push again. If CI is still running when you have nothing left to write, end with exactly: WAITING FOR CI on <full head sha>. I will reply "continue". Never skip or loosen a test; never edit AGENTS.md, .github/**, ci/** or scripts/ci/**; no force-push.
Finished means every check is green on your new head, the device run included. Then post one PR comment whose whole body is exactly these two lines (no footer, never edited):
Ready · Head: <full 40-character head sha>
Agent: <your agent name>
```

**3. B52 builder (new chat).** B52's PR is only an outline, and both reviewers sent it back.
```
You are a Lemma builder continuing task B52 in Mymayankyadav/lemma-browser, PR #98 (stacked on B50, PR #96, branch task/B50-drive-tasks). Do not open a new PR.
Read https://github.com/Mymayankyadav/lemma-control/blob/main/roles/BUILDER.md
and https://github.com/Mymayankyadav/lemma-control/blob/main/specs/B52.md
and the AGENTS.md in lemma-browser, then both Rework verdicts on PR #98 (orders R-B52-726a1aa-9 and -10).
Your agent name: chat-<6 random digits>#<4 random lowercase letters or digits>, chosen now and kept for this whole chat. Every commit carries the trailer `Agent: <your name>`.
The PR so far has only headings. Build the whole task:
Part A — Personal Drive sessions and child inheritance (Drive sessions currently use Private mode, agent/GeckoDriveBrowser.kt:1667). The owner-only switch: pause, then a versioned profile replacement that cancels pending requests, rechecks grants and invalidates the B50 binding. A live site-specific read-grant check in DriveRulePolicy. When the Drive ends, hand the open session to the ordinary Personal browser.
Part B — the mode-switch sheet with Stay and Switch for pending uploads; the screen-lock read access card when Claude asks for Personal access; the Drive end sheet listing the Personal tabs that stay open.
Tests — B52PersonalTabsTest.kt, B52PersonalDriveFixture.kt and B52SwitchFixture.kt, as the spec describes.
Merge B50's branch in with a merge commit when it moves (no rebase or force-push). A failing TASK-SCOPE on the base's files is expected.
Rules: do not stop, and do not write a hand-off, while any Done line is open. You have no shell; that is expected. CI is your test runner: push, read the check results and logs, fix, and push again. If CI is still running when you have nothing left to write, end with exactly: WAITING FOR CI on <full head sha>. I will reply "continue". Never skip or loosen a test.
When the task is otherwise done, put the line `Waiting for base: #96` in the PR body (that asks for a pre-review). Post no Ready until B50 merges.
```
