## OS-L87 · Linked focus

The `actionBar` card resolves an owner-scoped path and checkpoint, then offers one linked timer or a read-only open. Explicit activation checks the current request again and locks both buttons. A one-use owner preset associates the invocation with the active study entry. The same startup code backs `/timer`, whose navigation and Undo still return through the original route.

A lost response reads the active entry and checks its preset. An inconclusive read offers a further status check without issuing another start. A conflicting timer stays unchanged. A failed checkpoint open leaves the started receipt available for navigation only. The running timer appears on the linked checkpoint with a Timer link. Undo compares the live entry and version before calling the existing version-checked discard API.

The linked receipt lives only in this owner generation. After a reload the existing Focus screen recovers the timer from Study. The temporary shortcut to Undo is deliberately unavailable without a matching creation receipt.

### Verification

- 269 tests passed in 23 files covering search, flags, privacy and study. The new cases exercise one and 480 minutes, invalid durations, alternate word order, two taps, an existing timer, lost replies, a failed navigation, a changed checkpoint, rejected preset cleanup, and a version change before Undo.
- Four Chromium tests exercised Start & open through the checkpoint strip and Undo at 200% text in both themes at 390 × 844 and 1180 × 820.
- The TypeScript check passed. Physical TalkBack and background-resume behavior remain device checks.
