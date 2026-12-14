## OS-L66 · Private Companion

### Part A · Private uploads and Claude's read

Signed private ingress added: closed envelope and payload checks, same exact-byte P256 verification and authority, isolated `private_companion_put`/`private_companion_close` calls, JPEG validation without Storage, and refusal on missing or failed RPC. Private wire carries a signed `tab_ref`, `sent_at`, and nullable `site_domain`; image metadata has no `blob`. Tests in `tests/mcp/life/cobrowse-private.test.mjs` exercise signed messages/captures/close, negative cases, and legacy messages; not run. Claude read and audit authorization still incomplete; not Ready.

### Part B · The store, the sweep and the contract

Pending.
