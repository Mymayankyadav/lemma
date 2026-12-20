## OS-L59 signed owner messages

The phone posts the existing `upload_json` and `signature_der_base64` envelope to
`/functions/v1/mcp/life/device-result`. The signed JSON adds three fields for an owner message.

```json
{
  "kind": "owner_message",
  "id": "50000000-0000-4000-8000-000000000005",
  "message": { "text": "Please explain this step.", "capture_ids": [] }
}
```

The phone signs the exact UTF-8 upload JSON with the existing A5 P-256 frame
and `lemma.cobrowse-upload.v2\0` domain. The top-level `id` is both the browser
event UUID and the upload UUID in that frame. The existing required
`protocol_version`, `device_id`, `session_id`, `generation`, `attachment_version`,
`sent` and `private` fields retain their wire names. An owner message requires
an attached version, explicit Send and non-private context.

The service checks the enrolled phone and first-party auth session before
signature verification. The database checks the generation, key and attachment
again under the owner's policy lock. The attachment must belong to an active
Watch or Drive session and a currently authorized chat. Message text contains
1–2,000 Unicode code points. Up to four canonical lowercase capture UUIDs can
refer to committed captures from the same owner and browser session. Pinned
captures remain eligible after expiry, as in the existing handoff upload.

On success the endpoint returns HTTP 204. The event contains only `text` and
`capture_ids`, bounded to 8 KiB. An exact signed retry also returns 204 without
advancing the session sequence. A private digest receipt lasts for the browser
session so retrying after normal event retention cannot restore deleted text.
The endpoint returns 400 for malformed input or a bad signature and 409 when
it cannot authorize or commit the message. Capture and handoff uploads retain
their existing behavior.

The schema and fixtures are in `contracts/v2/owner-message.*`.
`tests/unit/contracts/osl59-owner-message.test.ts` checks the manifest, schema
and Unicode bounds. `tests/mcp/life/device-capture.test.mjs` exercises the real
P-256 signature, payload byte bound and error responses. The disposable
`tests/mcp/sql/cobrowse.mjs` harness runs `supabase/tests/cobrowse_01.sql`,
including event contents, retry and retention, attachment replacement, revoked
chat grants, capture isolation and database privileges.

### Verification

The upload implementation at `1e4bacd37545dc225246d77e390559d5b0551aa2`
passed these checks.

- `node --test tests/mcp/life/*.test.mjs` — 157 tests passed.
- `npm test -- tests/unit/contracts --maxWorkers=1` — 66 tests passed.
- `node tests/mcp/sql/cobrowse.mjs` — the disposable PGlite co-browse assertions passed.
- `npm run typecheck`, `node contracts/generate.mjs --check` and
  `node scripts/ci/lint.mjs` passed. The migration produced no additive-guard findings.

A separate disposable integration run paired that upload head with delivery
head `0b6ba28fdc5f32a147c134d1a4c7fe5cdb6a2ffe`.

1. Apply the migrations from the co-browse SQL harness and the delivery
   migration to a fresh PGlite. Use the existing test owner, create an Android
   device, generate a P-256 key pair, and register its compressed public key
   with `life_register_device_key`. Attach a Watch chat with the fixture's
   `pg_temp.cobrowse_attach` using the owner's authenticated session.
2. Sign a text capture, then sign two owner messages with the test phone key.
   The first message references the capture. Call `storeSignedCobrowseUpload`
   through a database adapter that executes the named service RPCs. Resend the
   first signed envelope verbatim. All four Sends returned 204 and the event
   table contained two owner-message rows.
3. Call `readBrowserWithSiteAccess` with `op: "next"` from the attached chat.
   It returned both event IDs in sequence order, the intact text and capture
   reference, and `untrusted: true`. The next read returned no owner messages.
4. Redeem a fresh attach code from a second OAuth session of the same client.
   Retrying the original Send returned 409. The new attachment read both original
   event IDs once and the following read returned no owner messages.

### Companion and integration details

The Companion should generate the top-level UUID once per Send and retain the
exact signed bytes for retries. A stale generation or attachment requires a
fresh owner Send. The payload contract uses the existing lowercase wire UUIDs.
The SQL harness in the combined branches needs both the writer and delivery
migrations before it runs the co-browse assertions. The upload work has no
outstanding blockers.
