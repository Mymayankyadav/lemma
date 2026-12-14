## OS-L66 · Private Companion

### Part A · Private uploads and Claude's read

Signed private ingress added: closed envelope and payload checks, same exact-byte P256 verification and authority, isolated `private_companion_put`/`private_companion_close` calls, JPEG validation without Storage, and refusal on missing or failed RPC. Private wire carries a signed `tab_ref`, `sent_at`, and optional `site_domain`; image metadata has no `blob`. Tests in `tests/mcp/life/cobrowse-private.test.mjs` exercise signed messages/captures/close, negative cases, and legacy messages; not run. Private read routing and strict release receipts added for turn/capture/list, with the live-only warning and validated JPEG returned as MCP content; a disjoint hand-off code prefix avoids ambiguity with existing durable code generation. Existing durable read test setup now asserts the extra routing probe and retains all legacy assertions. The SQL implementation is present in Part B. Mixed Personal/Private list pagination remains unresolved; not Ready.

### Part B · The store, the sweep and the contract

Added the unlogged items and close-barrier tables, restricted service-role RPCs, owner/generation/device/attachment checks, audit metadata, minute sweep, and synchronous Stop/grant-revoke triggers. Added the v2 schema, manifest and Ajv fixtures. Optional wire fields use omission (converted to SQL null) because the existing generator cannot represent nullable integer bounds; no generated file was hand-edited. Audit domains are deliberately omitted when a safe projection cannot be verified; the full registrable-domain requirement is not met. Database and contract tests cannot be run from this connector.


Added `supabase/tests/os_l66_private_companion.sql` pgTAP assertions using synthetic Life owner fixtures for the store ACLs, wrong owner/generation, hand-off claim and read, tab close, sweep, Stop and redacted audit. Neither this test nor the Node/Ajv tests have been executed. Control must arrange the disposable fixture environment and regenerate the contracts.
