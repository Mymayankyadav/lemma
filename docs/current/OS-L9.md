## OS-L9 · Shortcut capture

The first-party app writes daily totals through `life_upsert_health_day` and `life_upsert_usage_day`. Health writes preserve null metrics. Usage writes replace up to 200 rows for a day, keyed by dimension (category or app) and category or package name. Both accept dates from 30 days ago through tomorrow and allow 1,500-minute totals for a 25-hour local day. Owner RLS governs reads.

Settings › Data and account lists active device tokens first and loads older tokens in pages. It displays a new token once and lets the owner revoke it. Only a SHA-256 digest is stored. The capture RPC locks the credential through submission, so a revocation and an in-flight capture have a defined order.

The Edge Function accepts a text or URL JSON object or a multipart file of up to 1 MiB. It stores the capture in `inbox_items_v` and keeps attachment bytes in private storage linked to the proposal. The [guide](../guide.md#send-to-your-inbox-with-apple-shortcuts) has the Shortcut steps.

`life_05_capture.sql` covers first-party and OAuth access, usage replacement, invalid input, and the 25-hour day. It also exercises all three capture kinds through the Inbox, digest storage, revocation and owner access to files. `life-capture.test.ts` checks the Edge request and size limits. `life-capture-settings.spec.ts` exercises the token list, one-time display, persistence, and revocation in the example workspace.

Deploy `capture` with the legacy platform JWT check disabled. The function checks the device bearer via the service-only capture RPC.
