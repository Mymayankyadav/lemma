## OS-L29 · Reader data and commands 🔒

A source appears in `reader_books` after its first structure replacement. The source still owns its files and pages. Reader sections, layers, marks, positions, progress, figures, checks, answers, plans and turns have owner-only reads and use composite owner/book foreign keys. The additive migration indexes the three searchable text fields.

`reader_command` uses the existing command registry, trusted operation receipts and action journal. Every write requires `operationId` and `expectedVersion`. Creation expects version 0. Fresh mutations allocate revisions from a private sequence, so callers use the versions in receipts and reads. Undo and redo restore the revision of the restored content. Resending the same envelope returns the saved receipt, including a version conflict. Each browser request stays bound to the account that started it, including during the SDK's initial session restore, and uses the verified session token. A worker can attach a handoff to a Claude-authored layer through trusted provenance. Reader resources stay out of generic MCP discovery pending reader connector authorization in OS-L35.

Structure replacement commits one book version at a time. Section IDs that survive a rebuild retain their references. Retired sections preserve their reading data. Changed and retired sections mark their generated layers stale. An original-layer mark can move when its quote context or page identifies a unique passage. If the matched section falls outside the saved page hint, the command updates the hint for a single-page section or clears it for a multi-page section. Ambiguous and missing quotes keep their anchor and last known section. Clearing a generated layer leaves a versioned record so a stale request cannot overwrite a later replacement.

Reversible commands use the existing journal undo. Redo undoes the inverse action. An outline inverse conflicts with later marks or layers that still depend on a section it changes. Restoring a mark or layer conflicts when an intervening edit changed its section or one it cites. Restoring the outline first permits the annotation inverse. Position and progress edits are audit-only. Their section references block an outline inverse that would remove the saved reading data. Deleting a source journals its reading data alongside the book. Undoing that deletion restores the saved position and progress with the source. Creating a block check updates its plan in the same action. Retained blocks keep their checks. Removing a block removes its check and answers in the same reversible action. All questions have two to eight options. Short answers store free text.

### Verification

- `node tests/mcp/sql/reader-access.mjs` verified owner isolation and direct-write revokes on all ten tables, source-backed book listing, cross-book reference rejection, trusted provenance, export registration, and source deletion undo and redo including saved reading data.
- `node tests/mcp/sql/reader-commands.mjs` verified every command operation, idempotent success and conflict receipts, version conflicts, undo and redo, and audit-only position and progress writes.
- `node tests/mcp/sql/reader-structure.mjs` verified atomic replacement, the current outline version, stale layers, retained and moved marks, and undo and redo.
- `node tests/mcp/sql/reader-history.mjs` verified distinct revisions after divergent edits, stale request rejection, outline and annotation conflicts through undo and redo, and preservation of saved positions and progress.
- `node tests/mcp/sql/reader-limits.mjs` verified payload limits, reference checks, enum values, and generated full-text GIN indexes.
- `node tests/mcp/sql/reader-concurrency.mjs` used two PostgreSQL 17 connections to verify replay, competing first writes and a stale plan edit during exam deletion.
- `node tests/mcp/sql/command-manifest-mirror.mjs` compared every registry row against the existing MCP manifest and the app-only reader contract.
- `node tests/mcp/sql/parity.mjs` verified the exact app-only reader registration and exercised existing MCP-enabled command lifecycles.
- `tests/unit/contract/capability-registry.test.ts` verified reader capability metadata covers every new public table column.
- `npm test -- tests/unit/data/reader.test.ts` verified typed access through the authenticated Supabase client, account changes during session lookup and dispatch, request scoping and pagination, command envelopes and receipts, undo and redo, and Reader's default-off and Beta-on settings.
- `npm test -- tests/unit/data/reader-session.test.ts` verified startup with a saved session, rejection of account switches during restore, invalidation of in-flight responses after another tab switches accounts or signs out, and continued access during a token refresh for the same session.

Nothing left.
