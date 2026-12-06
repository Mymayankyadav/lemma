## OS-L35 Claude reads along

The study connector exposes bounded book, section, mark and position reads through `get`. Book listings include progress and layer coverage. The section tree includes IDs, labels, page ranges, minutes, layer versions, and cleared and stale states, alongside the owner's position and mark counts. Section pages return Markdown with TeX, page numbers and interactive figures. For maths-heavy PDFs, `read_pages` accepts `images:true` with physical PDF indexes, up to two pages per call. PDF.js draws a page to a bounded TypeScript canvas and Web CompressionStream encodes the PNG. Pages that require unsupported drawing features or exceed the rendering limits can be attached as single-page PDF resources. Lemma makes no paid AI calls.

Embedded fonts and decoded page images render inside the Edge function. PDF.js can request public support files from its exact pinned package version on jsDelivr. Requests are limited to known names, and the image decoder Wasm files are checked against the npm package's SHA-256 digests. Reader PDFs, their signed URLs and owner credentials stay inside Lemma's authenticated storage and render path.

`study` sets or clears Explained and Crash layers, creates, updates or deletes figures, creates quick checks, and creates or updates plans through OS-L29's owner-scoped command and undo journal. Claude layers require the active handoff for their book, and citations must refer to existing pages or sections. The connector uses OS-L31's figure validator and schema. `node tests/mcp/reader-figure-bundle.mjs --write` refreshes the Edge bundle from that source. The renderer fixtures check both acceptance and failing fields in the connector. Reader content requests verify the current connector against PostgreSQL before reading or signing private PDF assets.

The connector uses the default-off `reader` setting (`settings.flags.reader` for the signed-in connector owner). The app's beta builds use OS-L29's `reader` flag. OS-L36 can start sharing with `reader_handoff_command({operation:"start",sourceId,operationId})`, use the returned `code` in the chat prompt and poll `{operation:"status",id}`. `{operation:"stop",id,operationId}` revokes that handoff. To include the action type, call `reader_handoff_ask(p,p_intent)` with the normal OS-L29 ask envelope and `question`, `explain`, `example`, `visualise` or `quiz`. The action type is stored separately from the question and included in the operation receipt. Ordinary reader asks are also delivered. Replies and their optional figure and check are available through the same app reads as other reader content.

`reader_next` waits up to 25 seconds for a passage request or a section move during the 10-minute listening window. The additive connector RPCs verify the hashed grant and owner, and use `expectedVersion` and `operationId` for claim, renew and reply. The reader instructions tell the chat to cite existing pages or sections, say when unsure and keep Crash to about a tenth of the original.

The listening deadline is fixed at the first connection. Writing generated content, moving sections, claiming, renewing and replying keep that cutoff. Resource discovery follows the ordinary successful-read path, so it continues to update the app's connection status. The PDF renderer loads when an authorized `read_pages` request includes `images:true`. A restore trigger supplies the new turn metadata when undo re-inserts a journal snapshot written before this migration; snapshots that already contain the metadata preserve it.

### Verification

- `tests/mcp/sql/reader-connector.mjs` exercises the migrated reads and edits, receipt replay, nonexistent references, wrong grants, owner isolation, lease expiry and reclaim, position events, and app ask → connector next/claim/reply → app read. It checks audit attribution and undoes and redoes the reply and its attachments. Its native PostgreSQL cases exercise competing claims, source deletion and credential rotation while a claim is in flight.
- `tests/unit/mcp/reader-tools.test.ts` checks every selector and write, request bounds, the polling contract and the OS-L31 figure fixtures. `tests/mcp/reader-connector.test.ts` checks the serialized study profile and instructions, the 24-tool size budget, flag behavior, operation discovery and the selected physical PDF page under Deno without native bindings. It verifies colored shapes, glyphs, thin fraction rules, dotted strokes and the single-page PDF fallback.
- `tests/mcp/sql/reader-connector-upgrade.mjs` creates and undoes reader asks and deletes a source before installing the connector migrations, then verifies redo, source restoration and read-along delivery afterward. `tests/unit/mcp/reader-discovery.test.ts` checks that successful resource discovery records the connection with Reader both on and off, while failed discovery does not. The connector SQL suite also checks the fixed listening deadline after content writes, moves, claims, renewals and replies, and rejects requests after it expires.
- The smoke and local selftest cover discovery, flag behavior and dispatch within the existing transport limits. The preceding builder reported that Supabase Edge Runtime v1.81.0 produced PNGs for vector, TeX, scanned and standard-font PDF fixtures with the worker's 256 MB memory and 2-second CPU limits on the previous head.

### Tests run on the merged task branch

- The production build (`npm run build`) passed TypeScript, Vite, PWA artifact verification and asset lint. `node scripts/ci/lint.mjs`, `node scripts/v7/check-kit.mjs`, `node contracts/generate.mjs --check`, and `node tests/mcp/reader-figure-bundle.mjs` passed.
- The directly affected Vitest run with `LEMMA_PERF=off` passed 613 tests across 73 files. It covered `tests/unit/mcp`, `tests/unit/mcp4`, `tests/unit/db4`, `tests/unit/notify`, the reader data and session tests, the capability registry, the OS-L31 contract and the figure renderer.
- In PGlite and native PostgreSQL, `node tests/mcp/sql/reader-connector.mjs` passed scripted read-along, authorization and fixed-window tests. `node tests/mcp/sql/reader-connector-upgrade.mjs` passed the phased migration and historical undo/redo checks. The native run also passed races for claims, source deletion and credential rotation, plus `node tests/mcp/sql/reader-concurrency.mjs`. The `reader-access`, `reader-commands`, `reader-history`, `reader-limits` and `reader-structure` SQL suites passed in PGlite.
- `node tests/mcp/sql/command-manifest-mirror.mjs` and `node tests/mcp/sql/parity.mjs` passed the registry checks and the real command lifecycles for 42 resource families.
- The reader and tutor Deno protocol suites passed all four tests without native canvas bindings, including Reader selftest and PDF PNG output.
- The connector, historical upgrade and Deno protocol suites also passed in a disposable merge with `main` at `e10a65b8`, which includes the N239 Reader undo guard. The same merge passed all 66 focused MCP and N239 unit tests after moving PDF loading into the image request. The discovery regression exercises the server without a PDF mock.
- `node tests/mcp/sql/reader-figure-storage-limit.mjs` failed on the first valid create with `spec $: The figure exceeds the reader storage limit.` An isolated read-along reply reproduced the same storage failure for an attachment. Both paths passed in disposable PGlite and PostgreSQL databases using the proposed forward constraint on a rehearsal of `main` at `9e54414e`.

### Suites pending

- Hosted `node tests/mcp/smoke.mjs` requires deployment of this head and `MCP_URL`.

### Remaining release gap

OS-L29's `reader_figures_spec_check` measures PostgreSQL's formatted JSONB. The renderer-valid figure in `node tests/mcp/sql/reader-figure-storage-limit.mjs` takes 65,353 compact UTF-8 bytes and 66,122 formatted bytes. The existing check rejects it.

OS-L29 has merged, so replacing this check requires an Owner `rules:` migration. The forward change removes formatting spaces outside JSON strings before counting bytes and preserves the stored figure. [Migration rules](../../AGENTS.md#safety)

```sql
alter table public.reader_figures
  drop constraint reader_figures_spec_check,
  add constraint reader_figures_spec_check check (
    jsonb_typeof(spec) = 'object'
    and octet_length(
      regexp_replace(spec::text, $figure_json$("(?:[^"\\]|\\.)*")| +$figure_json$, E'\\1', 'g')
    ) <= 65536
  );
```

The regression checks direct creation for the original fixture and a 65,536-byte figure containing quoted text, a backslash, spaces and a multibyte character. It also attaches the 65,536-byte figure to a claimed read-along reply and verifies the stored figure, answer and references as the signed-in owner. The connector refuses a 65,537-byte figure before calling the database on both paths, and the database rejects the same oversized figure independently. Applying the migration in both disposable databases also preserved every field of a figure saved before the constraint replacement.
