## OS-L34 · Textbook tools

The complete textbook-tools feature is available behind the existing default-off `reader` flag, which is enabled in the inherited beta defaults. The task started from OS-L33 at `c9bd1a1e9dcadd3f42ec45786609e07ef374d349`. After #2005 merged, this branch merged `origin/main` at `767e2b0a189b1f9ce51c8a82bc6b501eb1903e7f` without rebasing or force-pushing.

The continuation merged `91e0ee8f` after OS-L37 landed. The Reader entry keeps Crash Plan routes and progress wiring alongside textbook tool placement. A paragraph verified by a quick check is available when switching layers so the Reader can reuse the current text from its source-version cache.

### What changed

- Book and library search covers section text, Explained and Crash layers, original page text, saved answers, and parsed original files, including native sources extracted from PDF attachments. Results are ranked and grouped by book and section. Numbered theorem, equation and figure declarations rank ahead of prose references. Saved-layer Markdown headings are recognized before pagination; code and HTML examples remain ordinary text.
- TeX search normalizes whitespace and grouping braces within one formula, including supported LaTeX delimiters/environments and EPUB MathML, without joining separate formulas. Selected results highlight the correct layer, paragraph, formula, table cells or physical PDF page. Paragraph-spanning matches beginning in a selected block take priority over later repetitions. Text hidden by rendering has a highlighted source excerpt.
- Virtual source pages are mapped to the actual nested section and stable Original block before RPC results are grouped. This covers Markdown and LaTeX text imports, hard-cut continuation pages, extensionless imports, and native PDF attachments with either fresh Markdown page indexes or retained legacy TeX indexes. Existing page identity, rank, pagination and source quote are preserved.
- Highlights have yellow, pink, green and blue choices; bookmarks and notes work on every layer. The existing owner-bound, versioned commands save quote anchors and context. Marks survive rewritten layers and PDF repagination, including quotes spanning a new page break; missing or ambiguous quotes are flagged. Word boundaries, Unicode composition, multiline equation numbers and native/OCR context are accounted for.
- Native PDF evidence is collected on demand, scoped to the opening account, book and source revision, and reused only for a verified PDF fingerprint. A missing fingerprint cannot crash the scan or reuse unidentified evidence. Cancellation releases pages/documents. Stronger OCR context can retain its passage over a weaker native duplicate, with a visible phone fallback when selectable text omits the quote. The saved anchor remains unchanged when a quote relocates.
- The book's Marks list filters by kind and colour. It retains inspect/remove/export access for marks in retired sections and all-retired books. Markdown export includes every mark, note and citation. Make a card submits a pending proposal through the existing Inbox review flow; a relocated PDF highlight cites its resolved current page.
- Contents shows active independently readable sections, each layer's reading estimate, selected-layer progress and done/skimmed/reading/skipped states. Theorem, equation and figure references open a phone popover or wide side card. Page citations navigate directly to the physical PDF page or imported text block, including image-only and image-led text pages; section references retain peeks and a source link.
- Tool work, cached section reads and PDF mounts are bound to the opening account and source revision. Stale scans and callbacks are discarded. A consumed mark/search entry resumes its saved reading position after reload.
- The additive `reader_search` migration uses invoker rights, authenticated-owner filtering and restricted execution grants. Its argument-only helper identifies numbered Markdown headings. Version `20261218040034` is unique among the branch's 277 migrations, and all earlier migrations match their counterparts on main.

### Done and regression evidence

| Requirement | Tests and evidence |
| --- | --- |
| Book/library search, labels, TeX, ranking and grouping | `search.test.ts`, `original-search.test.ts`, `pdf-search.test.ts`, `search-highlight.test.tsx`, `mathml-search.test.tsx`, `search-migration.test.ts`, `original-search-api.test.ts`, `virtual-page-search-api.test.ts`; exact SQL fixture `tests/mcp/sql/reader-search.mjs`; phone/wide cases in `tests/e2e/reader/tools.spec.ts` |
| Anchoring, re-anchoring, missing quotes, four colours and all layers | `marks.test.ts`, `pdf-marks.test.ts`, `pdf-mark-evidence.test.ts`, `pdf-marks-query.test.ts`, `pdf-marks-cache.test.tsx`, `marks-memory.test.ts`; phone/wide persistence, native/OCR and cross-page fragment cases |
| Marks filters and Markdown export | Mark-model assertions and phone/wide filters/downloads, including retired sections and an all-retired book |
| Contents times, progress and states | `reader-contents.test.tsx` and phone/wide contents assertions |
| Reference peeks and direct page citations | `reference-preview.test.ts`, `reference-link.test.tsx`, `reading-text-citations.test.ts`; phone/wide theorem/equation/figure peeks and source navigation; the wide PDF case checks that Show original restores the current page and focuses its heading |
| Existing card proposal flow | `mark-proposal.test.ts` validates the actual card-front limit, Unicode titles and resolved page; phone/wide tests check the pending proposal and existing Inbox proposed-card article |
| Account, revision and resume boundaries | `tool-session.test.tsx`, `reading-entry.test.tsx`, PDF evidence/cache tests and Original-search API tests |

All unit filenames above are in `tests/unit/reader/`. Every blocking self-review finding has a regression test; round counts and the final verdict are recorded in the PR body.

### CI and review fixes

- The design audit on `b036b5b` reported 120 raw z-index values against a limit of 118 and 44 unguarded hover rules against a limit of 43. The selection toolbar and reference peek header now use the shared v7 stacking tokens at their original elevations. Search results apply hover styling only on hover-capable devices and retain keyboard focus styling on every device. The existing static audit reproduced both failures and passed after the fix at 118 and 43.
- The phone and wide bookmark regression now checks the entire selected passage, including the visible definition label between the Original heading and the first paragraph.
- Show original in a wide PDF reader now closes the reference peek and focuses the Original heading as the pane remounts. The browser regression reproduced the inert button on the previous head.
- The existing Crash Plan regression `a new check follows the revised Crash paragraph while version one is still cached` reproduced the stale text after switching layers on the initial combined code. It passed after the Reader carried the verified snapshot into the matching source-version cache, preserving newer or in-flight cache entries.

### Local execution

- `npm test -- --maxWorkers=2 --reporter=dot tests/unit/reader tests/unit/repo/migration-versions.test.ts` passed **783 tests across 53 suites**, including both textbook tools and Crash Plans.
- `node tests/mcp/sql/reader-search.mjs` and `node tests/mcp/sql/reader-plan-reading.mjs` passed with `PGLITE_MODULE` pointing to an isolated install of the CI-pinned **PGlite 0.5.13**. The search fixture applied 275 migrations and checked all text sources, heading inputs, labels, TeX, raw quotes, ranking, pagination, section and page routing, and owner and anonymous isolation.
- `npm run audit:ui:gates -- --project=chromium ui-design-lint.spec.ts --grep 'static style rules' --workers=1 --reporter=list` built the app and passed the failed gate test with its existing limits.
- `npm run e2e -- --config /workspace/.lemma-playwright.config.mts --workers=3 --reporter=list tests/e2e/reader-read.spec.ts tests/e2e/reader/tools.spec.ts tests/e2e/reader-crash-plan.spec.ts` covers the merged Reader and Crash Plan browser flows. The local config points Playwright at system Chromium. The full results are recorded in the PR.
- `npm run typecheck`, `node scripts/ci/lint.mjs`, `node scripts/v7/check-kit.mjs`, `npm run contracts:gen -- --check` and the task diff whitespace check passed. All 56 changed paths are in Scope. The workflow diff is empty.

Nothing left.
