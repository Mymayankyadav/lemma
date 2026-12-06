## OS-L32 Library and import

The default-off `reader` flag exposes the Library at `/read`, a Library destination in the main navigation, and Read on a Path’s Sources. The Library lists sources in the user’s visible Paths as books, with title, kind, pages or sections, reading progress, written layers and last-read time. Continue contains the last three read books. Saved positions and section progress use the action journal for their reading dates. Without a saved position, progress uses the latest read layer instead of assuming Original.

### Imports and preparation

“Add something to read” accepts PDF, EPUB, LaTeX (`.tex`, `.zip`, `.tar.gz`), Markdown, an arXiv ID or link, and photos of pages. It uses a chosen Path, initially the last available Path used by that account. Local PDFs and Markdown reuse the source uploader. Native EPUB and LaTeX originals use standard, lossless embedded attachments in a PDF at the existing private source key, retaining the original filename and checksum. Account export retains the attachment. The 50 MiB Storage ceiling includes the PDF cover. [Embedded files in PDF](https://pdfa.org/files-inside-pdf/)

OS-L30 parses the document and OS-L29’s `reader_sections` replace command saves its structure. Existing sources are prepared on their first Read. Connector PDFs with committed transcription are readable even if the source still says `extracting`; browser uploads without transcription still wait for completion. If an upload is still processing, polling or Try again prepares it after it finishes. Retrying an upload whose source was saved before preparation failed reuses the ready source with the same hash in the selected Path. Preparation stays bound to the saved account and session through parsing, reads, writes and photo handoff, including a cross-tab change before the SDK publishes an account event.

Dense PDF pages that reach the legacy Sources index ceiling are extracted again from the original PDF, using the selected local file during import. Saved page transcriptions take precedence over raw extraction. Native uploads interrupted after reservation resume the same owner/Path/hash row and private key. Create-only object writes, duplicate-preserving page inserts and status/version guards let concurrent retries converge without deleting another request’s work or regressing a ready source. Library ordering uses an iterative traversal and cached chapter ancestry, including deeply nested valid saved outlines.

Confirmed connector PDF originals are also opened when no browser extraction ran, including zero-page placeholders and books with only some pages transcribed. First Read merges the complete original with authoritative saved transcriptions, records the physical page count and completes a confirmed source’s extraction state. Digital PDFs and scans use the same original, with scans retaining the transcription flow. Ordinary browser uploads still wait for their own extraction to finish.

PDF preparation refreshes source metadata after extraction. If transcription changes the guarded metadata again before it is saved, preparation reports a retryable conflict before committing structure. A retry reads the current state and retains the full physical page count. Selecting another book resets the previous preparation attempt, so reopening a book after an offline failure retries it even when a successful import has replaced the old error card.

The preparation card shows file-reading and saving states, found chapters and theorems, and fresh Explained and Crash chapters written by Claude. It exposes Open the chat when OS-L36 supplies an attached Claude conversation URL. Selecting a book brings its preparation into view and focuses it; import errors stay beside the form and do not link to a previously selected book’s Path. The outline includes nested headings from archives.

Scans retain their original pages and offer transcription even when page numbers or footers are selectable. When a later transcription batch reveals an earlier chapter, unchanged chapters keep their IDs, reading state and Claude layers. Photo import saves a PDF of the pages and the same page images in quick capture, with JPEGs within the connector’s 4 MiB inline limit. Claude can transcribe them through the existing `save_pages` flow. Retrying a photo draft reuses its attachment IDs; a fresh draft gets new IDs.

`reader-import` independently verifies the app session and chosen Path. It fetches only HTTPS arxiv.org URLs, checks every redirect, bounds both declared and streamed downloads at 50 MiB, and admits at most 20 imports per rolling hour per owner through immutable receipt reservations. It stores the file with the caller’s Storage and Sources permissions. Missing source files, standalone PostScript/DVI deliveries and tar archives without LaTeX source use the paper’s PDF. Archive inspection streams through bounded headers and skipped bodies; supported TeX and archive bytes remain unchanged. [arXiv delivery formats](https://info.arxiv.org/help/mimetypes.html)

### Done-line evidence

| Requirement | Code and regression coverage |
| --- | --- |
| Flagged route and navigation; Read on each source | `routes.tsx`, `V7Shell.tsx`, `SourcesV7.tsx`; `routes-lazy.test.ts`; Playwright “hides the Library when the reader flag is off” and “first Read from a Path structures an existing source”. |
| Every visible source as a book; three-book Continue; metadata, reading dates, layers and progress | `library-model.test.ts`, including a 10,000-level outline alongside another book; Playwright “uses saved reading progress for Continue even without a position”. |
| Chosen/last-used Path; all local formats; lossless native original storage | `library-model.test.ts`, `original.test.ts`, `v6-export.test.ts`; Playwright ZIP/Markdown import and EPUB private-bucket tests. |
| OS-L30 structure saved with OS-L29; first-open and upload recovery | `library-model.test.ts`, `library-prepare.test.ts`, `native-retry.test.ts`; Playwright first Read, polling and Try again. Regressions cover saved PDF/Markdown uploads followed by failed structure replacement, dense PDF text beyond the index cutoff, authoritative transcriptions, interrupted native upload/indexing and concurrent retries. Confirmed connector originals are covered as digital PDFs, scans and partially transcribed multi-page PDFs, including metadata and readiness. A companion regression keeps unfinished browser uploads waiting. |
| Chapters, theorems, Claude preparation counts and attached chat | `library-model.test.ts`, `BookRows.tsx`, `Page.tsx`; both viewport ZIP cases assert the archive heading and included subsection. |
| Photo transcription and stable existing scan structure | `library-prepare.test.ts`; Playwright “hands page photos to the existing transcription flow with the chosen Path”. |
| Authenticated, host-limited arXiv import; 50 MiB limit and 20/hour quota | `import-edge.test.ts` uses mocked fetch for signed-out requests, hosts and redirects, declared/streamed size, concurrent quota, source/PDF and legacy-format fallback (including compressed and HTTP-decoded multifile PostScript), original storage and page indexing. |
| Account boundary through the complete operation | `library-session.test.ts` and the account-change/cross-tab regressions in `library-prepare.test.ts`. |
| 390×844 and 1180×820 imports and failure states | `reader-library.spec.ts` runs ZIP, Markdown and mocked arXiv at both sizes. Oversized, unreadable and offline errors must appear beside the form and in the viewport; selecting another book must reveal its details. The offline-failure → successful-import → reopen regression runs at both sizes. |

### Continuation after the base PRs merged

Agent: `chat-515522#nd9l`. The branch fetched and merged `origin/main` at `fd229d21ba4e6f223803ed1d13c34f7371bdef95`; the published merge is `cd2a83c64a5aa9ad0d6de528707c3c6f97a6bc0f`. Both parents are retained. Conflicts preserve the merged OS-L29/OS-L30 versions and browser-link behavior alongside the Library entry points. No rebase or force-push was used. The PR’s “Waiting for base” line was removed. The resulting diff contains only OS-L32 scope paths.

The current OS-L32 spec and its history were checked before building: its latest Control specification is dated 5 December 2026, earlier than the starting head. The existing PR body, implementation handoff and every comment/review were read. The `reader-import` deploy step is already on main through [#2009](https://github.com/Mymayankyadav/lemma/pull/2009).

### Verification in this continuation

- `node scripts/ci/lint.mjs`: passed, 2,825 files.
- `npm run contracts:gen`: passed with no generated changes.
- `git diff --check`: passed. The changed-file list was checked against OS-L32’s Scope.
- Node 24 ran seven direct Library checks for book/Continue ordering, Claude-layer progress, progress-only reading, Path and file validation, chat URLs, scan counts and lossless original attachments. All passed.
- Node 24 ran six mocked Edge checks against the real modules: session verification, hosts/redirects, declared/streamed size, supported file bytes, the concurrent rolling-hour quota, and legacy-format PDF fallback. All passed. The fallback regression fails on the pre-fix merge and passes with the fix.
- Node 24 ran seven preparation/model checks for saved-upload recovery, session changes during parsing and book lookup, initial SDK restore, token refresh, and progress without a position. All passed; six regression cases fail against the pre-fix merge.
- Six additional native checks cover compressed and HTTP-decoded tar fallback, retained LaTeX after a large image member, first Read of a connector PDF with committed transcription, and the unfinished-browser-upload guard. All passed. The three failing reproductions on reviewed head `7500e7054d272c5a4f3dec19c8d96822ca501a0b` pass with these repairs. Both fresh-review blockers have committed Vitest regressions.
- The second review’s three reproduction harnesses fail on reviewed head `d518f8fe9d314cc7675094fd148a5bc7eacdb9ed` and pass after repair: both PDF entry points retain the theorem beyond the 20,000-character index, an interrupted native upload resumes its reservation, and a 10,000-level outline stays visible. Four additional native checks pass for disconnection during upload/indexing, concurrent retry finalization and preservation of newer transcription metadata. All three blockers have committed Vitest regressions.
- The third review’s connector-original reproduction fails on reviewed head `97fb77d76337b531726f760aca09fa35f4d0540c` and passes after repair. Three native cases verify confirmed digital PDFs, partial transcription merged with remaining physical pages, and scans. The corresponding parameterized Vitest regression also checks guarded metadata writes, the complete page count and scan handoff.
- The fourth review’s two reproductions fail on reviewed head `2fcdc6665d1e9e300993eccfe816c25b2181ed7a` and pass after repair: transcription committed during PDF extraction preserves the physical page count/readiness, and the component-hook harness retries a failed book after importing another book. A further native case confirms that a later metadata conflict commits no structure and then succeeds on retry. Committed Vitest and both-viewport Playwright regressions cover these findings.
- Installed Playwright’s Babel transform accepted all 30 changed TypeScript/TSX files; this is a syntax check, not a TypeScript typecheck.

The environment had roughly 135 MiB free before checkout. A shallow sparse checkout made the work possible; project dependencies are absent and a full install would not fit. These attempted suites could not run here and are left for the Ready head’s CI, as BUILDER.md requires:

- `npm run typecheck` and `npm run build`: `tsc` is unavailable; production/PWA and asset checks therefore have no build to inspect.
- `LEMMA_PERF=off npm test -- tests/unit/reader tests/unit/pdf tests/unit/data/reader.test.ts tests/unit/data/reader-session.test.ts tests/unit/app/routes-lazy.test.ts tests/unit/export/v6-export.test.ts --maxWorkers 1`: Vitest is unavailable. This includes the listed Library/Edge tests and the new regressions.
- `npm run e2e -- tests/e2e/reader-library.spec.ts tests/e2e/source-storage.spec.ts tests/e2e/routes.spec.ts`: the project’s `@playwright/test` package and app build dependencies are unavailable. System Chromium alone cannot run the app suite.
- `deno check supabase/functions/reader-import/index.ts`: Deno is unavailable.
- Reader SQL access/command/structure/history/limits and concurrency suites: PGlite and the PostgreSQL fixture are unavailable; the access-suite attempt failed on the missing PGlite package.

The earlier continuation recorded 4,502 unit tests and 17 Playwright tests passing on the previous stack. Those are historical results, not a claim that these suites ran on this continuation’s head.

Nothing left in the implementation. The unavailable suites are explicitly recorded for CI.
