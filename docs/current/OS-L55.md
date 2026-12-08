## OS-L55 — Reader tools in the reading workspace

Task: OS-L55 · Agent: codex-C-OS-L55-1

Built on OS-L50, then merged `origin/main` at its squash commit `6af24b09`
after PR #2058 landed. The merge took the shipped foundation's versions of
the conflicting shared components, styles and tests.

### What changed

The v8 Reader keeps its tools in the reading workspace. Text selection opens a
five-action toolbar; Ask and Explain draft a question in the shared Sheet; saved
answers attach to their quoted passage. The title, layer tabs and bottom tools
collapse while reading, and display preferences reflow the existing surface.
Contents, Marks and Find use the existing indexed Reader data and commands.
The wide Original PDF pane and the text pane both drive the collapsing chrome.
Library and import use the shared v8 components and the existing source flows.

Everything is selected by the existing `v8Look` flag. The flag-off Reader,
Library and import retain their existing components. No dependency, migration,
MCP endpoint, Reader command contract or flag definition was added.

### Done and evidence

| Spec requirement | Implementation | Verification |
| --- | --- | --- |
| Selection toolbar | `ask/PassageActions.tsx`: Ask, Explain, Look up, Highlight, Make a card; positioned at the selected range; Shift+F10, ContextMenu and Escape; native-dialog selection supported. Look up uses the existing external-link handler, with an optional OS-L48 opener adapter. | `v8-ask.test.tsx`: five actions, range geometry, keyboard focus and action dispatch; `v8-reader.spec.ts`: fixture selection and toolbar captures. |
| Ask sheet | `ask/AskSheet.tsx` and `read/ReadingView.tsx`: shared half-detent Sheet, quote, suggestion chips and composer. Opening or choosing a chip only drafts; Send or Open Claude requires a tap. The shared foundation adapts the Sheet to the side at wide widths. Legacy `/ask` and `/ask-reply` reader URLs redirect to the reading context without taking over existing section anchors. | `v8-ask.test.tsx`; `v8-reading-workspace.test.tsx`: preserved DOM/scroll, no dispatch on open/chips, redirect parameters, explicit Send, and a PDF Sheet that remains mounted and tracked while asking; `reading-entry.test.tsx`: real Ask/ask-reply sections with the flag on and off. |
| Margin answers | `ask/MarginAnswers.tsx`: range restoration including legacy mark anchors, remeasurement on reflow, phone markers and a margin column from 900 px. Reused answers include Written by Claude, source/page chips, Follow up, Save as note and Make a card. Return to the passage and answer reveals the pinned answer and opens its drawer on phone. | `v8-margin.test.tsx`: repeated-quote anchoring after reflow, resolved source citation, all actions and return directly from Ask; existing Ask citation/anchor suites; `v8-reader.spec.ts`: fixture reply and margin captures. |
| Collapsing chrome and display | `read/useReaderChrome.ts`, `ReaderDisplay.tsx`, `readerV8.css`: collapse after downward reading, reveal after 12 px upward or keyboard navigation, bottom tools, reading-size/font/spacing/margins/theme settings, and segmented layers. Missing layers offer Write with Claude and draft without dispatch. | `v8-reading-workspace.test.tsx`: scroll directions, frozen chrome while asking, display choices, persisted/sanitized settings and missing-layer Send; `v8-reader.spec.ts`: collapse/return and display captures. |
| Contents | `tools/ReaderContents.tsx`: full hierarchy with filtering, layer minutes and availability, section states and chapter progress. Completion uses the same reading entries as book progress; supplemental references remain visible in the tree. Permanent left pane at 900 px. | `v8-tools.test.tsx`: full tree, state/time data and 100% chapter completion after normal traversal; `v8-reading-workspace.test.tsx`: wide pane; fixture Contents capture at both dimensions. |
| Marks | `tools/ReaderMarks.tsx`: four colours, passage quote, jump, card proposal, swipe or menu delete and shared Undo backed by the exact journal action. | `v8-tools.test.tsx`: colour filters, jump/card, deletion/Undo and failed-write rollback; existing Marks suites; fixture Marks capture. |
| Find | `tools/ReaderSearch.tsx`: slim find bar, book/library scopes, count and previous/next. Session state survives cross-section navigation. Existing APIs expand indexed content into separate occurrences before a section is opened, retaining full-text and hidden-Markdown fallback excerpts. Native PDF matches are counted and highlighted individually; context pairs duplicate occurrences while retaining transcription-only matches. Generated result rows and excerpts carry Written by Claude. | `v8-tools.test.tsx`: scopes, counts, repeated matches, navigation, four distinct Topology matches across both representations and attribution; `original-search-api.test.ts`: unopened occurrences and indexed-context fallbacks; `pdf-search.test.ts`: native occurrences and partial transcription overlap; `v8-reading-workspace.test.tsx`: native/transcribed navigation and attributed excerpts at both widths. |
| Original PDF | `read/ReadingView.tsx` and `useReaderPaneSync.ts`: a synchronized PDF pane beside the text at 900 px and wider; phone uses the existing Sheet. Both keep native text search and selection available. | `v8-reading-workspace.test.tsx`: mounted reading surface, synchronized scrolling, original-pane dismissal, native Find and scrolling the actual phone Sheet body; fixture Original PDF and Topology Find captures. |
| Library and import | `library/V8Library.tsx`, `V8AddBook.tsx`: one primary action, per-row saved minutes left and layer chips, dock clearance, contextual row actions, upcoming plans, files/photos/arXiv/direct HTTPS entry. URL downloads use the browser's CORS policy, omit credentials/referrer and enforce the existing size limit, then enter the file import pipeline. Library search attributes generated layers and saved answers using the same rule as Reader Find. | `v8-library.test.tsx`: real estimates, available layers, one primary, pending transcription, plans, removal/Undo and flag-off; `v8-library-url.test.ts`: URL validation/bounds; `v8-library.spec.ts`: populated/empty/import/pending captures, search attribution and direct document import. |
| Existing APIs; explicit owner action | Ask uses `usePassageAsk`/`readerApi`; Marks use the Reader command and journal Undo; Library uses existing file/arXiv/source/progress commands. Reading/display/selection and draft suggestions do not write an Ask turn. | New no-dispatch tests plus the existing Reader account, session, Ask, mark, import, source and plan suites. |

### Captures

`tests/e2e/reader/v8-reader.spec.ts` and `v8-library.spec.ts` attach named PNGs
for 390×844 and 1180×820, day and night. The matrix covers Reader/reading,
selection, Ask, answer, collapsed chrome, Contents, Marks, Find, display,
Explained, previous/next section, original PDF, Library, empty Library, Library
search, import and pending source preparation. Topology has dedicated
previous/next section, Ask, returned answer, Contents, Marks and native PDF
Find captures at both sizes and themes. Its Find flow also checks the visible
transcribed-text result when the native PDF spells the term differently.

Local Chromium produced 27 captures per v8 viewport and theme, plus five
flag-off captures. The test report attaches the PNGs for comparison with the
[v8 reference images](https://github.com/Mymayankyadav/lemma-control/tree/assets-v9/plan/v9/v8-reference/screens)
and the [Reader review notes](https://github.com/Mymayankyadav/lemma-control/blob/main/plan/v9/reviews/reader.md).

### Tests run

- `npm run contracts:gen`: passed, with no generated changes.
- `node scripts/ci/lint.mjs`: passed (3,281 files).
- `TZ=UTC LEMMA_PERF=off npm test -- tests/unit/reader tests/unit/ui/v8- tests/unit/v8 tests/unit/v7/v8- tests/unit/flags.test.ts --maxWorkers=1`:
  957 tests passed in 77 files, including existing flag-off Reader suites and
  shared foundation regressions.
- `npm run typecheck`: passed.
- `npm run build` in the Playwright preview setup passed, including PWA release checks and asset lint
  (55 assets, Day/Night mark contrast).
- `npm run e2e -- tests/e2e/reader/v8-reader.spec.ts tests/e2e/reader/v8-library.spec.ts`:
  all 22 cases passed across the matrix and targeted recheck using installed
  Chromium. The wide-day Topology run initially timed out while the native PDF
  was still rendering. All four Topology cases passed after the fixture waited
  for the PDF page before checking the native highlight.
- The 149 existing Reader browser cases passed on merge commit `bf59a582`
  with `v8Look` off, including Library and Reader captures across viewport
  and theme, the original Ask flow, and Crash plans.
- `git diff --check origin/main...HEAD`: passed. All 55 paths match the spec's
  scope.

### Self-review

Three fresh subagents reviewed the stacked implementation using
`REVIEW.md`'s blocking list. The initial builder fixed each scoped finding
with regression coverage.

| Round | Reported | Resolution |
| --- | --- | --- |
| 1 | Seven scoped blockers; one target/scope conflict | Fixed native PDF Find, real Ask section anchors, occurrence counts, return-to-answer, the wide PDF pane, completed/pending Library primary action, and Topology tool captures. The source-screen scope conflict is recorded below. |
| 2 | Five scoped blockers | Fixed indexed search context, visible transcribed PDF results, chrome driven by PDF scrolling, Topology previous/next captures, and flag-off Ask alias routing. |
| 3 | Three scoped blockers | Fixed partial native/transcribed Find overlap, attribution in Find results and answer excerpts, and chapter progress denominators. All 44 focused regression tests passed. No fourth review was started. |

Two fresh reviewers checked the merged comparison against `main`. The first
found missing attribution in Library text search. The fix shares Reader
Find's attribution rule and has a Chromium regression for both generated
layers and saved answers. The second found no blocking code issue. The
browser fixtures now exercise the visible segmented controls, confirm the
matched Explained passage, and wait for PDF rendering before asserting the
native text highlight.

### Notes for Control

- The repository's `pr-gate` runs typecheck, lint, affected unit and Chromium
  coverage, smoke e2e and SQL. The full Chromium suite runs on `main`.
  The PR diff has zero workflow changes.
- The referenced source-manager/source-reader screens belong to
  `src/features/project/SourcesPanel.tsx` and `SourceTranscriptionView.tsx`,
  outside OS-L55's scope. Their existing routes are
  retained; this PR implements the Reader-owned Library/import/preparation UI.
- OS-L48's mini-browser PR #2056 is open. The external Look up link works
  independently, and the toolbar has an `onLookUp` adapter for the opener.
- Direct document URLs must be readable under the browser's cross-origin
  policy. Unsupported web-page links offer an actionable file-upload fallback.

Nothing left in the Reader implementation. The project-owned source-manager
and source-reader targets need a scope decision from Control.
