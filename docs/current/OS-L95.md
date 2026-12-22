## OS-L95 · Start one study path from selected sources

### Contract

With `fileIntake` on, Study's picker and a staged share can open the
existing New path sheet with a list of sources. A destination selection
provides ordered metadata, a revocable resolver, an owner generation
check, Back and an Open path callback. It never serializes the selection.
The OS-L94 picker owns draft restoration and the lifetime of a shared
selection. The shared bar registers `newPath` once. Only the selected
handler resolves the ordered accepted references. Back restores Search
without writing file details to route state. A changed revision
invalidates the old selection. The mounted mixed-file test checks
the second confirmation, ordered handoff and zero writes.
The native resolver uses the published `SharedReference` type and
reuses a successful read across retries.

### Checks

| Requirement | Implementation | Verification |
| --- | --- | --- |
| Suggest a name and keep the source order | Pick the first supported file. List rejected items and their reasons separately. | Mixed PDF, Markdown, TeX and image queue. Empty input, file limit, taken name and duplicate content. |
| Announce progress by source | One polite status per row, updated only on a changed message. | Consecutive identical upload percentages emit once. |
| Keep one path through retry | Lock the draft synchronously. Expose Open path before uploads complete. Retry one row by project ID and check the digest against ready sources. | Repeated taps, failed middle upload, lost responses at both writes and owner change. |

The existing draft API accepts a title only. After a lost response the
queue checks for a single new planning path with that exact title, which
was absent immediately before submission. Ambiguous or missing matches
keep Check path available and never issue another insert. The draft lives
in memory. A lost file handle requires a fresh selection.

### Verification status

Locally, 50 tests passed in eight files covering the queue, existing
share handoff, validation, text sources, learning, source rows and
project summaries. TypeScript and repository lint passed. The new
Playwright cases cover the two widths and themes, 200% text, Enter,
offline state and the original upload sheet with the flag off. Browser
execution belongs to CI. TalkBack is deferred to Mayank's beta testing.
No financial figures or sample-only copy are added.

### New path preview on 21 December

All five browser cases timed out waiting for the file input inside
the New path dialog in core-preview run 50721205304, job 156513805477,
on `de4938f0`. The failure included the manual upload case with file
intake off. The preview build disables both navigation shells and
allows URL overrides. The fixture set only the file intake flag.
That opened the legacy New project sheet, so the New path locator
could never match.

Both fixture URLs now select `v7Shell`. The enabled cases still pass
the picked files into the Study review. The disabled case still
uses the original sheet and its Sources to add list. All assertions,
time limits, widths and themes are unchanged. Static route inspection
and TypeScript diagnostics for this test passed. The corrected five
browser cases await hosted verification.

### Back, Close and an expired source

New path opened from Search returns there with Back, with the browser's Back
and with Close. The request and its files are still in place. Opened from
Study it closes to Study, as before.

The sheet holds its own files, so closing Search or a Money lock no longer
empties it. When a file can no longer be read, its row says Pick again and
the sheet stays usable.

`tests/unit/money-files/new-path-sheet.test.tsx`,
`tests/unit/money-files/new-path.test.ts` and three cases in
`tests/e2e/money-files/new-path.spec.ts` cover this. The unit cases and the
three browser cases fail without the change. The spec passed locally in
Chromium with one worker, all eight cases.

### Sources before and after Review

The form and Review show the same draft. Back from Review returns to the form
with its files, name and subject. Add takes more files at any time before the
path exists, Remove takes one out, and the number of files has no limit of
its own. A source keeps its row and its order when others come or go. Once
the path exists, Back leads to Study.

Files that Search handed over leave its selection when the path has them.
Refused and failed files stay there. A selection in Search still holds five
files at a time.
