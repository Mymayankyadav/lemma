## OS-L35 Claude reads along

The study connector exposes bounded book, section, mark and position reads through `get`. Book listings include progress and layer coverage. The section tree includes layer versions, cleared and stale states, and page ranges. Section pages return Markdown with TeX and interactive figures. `read_pages` accepts `images:true` with physical PDF indexes, up to two pages per call. PDF.js draws a page to a bounded TypeScript canvas and Web CompressionStream encodes the PNG. Pages that require unsupported drawing features or exceed the rendering limits can be attached as single-page PDF resources. Lemma makes no paid AI calls.

Embedded fonts and decoded page images render inside the Edge function. PDF.js can request public support files from its exact pinned package version on jsDelivr. Requests are limited to known names, and the image decoder Wasm files are checked against the npm package's SHA-256 digests. Reader PDFs, their signed URLs and owner credentials stay inside Lemma's authenticated storage and render path.

`study` routes layers, figures, quick checks and plans through OS-L29's owner-scoped command and undo journal. Claude layers require the active handoff for their book. The connector uses OS-L31's figure validator and schema. `node tests/mcp/reader-figure-bundle.mjs --write` refreshes the Edge bundle from that source. The renderer fixtures check both acceptance and failing fields in the connector. Reader content requests verify the current connector against PostgreSQL before reading or signing private PDF assets.

The connector uses the default-off `reader` setting (`settings.flags.reader` for the signed-in connector owner). The app's beta builds use OS-L29's `reader` flag. OS-L36 can start sharing with `reader_handoff_command({operation:"start",sourceId,operationId})`, use the returned `code` in the chat prompt and poll `{operation:"status",id}`. `{operation:"stop",id,operationId}` revokes that handoff. To include the action type, call `reader_handoff_ask(p,p_intent)` with the normal OS-L29 ask envelope and `question`, `explain`, `example`, `visualise` or `quiz`. The action type is stored separately from the question and included in the operation receipt. Ordinary reader asks are also delivered. Replies and their optional figure and check are available through the same app reads as other reader content.

- `tests/mcp/sql/reader-connector.mjs` exercises the migrated reads and edits, receipt replay, nonexistent references, grants, owner isolation, lease expiry and reclaim, position events, and app ask → connector next/claim/reply → app read. It checks audit attribution and undoes and redoes the reply and its attachments. The native Postgres run verifies competing claims, source deletion, and credential rotation while a claim is in flight.
- `tests/unit/mcp/reader-tools.test.ts` checks every selector and write, request bounds, the polling contract and the OS-L31 figure fixtures. `tests/mcp/reader-connector.test.ts` checks the serialized study profile, 24-tool size budget, flag behavior, and the selected physical PDF page under Deno without native bindings. It verifies colored shapes, glyphs, thin fraction rules, dotted strokes and the single-page PDF fallback.
- Local Supabase Edge Runtime v1.81.0 produced PNGs for vector, TeX, scanned and standard-font PDF fixtures with the worker's 256 MB memory and 2-second CPU limits. Hosted connector smoke is pending deployment. The smoke and local selftest cover discovery, flag behavior and dispatch within the existing transport limits.

### Remaining release gap

OS-L29's `reader_figures_spec_check` measures PostgreSQL's formatted JSONB. The renderer-valid figure in `node tests/mcp/sql/reader-figure-storage-limit.mjs` takes 65,353 compact UTF-8 bytes and 66,122 formatted bytes. The existing check rejects it.

Control can apply this check when OS-L29 creates `reader_figures` in `supabase/migrations/20261218030029_reader_01_books.sql`. It removes formatting spaces outside JSON strings before counting bytes and keeps the stored figure intact.

```sql
check (
  jsonb_typeof(spec) = 'object'
  and octet_length(
    regexp_replace(spec::text, $figure_json$("(?:[^"\\]|\\.)*")| +$figure_json$, '\1', 'g')
  ) <= 65536
)
```

The regression checks that the connector round-trips both the original fixture and a 65,536-byte figure containing quoted text, a backslash, spaces and a multibyte character. The connector must refuse a 65,537-byte figure before calling the database, and the database must reject the same oversized figure independently. All checks passed with the proposed constraint in disposable PGlite and PostgreSQL databases.
