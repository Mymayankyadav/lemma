## OS-L59 signed owner messages

The phone posts the existing `upload_json` and `signature_der_base64` envelope to
`/functions/v1/mcp/life/device-result`. The signed JSON adds a third upload kind.
For example, the following are the variant-specific fields:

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
