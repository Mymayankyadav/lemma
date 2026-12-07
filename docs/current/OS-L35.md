## OS-L35 Claude reads along

The study connector exposes bounded book, section, mark and position reads through `get`. Book listings include progress and layer coverage. The section tree includes IDs, labels, page ranges, minutes, layer versions, and cleared and stale states, alongside the owner's position and mark counts. Section pages return Markdown with TeX, page numbers and interactive figures. For maths-heavy PDFs, `read_pages` accepts `images:true` with physical PDF indexes, up to two pages per call. PDF.js draws a page to a bounded TypeScript canvas and Web CompressionStream encodes the PNG. Pages that require unsupported drawing features or exceed the rendering limits are refused with instructions to open the original in Lemma or attach the pages to the chat. Raw PDF extraction is not used because it can include unrelated embedded attachments. Lemma makes no paid AI calls.

Embedded fonts and decoded page images render inside the Edge function. PDF.js can request public support files from its exact pinned package version on jsDelivr. Requests are limited to known names, and the image decoder Wasm files are checked against the npm package's SHA-256 digests. Reader PDFs, their signed URLs and owner credentials stay inside Lemma's authenticated storage and render path.

`study` sets or clears Explained and Crash layers, creates, updates or deletes figures, creates quick checks, and creates or updates plans through OS-L29's owner-scoped command and undo journal. Claude layers require the active handoff for their book, and citations must refer to existing pages or sections. The connector uses OS-L31's figure validator and schema. `node tests/mcp/reader-figure-bundle.mjs --write` refreshes the Edge bundle from that source. The renderer fixtures check both acceptance and failing fields in the connector. Reader content requests verify the current connector against PostgreSQL before reading or signing private PDF assets.

The connector uses the default-off `reader` setting (`settings.flags.reader` for the signed-in connector owner). The app's beta builds use OS-L29's `reader` flag. OS-L36 can start sharing with `reader_handoff_command({operation:"start",sourceId,operationId})`, use the returned `code` in the chat prompt and poll `{operation:"status",id}`. `{operation:"stop",id,operationId}` revokes that handoff. To include the action type, call `reader_handoff_ask(p,p_intent)` with the normal OS-L29 ask envelope and `question`, `explain`, `example`, `visualise` or `quiz`. The action type is stored separately from the question and included in the operation receipt. Ordinary reader asks are also delivered. Replies and their optional figure and check are available through the same app reads as other reader content.

`reader_next` waits up to 25 seconds for a passage request or a section move during the 10-minute listening window. The additive connector RPCs verify the hashed grant and owner, and use `expectedVersion` and `operationId` for claim, renew and reply. The reader instructions tell the chat to cite existing pages or sections, say when unsure and keep Crash to about a tenth of the original.

The listening deadline is fixed at the first connection. Writing generated content, moving sections, claiming, renewing and replying keep that cutoff. Resource discovery follows the ordinary successful-read path, so it continues to update the app's connection status. The PDF renderer loads when an authorized `read_pages` request includes `images:true`. A restore trigger supplies the new turn metadata when undo re-inserts a journal snapshot written before this migration; snapshots that already contain the metadata preserve it.

### Storage-size contract (Control, 7 December 2026)

The figure limit, including figures attached to read-along replies, is 65,536 UTF-8 bytes of the stored PostgreSQL `jsonb` text: `octet_length(spec::text)`. It includes JSONB's separator spaces. Validation measures the normalized spec before create, update or reply writes, preserving the OS-L31 schema and fixture validation. Tool discovery publishes this measure as `reader.figureLimit`. Refusals name `spec` or `figure` and the 65,536-byte JSONB limit.

The regression uses PostgreSQL's own byte count to construct a figure of exactly 65,536 bytes. Direct creation, update and read-along attachment all succeed at that boundary and refuse 65,537 bytes before calling the database. Quoted text, backslashes, significant spaces, multibyte text and numeric exponent formatting are covered. The original 65,353-byte compact figure occupies 66,122 stored JSONB bytes and is now correctly refused before writing. A raw oversized database update still fails the inherited constraint, while rejected connector operations leave the saved figure and claimed turn unchanged.

The existing `reader_figures_spec_check` stays in place. No Owner migration is needed for OS-L35. A compact-JSON size limit would require an Owner migration after the beta; the earlier proposed constraint replacement and migration wait are superseded by Control's 04:56 UTC clarification.

### Done verification

| Requirement | Code and evidence |
| --- | --- |
| Books with progress and layer coverage; book sections, labels, pages, minutes, position and marks | `reader-read.ts` and the connector read RPC; `reader-tools.test.ts` covers every selector and pagination bound, and `reader-connector.mjs` checks actual migrated rows. |
| Section Markdown, TeX, figures and page numbers; maths-heavy PDF page images | Connector section reads and the bounded `reader-pdf*` renderer; SQL section assertions, `reader-pdf.test.ts` and `reader-connector.test.ts` cover physical PDF indexes, page PNGs and safe refusal of unsupported pages without disclosing attachments. |
| Explained/Crash set and clear; figure create/update/delete; check create; plan create/update | `reader-study.ts`, the narrow write RPC and OS-L29's versioned commands; the connector SQL suite covers receipts, conflicts, undo, missing references and all supported operations. |
| OS-L31 figure schema, fixtures, field-specific refusals and the clarified storage boundary | Shared generated validator parity, the figure fixtures in `reader-tools.test.ts`, and `reader-figure-storage-limit.mjs` for direct creation, update and read-along reply at 65,536/65,537 stored bytes. |
| Hashed handoff grant, next event, claim/renew/reply, 25-second wait and fixed 10-minute window | `reader-connector.ts` and the connector RPCs; unit polling tests and SQL grants, wrong-owner/wrong-grant, lease expiry, reclaim and fixed-deadline cases. Native-only SQL cases additionally exercise competing claims, deletion and credential rotation. |
| App ask → connector next/claim/reply → answer visible to the app, with optional figure/check and citations | `reader-connector.mjs` verifies app reads and action provenance, attachment undo/redo, owner-only prose and TeX search, disappearance on Undo and restoration on Redo. |
| Additive migrations, owner isolation and provenance | Five new connector migrations; SQL authorization checks, action attribution and `reader-connector-upgrade.mjs` verify pre-connector journal snapshots, source restoration and read-along delivery after upgrade. |
| Study profile only, default-off reader flag, short factual instructions, selftest/smoke and existing budgets | Existing `reader` flag and beta defaults; Reader resource-discovery tests; `READER_RULES`, `reader-selftest.ts`, `reader-connector.test.ts` and `smoke.mjs` cover discovery, dispatch, the 24-tool/15,000-character limit and the unchanged life profile. No paid AI call or new dependency is introduced. |

### Earlier continuation: integration and local verification

Continued PR #2006 under `chat-337672#ht2k` and merged `origin/main` at `454ec9808f60fa706f3daa5060b562d575c9a042` without rebasing or force-pushing. The merged tree includes OS-L34 textbook search and the inherited Reader undo guard.

- All 53 focused Reader MCP unit tests passed, including real PDF.js parsing, PNG rendering and the embedded-attachment regression in Node. Byte-count differential checks matched PGlite for 302 nested/scalar inputs covering escaping, UTF-8 and numeric exponents.
- On the final implementation after all three review repairs, PGlite 0.5.13 passed all 13 SQL scripts listed here, including `reader-connector-metadata.mjs`, `reader-figure-storage-limit.mjs`, `reader-connector.mjs`, `reader-connector-upgrade.mjs`, `reader-search.mjs` and `reader-plan-reading.mjs` (all in `tests/mcp/sql/`).
- `npm run build` passed TypeScript, Vite, PWA artifact verification and asset lint on the merged tree and again after the final self-review repair. A separate `npm run typecheck` also passed earlier after the physical-PDF-page repair.
- The related `reader-access`, `reader-commands`, `reader-history`, `reader-limits`, `reader-structure`, `command-manifest-mirror` and `parity` SQL suites also passed. Parity covers 42 resource families with real command lifecycles, receipts and undo.
- Figure bundle parity, contract generation checks, lint (3,092 files), v7 kit checks, task-scope/protected-path checks, additive migration checks and diff whitespace checks passed. The diff changes 36 in-scope files, introduces five additive connector migrations and adds no dependency.
- `TZ=UTC LEMMA_PERF=off npm test -- --maxWorkers=2 --reporter=dot` passed all 748 test files: 6,266 tests passed and one existing test was skipped. This complete run preceded the final metadata migration and PDF-refusal repair. After all three review repairs, the affected `tests/unit/mcp`, `mcp4`, `reader`, `db4`, `notify` and migration-version suites passed again: 1,320 tests across 124 files. The initial run in the host timezone reached one unchanged audit test that requires UTC; its focused retry and the complete UTC run passed without any application change for that environment requirement.

### Independent self-review repairs

Round one found that PDF image reads rejected physical pages beyond `sources.page_count`, even when that value represented only a partial transcription or logical index. The owner-bound Storage path check remains in place; physical bounds now come from the stored document's `pdf.numPages`.

The new `tests/unit/mcp/reader-pdf.test.ts` regression failed on the previous code for transcription counts `1`, `0` and `null`, then passed after the fix using the actual PDF.js parser, Reader canvas and PNG encoder. It verifies the dimensions of physical page 2, rejects an absent physical page even when the metadata count is larger, and rejects an unrelated Storage path before signing. The Deno protocol fixture also requests physical page 2 while its transcription count is 1. The focused post-fix run passed 54 tests across these Reader tests and the UTC-dependent audit file.

Round two found that citations could not use a section's recorded physical pages when the transcription was partial, and that listing books omitted retained books after all sections retired. A new additive migration replaces `reader_check_refs(uuid,uuid,jsonb)` and `reader_connector_read(uuid,text,text,uuid,text,integer,integer)` compatibly, retaining their signatures, execution grants, security modes and owner/source filters. Page references now also recognize stored section page ranges in the same book. Book discovery follows the app's criterion of any persisted section, while active counts and coverage remain zero for fully retired outlines.

Both cases in `tests/mcp/sql/reader-connector-metadata.mjs` failed before this migration and passed afterward. The first covers Explained and Crash writes and an ask/next/claim/reply with a page beyond the partial transcription; pages recorded only in another book or another owner's outline remain invalid. The second retires every section through the normal command, then checks the retained book, zero active coverage, saved note and owner isolation. Existing migrations and the figure storage constraint are unchanged.

Round three found that PDF.js's single-page extraction fallback copied unrelated embedded files from the original PDF into the returned resource. The fallback was removed. Rendering failures now return a clear error, with no original PDF bytes, while ordinary pages still return PNGs. The new real-PDF.js regression first verifies the fixture's separate embedded file and then requires the unsupported page to be refused. It failed before the fix by receiving a PDF containing the unrelated file, then passed afterward; all six real PDF rendering tests passed. The Deno protocol fixture also asserts the safe refusal.

The third reviewer independently confirmed both replacement functions preserve their OIDs, argument names and types, return types, volatility, security modes, search paths and execution grants, with the intended owner/book-scoped behavior changes. Three fresh GPT-6.2 Sol Max review rounds found 1, 2 and 1 blocking findings respectively; all four were fixed with regressions. Review stopped at the required three-round cap. No finding remains open.

### PDF transport repair in review

A standard LaTeX PDF lost letters and math symbols when PDF.js read the original through a signed URL in Deno. Deno delivered HTTP chunks as views into larger buffers, and the URL reader used the entire backing buffers as PDF data. The connector now supplies exact bytes through PDF.js's range transport and bounds any full response by the source upload limit. The Deno regression splits the HTTP response inside page content and checks rendered pixels and glyphs with both full and ranged responses. It also checks that an unavailable range returns the existing render error.

### Earlier continuation: environment limits

- Chromium E2E (affected, smoke and figure specs): no installed browser; the locked Playwright installer returned HTTP 403 from `cdn.playwright.dev`.
- Deno Reader/tutor protocol suites: Deno 2.9.6 installed, but dependency resolution stalled fetching npm packages. The attempt was stopped; no production dependency or package lock was changed.
- Native PostgreSQL concurrency suites: no local PostgreSQL executable or fixture database service. The common SQL cases ran in PGlite; native competing-transaction cases remain for CI.
- Hosted `node tests/mcp/smoke.mjs`: requires deployment of this head and `MCP_URL`.
- Device tests not runnable here (no KVM).

### CI continuation · 7 December 2026

Continued the same PR and branch under `chat-731846#q9m2`, beginning at `3ecf1c9f7dd3b76b907b57c84c53fc920e068b5a`. Merged `origin/main` at `80d025e06b0b0b5e39c9139718e1526d96916c95` first. That imports incident #2023's fix from #2024; the task adds no local design-lint or stylesheet repair. The unchanged fixed-position design-lint regression passes on the merged tree.

The previous builder investigated the interrupted-response Crash Plan assertion and temporarily changed its test. Control subsequently confirmed that the same failure occurs on unrelated PRs and passes on main; it is not caused by OS-L35. The correction below supersedes that test change and the earlier modified-test verification.

The current Control note is unchanged. All 13 Reader and command SQL suites passed on CI-pinned PGlite 0.5.13: `reader-figure-storage-limit`, `reader-connector`, `reader-connector-upgrade`, `reader-connector-metadata`, `reader-search`, `reader-plan-reading`, `reader-access`, `reader-commands`, `reader-history`, `reader-limits`, `reader-structure`, `command-manifest-mirror` and `parity`. These include the database-measured 65,536/65,537-byte create, update and reply boundaries, authorization, app-visible read-along, Undo/Redo and historical snapshots. The inherited figure constraint and all earlier migrations remain unchanged.

Typecheck, the production build with PWA/asset checks, figure bundle parity, contract generation, lint, the v7 kit, scope, protected-path and additive-migration checks passed. The initial affected unit run passed 1,319 of 1,320 tests; the sole push-worker child build failed while builds overlapped. Its isolated rerun passed all eight cases without changing code or timeouts. Final suite results and this continuation's fresh self-review are recorded in the PR body.

The Deno Reader/tutor protocol attempt stopped after 120 seconds in npm dependency resolution, before running tests. Native PostgreSQL concurrency tests cannot run without a PostgreSQL executable or fixture service. Hosted MCP smoke requires a deployment of this head and `MCP_URL`. These suites remain for CI as permitted by the Builder protocol.

### Control correction · 7 December 2026

Continued under `chat-337672#ht2k` on the same PR, merged current `origin/main` at `dc526f560fadb02bb9601fbb563f3a0b19434ef0` (merge `0e250fa05c16c1b0224e9a48b29c183e29c54a5a`), and restored `tests/e2e/reader-crash-plan.spec.ts` byte-for-byte from that main commit. No crash-plan application or test repair belongs to OS-L35. The design-lint incident fix from #2024 is inherited from main; the previous continuation's unchanged design-lint test passed. The current merge only imports #2025's incident-approval rule changes.

The preceding builder's full-unit, SQL, build and browser results in the PR body apply to the preceding head, not this correction. In particular, the 202-case browser result included the temporary retry-test patch and is not evidence that the restored test passes. No OS-L35 implementation, migration, dependency, or connector regression test is changed by this correction. The current environment has no repository checkout and direct GitHub Git access failed DNS resolution, so local suites could not be rerun; the new head's fast-gate must verify them. The known unrelated Crash Plan failure is recorded for Control, not patched here.

Nothing left.
