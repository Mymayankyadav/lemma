## OS-L55 — Reader tools in the reading workspace

Task: OS-L55 · Agent: chat-130885#jfzf

Stacked on OS-L50, PR #2058, from `task/OS-L50-v8-foundation`.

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
| Contents | `tools/ReaderContents.tsx`: full hierarchy with filtering, layer minutes and availability, section states and chapter progress. Permanent left pane at 900 px. | `v8-tools.test.tsx`: full tree and state/time/progress data; `v8-reading-workspace.test.tsx`: wide pane; fixture Contents capture at both dimensions. |
| Marks | `tools/ReaderMarks.tsx`: four colours, passage quote, jump, card proposal, swipe or menu delete and shared Undo backed by the exact journal action. | `v8-tools.test.tsx`: colour filters, jump/card, deletion/Undo and failed-write rollback; existing Marks suites; fixture Marks capture. |
| Find | `tools/ReaderSearch.tsx`: slim find bar, book/library scopes, count and previous/next. Session state survives cross-section navigation. Existing APIs expand indexed content into separate occurrences before a section is opened; native PDF matches are counted and highlighted individually. Native results open their PDF page while retaining Find. | `v8-tools.test.tsx`: scopes, counts, repeated matches, navigation and native/transcribed deduplication; `original-search-api.test.ts`: unopened occurrences across book/library scopes; `pdf-search.test.ts`: two native occurrences on one page; `v8-reading-workspace.test.tsx`: native PDF navigation at both widths. |
| Original PDF | `read/ReadingView.tsx` and `useReaderPaneSync.ts`: a synchronized PDF pane beside the text at 900 px and wider; phone uses the existing Sheet. Both keep native text search and selection available. | `v8-reading-workspace.test.tsx`: mounted reading surface, synchronized scrolling, original-pane dismissal, native Find and scrolling the actual phone Sheet body; fixture Original PDF and Topology Find captures. |
| Library and import | `library/V8Library.tsx`, `V8AddBook.tsx`: one primary action, per-row saved minutes left and layer chips, dock clearance, contextual row actions, upcoming plans, files/photos/arXiv/direct HTTPS entry. URL downloads use the browser's CORS policy, omit credentials/referrer and enforce the existing size limit, then enter the file import pipeline. | `v8-library.test.tsx`: real estimates, available layers, one primary, pending transcription, plans, removal/Undo and flag-off; `v8-library-url.test.ts`: URL validation/bounds; `v8-library.spec.ts`: populated/empty/import/pending captures and direct document import. |
| Existing APIs; explicit owner action | Ask uses `usePassageAsk`/`readerApi`; Marks use the Reader command and journal Undo; Library uses existing file/arXiv/source/progress commands. Reading/display/selection and draft suggestions do not write an Ask turn. | New no-dispatch tests plus the existing Reader account, session, Ask, mark, import, source and plan suites. |

### Captures

`tests/e2e/reader/v8-reader.spec.ts` and `v8-library.spec.ts` attach named PNGs
for 390×844 and 1180×820, day and night. The matrix covers Reader/reading,
selection, Ask, answer, collapsed chrome, Contents, Marks, Find, display,
Explained, previous/next section, original PDF, Library, empty Library, import
and pending source preparation. Topology has dedicated previous/next section,
Ask, returned answer, Contents, Marks and native PDF Find captures at both sizes
and themes. Its Find flow also checks the visible transcribed-text result when
the native PDF spells the term differently.
Flag-off captures and behavior are included.

Chromium is unavailable in this environment. Its Playwright download returned
HTTP 403. Browser execution and visual comparison have not been claimed; the
capture suites are committed for the fast gate to execute on this head.

### Tests run

- Dependency installation succeeded with `npm ci --no-audit --no-fund`.
- `npm run contracts:gen`: passed, with no generated changes.
- `node scripts/ci/lint.mjs`: passed (3,270 files).
- Ask/margin focused checks: 24 tests passed across seven suites.
- Contents/Marks/Find focused checks: 41 tests passed across three suites.
- Library focused checks: 172 tests passed across eight suites.
- Integrated Reader/foundation run after the first review fixes: 872 tests passed in
  73 files (`npm test -- tests/unit/reader tests/unit/ui/v8- tests/unit/v8 --maxWorkers=2`).
- Typecheck, production build, PWA checks and asset lint passed after the first
  review fixes. Repository lint passed (3,280 files); contract output was unchanged.
- Second-review focused regressions: 33 tests passed across the reading-entry,
  original-search API and v8 reading-workspace files.
- Playwright discovers 22 cases in the two new fixture suites, including both
  Topology previous/next targets. Execution still requires Chromium in CI.

### Self-review

Rounds 1 and 2 of fresh-subagent review are complete. The scoped fixes and their
regression tests are implemented; the third and final fresh reviewer will
review the full diff against `main` using `REVIEW.md`'s blocking list.

### Notes for Control

- `Waiting for base: #2058`. No Ready comment or label while the base is open.
  Once merged, fetch and merge `origin/main` (no rebase or force-push), resolve
  conflicts, rerun the tests, push and post Ready.
- The referenced source-manager/source-reader screens belong to
  `src/features/project/**`, outside OS-L55's scope. Their existing routes are
  retained; this PR implements the Reader-owned Library/import/preparation UI.
- Direct document URLs must be readable under the browser's cross-origin
  policy. Unsupported web-page links offer an actionable file-upload fallback.

Remaining gap: the named source-manager/source-reader targets need Control's
scope decision. The Reader implementation and capture definitions are present;
verification and independent self-review are in progress. Browser execution
needs CI, and Ready is held for the stacked base.
