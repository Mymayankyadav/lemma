## incident #2184: parity.mjs review_runs date bomb (15 Dec 2026)

`tests/mcp/sql/parity.mjs` rescheduled a card to a fixed due time of `2026-12-15T12:30Z`. On 15 Dec that card fell due, so the N48 review-run start below queued it ahead of the test's own new card. The `advance` of the run card then raised "Only the pending current item may advance", and main's mcp-sql job went red (S0). No product code changed: the test now reschedules 30 days ahead of the run time (minute precision) and asserts the same due round-trip, replay conflict and undo.
