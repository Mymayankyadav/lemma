## OS-L34 · Textbook tools

The default-off `reader` route now provides book and library search, durable marks, reference peeks, and contents information. This branch starts from OS-L33 at `c9bd1a1e9dcadd3f42ec45786609e07ef374d349` and keeps the existing `reader` flag and beta defaults.

### What changed

- Search covers active section text, saved Explained and Crash layers, original page text, and saved answers. Results are ranked and grouped by book and section. Numbered theorem and equation labels jump to their target; TeX ignores whitespace and grouping braces. The selected passage is highlighted in the reading view. Library label resolution also checks the imported document when its numbered target is not a separate saved section.
- Highlights use yellow, pink, green, or blue. Bookmarks and notes work in every layer, including selectable PDF text. Existing owner-bound, versioned reader commands persist every mark. Quotes, Unicode offsets, and surrounding context relocate marks after a rewrite; missing and ambiguous quotes are identified in the book's Marks list. The list filters by kind and colour and exports every mark in the book as literal Markdown.
- Make a card creates a pending card proposal and opens the existing Inbox card review flow. The normal proposal approval path creates the card.
- Contents shows each layer's reading estimate and saved state (including done, skimmed, reading, and skipped), plus selected-layer completion. Reference links open theorem, equation, and figure previews in a phone popover or wide side card, with a link to the original target.
- The new `reader_search` function is additive, uses invoker rights, explicitly filters the authenticated owner, and grants execution only to authenticated callers. Search requests pin the verified bearer and discard stale account/query results.

### Done and test evidence

| Requirement | Evidence |
| --- | --- |
| Book/library text search, labels, TeX, ranking and grouping | `tests/unit/reader/search.test.ts`; `tests/mcp/sql/reader-search.mjs`; phone/wide search cases in `tests/e2e/reader/tools.spec.ts` |
| Quote anchoring, re-anchoring, missing quotes, four colours and all layers | `tests/unit/reader/marks.test.ts` covers Unicode/context relocation, removed and ambiguous text, DOM ranges, PDF page text and layer rewrites; phone/wide persistence flow covers highlight, bookmark and note |
| Marks filters and Markdown export | Marks model assertions and phone/wide filter/download assertions in the same two suites |
| Contents times, progress and section states | `tests/unit/reader/reader-contents.test.tsx`; phone/wide contents assertions |
| Theorem, equation and figure peeks | `tests/unit/reader/reference-preview.test.ts`; phone/wide peek cases; existing `tests/e2e/reader/read.spec.ts` still checks following the source and focus |
| Card proposal from a highlight | Phone/wide tests assert a pending proposal with the selected quote and the existing Inbox proposed-card article |

### Local execution

- Passed the 10 pure model tests in the three new search, mark and reference-preview suites using TypeScript 5.9.3 transpilation in memory and an explicit Node assertion adapter. The DOM-dependent tests remain in their normal Vitest suites.
- Passed the actual new SQL migration against a minimal owner-scoped schema in PGlite 0.5.13 loaded in memory (`node ../validate-reader-search-sql.cjs`): all four text sources, ranking, pagination, labels, normalized case-sensitive TeX, stemmed quotes, page routing, owner isolation and anonymous denial.
- Passed dependency-free lint, `git diff --check`, SQL test syntax, and TypeScript/TSX syntax checks. Parser/preview smoke checks verified the real LaTeX and PDF fixtures and figure placement.
- Environment exceptions: `npm run typecheck` cannot find `tsc`; the affected `npm test` command cannot find `vitest`; the project Playwright runner is absent and the Chromium launcher has no browser binary; `node tests/mcp/sql/reader-search.mjs` cannot resolve the fixture's installed PGlite package. The checkout has less than 2 MB free, so dependency installation and the full migration-chain/browser suites are left to CI as authorized. No suite or assertion was removed or skipped in the repository.

Independent self-review rounds and their results are recorded in the PR body. Nothing left in the implementation.

Waiting for base: #2005
