## OS-L21 · Lookup and lookup windows

`access(status)` lists connected recipe sources for a caller with the Lookup scope. Explicit and automatic approval requests send `access_request` with the request reference and client label. The local approval transaction binds the window to the requesting client, approved sources and phone. A window can reserve 12 calls. Lookup results use the fixed `LookupResult` projection and carry `untrusted: true`.

A slow call returns a durable handle. Modern clients that declare MCP Tasks receive the task fields directly in the result and can poll by task ID. Other clients can pass the handle to `access(status)`. A result release checks the active grant, client and device again. [MCP Tasks 2026-07-28](https://tasks.extensions.modelcontextprotocol.io/specification/2026-07-28/tasks)

`node --test tests/mcp/life/lookup.test.mjs tests/mcp/life/profile.test.mjs` checks approval timeout, unknown recipes, task negotiation and untrusted results. `tests/mcp/life/lookup.sql` passed in the disposable PostgreSQL 17 harness with the local migrations and a fake phone.

The local task transport uses the published Lookup input and result as its payload. Control needs to confirm how A11 should claim and complete it, since the fixed device-command envelope has no lookup variant. The base database limits Lookup access to 15 minutes. The 30- and 60-minute choices in the MCP template need a scope-bound database decision.
