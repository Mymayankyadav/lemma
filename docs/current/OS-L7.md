## OS-L7 · Life data tables

Four owner-scoped tables hold source registrations, canonical HTTPS origins, activity and mail index entries. Mail stores a subject and a bounded snippet. Mail and activity share an owner and dedupe key. One activity item keeps the latest notification details, the latest observation across sources and the longest accepted expiry. Reads hide expired rows and a database routine purges them.

The first-party `life_command(p)` RPC saves and deletes each resource and dismisses activity. It records a trusted, idempotent receipt in the same transaction. Direct browser writes and OAuth sessions have no table or command authority.

`tests/mcp/sql/life-data.mjs` runs the PostgreSQL 17 fixture for owner RLS, OAuth refusal, expiry, notification and mail dedupe, and receipt replay.
