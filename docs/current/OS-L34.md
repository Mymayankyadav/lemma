## OS-L34 · Textbook tools

The default-off `reader` route now provides book and library search, durable marks, reference peeks, and contents information. This branch starts from OS-L33 at `c9bd1a1e9dcadd3f42ec45786609e07ef374d349` and keeps the existing `reader` flag and beta defaults.

### What changed

- Search covers active section text, saved Explained and Crash layers, original page text, and saved answers. Book and library searches also parse original source files, whose displayed text may differ from a saved section body, including EPUB MathML equations. Results are ranked and grouped by book and section. Numbered theorem and equation labels jump to their target; TeX, including raw subtraction, ignores whitespace and grouping braces. The selected heading or passage is highlighted in the correct layer and physical page. Source anchors take priority over other formulas, table-cell phrases span their cells, and full-text quotes retain the shortest context covering the query. Matches hidden by Markdown rendering appear in a highlighted source excerpt.
- Highlights use yellow, pink, green, or blue. Bookmarks and notes work in every layer, including Original headings and selectable PDF text. Existing owner-bound, versioned reader commands persist every mark. Quotes, grapheme-aware Unicode offsets, and surrounding context relocate marks after a rewrite, including moves between PDF pages. Page-local offsets and physical-page hints distinguish repeated PDF passages. Missing and ambiguous quotes are identified in the book's Marks list. Partial or differing PDF transcriptions remain unverified; complete native page evidence plus the loaded transcription can prove absence. Native text evidence survives navigation in the existing query cache, scoped by account, book and revision and checked against the PDF fingerprint. Fallback section titles participate in offscreen mark resolution without inventing PDF page evidence. DOM anchoring stores text runs and indexes an unmarked chapter only when the reader selects text or makes a mark. The list filters by kind and colour and exports every mark in the book as literal Markdown.
- Make a card creates a pending card proposal and opens the existing Inbox card review flow. The normal proposal approval path creates the card.
- Contents shows each layer's reading estimate and saved state (including done, skimmed, reading, and skipped), plus selected-layer completion. Inline references and Original citations open theorem, equation, and figure previews in a phone popover or wide side card, with a link to the original target. Page-only citations retain direct page navigation.
- The new `reader_search` function is additive, uses invoker rights, explicitly filters the authenticated owner, and grants execution only to authenticated callers. Search requests pin the verified bearer and discard stale account/query results.

### Done and test evidence

| Requirement | Evidence |
| --- | --- |
| Book/library text search, labels, TeX, ranking and grouping | `tests/unit/reader/search.test.ts`, `original-search.test.ts`, `search-highlight.test.tsx`, `mathml-search.test.tsx`; `tests/mcp/sql/reader-search.mjs`; phone/wide source-file-only book and library searches in `tests/e2e/reader/tools.spec.ts` |
| Quote anchoring, re-anchoring, missing quotes, four colours and all layers | `tests/unit/reader/marks.test.ts` covers Unicode/context relocation, Hangul composition, heading-to-paragraph selections, offscreen fallback titles, removed and ambiguous text, and DOM ranges; `pdf-marks.test.ts` covers page-local offsets, repeated passages, moves between pages, complete native evidence and differing transcriptions; `pdf-marks-cache.test.tsx` covers remounts and source/account changes; `marks-memory.test.ts` exercises a 2.34-million-character chapter in a 256 MiB heap; phone/wide persistence covers heading marks, highlight, bookmark and note |
| Marks filters and Markdown export | Marks model assertions and phone/wide filter/download assertions in the same two suites |
| Contents times, progress and section states | `tests/unit/reader/reader-contents.test.tsx`; phone/wide contents assertions |
| Theorem, equation and figure peeks | `tests/unit/reader/reference-preview.test.ts`, `reference-link.test.tsx`; phone/wide peeks cover block and whole-section references; existing `tests/e2e/reader/read.spec.ts` still checks following the source and focus |
| Card proposal from a highlight | `tests/unit/reader/mark-proposal.test.ts` checks the real card front limit, including Unicode titles; phone/wide tests assert a pending proposal with the selected quote and the existing Inbox proposed-card article |

### Local execution

- Passed 23 pure model tests in the search, original-search, mark, PDF mark, card-proposal and reference-preview suites using TypeScript 5.9.3 transpilation in memory and an explicit Node assertion adapter. The DOM-dependent tests remain in their normal Vitest suites.
- Re-ran production-function reproductions with minimal DOM stand-ins: source headings and anchored prose receive the intended text range, table phrases span cells, hidden Markdown matches get a highlighted excerpt, repeated native PDF headers retain their saved page, and decomposed Hangul selects the complete three-code-unit syllable.
- Passed a constrained-heap smoke check of the actual mark indexer on 2,340,020 characters using a minimal DOM stand-in and a 256 MiB limit (39 MiB heap used). The committed jsdom regression remains for the normal Vitest run.
- Passed the actual new SQL migration against a minimal owner-scoped schema in PGlite 0.5.13 loaded in memory (`node ../validate-reader-search-sql.cjs`): all four text sources, ranking, pagination, labels, normalized case-sensitive TeX, stemmed and contextual quotes, hidden Markdown URLs, page routing, owner isolation and anonymous denial.
- Passed dependency-free lint, `git diff --check`, SQL test syntax, and TypeScript/TSX syntax checks. Parser/preview smoke checks verified the real LaTeX and PDF fixtures and figure placement.
- Environment exceptions: `npm run typecheck` cannot find `tsc`; the affected `npm test` command cannot find `vitest`; the project Playwright runner is absent and the Chromium launcher has no browser binary; `node tests/mcp/sql/reader-search.mjs` cannot resolve the fixture's installed PGlite package. The checkout has less than 2 MB free, so dependency installation and the full migration-chain/browser suites are left to CI as authorized. No suite or assertion was removed or skipped in the repository.

Independent self-review rounds and their results are recorded in the PR body. Nothing left in the implementation.

Waiting for base: #2005
