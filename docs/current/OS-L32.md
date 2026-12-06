## OS-L32 Library and import

The Library lists the sources in visible Paths. Saved positions and section progress use the action journal to supply Continue and the last-read dates. The Library groups active sections into chapters and counts fresh Explained and Crash layers separately. The preparation card accepts the attached Claude conversation URL for OS-L36.

Library imports use the owner’s Sources rows and private uploads. The Library checks the saved device session before sending requests and before using their results, including changes made in another tab. Local PDFs and Markdown use the existing source uploader. The Reader documents parser builds the outline and the Reader command saves it on the first open or import. EPUB table captions are included in saved sections and searchable source pages. If the source is still processing on first open, the Library prepares it once a refresh finds it ready. Try again checks the latest source status immediately.

Scans enter with their original pages and offer transcription even when page numbers or footers are selectable. When a transcription batch reveals an earlier chapter, unchanged chapters keep their IDs, reading state, and Claude layers. The photo picker uploads a PDF of the pages and saves the same page images in quick capture so Claude can transcribe them into the chosen source through `save_pages`. Its JPEGs fit the connector’s 4 MiB inline limit. Retrying a draft reuses its attachment IDs and a fresh draft gets new IDs.

EPUB, LaTeX and archive originals are standard, lossless embedded attachments in a PDF stored at the existing source key. The source keeps the original filename and checksum. Reader preparation recovers the native bytes before parsing. Account export retains the whole PDF and its attachment through the existing backup format. The 50 MiB Storage ceiling includes the PDF cover and attachment. [Embedded files in PDF](https://pdfa.org/files-inside-pdf/)

`reader-import` verifies the app session and selected Path. It fetches arXiv source files over HTTPS, checks every redirect and streams with a 50 MB limit. A missing source falls back to the paper’s PDF. Each owner has 20 rolling-hour reservations stored as immutable receipts. The Edge Function writes the download with the caller’s Storage and Sources permissions. [arXiv source formats](https://info.arxiv.org/help/mimetypes.html)

### Verification

- The targeted Reader, PDF, data, export, and route unit suites passed 132 tests. They cover Library ordering and Claude layer counts, Path defaults, validation, stable section IDs for out-of-order transcription, and the account boundary during preparation and photo handoff. `library-prepare.test.ts` verifies that selectable page numbers keep both existing Sources PDFs and arXiv PDFs in the transcription flow. `library-session.test.ts` verifies cross-tab session changes and token refresh, and `library-epub.test.ts` verifies caption retention from the EPUB fixture.
- `import-edge.test.ts` covers verified sessions, arXiv IDs and links, host and redirect restrictions, PDF fallback, download size and concurrent quota reservations. Deno checked the deployable entry point.
- `original.test.ts` independently opens the PDF attachments with PDF.js and compares their bytes. `v6-export.test.ts` checks the backup checksum and recovers the native EPUB bytes from the export.
- Playwright passed 17 Chromium tests. The Library suite exercised ZIP, Markdown, and mocked arXiv imports at 390×844 and 1180×820, including oversized, unreadable, and offline failures. It also verified the default-off route, first Read from a Path, recovery when an upload finishes after first Read, EPUB upload and byte recovery through mocked private Storage, progress-only Continue, and the inline photograph handoff. The upload recovery cases check polling and Try again. The existing route and source storage suites ran against the same production build.
- The Reader access, command, limits, structure, and history SQL checks and the inherited OAuth Realtime check passed with PGlite. The two-backend Reader test uses CI’s PostgreSQL fixture. Repository lint and the production build passed.
- `LEMMA_PERF=off npm test -- --maxWorkers 3` passed 4,502 tests with one skip on the updated Reader stack.

The `reader-import` deploy step is on `main`. This branch includes the current Reader data and document bases while their PRs are open. [Deployment workflow #2009](https://github.com/Mymayankyadav/lemma/pull/2009)

Nothing left.
