## OS-L29 · Reader data and commands 🔒

A source appears in `reader_books` after its first structure replacement. The source still owns its files and pages. Reader sections, layers, marks, positions, progress, figures, checks, answers, plans and turns have owner-only reads and use composite owner/book foreign keys. The additive migration indexes the three searchable text fields.

`reader_command` uses the existing command registry, trusted operation receipts and action journal. Every write requires `operationId` and `expectedVersion`. Creation uses version 0. Resending the same envelope returns the saved receipt, including a version conflict. The browser supplies the owner through its session. A worker can attach a handoff to a Claude-authored layer through trusted provenance. Reader resources stay out of generic MCP discovery pending reader connector authorization in OS-L35.

Structure replacement commits one book version at a time. Section IDs that survive a rebuild retain their references. Retired sections preserve their reading data. Changed and retired sections mark their generated layers stale. An original-layer mark can move when its quote context or page identifies a unique passage. If the matched section falls outside the saved page hint, the command updates the hint for a single-page section or clears it for a multi-page section. Ambiguous and missing quotes keep their anchor and last known section. Clearing a generated layer leaves a versioned record so a stale request cannot overwrite a later replacement.

Reversible commands use the existing journal undo. Redo undoes the inverse action. Position and progress writes are audited, with their transient reading data excluded from undo and removed when their section is deleted. Creating a block check updates its plan in the same action. Retained blocks keep their checks. Removing a block removes its check and answers in the same reversible action. All questions have two to eight options. Short answers store free text.

### Verification

- `node tests/mcp/sql/reader-access.mjs` verified owner isolation and direct-write revokes on all ten tables, source-backed book listing, cross-book reference rejection, trusted provenance, export registration, and source deletion undo and redo.
- `node tests/mcp/sql/reader-commands.mjs` verified every command operation, idempotent success and conflict receipts, version conflicts, undo and redo, and audit-only position and progress writes.
- `node tests/mcp/sql/reader-structure.mjs` verified atomic replacement, the current outline version, stale layers, retained and moved marks, and undo and redo.
- `node tests/mcp/sql/reader-limits.mjs` verified payload limits, reference checks, enum values, and generated full-text GIN indexes.
- `node tests/mcp/sql/reader-concurrency.mjs` used two PostgreSQL 17 connections to verify replay, competing first writes and a stale plan edit during exam deletion.
- `node tests/mcp/sql/command-manifest-mirror.mjs` compared every registry row against the existing MCP manifest and the app-only reader contract.
- `node tests/mcp/sql/parity.mjs` verified the exact app-only reader registration and exercised existing MCP-enabled command lifecycles.
- `tests/unit/contract/capability-registry.test.ts` verified reader capability metadata covers every new public table column.
- `npm test -- tests/unit/data/reader.test.ts` verified typed access through the authenticated Supabase client, request scoping and pagination, command envelopes and receipts, undo and redo, and Reader's default-off and Beta-on settings.

Nothing left.
