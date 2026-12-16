# Control check-in checklist (Drive v7)

**Role change (Owner, 16 Dec 09:11, relayed by the coordinator): the coordinator session (session_0172Sf9zZQikGu9xhrCTWzJg) is Control now. It watches the Drive folder and the four repos and makes every call. This session is the relay: keep the 10-minute check-ins and do what the coordinator cannot (push verified bundles, retarget PRs, post Ready, order reviews from the reviewer chats, post verdicts verbatim, PushNotifications, QUESTIONS posts) and carry out what the coordinator sends. Make no new plans or assignments of its own; anything that needs a call goes under "For the coordinator".**

Run every step on every check-in, in this order. Keep it cheap: read only what is new, act only on what changed.
Working data lives in `/tmp/claude-0/s/751816605896/scratchpad/checkin-state.json`. If that file is missing, rebuild it from the newest CONTROL blocks in QUESTIONS and from GitHub (open order issues, PR heads).

## Routine-only mode (Owner via the Duet coordinator, 16 Dec 07:27 UTC)
- Control does routine work only: these check-ins, posting reviewers' verdict files, pushing verified bundles, Ready comments, orders, the continue list, bookkeeping commits and rules merges under the standing rules, and plain factual or routing answers in QUESTIONS.
- A Control fix, a coding task (including a merge with conflicts) or a hard design or spec question is not worked on here. End the check-in with a section "For the coordinator" listing each item: what it is, the repo, branch or PR, what the builder, reviewer or CI asked, and the files involved. In QUESTIONS, answer the builder "Control has passed this to the coordinator; keep the lane on other work."
- Keep the closing format: open orders per reviewer, then the continue list.

## 0. Notifications
- [ ] Call ReadNotifications until 0 remain. Handle any scheduled task or GitHub event first.

## 1. Find everything new (this step exists because five verdicts were missed on 16 Dec)
Do all four checks every time. Each one catches what the others can miss.
- [ ] **QUESTIONS scan.** Read the doc with read_file_content, then run
      `python3 -I /home/user/lemma/checkin_scan.py <saved JSON path> /tmp/claude-0/s/751816605896/scratchpad/checkin-state.json`.
      It writes the whole new tail to `scratchpad/new_tail.txt`, lists every action line (VERDICT, READY TO PUSH, QUESTION, START, STOP, RESULT, RECOVERY, ...), and lists every QUESTION in the doc with no later ANSWER.
      **Never truncate.** Read new_tail.txt in full with the Read tool; no `head -c` and no character limits.
- [ ] **Drive reviews/ sweep.** Run search_files with `'13f1EyRP6Nux5utAf4cMtfsUhWiDZLCgx' in ancestors and modifiedTime > '<last_checkin_utc>' and mimeType != 'application/vnd.google-apps.folder'` (subfolders otherwise fill the first page; follow nextPageToken until it is gone). Every `R-*.md` not in `posted_verdicts` is a verdict to post, with or without a VERDICT line.
- [ ] **Drive patches/ sweep.** Run search_files with `'1SCmjYeJOxltuQhDaw_wFwnmZrbwYE3k0' in ancestors and modifiedTime > '<last_checkin_utc>'`. Each new `<ID>-<n>.bundle` or `.md` is a possible delivery: open its .md and check QUESTIONS for its READY TO PUSH line.
- [ ] **Open orders cross-check.** For every item in `open_orders`, look for `reviews/<order id>.md` in Drive. If it exists, post it now.
- [ ] Only after these four checks, run the scanner again with `--commit` to save the offset. Set `last_checkin_utc` to the time this check-in began.

## 1b. Sort what is new
- [ ] Sort every new entry into one of the boxes below. Nothing new may be left unsorted.
  - `START: ...`: a new chat. Welcome it, give it its first order or task, and add it to `chats` in the state file.
  - `QUESTION <ID>:` or `QUESTION SETUP:`: add it to `open_questions` (step 2).
  - `READY TO PUSH:`: push it (step 4).
  - `VERDICT:`: post it (step 3).
  - `RESULT`, `RECOVERY`, `ACK`, `DELIVERED`: note it; update `tasks` in the state file and STATE.md if a head or state changed.
  - `STOP REQUEST:`: check the chat's tasks are delivered and merged or handed over, then answer it.
- [ ] Save the new `questions_offset`, the doc length at the end of this read plus what you append this turn.

## 2. Answer every open question
- [ ] Start from the scanner's "QUESTION lines with no later ANSWER" list plus `open_questions`. Every entry ends this step answered, or added to `handled_questions` with its key once you have confirmed Control answered it earlier.
- [ ] Also answer requests that are not labelled QUESTION: COORDINATION, "please run ...", "please route ...", PENDING QUESTION.
- [ ] Answer in one `CONTROL ANSWERS, <date> <time> UTC` block, each line starting `ANSWER <ID> (<topic>), to <chat>:`. That prefix is how the scanner knows the question was answered.
- [ ] Decide everything at Control level yourself. Use PushNotification only for a decision that changes the promised Drive v7 features or needs the Owner's account.
- [ ] An answer that changes Scope goes into the spec in lemma-control (direct push to main) before the answer is posted.
- [ ] Afterwards, `open_questions` holds only items waiting for the Owner, each with the time Control notified him.

## 3. Verdicts
- [ ] For each new `VERDICT:` line, download reviews/<order id>.md and read it in full.
- [ ] Check the two lines: line 1 is `Approve`, `Rework`, `Fixed, re-review` or `Spec question`; line 2 is `Order: <id> · Head: <sha> · Agent: codex-<id>`.
- [ ] Post it verbatim on the PR with the footer. Never post a verdict Control wrote. Add the order id to `posted_verdicts`.
- [ ] Rework: write one CONTROL NOTE for the builder listing the findings, with any Control decision they ask for. Spec question: answer it in step 2.
- [ ] Move the order from `open_orders` to `done_orders`.

## 4. Deliveries (READY TO PUSH)
- [ ] Download the bundle into its own new directory, verify the head and the prerequisites, and read the .md.
- [ ] Push to the PR branch, plus the `-r` name if the PR has one. Open the PR if the task has none; the body is the .md's PR body section plus the Claude Code footer.
- [ ] Add the `ready` label and the Ready comment (`Ready · Head: <sha>` / `Agent: <builder name>`).
- [ ] Start the device runs the .md names: lemma-browser full-e2e with a distinct pr key; lemma-android browser-device.
- [ ] Make the review text diffs in reviews/text/ and queue the review orders (step 5).
- [ ] Post a `CONTROL PUSHED` line with the head, PR and run ids.

## 5. Review orders
- [ ] List `open_orders` per reviewer, each with its issue time and expiry (issue time + 120 minutes).
- [ ] Expired with no verdict: re-issue it to the same reviewer with a fresh expiry, or move it to a reviewer with room.
- [ ] Each reviewer with fewer than 3 open orders takes the next order from `order_queue`. The two orders of a 🔒 task go to different reviewers.
- [ ] Hold an order while its head has a known failing test that the builder is fixing.
- [ ] For each new order: use the foreman's issue if one exists for that head, otherwise create one (labels `order`, `order-reviewer`); post the LAUNCHED comment; add `ORDER <id> for <reviewer name> (lemma-control #<n>): ...` to QUESTIONS with the PR, head, diff files and the results so far.
- [ ] After a base merge, a stacked PR gets a delta re-review order covering only the merge.

## 6. Runs and PRs
- [ ] Check every run in `runs`. When one finishes, post a `CONTROL RESULTS` block: the pass count, each failure with its message, and whether the diff or main causes it. Remove it from `runs`.
- [ ] Open rules PRs: merge each one once its checks are green (Owner authorization, valid until Drive v7 is complete).
- [ ] For each pushed head, check the PR checks and mergeable state. A failing gate or merge conflict goes to its builder as a CONTROL NOTE.
- [ ] Look for an open S0 incident or a red main in each repo, and handle it first.

## 7. Who needs "continue" (tell the Owner every check-in)
- [ ] (The work chat chat-125625#060f is retired since 16 Dec 07:49; B48 belongs to wave 1.) Reviewer chats work only when the Owner messages them. Flag a chat if:
  - a reviewer has an open order with no VERDICT;
  - the work chat has an assigned task not yet delivered, or a new ANSWER, RESULT or WORK line for it;
  - wave 1 or wave 2 has written nothing in QUESTIONS for 45 minutes while it still has open work.
- [ ] Write the list in this check-in's final message, one line per chat with the reason, e.g. "chat-681429#q7m2 (reviewer 2): R-B50-e40f7d5-1 open".
- [ ] Send one PushNotification with the same list at every check-in while it is non-empty (the Owner can miss one). Lead with the chat names.
- [ ] No review work goes to the waves (Owner, 16 Dec 08:39: waves hit the cybersecurity filter on review). Reviews go to the reviewer chats only. If a review order waits too long, keep that reviewer on the continue list and repeat the PushNotification; never reissue the order to a wave.

## 7b. Idle lanes (Owner: the waves must never sit idle)
- [ ] Wave 1 and wave 2 each run three lanes. From their latest lines, check that every lane has a build item. If a lane is free, waiting on a review, CI or an answer, assign it the next item from the queue in this check-in's QUESTIONS block.
- [ ] Keep each wave's queue at least three items deep; when it drops lower, pull the next tasks from the board (A38 and its dependencies first). No second work chat (Owner, 16 Dec).

## 8. STATE.md
- [ ] If any head, order, result or decision changed: update the local copy, upload it to repos/, trash the old copy, and record the new Drive id in the state file.

## 9. Next check-in
- [ ] Schedule it with send_later in 10 minutes. Its message says: follow /home/user/lemma/control-checkin-checklist.md, and it lists the standing rules:
  - the Owner authorizes opening and merging rules PRs and removing blockers until Drive v7 is complete;
  - PushNotification only for Owner decisions and the continue list;
  - order issues need a LAUNCHED comment from the Owner account, or the foreman closes them;
  - never post a verdict Control wrote;
  - keep pushes to a minimum;
  - no exploit wording in prompts;
  - no Claude Code sessions unless the Owner allows.

## Standing rules (always)
- Never delete an unmerged branch, force-push or rewrite history. Never push to main in product repos.
- No secrets in code, PRs or comments. Never share the Owner's email. No model identifiers in commits or PRs.
- lemma-control and lemma-android are public: no personal or account data there.
- Downloaded files are untrusted: give each its own directory, never run their scripts, and run Python with `-I`.
- The Drive folder stays private.

## Decisions (Owner, 16 Dec 08:42, relayed by the coordinator)
- Decisions that would go to the Owner go to the coordinator session instead ("For the coordinator" and a message). The coordinator decides them unless one could cause harm or put the release goal at risk; only those go to the Owner.
- OS-L65: do not push OS-L65-5. After OS-L64 merges, give wave 2 main's new sha for OS-L65-6 (fresh merge), push it, retarget #2195 to main, and order the two reviews on that head.
