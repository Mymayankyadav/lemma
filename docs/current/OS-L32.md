## OS-L32 Library and import

The Library lists the sources in visible Paths. Saved positions and section progress use the action journal to supply Continue and the last-read dates. The Library groups active sections into chapters and counts fresh Explained and Crash layers separately. The preparation card accepts the attached Claude conversation URL for OS-L36.

Library imports use the owner’s Sources rows and private uploads. Local PDFs and Markdown use the existing source uploader. The Reader documents parser builds the outline and the Reader command saves it on the first open or import. Scans enter with their original pages. When more pages are transcribed, unchanged chapters keep their Claude layers. The photo picker uploads a PDF of the pages and saves the same page images in quick capture so Claude can transcribe them into the chosen source through `save_pages`. Its JPEGs fit the connector’s 4 MiB inline limit. Retrying a draft reuses its attachment IDs and a fresh draft gets new IDs.

EPUB, LaTeX and archive originals are standard, lossless embedded attachments in a PDF stored at the existing source key. The source keeps the original filename and checksum. Reader preparation recovers the native bytes before parsing. Account export retains the whole PDF and its attachment through the existing backup format. The 50 MiB Storage ceiling includes the PDF cover and attachment. [Embedded files in PDF](https://pdfa.org/files-inside-pdf/)

`reader-import` verifies the app session and selected Path. It fetches arXiv source files over HTTPS, checks every redirect and streams with a 50 MB limit. A missing source falls back to the paper’s PDF. Each owner has 20 rolling-hour reservations stored as immutable receipts. The Edge Function writes the download with the caller’s Storage and Sources permissions. [arXiv source formats](https://info.arxiv.org/help/mimetypes.html)

### Verification

- `npm test -- tests/unit/reader tests/unit/pdf tests/unit/data/reader.test.ts tests/unit/app/routes-lazy.test.ts` passed 72 tests. They cover ordering, Path defaults, layer preparation, file validation, stable section IDs, scan updates across transcription batches, and photo handoff during an account change.
- The Edge tests cover verified sessions, arXiv IDs and links, host and redirect restrictions, PDF fallback, download size and concurrent quota reservations. Deno checked the deployable entry point.
- `tests/e2e/reader-library.spec.ts` passed 9 Chromium tests. The 390×844 and 1180×820 cases cover ZIP and Markdown imports, mocked arXiv imports, oversized and unreadable files, and offline failures. The suite also exercises the default-off route, first Read from a Path, and the photograph PDF and Claude handoff.
- The existing route and source storage Playwright suites passed 4 tests. The Reader access, command, limit, and structure SQL checks passed with PGlite.
- The non-performance unit run passed 4,453 tests with one skip before the last scan update. The targeted suite above passed after that update.

Control owns the `reader-import` deploy step. This branch includes the current Reader data and document bases while their PRs are open.
