## OS-L59 browser owner-message delivery

An attached chat can call `browser_read` with `{"op":"next","session":"<browser session UUID>"}` to collect messages the owner sent from the phone. Core checks the current attachment and returns pending messages before starting a phone wait. A successful release has this shape.

```json
{
  "status": "done",
  "session": "80000000-0000-4000-8000-000000000001",
  "payload": {
    "kind": "owner_messages",
    "messages": [{
      "id": "80000000-0000-4000-8000-000000000002",
      "seq": 7,
      "text": "Please explain the selected paragraph.",
      "capture_ids": [],
      "created_at": "2026-12-10T14:00:00+00:00"
    }]
  },
  "untrusted": true
}
```

The service-only `life_browser_next` RPC returns up to 20 messages in event sequence order. Further calls collect the remaining batches. It uses the existing owner policy lock, exact OAuth attachment check, device and grant checks, and session-bound grant-use audit. Each positive read commits its audit and the last released sequence together. An audit failure rolls back the cursor. A lost HTTP response after commit consumes that batch for that attachment. The Edge Function accepts only the documented message fields and sets the untrusted marker on the MCP result.

The cursor is private to Core and keyed by owner, browser session and attachment version. A fresh explicit attachment can read the session's retained owner messages once again. An owner message sent before a pause or handover can still be collected. When the queue is empty, the existing browser read handles started events, owner decisions, phone polling, pause, handover and timeout. Pending site-access answers remain available for that read.

A chat replies with `browser_act` and a v2 `say` step. The existing co-browsing relay sends that step to the enrolled phone through `life_phone_command`.

### Verification

- `node tests/mcp/sql/cobrowse.mjs` exercises the migration, delivery order, attachment replacement, other owners and sessions, paused and handed-over sessions, grant revocation, expired tokens, receipt rollback, pagination, exact started-event fallback and an authenticated phone claim for a standalone `say`. The harness loads the deployed browser-begin definitions through bug 2094.
- `node --test tests/mcp/life/*.test.mjs` covers the MCP response, closed message projection, explicit untrusted marker, exact `say` command and existing browser behavior.
- The combined signed-upload and delivery check used an enrolled test P-256 key, the real phone upload handler and the real SQL-backed MCP reader. It delivered two signed messages in order, deduplicated a repeated upload, and replayed the retained messages once after reattachment.
- Two independent PostgreSQL backend sessions and a physical Android device were unavailable locally. The PGlite fixture exercises sequential reads and transaction rollback. The production query takes the same exclusive owner policy lock used by attachment changes and holds it until cursor and audit commit.
