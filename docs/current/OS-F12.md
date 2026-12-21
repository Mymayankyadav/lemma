## OS-F12 · Local action bar

The existing Search sheet hosts the five members. Both new flags default off and are enabled by the beta defaults. The action bar requires universal Search. Quick Capture and native share intake check `fileIntake` independently. The original slash commands and Quick Capture remain available when these features are off.

| Member | Local evidence |
| --- | --- |
| [OS-L85](OS-L85.md) | The registry rejects foreign and expired references, distinguishes ambiguous candidates, keeps existing search precedence and rechecks destinations. |
| [OS-L94](OS-L94.md) | The selection stays owner-bound and revocable across Back and retry. The Android fixture and destination registration are documented. |
| [OS-L86](OS-L86.md) | Search opens an authorized path and restores its query, cursor range and attachment on Back. Enter and IME composition do not commit a write. |
| [OS-L87](OS-L87.md) | One linked timer survives a lost response and a navigation retry. The checkpoint strip checks the active entry before Undo. |
| [OS-L88](OS-L88.md) | The editable draft preserves text, order and file identifiers on retry. Version checks prevent an Undo from deleting a changed item. |

### Combined checks

- TypeScript passed with `tsc -p tsconfig.json --noEmit`.
- The combined Vitest run passed 413 tests across 39 files, including search, flags, task and study adapters, privacy, Quick Capture, share routing, file intake, task UI and the original slash commands.
- Playwright passed all 17 Chromium checks in `tests/e2e/action-bar` and `tests/e2e/money-files/intake.spec.ts`. Search, timer, intake and capture run in day and night themes at 390 × 844 and 1180 × 820 with 200% text. An additional phone case opens a path and returns with the same selection and cursor.
- The additive OS-L88 function checks the exact receipt in the delete itself. The SQL runner passed on PGlite and PostgreSQL 17, including both transaction orders on PostgreSQL.
- The scope diff contains no new dependencies, protected path edits or test budget changes.

The browser checks use the existing demo adapters. Physical TalkBack, native A49 delivery and the live backend remain separate checks. The workflow detail link falls back to the existing library until OS-L73 is available.
