## OS-L95 · Start one study path from selected sources

### Contract

With `fileIntake` on, Study's picker and a staged share can open the
existing New path sheet with a list of sources. A destination selection
provides ordered metadata, a revocable resolver, an owner generation
check, Back and an Open path callback. It never serializes the selection.
The OS-L94 picker owns draft restoration and the lifetime of a shared
selection. The OS-F12-4 reference shape maps through `selectedStudySources`.
Its resolver reads once across retries, refuses denied references and
releases successful items. The web intake mount still needs checking
on the merged base.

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
