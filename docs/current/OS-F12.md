## OS-F12 · Local action bar

The existing Search sheet hosts the five members. Both new flags default off and are enabled by the beta defaults. The action bar requires universal Search. Quick Capture and native share intake check `fileIntake` independently. The original slash commands and Quick Capture remain available when these features are off.

| Member | Local evidence |
| --- | --- |
| [OS-L85](OS-L85.md) | The registry rejects foreign and expired references, distinguishes ambiguous candidates, keeps existing search precedence and rechecks destinations. |
| [OS-L94](OS-L94.md) | The selection stays owner-bound and revocable across Back and retry. The Android fixture and destination registration are documented. |
| [OS-L86](OS-L86.md) | Search opens an authorized path and restores its query, cursor range and attachment on Back. Enter and IME composition do not commit a write. |
| [OS-L87](OS-L87.md) | One linked timer survives a lost response and a navigation retry. The checkpoint strip checks the active entry before Undo. |
| [OS-L88](OS-L88.md) | The editable draft preserves text, order and file identifiers on retry. Version checks prevent an Undo from deleting a changed item. |

### Earlier combined checks

- TypeScript passed with `tsc -p tsconfig.json --noEmit`.
- The combined Vitest run passed 413 tests across 39 files, including search, flags, task and study adapters, privacy, Quick Capture, share routing, file intake, task UI and the original slash commands.
- Playwright passed all 17 Chromium checks in `tests/e2e/action-bar` and `tests/e2e/money-files/intake.spec.ts`. Search, timer, intake and capture run in day and night themes at 390 × 844 and 1180 × 820 with 200% text. An additional phone case opens a path and returns with the same selection and cursor.
- The additive OS-L88 function checks the exact receipt in the delete itself. The SQL runner passed on PGlite and PostgreSQL 17, including both transaction orders on PostgreSQL.
- The scope diff contains no new dependencies, protected path edits or test budget changes.

The browser checks use the existing demo adapters. Physical TalkBack, native A49 delivery and the live backend remain separate checks. The workflow detail fallback applied before the OS-L73 carry.

### Shared selections, review and file handoff

On 281ac674, two unit tests and four browser cases exposed early file release, duplicate paste, lost editor text and the loss of unrelated files on Done. Each sheet now owns its own registration. Paste reaches only its dialog. The editor stays open when files change. Undo restores the saved text and files. Done removes only the files on a note receipt. On the first corrected source, 148 tests in 13 unit files, TypeScript and 17 affected Chromium cases passed.

Two clock tests showed that a stale action could silently ignore Save or hide the editor. The draft remains local. Review draft checks owner, query and scope again. Only a separate Save can write. Four native metadata fixtures reproduced missing destinations. Quick capture now hosts a waiting share when the Search sheet is Money-only or either Search switch is off. An existing typed query stays in place. These checks use synthetic native metadata.

### Integration with OS-L78

The merge of integration c8736ffe into af53fecb preserves all thirteen OS-L78 paths. The two flag files retain both sets of defaults and assertions. The next merge carries the approved workflow sync aa14c01a without changing any product file. On bdabc53c the ten changed unit files and three inherited calculation suites passed 163 checks. TypeScript and the OS-L88 PGlite runner passed. Vite reported 40.77s for the client build. The service worker precached 991 entries. One Chromium worker passed all 21 cases in 2.4m with zero retries. The original flags, Search, focus, capture and intake checks run alongside the new regressions.

The nine canonical selectors in the bundle specification are unchanged. The additional paths exercised were `tests/e2e/action-bar/bar.spec.ts` · `tests/e2e/action-bar/capture.spec.ts` · `tests/e2e/action-bar/editor.spec.ts` · `tests/e2e/action-bar/focus.spec.ts` · `tests/unit/platform/file-intake.test.ts` · `tests/unit/quick-captures/undo-create.test.ts` · `tests/unit/v7/search-file-intake.test.tsx`.

Android delivery, TalkBack and a live backend remain separate checks. No migration was deployed and this packet requests no Ready action.
