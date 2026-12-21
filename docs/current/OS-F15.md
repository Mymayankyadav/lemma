## OS-F15 · Shared views, widget proposals, Tutor components, and goals and habits in Progress

This build extends the OS-L76 goal rules from [#2222](https://github.com/Mymayankyadav/lemma/pull/2222). It combines the six wave 1 source packets in the order specified for OS-F15. The source packets were prepared by `chat-591165#6vss` from earlier work by `chat-731283#c3dy`, `chat-701331#1f3h` and `chat-912454#wnmf`. The member notes describe each contract and the checks run for this build.

### What the tests demonstrate

| Journey | Evidence |
| --- | --- |
| One layout in a goal, run and Tutor reply | [OS-L79](OS-L79.md) uses the same slope layout in three host fixtures. The plotted values agree with their table and accessible labels. The independent host keeps its history, controls or citations. |
| Review and revise a proposed widget | [OS-L80](OS-L80.md) exercises a synthetic proposal, its comparison with a prior version, owner approval and rollback. A failed fixture or broader scope leaves the working version in place. |
| Bind a version to a complete answer | [OS-L82](OS-L82.md) tests both Tutor transports. A completed turn can resolve its approved revision. Old clients and refused components retain the answer and text equivalent. |
| Explore without submitting | [OS-L83](OS-L83.md) tests the inline plot, alternative table and a selection preview. Confirmation appends to an unchanged draft and preserves equations and ink. No answer is sent and no progress is awarded. |
| Create, meet and correct a goal | [OS-L77](OS-L77.md) creates goals on separate calendars. A manual check-in meets a closed period. Correcting it updates the source version and recomputes the result as missed. |
| Link a routine and an optional view | [OS-L81](OS-L81.md) counts distinct approved completions. A goal transition starts an eligible workflow once. Replays and cycles are suppressed. Removing a view retains the goal revisions, correction controls and run log. |

### When features are off

With `customViews` disabled the hosts keep their own text, values and controls. A disabled `tutorWidgets` leaves the ordinary reply intact. With `habitGoals` off, Progress has no new destination. A manual habit needs neither a workflow nor a custom view. The two workflow flags control linked sources and automatic dispatch separately.

### Verification


Each stage passed the TypeScript build, generated-contract check, repository lint and whitespace check. The final affected Vitest run passed 385 cases across 33 files. The earlier member checks are listed in their notes and overlap with that run.

After OS-L82, both database harnesses also ran against a disposable native PostgreSQL 17.12 instance on loopback. Each applied 364 migrations and checked permissions. The package harness passed 50 assertions and the reply harness passed 116, including duplicate writes on two connections. This completes the concurrent check listed as pending in the OS-L82 note. All five Tutor connector tests passed in Deno using local copies of the pinned packages. No deployed database or owner session was used.

Hosted preview, landing checks and integration review remain separate. The DOM tests simulate rotation and 200% text, and do not paint a real ink canvas. Physical layout, TalkBack, ink rendering and the owner journeys are deferred to Mayank’s beta testing.

### Owner check after merge

Open a goal view and inspect its source and scope. Review and accept a tested widget. In Tutor, choose a sample, preview the selected text and add it to the current draft. Create a daily goal in Progress, record a check-in, correct yesterday’s entry and connect a completed routine. Remove the view and confirm that the result history and correction controls remain.
