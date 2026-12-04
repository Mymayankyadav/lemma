## OS-L7 · Life data tables

Four owner-scoped tables hold source registrations, exact site origins, activity and mail index entries. Mail stores a subject and a bounded snippet. Mail and activity point to the same owner and dedupe key, so either arrival order gives one activity item. Reads hide expired rows and a database routine purges them.

The first-party `life_command(p)` RPC saves and deletes each resource and dismisses activity. It records a trusted, idempotent receipt in the same transaction. Direct browser writes and OAuth sessions have no table or command authority.

`tests/mcp/sql/life-data.mjs` runs the PostgreSQL 17 fixture for owner RLS, OAuth refusal, expiry, notification and mail dedupe, and receipt replay.
