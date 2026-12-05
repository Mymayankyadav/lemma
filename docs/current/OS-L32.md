## OS-L32 Library and import

The Library lists the sources in visible Paths. Reading positions and the action journal supply Continue and the last-read dates. The Library groups active sections into chapters and counts fresh Explained and Crash layers separately. The preparation card accepts the attached Claude conversation URL for OS-L36.

Library imports use the owner’s Sources rows and private uploads. Local PDFs and Markdown use the existing source uploader. The Reader documents parser builds the outline and the Reader command saves it on the first open or import. The photo picker saves a quick capture and opens the existing Claude transcription flow with the selected Path and the attachment IDs.

`reader-import` verifies the app session and selected Path. It fetches arXiv source files over HTTPS, checks every redirect and streams with a 50 MB limit. A missing source falls back to the paper’s PDF. Each owner has 20 rolling-hour reservations stored as immutable receipts. The Edge Function writes the download with the caller’s Storage and Sources permissions.

### Verification

- The Library model tests cover ordering, Path defaults, layer preparation, file validation, Claude links and stable section IDs.
- The Edge tests cover verified sessions, arXiv IDs and links, host and redirect restrictions, PDF fallback, download size and concurrent quota reservations.
- The Playwright suite covers the ZIP and Markdown parsers, mocked arXiv imports, oversized and unreadable files, offline errors and flag behavior at phone and wide sizes.

### Before release

The private `sources` bucket currently permits only `application/pdf`. Control’s deployment PR needs to allow `application/epub+zip`, `application/zip`, `application/gzip` and `text/x-tex` before native uploads work live. The account backup reader in `src/data/live/adapter.ts` currently requires a `.pdf` key and emits every binary as a PDF. Native-source export and the original-PDF lookup need the corresponding adapter scope before release.
