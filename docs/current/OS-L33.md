## OS-L33 Reading view on phone, iPad and web

The Reader opens a signed-in owner's book at `/read/:book` and an individual section at `/read/:book/:section`. Both routes use the existing default-off `reader` flag and follow the device's Beta testing setting. At 900 px the layout opens the contents and original alongside the section. The phone has a single reading column, a contents sheet and the Ask bar.

Original displays the imported document's typed blocks and assets. The rendering covers numbered theorems and equations, collapsible proofs, footnotes, reference links, and figures matched to their anchors. PDF.js paints the original page with a selectable text layer. It can be opened independently of the extracted text. Explained and Crash display the saved layer, its Claude attribution and writing date from the action journal, and citations that open the original. A missing layer offers Ask Claude. Search, bookmark and Ask launch surfaces are reserved for OS-L34 and OS-L36.

Reading position uses a text quote and optional page to resume on a different viewport. The view debounces position writes, counts elapsed time while focused and visible with a 60-second idle cutoff, and sends both through the existing versioned reader commands. A pending progress request keeps its operation ID so an interrupted response cannot double-count time.

### Verification

- `tests/unit/reader/reading-view.test.ts` checks the 900 px layout boundary, the section tree and navigation, position resolution, visible and active time, ordered writes, and figure placement by quote, Unicode character offsets and PDF page. It covers repeated quotes, quotes that span blocks, offsets saved without quote text, and the reading order of LaTeX and EPUB figure text.
- `tests/unit/reader/reading-blocks.test.tsx` checks that display TeX and MathML keep their layout inside tables and every image in an archived figure renders in source order.
- `tests/e2e/reader/read.spec.ts` opens the LaTeX fixture and PDF fixture in 390 × 844 phone, 1180 × 820 iPad touch and desktop viewports. It exercises layer switching, references and footnotes, proofs, figure controls, original PDF selection and paging, keyboard shortcuts, and progress and position restoration after reload and in a fresh browser context. The PDF fixture has a rotated page to verify that the text layer follows the canvas. The test also verifies the Claude date after a rewrite is undone. It runs axe and captures both themes in `tests/fixtures/reader/screens/`.

The browser runs used Chromium, including a touch-enabled iPad viewport. The physical iPad Safari and Android beta app checks are the owner checks after merge.

Nothing left.
