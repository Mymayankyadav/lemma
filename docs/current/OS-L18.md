## OS-L18 · Browser relay and Drive requests

The gateway checks the Life client and device-command envelope, then waits up to 20 seconds for actions and 25 seconds for `browser_read(next)`. One final bounded read observes results committed by the command deadline between regular polls. Results still pass v1 validation and the releasing transaction's grant, session, attachment and deadline checks. The last verified snapshot binds up to five actions in a call. The relay consumes an attach code once, caps its life at five minutes and limits steps to the session budget or 60, whichever is lower. New attachments invalidate earlier commands. Phone commands require an approved chat start or a completed code attachment.

Paused and handed-over sessions block new commands and page, tab and history results, even if the phone signed a result before the owner took control. A phone that already claimed an action batch can still post its signed v1 result during a pause or handover. The release transaction checks the session, attachment and grant, then journals the reported step outcomes and marks the remaining steps `unreported` before returning the phone's terminal outcome. Stop and revocation invalidate pending results. The journal keeps sent step kinds after command argument cleanup and retains them for 180 days, independent of session cleanup. The phone retains the classifier action classes.

Watch and Drive requests go through the same owner and generation checks as the relay. The push function looks up a pending request and sends `drive_request` with an opaque request reference and the client label. A new client needs that phone approval before the server binds an attach reference to the client and its grant.

For a chat request, phone approval activates a fresh Watch or Drive session and binds it to the requesting client. The client finds the session in `access(status)`. The first `browser_read(next)` returns the Core `started` event, and the same transaction advances the binding's event cursor and writes the receipt. Further `next` calls relay the v1 command. The SQL fixture tests approval, client isolation, event projection and the cursor for both modes.

The first unfamiliar attach creates a request for its session in the same transaction as its single audit receipt, and the relay sends its committed request reference to the push sender. The original unconsumed code survives first approval. The session stays waiting until signed attach completion, and renewal of an existing attachment invalidates old work. History inherits the owner's session setting, and an attach option can only narrow it. The SQL fake phone tests original-code retry, pre-attach denial, history opt-in and opt-out, and takeover at each boundary.

The first-party phone reads request details with `life_phone_pending_access`. `life_phone_command` takes the expected queue version from the wake-up row and atomically claims it. Core verifies A5's result signature, retains the signed digest and DER evidence, and marks the command done in the result transaction. The fake phone uses the service-only transactions for session setup, attach registration and approval. Connecting those operations to AF1 requires Control to specify the signed phone requests and how Core verifies them. [Gateway plan](https://github.com/Mymayankyadav/lemma-control/blob/main/plan/06-mcp-gateway.md) · [A6 result signing](https://github.com/Mymayankyadav/lemma-control/blob/main/specs/A6.md)

The merged base makes a Core session's client immutable once attached and binds its commands to that client's grant. The initial unfamiliar-client approval flow follows those guards. Control needs to reconcile the gateway plan's later switch of OAuth client with that session model; retaining a physical browser across separate Core sessions is one possible interpretation. This bundle does not replace the base identity guards.

| Check | Evidence |
| --- | --- |
| Phone outcomes, signed step prefixes, polling deadlines and notification payload | `node --test tests/mcp/life/browser.test.mjs` |
| Phone approval, attach expiry and reuse, snapshot binding, step receipts during handover and approval pauses, and Stop | `tests/mcp/life/browser.sql` in the PostgreSQL 17 Life harness |
| A first-party app token cannot create a session, register an attach code or approve a Drive request directly | `tests/mcp/life/browser.sql` |
| Realtime queue publication and token isolation | `tests/mcp/sql/oauth-client-realtime.mjs` checks owner, OAuth and service visibility for the Life queue |

Snapshots publish MCP target references. The action that consumes a snapshot resolves those references to the phone’s opaque targets. For select, use the snapshot’s `option_ref` as `value`. Navigation uses a snapshot target.

Contracts 1.1 follow-ups include URL navigation, tab-changing actions, back and forward, alternative snapshot scopes and screenshots, client-supplied event cursors, submit-on-fill, automatic snapshots after actions, and classified step receipts. This beta exposes the v1 subset in `tools/list`.
