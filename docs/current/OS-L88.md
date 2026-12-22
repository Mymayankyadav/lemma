## OS-L88 · Capture notes and tasks in place

### Contract and implementation

With `actionBar` on, an explicit note or task prefix opens an editable local draft. The type switch keeps every line. Typing and Enter do not save. While the draft is open Search suppresses providers and Ask. Drafts are held in memory for the current owner generation. Closing and reopening the same request restores its edits. Search also lists every unsaved note and task under Unsaved, before anything is typed, with its files and a way to discard it. An account change drops the drafts. The first confirmation of the sign-in saved on this device does not. Before that confirmation a note or task can be written, and only its Save button waits, with the reason. Reloading the app ends that in-memory recovery.

Only `fileIntake` enables attachments. The shared capture adapter converts the selected references to Quick Capture files after the named save. The same file and capture identifiers survive a failed attempt. The original text and attachments remain in the sheet through a successful Undo. A task with a due date or unsupported attachment opens the existing editor with the text intact. Files remain in the bar until the owner explicitly chooses a compatible destination.

A lost note response checks open captures before retrying. A task carries an operation identifier through the existing task command envelope. Its receipt lookup uses the current owner's existing command receipts and reads the resulting task, so a second task with the same title cannot stand in for the original. An ambiguous attempt keeps its operation identifier. The receipt uses the actual saved text and destination. Undo re-reads the live record and checks its initial version or open state. Task deletion uses the existing version check. For notes, the new authenticated owner function `quick_capture_undo_create` compares the ID, creation time, initial version and open state in the delete itself. A concurrent resolution causes the check to fail. Only the winning delete releases the note’s private files for cleanup. A missing operation leaves the note intact. The inline editor shares the receipt and suppresses the old, separate discard toast.

### Verification

- The affected tests passed, including multiline edits, two taps, a lost task or note acknowledgement, duplicate titles, changed-version Undo, recovery after closing, account changes and identical attachment IDs on retry. The complete OS-F12 run passed 413 tests across 39 files.
- Chromium exercised an edited note with an attachment, Save, Undo and query restoration at 200% text at 390 × 844 and 1180 × 820 in day and night modes. No draft text, file name or content appeared in the observed requests or route state.
- The SQL runner passed on PGlite and PostgreSQL 17 for role grants, two owners, mismatched receipts, a resolved and reopened note, duplicate Undo and file cleanup. PostgreSQL also exercised two concurrent transactions in both orders, including a blocked second writer.
- TypeScript passed. Android TalkBack, native stream delivery and live database connectivity remain device or environment checks.

### Editor handoff and receipt

Removing an oversized PDF or pasting a file could remount the nested editor and lose the new text. A task receipt could discard a file it never saved, and a note receipt could discard files selected later. Chromium reproduced all four failures on 281ac674. The editor now stays open across selection changes. A nested save returns the actual saved text and references. Undo restores that draft. Done removes only the files saved with the note and leaves excluded files in Search.

After the correction 148 tests passed across 13 Vitest files, including the two OS-L94 selection regressions. TypeScript passed. The production preview built in 13.10 seconds. One Chromium worker passed all 17 affected cases in 2.2 minutes with no retries, including the four new cases in `tests/e2e/action-bar/editor.spec.ts` and the previous bar, capture and intake tests. The 413-test combined run above predates the OS-L74 and OS-L73 carries.

### Expired actions

An unfinished note or task stays editable when the five-minute action expires. A stale Save explains why it cannot write. Review draft resolves a fresh request for the same owner, scope and query with the current attachments. Saving still requires an explicit second action. The old action never regains authority. The two clock tests reproduced the silent refusal and lost editor, then passed with separate review and Save and with an account change before review.

### Unsaved drafts, Undo and long tasks

An unsaved note could be reached again only by typing its first words
exactly. A second draft replaced the first. Drafts are now kept in a list
for the current owner session, in memory only, and an empty Search offers
them.

Each draft keeps its own files. They return only when that draft is opened
from Unsaved, and another note, task or search starts without files. Text
typed only in the search field is kept when Search closes, and so are files
attached beside an ordinary search. Discard releases the files.

A receipt belongs to the Search visit that saved it. Closing that visit ends
it like Done, so the next note starts empty.

After a failed Undo the note is read by its ID. If it is gone, the draft is
editable again. If it is still there, the message is “Could not undo. Try
again.” and Undo stays available. The text stays in the sheet in each case.

A task with more than one line opens the full editor with every line. The
line breaks become spaces because a task title has one line.

The cases are in `tests/unit/search/action-capture.test.tsx`,
`tests/unit/search/action-bar.test.tsx` and
`tests/unit/quick-captures/undo-create.test.ts`. They fail without the
change.
