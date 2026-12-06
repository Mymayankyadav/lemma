## OS-L33 Reading view on phone, iPad and web

The Reader opens a signed-in owner's book at `/read/:book` and an individual section at `/read/:book/:section`. Both routes use the existing default-off `reader` flag and follow the device's Beta testing setting. At 900 px the layout opens the contents and original alongside the section. The phone has a single reading column, a contents sheet and the Ask bar.

Original displays the imported document's typed blocks and assets. The rendering covers numbered theorems and equations, collapsible proofs, footnotes, reference links, and figures matched to their anchors. Figure labels resolve within the document being displayed. PDF.js paints the original page with a selectable text layer. It can be opened independently of the extracted text. Explained and Crash display the saved layer, its Claude attribution and writing date from the action journal, and citations that open the original. A missing layer offers Ask Claude. Search, bookmark and Ask launch surfaces are reserved for OS-L34 and OS-L36.

Reading position uses a text quote, Unicode offset and optional page to resume on a different viewport. The offset distinguishes repeated text and identifies a block that contains only an image. Position tracking uses the visible text when a proof is collapsed and can reopen a proof containing the saved position. The view debounces position writes, counts elapsed time while focused and visible with a 60-second idle cutoff, and sends both through the existing versioned reader commands. Readers can mark the final section read through Finish section. A pending progress request keeps its operation ID so an interrupted response cannot double-count time.

### Verification

- `tests/unit/reader/reading-view.test.ts` checks the 900 px layout boundary, navigation from the contents and directly opened theorems, position resolution, visible and active time, and ordered writes. It verifies resume within repeated text and at image-only blocks, and position tracking with open and closed proofs. The figure cases cover contextual quotes, equation-row labels, Unicode offsets, PDF pages, quotes spanning blocks, and the reading order of LaTeX and EPUB figure text.
- `tests/unit/reader/reading-blocks.test.tsx` checks display TeX and MathML in tables, EPUB table captions and their use as figure anchors, and the source order of images in an archived figure.
- `tests/unit/reader/document-model.test.ts` verifies that spine files with the same EPUB fragment still map to their own saved chapters and that path-qualified links distinguish them.
- `tests/e2e/reader/read.spec.ts` opens the LaTeX fixture and PDF fixture in 390 × 844 phone, 1180 × 820 iPad touch and desktop viewports. It exercises layer switching, references and footnotes, proofs, figure controls at a layer-local heading, original PDF selection and paging, keyboard shortcuts, and progress and position restoration after reload and in a fresh browser context. It checks that a figure label from Original stays in Original when Explained reuses the same block ID. A rotated PDF page verifies text-layer alignment, and the one-section PDF book reaches 100% when marked read. The test also verifies the Claude date after a rewrite is undone. It runs axe and captures both themes in `tests/fixtures/reader/screens/`.

The browser runs used Chromium, including a touch-enabled iPad viewport. The physical iPad Safari and Android beta app checks are the owner checks after merge.

Nothing left.
