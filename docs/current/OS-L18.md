## OS-L18 · Browser relay and Drive requests

The gateway checks the Life client and the device-command envelope, then waits up to 20 seconds for actions and 25 seconds for `browser_read(next)`, including a pending poll. A caller has to attach to a supervised session, and the last verified snapshot binds supported actions. An action call accepts up to five steps. The local relay consumes a code once, caps its life at five minutes and accounts for 60 steps per session. New attachments invalidate earlier commands. Enqueue and release use the exact grant bound to the session, and the releasing transaction writes the call receipt.

Watch and Drive requests go through the same owner and generation checks as the relay. The push function looks up a still-pending request and sends `drive_request` with an opaque request reference and the client label.

| Check | Evidence |
| --- | --- |
| Phone outcomes, polling deadlines and notification payload | `node --test tests/mcp/life/browser.test.mjs` |
| Single-use and expired attach codes, snapshot reference binding, one receipt and Stop before release | `tests/mcp/life/browser.sql` passed in PostgreSQL 17 using the local relay migration |

The local integration needs scope confirmation for `20261218023600_life_mcp_browser.sql`. It gives snapshot targets MCP references and resolves them back to opaque phone references when the action consumes the same snapshot. For select, pass the snapshot’s opaque `option_ref` in `value`. The phone validates it against the bound snapshot. Remaining contract questions cover navigation by URL and other MCP options, client identity in attach, and an action class in device results for the step journal. Unfamiliar clients need first-party phone approval through the request flow.
