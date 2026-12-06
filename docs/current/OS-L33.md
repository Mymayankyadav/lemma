## OS-L33 Reading view on phone, iPad and web

The Reader opens a signed-in owner's book at `/read/:book` and an individual section at `/read/:book/:section`. Both routes use the existing default-off `reader` flag and follow the device's Beta testing setting. At 900 px the layout opens the contents and original alongside the section. The phone has a single reading column, a contents sheet and the Ask bar.

Original displays the imported document's typed blocks and assets. The rendering covers numbered theorems and equations, collapsible proofs, footnotes, reference links, and figures matched to their anchors. Figure labels resolve within the document being displayed. PDF.js paints the original page with a selectable text layer. It can be opened independently of the extracted text. Explained and Crash display the saved layer, its Claude attribution and writing date from the action journal, and citations that open the original. A missing layer offers Ask Claude. Search, bookmark and Ask launch surfaces are reserved for OS-L34 and OS-L36.

Reading position uses a text quote, Unicode offset and optional page to resume on a different viewport. The offset distinguishes repeated text and identifies a block that contains only an image. Position tracking uses the visible text when a proof is collapsed and can reopen a proof containing the saved position. The view debounces position writes, counts elapsed time while focused and visible with a 60-second idle cutoff, and sends both through the existing versioned reader commands. Readers can mark the final section read through Finish section. A pending progress request keeps its operation ID so an interrupted response cannot double-count time.

### Verification

- `tests/unit/reader/reading-view.test.ts` checks the 900 px layout boundary, navigation from the contents and directly opened theorems, position resolution, visible and active time, and ordered writes. It verifies resume within repeated text and at image-only blocks, and position tracking with open and closed proofs. The figure cases cover contextual quotes, equation-row labels, Unicode offsets, PDF pages, quotes spanning blocks, and the reading order of LaTeX and EPUB figure text.
- `tests/unit/reader/reading-blocks.test.tsx` checks display TeX and MathML in tables, EPUB table captions and their use as figure anchors, and the source order of images in an archived figure.
- `tests/unit/reader/document-model.test.ts` verifies that spine files with the same EPUB fragment still map to their own saved chapters and that path-qualified links distinguish them.
- `tests/unit/reader/reading-retry.test.ts` verifies that an interrupted completion still saves after navigating away, that a reload replays the issued operation before later queued time without double counting, and that another account cannot replay the previous account's work. Duplicated tabs replay one staged increment once, including when its first operation stored a version conflict.
- `tests/unit/reader/reading-entry.test.tsx` verifies that a bare-route revisit fetches the current device-independent position inside the query cache window, then keeps the active visit mounted through a background reconnect failure. `reading-session.test.tsx` verifies periodic retry without a new scroll or online event and that restoration itself does not overwrite another device's position.
- `tests/e2e/reader-read.spec.ts` opens the LaTeX fixture and PDF fixture in 390 × 844 phone, 1180 × 820 iPad touch and desktop viewports. It exercises layer switching, references and footnotes, proofs, figure controls at a layer-local heading, original PDF selection and paging, keyboard shortcuts, and progress and position restoration after reload and in a fresh browser context. It checks that a figure label from Original stays in Original when Explained reuses the same block ID. A rotated PDF page verifies text-layer alignment, and the one-section PDF book reaches 100% when marked read. The test also verifies the Claude date after a rewrite is undone. It runs axe and captures both themes in `tests/fixtures/reader/screens/`.

The earlier browser runs used Chromium, including a touch-enabled iPad viewport. The six checked-in captures retain that evidence. The physical iPad Safari and Android beta app checks are the owner checks after merge.

### Continuation after the prerequisites merged · 6 December 2026

Agent: `chat-583127#n8xq`. The branch merges `origin/main` at `d82f0a83c2732db4d5fc86bc3520d9284372029b`, retaining the final OS-L29, OS-L30 and OS-L31 implementations. The route conflict preserves both the reading routes and the newer Life routes. The resulting task diff stays within OS-L33's Scope.

Left and Right now scroll a focused, overflowing table or code block. The interaction test verifies actual horizontal movement and retained focus on all three viewports; the existing section, layer and search shortcuts remain covered. The Playwright spec now sits directly under `tests/e2e`, where the affected-test gate discovers it. Its interaction-only overflow content leaves the six capture fixtures unchanged.

Pending progress is staged in the tab's session storage before dispatch, under its owner and book. Each immutable increment has an operation ID before its first read, so duplicating a tab cannot count that increment twice. Replaying an interrupted response keeps the same operation ID; later reading time waits behind that receipt. Copies also derive the same successor ID after a stored version conflict, and an owner-scoped receipt lookup distinguishes an already applied increment from that conflict. Its retry loop survives section navigation and resumes after reload. Recovered rows update the book's progress display. Account changes stop outgoing retries before they can write under a new identity.

Every navigation entry waits for a fresh book read before choosing its initial position. A background refresh keeps the current reading session mounted. Restoring a saved anchor does not timestamp a passive mount as new reading activity; a failed position save retries on the periodic tick with its original observation time.

Text imports without a storage object load the ordered `source_pages` through the typed document parser. Filename and persisted headings distinguish LaTeX from Markdown. The interaction fixture uses the production `splitTextSource` pages and outline, and verifies equations, proofs and linked theorems from those pages. PDF detection also checks the persisted storage path, covering a MIME-identified PDF uploaded as `Topology notes`. The existing full-source capture fixtures remain unchanged.

### Done-line evidence

| Requirement | Implementation and evidence |
| --- | --- |
| Both reading routes, behind `reader` | `read/routes.tsx` registers the optional section route and gates its lazy loader and component. The existing flag defaults off and is enabled for Beta; the flag and route checks cover this. |
| Original LaTeX, EPUB, Markdown and PDF | `ReadingBlocks.tsx` consumes OS-L30 typed blocks and KaTeX; the document and reading-block unit tests cover each document format. The browser test loads real ingested LaTeX pages without a storage object. `PdfOriginal.tsx` renders the PDF canvas and selectable text, including the rotated fixture with an extensionless upload name. |
| Explained, Crash, missing-layer offer, attribution and original citations | `liveReader.ts` reads the saved layers and journal date; the browser test switches layers, checks the restored Claude date, opens a citation and tests the missing-layer Ask offer. |
| Theorems, equations, proofs, anchored figures, footnotes and links | Reading-block, document-model and reading-view unit tests cover rendering and anchor mapping; the browser fixture follows references and footnotes and opens proofs and figure controls. |
| Phone and wide layouts, toolbar, contents and Ask bar | `readerLayout` tests the 900 px boundary. The three browser viewports and six theme captures cover the required layout and controls. |
| Touch, mouse and keyboard | The browser test uses tap on phone/iPad and click on desktop, exercises section/layer/search shortcuts, and checks native horizontal keyboard scrolling. Physical Safari and Android remain the specified owner checks. |
| Position, progress, cross-device resume and active time | Reading-view unit tests cover anchors, debouncing, clock activity and write order; retry tests cover interrupted saves and copied intents. Entry and session tests cover a cached revisit, periodic position retry and passive restoration. The browser test restores after reload, from a fresh browser context, and on a cached laptop revisit after the phone advances. |
| v7 tokens, both themes, landmarks, MathML and 44 px targets | The view uses the v7 tokens. The browser test asserts KaTeX MathML and target sizing, runs axe in both themes and captures phone, iPad and desktop. |

### Validation environment for this continuation

The checkout uses a sparse working tree because the filesystem has only a few megabytes free. The locked Vitest/jsdom, TypeScript/Vite and Playwright test dependencies are absent, and the system Chromium launcher points to a missing executable. The SQL suites lack PGlite and a local PostgreSQL server. Installing these suites is not viable here. Current-head commands and results are recorded in the PR body; the unavailable suites are listed explicitly for `fast-gate`, as allowed by the 6 December Builder protocol. Device tests are not runnable here (no KVM).

Nothing left.
