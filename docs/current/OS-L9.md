## OS-L9 · Shortcut capture

Life stores daily health and app-category usage totals under first-party owner RLS. Settings › Data and account lists active device tokens first and loads older tokens in pages. It displays a new token once and lets the owner revoke it. Only a SHA-256 digest is stored. The capture RPC locks the credential through submission, so a revocation and an in-flight capture have a defined order.

The Edge Function accepts a text or URL JSON object or a multipart file of up to 1 MiB. It stores the capture in `inbox_items_v` and keeps attachment bytes in private storage linked to the proposal. The [guide](../guide.md#send-to-your-inbox-with-apple-shortcuts) has the Shortcut steps.

The PostgreSQL 17 fixture exercises all three capture kinds through the Inbox, digest storage, revocation and owner access to files. `life-capture.test.ts` checks the Edge request and size limits. `life-capture-settings.spec.ts` exercises the token list, one-time display, persistence, and revocation in the example workspace.

Deploy `capture` with the legacy platform JWT check disabled. The function checks the device bearer via the service-only capture RPC.
